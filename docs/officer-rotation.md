# Rotating officers for a new semester

Two things have to happen, in this order. Doing only the first is the common
mistake and it buys you almost nothing.

1. Change the passcode, in the Firebase console.
2. Clear last semester's claims, with `npm run rotate-officers`.

---

## Why changing the passcode is not enough

`isOfficer()` in `firestore.rules` checks exactly one thing: whether
`officerClaims/{uid}` exists. The passcode gates **creating** that document,
not keeping it. The rules say `allow update: if false`, and the only account
allowed to delete a claim is its owner, stepping down voluntarily.

So a brother who entered the old passcode once holds officer forever. Changing
the passcode does not touch him. He graduates, and he still has it.

That matters more than it sounds, because officer powers include reading every
member's `userSpecs`: allergies and under-21 flags. Since the `email_verified`
check came out of the rules, the passcode is the only real barrier to that
data, and a stale claim walks straight around the passcode.

---

## Step 1: change the passcode

Pick something long and random. The rules file argues this at length in the
comment above `isMember()`, and it is worth reading once: the stored hash is an
unsalted SHA-256, nothing rate-limits guesses, and anyone on the internet can
mint an `@syr.edu` account.

Avoid anything shaped like a convention. A passcode built from the chapter
name and the semester is derivable by every brother who has ever been an
officer, which makes rotating it theatre.

Generate a passcode and its hash:

```bash
node -e "const{createHash,randomInt}=require('node:crypto');const A='abcdefghjkmnpqrstuvwxyz23456789';const g=()=>Array.from({length:4},()=>A[randomInt(A.length)]).join('');const p=[g(),g(),g()].join('-');console.log(p);console.log(createHash('sha256').update(p,'utf8').digest('hex'))"
```

It prints the passcode, then the hash. The hash is SHA-256 of the trimmed
passcode as lowercase hex, which is exactly what `sha256Hex()` in `js/util.js`
produces in the browser. If you ever change one, change the other.

**Check your work before you replace anything.** Type the passcode that is in
use right now and confirm the script agrees it is the stored one:

```bash
npm run rotate-officers -- --check
```

It asks for a passcode without echoing it, hashes what you typed, and says
match or no match. It writes nothing and it never shows you the stored hash,
because that hex string is itself officer access.

If a passcode you know is current comes back **no match**, stop. Something
about the hashing has drifted, and writing a new value on top of that would
lock every officer out with no way back in except by editing the field again.

Then: Firebase console, Firestore, `config/officer`, replace `codeHash` with
the new hash.

Run `--check` once more afterwards, this time typing the **new** passcode. A
match means the paste landed correctly. This is worth the ten seconds: a hash
with a stray character or a missing last digit locks out the whole chapter, and
you would not find out until somebody tried to post an event.

> **The hash is the credential, not just a checksum of it.** The create rule in
> `firestore.rules` compares the hash the browser sends, so anyone holding that
> hex string can write an `officerClaims` doc and become an officer without
> ever learning the passcode. Treat it exactly like the passcode: keep it off
> screen shares, out of group chats, out of commit messages, and out of this
> repo. Clear your terminal after generating it. Nothing in this runbook asks
> you to read the stored hash back, and nothing should.

## Step 2: clear the old claims

See who holds officer today:

```bash
npm run rotate-officers
```

### Who stays

Chairs turn over every semester. Directors and e-board are yearly, so they
carry through the spring and get rotated after commencement.

| Title | Rotates |
|---|---|
| Anything ending in **Chair** | every semester, so clear them |
| **Director of** anything | yearly, so keep until the end of the year |
| President, Vice President, Secretary, Historian | yearly, so keep until the end of the year |

Go by the person, not by the `TITLE` column. Members pick that from a dropdown
themselves and it drifts: somebody who claimed officer before their position
was added to `OFFICER_TITLES` shows as **Other**, which tells you nothing about
whether they rotate. Ask if you are not sure.

Expect your own name in the clear list if you are a chair. That is working as
intended, and you get back in by entering the new passcode under Profile. Do it
right after you run the rotation rather than later, while the passcode is still
in front of you.

Dry run, showing who would be cleared if these three stay:

```powershell
npm run rotate-officers -- "--keep=alice@syr.edu,bob@syr.edu,carol@syr.edu"
```

**Quote the `--keep` argument.** PowerShell splits an unquoted comma list into
separate words, and a dropped address is an officer cleared by accident. The
script refuses stray arguments rather than ignoring them, so you will be told
if this happens, but quoting avoids it.

Read that table. Emails come from Firebase Auth, not from the member's own
profile document, because the rules let an account edit its own `users` doc
while it holds officer. A departing officer could otherwise put a kept
officer's address in their profile and survive the rotation.

The `STATE` column flags drift worth knowing about. `claim, not flagged` is the
one to look at: someone holding officer powers without showing as an officer
anywhere in the app.

If an address you passed to `--keep` matches nobody, the dry run warns and
`--apply` refuses outright, rather than quietly clearing a person you meant to
keep. Fix the spelling and run it again.

When the table is right:

```powershell
npm run rotate-officers -- "--keep=alice@syr.edu,bob@syr.edu,carol@syr.edu" --apply
```

Before it writes anything it asks you to type the **new** passcode, hashes what
you typed, and compares that to what is stored. That is the check that step 1
actually happened. It never prints the stored hash, because the hash is the
credential. If what you type does not match, nothing changes.

Clearing claims while the old passcode still works would let the people you
just cleared re-enter it immediately, which is the whole reason the order
matters.

To clear everyone and have all officers re-enter the new passcode, say so
explicitly:

```powershell
npm run rotate-officers -- --keep=none --apply
```

`--keep` is required for `--apply`, so a forgotten flag can never be read as
"clear the whole chapter", and an empty one is rejected rather than treated as
`none`. Clearing everyone always asks you to type the word `clear`, even with
`--yes`, because no kept officer is left to notice a mistake.

---

## Afterwards

The people you kept are untouched and stay officers without doing anything.
Anyone cleared re-enters the new passcode under Profile to come back.

Every cleared account is logged to `officer-log.txt`, next to the key and
outside the repo: timestamp, which Windows account ran it, the email and the
UID.

Setup for the key itself is shared with the reset script and written up in
[officer-password-reset.md](officer-password-reset.md).
