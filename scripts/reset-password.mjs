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

   The service account key is full admin over the whole project, so it lives
   outside this folder by default. GitHub Pages serves every file in this repo
   at a guessable URL, and a key committed by accident is a key published.
   ========================================================================== */

import { readFileSync, appendFileSync, mkdirSync } from "node:fs";
import { createInterface } from "node:readline/promises";
import { stdin, stdout } from "node:process";
import { randomInt } from "node:crypto";
import { execFileSync } from "node:child_process";
import { join, dirname, resolve } from "node:path";
import { homedir, userInfo } from "node:os";
import { fileURLToPath } from "node:url";

import { initializeApp, cert } from "firebase-admin/app";
import { getAuth } from "firebase-admin/auth";

import { ALLOWED_EMAIL_DOMAINS } from "../js/config.js";

const ROOT = resolve(join(fileURLToPath(import.meta.url), "..", ".."));
const DEFAULT_KEY = join(homedir(), ".ktp", "service-account.json");
const KEY_PATH = resolve(process.env.KTP_SERVICE_ACCOUNT || DEFAULT_KEY);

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

const die = (msg) => {
  console.error("\n  " + msg + "\n");
  process.exit(1);
};

const USAGE = "Usage: npm run reset-password -- brother@syr.edu [--yes]";

/* -------------------------------- Arguments ------------------------------- */

const args = process.argv.slice(2);
const positional = args.filter((a) => !a.startsWith("--"));
const flags = args.filter((a) => a.startsWith("--"));

/* Silently ignoring a mistyped flag is how --yess turns into an unexpected
   prompt, and how a future --dry-run would be dropped and the reset happen
   anyway. */
const KNOWN_FLAGS = ["--yes"];
const unknown = flags.filter((f) => !KNOWN_FLAGS.includes(f));
if (unknown.length) {
  die("Unknown option " + unknown[0] + ".\n  " + USAGE);
}
if (positional.length > 1) {
  die("One address at a time. Got " + positional.length + ":\n  " + positional.join("\n  "));
}

const email = (positional[0] || "").trim().toLowerCase();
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

/* ------------------------------- Credentials ------------------------------ */

/* A key inside the repo is one "git add ." away from being published, because
   this repo IS the website. The patterns in .gitignore cover the names the
   console hands out, but a renamed file would slip past them, so check what
   git would actually do rather than trusting the list. */
if (KEY_PATH.startsWith(ROOT)) {
  let ignored = true;
  try {
    execFileSync("git", ["check-ignore", "-q", KEY_PATH], { cwd: ROOT, stdio: "ignore" });
  } catch {
    ignored = false;
  }
  if (!ignored) {
    die(
      "That key sits inside the repo and git would commit it:\n  " + KEY_PATH + "\n\n  " +
        "This repo is published as a website, so committing it hands full admin\n  " +
        "over the project to anyone who guesses the URL.\n\n  " +
        "Move it to " + DEFAULT_KEY + " and run this again.",
    );
  }
  console.warn(
    "\n  Note: the key is inside the repo. Gitignored, so it is safe for now,\n" +
      "  but " + DEFAULT_KEY + " is the safer home.",
  );
}

let auth;
try {
  const serviceAccount = JSON.parse(readFileSync(KEY_PATH, "utf8"));
  initializeApp({ credential: cert(serviceAccount) });
  auth = getAuth();
} catch (ex) {
  if (ex.code === "ENOENT") {
    die(
      "No service account key at " + KEY_PATH + "\n\n  " +
        "Firebase console, gear icon, Project settings, Service accounts,\n  " +
        "Generate new private key. Save the downloaded file to that path,\n  " +
        "creating the folder if it is not there.\n\n  " +
        "Never commit it, never paste it anywhere online.",
    );
  }
  /* A readable file of the wrong shape lands here: the wrong download, a
     truncated save, or the browser firebaseConfig pasted in by mistake. */
  die(
    "That key file is not a usable service account:\n  " + KEY_PATH + "\n\n  " +
      "It should be the JSON from Project settings, Service accounts,\n  " +
      "Generate new private key. Not the firebaseConfig from the web app.\n\n  " +
      "(" + ex.message + ")",
  );
}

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

if (!flags.includes("--yes")) {
  /* With no terminal there is nothing to read from, and rl.question would sit
     on a closed stdin forever rather than failing. */
  if (!stdin.isTTY) {
    die("No terminal to ask on. Pass --yes if you meant to run this unattended.");
  }
  const rl = createInterface({ input: stdin, output: stdout });
  const answer = (await rl.question("  Reset this account's password? [y/N] ")).trim().toLowerCase();
  rl.close();
  if (answer !== "y" && answer !== "yes") {
    die("Nothing changed.");
  }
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

/* The key is full admin over every account, so an officer-run reset should
   leave a trace somewhere. Next to the key, outside the repo, so it never
   reaches the published site. */
try {
  mkdirSync(dirname(KEY_PATH), { recursive: true });
  appendFileSync(
    join(dirname(KEY_PATH), "reset-log.txt"),
    [new Date().toISOString(), userInfo().username, user.email, user.uid].join("\t") + "\n",
  );
} catch {
  console.warn("  (could not write the reset log)");
}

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
