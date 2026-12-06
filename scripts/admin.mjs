/* ==========================================================================
   Shared plumbing for the officer-run admin scripts.

   Two scripts need admin credentials: reset-password.mjs and
   rotate-officers.mjs. The key handling lives here rather than in both,
   because the rule it enforces is security-critical and two copies of a
   security check are one copy and a liability.

   The service account key is full admin over the whole project, so it lives
   outside the repo by default. This repo IS the website: GitHub Pages serves
   every file in it at a guessable URL, and a key committed by accident is a
   key published.
   ========================================================================== */

import { readFileSync, appendFileSync, mkdirSync } from "node:fs";
import { createInterface } from "node:readline";
import { createInterface as createPromisesInterface } from "node:readline/promises";
import { stdin, stdout } from "node:process";
import { createHash } from "node:crypto";
import { execFileSync } from "node:child_process";
import { join, dirname, resolve, relative, isAbsolute } from "node:path";
import { homedir, userInfo } from "node:os";
import { fileURLToPath } from "node:url";

import { initializeApp, cert } from "firebase-admin/app";
import { getAuth } from "firebase-admin/auth";
import { getFirestore } from "firebase-admin/firestore";

const ROOT = resolve(join(fileURLToPath(import.meta.url), "..", ".."));
const DEFAULT_KEY = join(homedir(), ".ktp", "service-account.json");
const KEY_PATH = resolve(process.env.KTP_SERVICE_ACCOUNT || DEFAULT_KEY);

/* Logs go beside the DEFAULT key, never beside whatever KTP_SERVICE_ACCOUNT
   points at. Someone who keeps a gitignored key in the repo would otherwise
   get reset-log.txt and officer-log.txt written into the published site
   folder, where .gitignore does not cover them and `git add .` would put
   every officer's email and uid on the web. */
const LOG_DIR = dirname(DEFAULT_KEY);

export const die = (msg) => {
  console.error("\n  " + msg + "\n");
  process.exit(1);
};

/** SHA-256 hex of a trimmed string: the same proof sha256Hex() in js/util.js sends. */
export const hashPasscode = (text) =>
  createHash("sha256").update(String(text).trim(), "utf8").digest("hex");

/* Path containment, done properly. A plain startsWith gets this wrong twice:
   it calls C:\KTP_Events_App_keys\k.json "inside" the repo on a prefix match,
   and on Windows it calls c:\ktp_events_app\k.json "outside" it because the
   drive letter is cased differently. The second mistake is the dangerous one,
   because it skips the guard entirely. */
function isInsideRepo(target) {
  const within = (a, b) => {
    const rel = relative(a, b);
    return rel === "" || (!rel.startsWith("..") && !isAbsolute(rel));
  };
  if (within(ROOT, target)) return true;
  if (process.platform === "win32") return within(ROOT.toLowerCase(), target.toLowerCase());
  return false;
}

/* A key inside the repo is one "git add ." away from being published. The
   patterns in .gitignore cover the names the console hands out, but a renamed
   file would slip past them, so check what git would actually do rather than
   trusting the list. */
