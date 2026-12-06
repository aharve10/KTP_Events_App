# Password recovery by security questions

> **NOT IMPLEMENTED.** This is the design for when the project can move to the
> Blaze plan. None of it is deployed: the Cloud Functions it describes have
> never been enabled on ktp-project-44937, and the client code lives only on
> the `fix/drop-email-verification` branch. What is actually running today is
> the officer-run script in [officer-password-reset.md](officer-password-reset.md).
> Read this as a plan, not as a description of the app.

Brothers pick two questions, and can use them to reset their own password when
the reset email never arrives. This replaces nothing: the email link is still
there, one tap down inside the recovery panel, because it is the only route
for an account that never set questions up.

## Why there is a server now

This app had no backend by design. It has one now because Firebase gives a
browser exactly two ways to change a password: the account is already signed
in, or the caller holds a one-time code from the reset email. Someone locked
out has neither. Answering questions in the browser proves nothing to Firebase,
and nothing stops a person skipping the questions and calling the SDK
directly. So the check has to run somewhere with admin credentials, and that
is `functions/index.js`.

Firebase's own Cloud Functions were chosen over a free host like Vercel for one
reason: there is no key. A third-party host would need a service account
private key, which is full admin over the whole project, pasted into someone
else's dashboard. On Cloud Functions the runtime holds those credentials
implicitly and there is nothing to leak.

## What it costs

Nothing, in practice. Cloud Functions requires the **Blaze** plan, which wants
a card on file, but the free monthly allowance is two million invocations and
the chapter will use perhaps fifty a year. Set a budget alert anyway.

---

## Deploying it, first time

### 1. Upgrade the project to Blaze

Firebase console, bottom left, **Upgrade**. Pick Blaze. While you are in the
billing screen set a budget alert at $1, so a runaway loop can never surprise
you.

### 2. Install the function's dependencies

```bash
cd C:\KTP_Events_App\functions && npm install
```

### 3. Run the tests

```bash
cd C:\KTP_Events_App\functions && npm test
```

Twenty-one tests covering the hashing, the normalizing, the comparison, and
the lockout arithmetic. They need no emulator and no network, which matters
because the Firestore emulator needs Java and this machine has none. If any
fail, do not deploy: those are the parts that have to be right.

### 4. Deploy the rules, then the functions

Rules first. The functions write to `recovery/`, which the old rules do not
mention and therefore deny.

```bash
npx.cmd --yes firebase-tools deploy --only firestore:rules
```

```bash
npx.cmd --yes firebase-tools deploy --only functions
```

`npx.cmd`, not `npx` — PowerShell's execution policy blocks the `.ps1` shim.
The first functions deploy also switches on a few Google Cloud APIs and asks
you to confirm. That is normal and happens once.

### 5. Push the site

```bash
node scripts/stamp.mjs
```

Then commit and push. Stamping is not optional: without it GitHub Pages' ten
minute cache serves the old JavaScript against the new functions.

### 6. Check it end to end

On the live site, sign in, and the setup prompt should appear. Save two
questions. Sign out, hit **Forgot password?**, and walk it through. Then
deliberately get an answer wrong and confirm the counter goes down.

---

## How it holds up, and where it doesn't

Security questions are knowledge-based authentication, which NIST dropped from
its guidance years ago. The reason applies here with force: in a fraternity,
the person most able to answer "what was your first pet" is another brother.
Everything below exists because the primary secret is weak.

| Control | Where |
|---|---|
| Both answers hashed together under one salt | `functions/answers.js` |
| scrypt, roughly 20 ms per guess | `functions/answers.js` |
| 5 wrong tries, then 24 hours locked | `functions/limits.js` |
| The attempt is charged before the answer is checked | `functions/index.js` |
| 20 tries per IP per hour, across all accounts | `functions/index.js` |
| Replacing existing answers needs a fresh sign-in | `functions/index.js` |
| Officer claim stripped on success | `functions/index.js` |
| Hashes unreadable by any browser | `firestore.rules` |

Two of those came out of review rather than design, and both are worth
knowing about because the obvious implementation gets them wrong.

**The attempt is charged first, inside a transaction.** Read the counter,
hash for 20 ms, write the counter back, and twenty requests fired at once all
read the same number and all get a free guess. The five-a-day budget silently
becomes five-at-a-time forever. Firestore serialises conflicting transactions,
so reserving the attempt before checking the answer is what makes the number
mean anything.

**The IP throttle reads the rightmost `x-forwarded-for` entry, not the
leftmost.** Cloud Run appends the address it actually saw to whatever the
caller sent, so the left of that list is attacker-supplied. Reading it meant
`-H "X-Forwarded-For: <random>"` minted a fresh bucket per request. If a load
balancer is ever put in front of these functions, check this again — a
balancer adds its own entry on the right.

**The officer strip is the important one.** Recovering a password demotes the
account to plain member. The real officer re-enters the passcode on their
Profile and is back inside thirty seconds, but someone who guessed their way
in gets a member's view and nothing more. That is what keeps everyone's
allergy and under-21 data behind the passcode rather than behind a childhood
street name.

**The UI tells people their answers do not have to be true,** and that is not
a throwaway line. It is the single thing that moves this from weak to
adequate. An answer treated as a second password cannot be guessed by someone
who knows you.

### What this does not protect against

- A brother who genuinely knows the answers. Nothing here stops that. The
  audit log is what catches it afterwards.
- Anyone minting a fresh `@syr.edu` account, which is still possible and is a
  separate hole. See the note at the top of `firestore.rules`.
- Automated abuse at scale. Firebase App Check would close that and is not
  switched on.

---

## Running it day to day

**Someone is locked out for 24 hours.** Usually you do not have to do
anything: once the day is up the counter forgives itself, and wrong answers
older than an hour stop counting, so a brother with a bad memory does not
accumulate his way to a lockout over a semester.

To clear it early, open `recovery/{their uid}` in the Firebase console and
set `lockedUntil` to null and `attempts` to the **number** 0. Type a 0, not
the text "0", and do not leave anything non-numeric in that field. Junk there
used to disable the limit outright rather than loosen it; `functions/limits.js`
now treats anything unparseable as zero, and there is a test pinning that.

**Someone forgot their answers too.** They have no self-serve route left.
Reset their password from the console: Authentication, find them, three-dot
menu, Reset password. They can then set new questions from inside the app.

**Changing someone's questions for them is not possible,** and that is
deliberate. Questions can only be set by a session signed in as that account.

**Someone wants to change their own questions.** They have to sign out and
back in first, and the app tells them so. Setting questions for the first
time has no such requirement; replacing existing ones does. The reason is
that a planted answer survives the owner changing their password, so a minute
alone with an unlocked laptop would otherwise buy a permanent back door.

**Reading the audit log.** `recoveryLog` holds one entry per successful
recovery: who, when, and whether an officer claim was dropped. Officers can
read it, nobody can write it. Email would be the usual place to send that
notice, and email is precisely what does not work here, which is why the
notice lives in the database instead.

**Changing the question list.** `RECOVERY_QUESTIONS` in `js/config.js`.
Changing a `prompt` is safe: the wording in force when someone set their
questions is stored next to their hash, and that stored wording is what they
get shown. Changing an `id` is not safe, because it orphans every answer
saved against it.
