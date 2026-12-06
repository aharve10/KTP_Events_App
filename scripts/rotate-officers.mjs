#!/usr/bin/env node
/* ==========================================================================
   Clear out last semester's officers.

     npm run rotate-officers                                  see who holds it
     npm run rotate-officers -- "--keep=a@syr.edu,b@syr.edu"  dry run
     npm run rotate-officers -- "--keep=a@syr.edu" --apply    do it

   Quote the --keep argument. PowerShell will otherwise split a comma list
   into separate words, and a dropped address is an officer cleared by
   accident. Stray arguments are refused for the same reason.

   Why changing the passcode is not enough
   ---------------------------------------
   isOfficer() in firestore.rules checks one thing: whether
   officerClaims/{uid} exists. The passcode gates CREATING that doc, not
   keeping it. The rules say `allow update: if false` and let only the owner
   delete their own claim, so rotating the passcode locks out nobody who
   already claimed under the old one.

   Officer powers include reading every member's userSpecs, which is allergies
   and under-21 flags. So a graduated officer keeps that until the claim is
   deleted, and the only accounts that can delete a claim are its owner and
   this script.

   Dry run by default. Nothing is written without --apply.
   ========================================================================== */

import {
  initAdmin, appendLog, confirm, confirmPhrase, promptSecret,
  hashPasscode, clean, die, parseArgs,
} from "./admin.mjs";
import { ALLOWED_EMAIL_DOMAINS } from "../js/config.js";

const USAGE =
  'Usage: npm run rotate-officers -- ["--keep=a@syr.edu,b@syr.edu"] [--apply] [--yes]\n  ' +
  "       npm run rotate-officers -- --check    does the passcode match what is stored?\n  " +
  "       --keep=none clears everyone.";

const args = parseArgs(
  process.argv.slice(2),
  ["--keep=", "--apply", "--yes", "--check"],
  USAGE,
);

/* A dropped address is an officer cleared by mistake, and the shell is the
   likeliest place to drop one. */
if (args.positional.length) {
  die(
    "Unexpected argument: " + args.positional[0] + "\n  " +
      "Quote the whole --keep value, as \"--keep=a@syr.edu,b@syr.edu\".\n  " + USAGE,
  );
}

const keepRaw = args.value("--keep");
const apply = args.has("--apply");
const assumeYes = args.has("--yes");
const checkOnly = args.has("--check");

/* --check answers one question and writes nothing. Letting it ride along with
   the clearing flags would mean someone types --check, sees "matches", and
   does not notice the rotation ran underneath it. */
if (checkOnly && (apply || assumeYes || keepRaw !== null)) {
  die("--check runs on its own. Drop the other flags.\n  " + USAGE);
}

/* The difference between "keep nobody" and "I forgot the flag" is the whole
   chapter's officer access, so it has to be said out loud. */
if (apply && keepRaw === null) {
  die("--apply needs --keep. Use --keep=none if you really mean to clear everyone.\n  " + USAGE);
}

const keep = new Set(
  keepRaw === null || keepRaw === "none"
    ? []
    : keepRaw.split(",").map((e) => e.trim().toLowerCase()).filter(Boolean),
);

if (keepRaw !== null && keepRaw !== "none" && keep.size === 0) {
  die("--keep listed no addresses. Use --keep=none to clear everyone.\n  " + USAGE);
}

for (const email of keep) {
  if (!ALLOWED_EMAIL_DOMAINS.some((d) => email.endsWith("@" + d))) {
    die(
      '"' + email + '" is not a chapter address.\n  ' +
        "Officers are on " + ALLOWED_EMAIL_DOMAINS.map((d) => "@" + d).join(" or ") + ".",
    );
  }
}

const { auth, db, projectId } = initAdmin();
console.log("\n  Project: " + projectId);

/* --------------------------- The passcode check --------------------------- */

/* Typing the passcode and letting the script hash it is the only safe way to
   ask "is the stored value what I think it is". The alternative, printing
   config/officer.codeHash and comparing it by eye, hands out the credential:
   the create rule in firestore.rules compares the hash the browser sends, so
   that hex string IS officer access. It is never printed here. */
async function storedPasscodeHash() {
  let hash;
  try {
    const cfg = await db.collection("config").doc("officer").get();
    hash = cfg.get("codeHash");
  } catch (ex) {
    die("Could not read config/officer to check the passcode: " + ex.message);
  }
  if (!hash) {
    die("config/officer.codeHash is not set. Set the new passcode's hash before clearing anyone.");
  }
  return hash;
}

