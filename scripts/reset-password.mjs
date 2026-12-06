#!/usr/bin/env node
/* ==========================================================================
   Officer password reset.

     npm run reset-password -- brother@syr.edu

   Why this exists
   ---------------
   Firebase lets a browser change a password in exactly two situations: the
   account is already signed in, or the caller holds a one-time code from the
   reset email. Someone locked out has neither, and our reset email does not
   arrive. Firebase sends it from a shared firebaseapp.com sender and
   Syracuse's Microsoft filter quarantines or drops it. The detail is in
   docs/email-deliverability.md.

   The Firebase console is no help either: its only password option is "Reset
   password", which sends that same undeliverable email. There is no field
   anywhere in the console that sets a password directly.

   So the reset has to run with admin credentials. The proper home for that is
   Cloud Functions, which needs the Blaze plan and a card on file. This script
   is the no-cost stand-in: the same Admin SDK call, run from an officer's
   laptop instead of from Google's servers. It is officer-mediated rather than
   self-serve, which is the price of not paying.

   Key handling, the audit log and the confirm prompt live in admin.mjs,
   shared with rotate-officers.mjs.
   ========================================================================== */

import { randomInt } from "node:crypto";

import { initAdmin, appendLog, confirm, die, parseArgs } from "./admin.mjs";
import { ALLOWED_EMAIL_DOMAINS } from "../js/config.js";

/* Ambiguous characters are stripped on purpose. This password gets read aloud
   across a table or retyped off a screenshot, and 0/O and 1/l/I are where that
   goes wrong. Twelve characters over this alphabet is about 59 bits, far more
   than an interim password needs. */
const ALPHABET = "abcdefghjkmnpqrstuvwxyz23456789";
const GROUPS = 3;
const GROUP_LEN = 4;

const tempPassword = () =>
  Array.from({ length: GROUPS }, () =>
    Array.from({ length: GROUP_LEN }, () => ALPHABET[randomInt(ALPHABET.length)]).join(""),
  ).join("-");

const USAGE = "Usage: npm run reset-password -- brother@syr.edu [--yes]";

/* -------------------------------- Arguments ------------------------------- */

const args = parseArgs(process.argv.slice(2), ["--yes"], USAGE);

if (args.positional.length > 1) {
  die(
    "One address at a time. Got " + args.positional.length + ":\n  " +
      args.positional.join("\n  "),
  );
}

const email = (args.positional[0] || "").trim().toLowerCase();
if (!email) {
  die(USAGE);
}
if (!ALLOWED_EMAIL_DOMAINS.some((d) => email.endsWith("@" + d))) {
  die(
    '"' + email + '" is not a chapter address.\n  ' +
      "Accounts only exist on " +
      ALLOWED_EMAIL_DOMAINS.map((d) => "@" + d).join(" or ") +
      ". Check the spelling.",
  );
}

const { auth } = initAdmin();

/* --------------------------------- Reset ---------------------------------- */

let user;
try {
  user = await auth.getUserByEmail(email);
} catch (ex) {
  if (ex.code === "auth/user-not-found") {
    die(
      "No account on " + email + ".\n  " +
        "Nobody has signed up with that address, so they should create one instead.",
    );
  }
  die("Could not look that account up: " + ex.message);
}

const when = (iso) => (iso ? new Date(iso).toLocaleString() : "never");

console.log(
  "\n  Account   " + user.email +
  "\n  Name      " + (user.displayName || "(none set)") +
  "\n  UID       " + user.uid +
  "\n  Created   " + when(user.metadata.creationTime) +
  "\n  Last in   " + when(user.metadata.lastSignInTime) + "\n",
);

if (!args.has("--yes")) {
  const ok = await confirm("Reset this account's password?");
  if (!ok) die("Nothing changed.");
}

const password = tempPassword();

try {
  await auth.updateUser(user.uid, { password });
} catch (ex) {
  die("The reset failed and the password is unchanged: " + ex.message);
}

/* Deliberately not inside the try above. Once updateUser returns, the password
   HAS changed and the only copy of it is in this process. Sharing a catch with
   the password change would let a revoke failure print "unchanged" over a
   password nobody can recover. */
let revoked = true;
try {
  await auth.revokeRefreshTokens(user.uid);
} catch {
  revoked = false;
}

appendLog("reset-log.txt", ["reset", user.email, user.uid]);

console.log(
  "\n  Done. Temporary password:\n\n      " + password + "\n\n" +
  "  Hand it over in person or in a DM, not in the group chat, and tell them\n" +
  "  to change it under Profile once they are in. It works until they do.\n",
);

if (!revoked) {
  console.warn(
    "  Heads up: the password changed, but signing out their other sessions\n" +
    "  failed. Anyone already signed in as them stays signed in. Run this\n" +
    "  again once you have a connection to clear that.\n",
  );
}
