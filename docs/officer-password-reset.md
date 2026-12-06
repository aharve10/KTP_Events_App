# Resetting a brother's password

Someone is locked out. You need about two minutes and a laptop with this repo
on it.

```bash
npm run reset-password -- brother@syr.edu
```

It prints a temporary password. Hand it over in person or in a DM, and tell
them to change it under Profile once they are in.

That is the whole runbook. The rest of this page is why it works that way and
what it would take to stop needing it.

---

## Why a person has to do this

Firebase lets a browser change a password in exactly two situations: the
account is already signed in, or the caller holds a one-time code from the
reset email. Someone locked out has neither, so the reset has to run somewhere
holding admin credentials.

The emailed code is the normal answer, and it does not work here. Firebase
sends from `noreply@ktp-project-44937.firebaseapp.com`, a domain shared by
every Firebase project on earth, and Syracuse's Microsoft filter quarantines or
drops it. That is the same failure that killed email verification in November.
`docs/email-deliverability.md` has the detail.

The Firebase console is not a way around it. The only password option on a user
row is **Reset password**, which sends that same undeliverable email. There is
no field anywhere in the console that sets a password directly. Checked
2026-12-06: the row menu offers Reset password, Disable account, Delete
account, and nothing else.

So: admin credentials. The proper home for them is Cloud Functions, which is
what `docs/password-recovery.md` describes and what the
`fix/drop-email-verification` branch implements — brothers answer two security
questions and reset themselves, no officer involved. Cloud Functions requires
the **Blaze** plan. Blaze is free at our volume but wants a card on file, and
there is no card.

This script is the no-cost stand-in. Same Admin SDK call, run from an officer's
laptop instead of from Google's servers. The cost of not paying is that it is
officer-mediated rather than self-serve.

---

## One-time setup

Once per laptop that will run resets.

### 1. Install the dependencies

```bash
cd C:\KTP_Events_App && npm install
```

### 2. Get a service account key

Firebase console, gear icon, **Project settings**, **Service accounts**,
**Generate new private key**. It downloads under a name like
`ktp-project-44937-firebase-adminsdk-a1b2c-3456789abc.json`. Save it as:

```
C:\Users\<you>\.ktp\service-account.json
```

Create the `.ktp` folder if it is not there.

**Outside the repo on purpose.** This repo *is* the website: every file in it
is served by GitHub Pages at a guessable URL. A key that lives in the checkout
is one absent-minded `git add .` from being published. `.gitignore` covers the
names the console hands out, and the script refuses to run if the key sits
somewhere git would commit it, but neither of those helps if the file gets
renamed. Keeping it out of the folder removes the whole class of mistake.

> **That file is full admin over the entire Firebase project.** Anyone holding
> it can read every brother's data, change any password, and delete the
> database. Do not commit it, do not put it in a group chat, do not paste it
> into a hosting dashboard or an AI tool. If it ever leaks, revoke the key from
> the same console screen immediately and generate a new one.

To keep it somewhere else, point at it:

```bash
set KTP_SERVICE_ACCOUNT=D:\keys\ktp.json
```

---

The same key backs `npm run rotate-officers`, which clears out last semester's
officers. That is a different job with its own ordering trap, written up in
[officer-rotation.md](officer-rotation.md).

---

## Running a reset

```bash
npm run reset-password -- brother@syr.edu
```

The script prints the account it found, with the name, UID, creation date and
last sign-in, then waits for a `y` before it changes anything. Read that block
before confirming. It is the only thing standing between a typo and resetting
the wrong brother.

On success it also revokes every existing session on the account. If somebody
else was signed in as them, that puts them out. The real owner signs back in
with the temporary password.

Every reset appends a line to `reset-log.txt`, next to the key and outside the
repo: timestamp, which Windows account ran it, and who was reset. The key is
full admin over every account in the project, so resets should leave a trace
that is not just somebody's memory. The password itself is never written down.

**Hand the password over directly.** In person is best, a DM is fine, the
chapter GroupMe is not. It works until they change it, and the script does not
force a change, so tell them to do it.

### When it refuses

| What you see | What it means |
|---|---|
| `is not a chapter address` | Typo, or they used a personal email. Accounts only exist on `@syr.edu` and `@g.syr.edu`. |
| `No account on <email>` | Nobody ever signed up with that address. They should create an account instead. |
| `No service account key at ...` | Setup step 2 has not been done on this laptop. |

---

## What the app tells brothers

The **Forgot password?** link on the sign-in screen opens a panel that sends
them to an officer first, with the email as a second option further down. It
used to lead with the email, which is what had people refreshing an inbox for a
link that was never going to arrive.

Set `RECOVERY_CONTACT` in `js/config.js` so that panel names someone specific.
Left empty it says "an officer in the chapter GroupMe", which works but makes
people hunt. Think before putting a personal email on a public page — a GroupMe
handle or a position is usually the better answer.

---

## Getting rid of this

Two routes, either of which makes the script unnecessary. Both are better than
the status quo. Neither is urgent.

**Fix the email, free.** Tell Firebase to send as `ktpcuse.com` and prove the
chapter owns it with DNS records. No Blaze, no mail provider, no Cloud
Functions. This fixes verification mail too. It needs access to the Squarespace
account that owns the chapter site, and it is written up step by step in
`docs/email-deliverability.md`. This is the one to do first.

**Turn on Blaze, then ship security questions.** The code is written and
tested, sitting on `fix/drop-email-verification`. Follow the deploy steps in
`docs/password-recovery.md`. Brothers then reset themselves and no officer is
in the loop at all. Set a $1 budget alert; real cost at our volume is zero.

When either lands, delete this file, `scripts/reset-password.mjs`, the
`RECOVERY_CONTACT` constant, and the officer-first copy in `index.html`.