async function passcodeMatches(label) {
  const hash = await storedPasscodeHash();
  const typed = await promptSecret(label);
  return hashPasscode(typed) === hash;
}

/* Answer one question, write nothing, and stop. This exists so the runbook
   never has to tell anyone to read a hash off the screen. */
if (checkOnly) {
  const ok = await passcodeMatches("Type the passcode to check: ");
  if (!ok) {
    console.log(
      "\n  No match. The passcode you typed is not the one in config/officer.\n\n" +
      "  Before a rotation that is expected: the console still holds the old\n" +
      "  passcode. After one it means the hash you pasted is wrong, and every\n" +
      "  officer is locked out until it is fixed.\n",
    );
    process.exit(1);
  }
  console.log("\n  Match. That is the passcode currently in config/officer.\n");
  process.exit(0);
}

/* ---------------------------- Who holds officer --------------------------- */

const [claimSnap, userSnap] = await Promise.all([
  db.collection("officerClaims").get(),
  db.collection("users").get(),
]);

const profiles = new Map(userSnap.docs.map((d) => [d.id, d.data()]));
const claimed = new Set(claimSnap.docs.map((d) => d.id));

/* Both directions, because the two can drift. A claim with isOfficer false is
   someone who still holds the power without showing as an officer in the app,
   which is the worse of the two. */
const officerUids = [...new Set([
  ...claimed,
  ...userSnap.docs.filter((d) => d.data().isOfficer === true).map((d) => d.id),
])];

if (officerUids.length === 0) {
  console.log("\n  Nobody holds officer right now.\n");
  process.exit(0);
}

/* Identity comes from Auth, never from users/{uid}.email.
   firestore.rules lets an account write any field of its own user doc while
   it holds officer, so a departing officer could put a kept officer's address
   in there and survive the rotation. The Auth record is the one thing they
   cannot edit. */
const authRecords = new Map();
const lookup = await auth.getUsers(officerUids.map((uid) => ({ uid })));
for (const rec of lookup.users) authRecords.set(rec.uid, rec);

const rows = officerUids.map((uid) => {
  const profile = profiles.get(uid) || {};
  const rec = authRecords.get(uid);
  const email = (rec?.email || "").toLowerCase();
  return {
    uid,
    email,
    name: clean(rec?.displayName || profile.displayName || "(no profile)"),
    title: clean(profile.officerTitle || ""),
    hasClaim: claimed.has(uid),
    flagged: profile.isOfficer === true,
    orphan: !profiles.has(uid),
    noAuth: !rec,
    keeping: email !== "" && keep.has(email),
  };
});
rows.sort((a, b) => a.name.localeCompare(b.name));

/* Two officers resolving to one address means one of them is not who the
   table says, and the rotation decision is being made on a lie. */
const seen = new Map();
for (const r of rows.filter((r) => r.email)) {
  if (seen.has(r.email)) {
    die(
      "Two officer accounts share the Auth address " + r.email + ":\n  " +
        seen.get(r.email) + "\n  " + r.uid + "\n\n  " +
        "Sort that out in the Firebase console before rotating.",
    );
  }
  seen.set(r.email, r.uid);
}

/* With no --keep there is no rotation being proposed, so nothing is going to
   be cleared. Labelling every row CLEAR in that mode reads like a threat and
   invites the operator to misread a plain listing as a pending wipe. */
const listingOnly = keepRaw === null;

const widths = {
  name: Math.max(4, ...rows.map((r) => r.name.length)),
  email: Math.max(5, ...rows.map((r) => (r.email || "(no auth record)").length)),
  title: Math.max(5, ...rows.map((r) => r.title.length)),
};
/* Nothing is truncated. The operator copies addresses out of this table into
   --keep, and a clipped address is a wrong decision. */
const pad = (s, n) => String(s).padEnd(n) + "  ";

console.log(
  "\n  " + pad("", 6) + pad("NAME", widths.name) + pad("EMAIL", widths.email) +
  pad("TITLE", widths.title) + "STATE",
);
for (const r of rows) {
  const state = [
    r.hasClaim ? "claim" : "no claim",
    r.flagged ? "flagged" : "not flagged",
    r.orphan ? "no user doc" : null,
    r.noAuth ? "no auth record" : null,
  ].filter(Boolean).join(", ");
  console.log(
    "  " + pad(listingOnly ? "" : r.keeping ? "keep" : "CLEAR", 6) + pad(r.name, widths.name) +
    pad(r.email || "(no auth record)", widths.email) + pad(r.title, widths.title) + state,
  );
}