function refuseIfCommittable() {
  if (!isInsideRepo(KEY_PATH)) return;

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

/** Admin SDK handles, or a clear explanation of what is missing. */
export function initAdmin() {
  refuseIfCommittable();

  /* The emulator variable silently redirects every read and write. A script
     that deletes officer claims should never be pointed somewhere the
     operator did not intend. */
  if (process.env.FIRESTORE_EMULATOR_HOST) {
    die(
      "FIRESTORE_EMULATOR_HOST is set to " + process.env.FIRESTORE_EMULATOR_HOST + ".\n  " +
        "That would send these changes to the emulator, not the real project.\n  " +
        "Unset it and run this again.",
    );
  }

  try {
    const serviceAccount = JSON.parse(readFileSync(KEY_PATH, "utf8"));
    initializeApp({ credential: cert(serviceAccount) });
    return { auth: getAuth(), db: getFirestore(), projectId: serviceAccount.project_id };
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
}

/** Anything from Firestore is member-controlled, so never print it raw. */
export const clean = (s) => String(s == null ? "" : s).replace(/[\u0000-\u001f\u007f-\u009f]/g, "?");

/* These scripts hold full admin over every account, so what they do should
   leave a trace that is not just somebody's memory. */
export function appendLog(file, fields) {
  try {
    mkdirSync(LOG_DIR, { recursive: true });
    appendFileSync(
      join(LOG_DIR, file),
      [new Date().toISOString(), userInfo().username, ...fields.map(clean)].join("\t") + "\n",
    );
  } catch {
    console.warn("  (could not write " + file + ")");
  }
}

function requireTty() {
  /* With no terminal there is nothing to read from, and question() would sit
     on a closed stdin forever rather than failing. */
  if (!stdin.isTTY) {
    die("No terminal to ask on. This needs to be run by hand.");
  }
}

/** Ask before doing something that cannot be undone from here. */
export async function confirm(question) {
  requireTty();
  const rl = createPromisesInterface({ input: stdin, output: stdout });
  const answer = (await rl.question("  " + question + " [y/N] ")).trim().toLowerCase();
  rl.close();
  return answer === "y" || answer === "yes";
}

/** Ask for a word to be typed back, for the steps that deserve more than y/N. */
export async function confirmPhrase(question, phrase) {
  requireTty();
  const rl = createPromisesInterface({ input: stdin, output: stdout });
  const answer = (await rl.question("  " + question + ' Type "' + phrase + '" to go ahead: ')).trim();
  rl.close();
  return answer === phrase;
}

/**
 * Read a secret without echoing it.
 *
 * Suppressing the echo matters because the thing being typed here is the
 * officer passcode, and the usual reason to run these scripts is that
 * somebody is watching you do it.
 */
export function promptSecret(label) {
  requireTty();
  return new Promise((resolve_) => {
    const rl = createInterface({ input: stdin, output: stdout, terminal: true });
    rl._writeToOutput = () => {};
    stdout.write("  " + label);
    rl.question("", (answer) => {
      rl.close();
      stdout.write("\n");
      resolve_(answer);
    });
  });
}

/**
 * Shared argument parsing. `spec` lists the flags a script accepts; a trailing
 * "=" marks one that takes a value, so ["--apply", "--keep="] means --apply is
 * a switch and --keep needs --keep=something.
 *
 * Every shape that is not exactly right is refused rather than ignored. These
 * scripts delete things, and the gap between "--keep=" with an empty shell
 * variable and "--keep=none" is the whole chapter's officer access. A flag
 * that is silently dropped is a flag that did not protect anybody.
 */
export function parseArgs(argv, spec, usage) {
  const valueFlags = new Set(spec.filter((s) => s.endsWith("=")).map((s) => s.slice(0, -1)));
  const boolFlags = new Set(spec.filter((s) => !s.endsWith("=")));

  const positional = [];
  const present = new Set();
  const values = new Map();

  for (const arg of argv) {
    if (!arg.startsWith("--")) {
      positional.push(arg);
      continue;
    }
    const eq = arg.indexOf("=");
    const name = eq === -1 ? arg : arg.slice(0, eq);
    const value = eq === -1 ? null : arg.slice(eq + 1);

    if (present.has(name) || values.has(name)) {
      die("Give " + name + " once, not twice.\n  " + usage);
    }
    if (boolFlags.has(name)) {
      if (value !== null) die(name + " takes no value.\n  " + usage);
      present.add(name);
    } else if (valueFlags.has(name)) {
      if (value === null) die(name + " needs a value, written as " + name + "=...\n  " + usage);
      if (value.trim() === "") die(name + "= was given nothing.\n  " + usage);
      values.set(name, value);
    } else {
      die("Unknown option " + name + ".\n  " + usage);
    }
  }

  return {
    positional,
    has: (flag) => present.has(flag),
    value: (flag) => (values.has(flag) ? values.get(flag) : null),
  };
}