const kept = rows.filter((r) => r.keeping);
const clearing = rows.filter((r) => !r.keeping);

/* A mistyped address would quietly clear someone you meant to keep, and the
   clearing is the part that is hard to undo. */
const matched = new Set(kept.map((r) => r.email));
const unmatched = [...keep].filter((e) => !matched.has(e));
if (unmatched.length) {
  console.warn("\n  These --keep addresses hold no officer claim:");
  for (const e of unmatched) console.warn("    " + e);
  if (apply) {
    die("Refusing to apply with an address that matches nobody. Check the spelling.");
  }
  console.warn("  Check the spelling before you apply.");
}

if (keepRaw === null) {
  console.log("\n  Listing only. Add --keep=... to see what a rotation would clear.\n");
  process.exit(0);
}
if (clearing.length === 0) {
  console.log("\n  Nothing to clear.\n");
  process.exit(0);
}
if (!apply) {
  console.log("\n  Dry run. " + clearing.length + " would be cleared. Add --apply to do it.\n");
  process.exit(0);
}

/* --------------------------------- Apply ---------------------------------- */

/* Firestore caps a batch at 500 writes. The chapter is nowhere near that, so
   rather than carry chunking nobody will ever exercise, refuse and say so. */
const writes = clearing.reduce((n, r) => n + (r.hasClaim ? 1 : 0) + (r.orphan ? 0 : 1), 0);
if (writes > 450) {
  die("That is " + writes + " writes, more than one batch takes. Clear them in smaller groups.");
}

/* Order matters, and getting it backwards leaves a hole: clearing a claim
   while the old passcode still works means the person you just cleared can
   re-enter it and walk straight back in.

   So prove the passcode was rotated first, by typing the NEW one and letting
   the script hash it. The stored value is never printed. It cannot be: the
   create rule compares the hash the client sends, so the hash IS the
   credential, and anyone who reads it can mint a claim without ever knowing
   the passcode. */
if (!(await passcodeMatches("Type the NEW officer passcode: "))) {
  die(
    "That is not the passcode currently in config/officer.\n  " +
      "Either it has not been rotated yet, or that was a typo. Nothing changed.\n  " +
      "docs/officer-rotation.md walks through the order.",
  );
}
console.log("  Matches the stored passcode, so the rotation already happened.\n");

/* --yes skips the y/N, never the passcode check above. Clearing everyone is
   the one case that always needs a human, because there is no kept officer
   left to notice a mistake. */
if (keep.size === 0) {
  console.log("  Clearing ALL " + clearing.length + " officer(s). Nobody will hold officer after this.");
  const ok = await confirmPhrase("Sure?", "clear");
  if (!ok) die("Nothing changed.");
} else if (!assumeYes) {
  console.log("\n  Clearing:");
  for (const r of clearing) console.log("    " + r.name + "  " + (r.email || "(no auth record)"));
  console.log("  Keeping " + kept.length + ".");
  const ok = await confirm("Go ahead?");
  if (!ok) die("Nothing changed.");
}

const batch = db.batch();
for (const r of clearing) {
  if (r.hasClaim) batch.delete(db.collection("officerClaims").doc(r.uid));
  if (!r.orphan) {
    batch.update(db.collection("users").doc(r.uid), {
      isOfficer: false,
      officerTitle: "",
      updatedAt: new Date(),
    });
  }
}

try {
  await batch.commit();
} catch (ex) {
  die(
    "The batch failed, so nothing was changed: " + ex.message + "\n  " +
      "Run the listing again to confirm that before assuming it.",
  );
}

for (const r of clearing) {
  appendLog("officer-log.txt", ["cleared", r.email || "(no auth record)", r.uid]);
}

console.log(
  "\n  Cleared " + clearing.length + " account(s). " + kept.length + " still hold officer.\n\n" +
  "  The ones you kept were not touched, so they stay officers without doing\n" +
  "  anything. Anyone cleared needs the new passcode under Profile to come\n" +
  "  back, which is the point.\n\n" +
  "  Run the listing once more to see it took.\n",
);
