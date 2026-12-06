# Making Firebase's auth email actually arrive

**The problem.** Firebase sends password-reset mail from
`noreply@ktp-project-44937.firebaseapp.com`. That domain is shared by every
Firebase project on earth, so its sending reputation is somebody else's
problem and everybody's liability. Syracuse runs Microsoft 365, and
Microsoft's filter holds or drops mail from shared sandbox domains routinely.
That is why brothers never got their verification mail, and it is why reset
mail lands in quarantine today.

**The fix.** Tell Firebase to send as `ktpcuse.com` instead, and prove the
chapter owns that domain with DNS records. Firebase still does the sending.
Nothing in the app changes except one config line at the end.

This is free. No Blaze plan, no mail provider, no Cloud Functions.

---

## What's already true (verified 2026-11-16)

| Thing | State |
|---|---|
| `ktpcuse.com` nameservers | `ns0{1..4}.squarespacedns.com` + NS1 backend — **DNS lives in Squarespace** |
| `ktpcuse.com` A records | Squarespace hosting (`198.49.23.x`, `198.185.159.x`) |
| MX records | **none** — the domain neither sends nor receives mail today |
| SPF (`v=spf1` TXT) | **none** |
| DMARC (`_dmarc` TXT) | **none** |
| Other TXT | one `google-site-verification` |

A clean slate, which is the easy case. There is no existing mail setup to
collide with, and the one-SPF-record-per-domain rule can't bite you.

The prerequisite is access to the Squarespace account that owns the chapter
site. If you can't reach **Settings → Domains → ktpcuse.com → DNS Settings**,
stop here and get that access first. Everything below depends on it.

---

## Step 1 — Ask Firebase for the records

Firebase console → **Authentication → Templates**.

Pick the **Password reset** template, click the pencil, then **customize
domain**. Enter `ktpcuse.com`.

Firebase answers with a table of TXT and CNAME records. Leave that tab open;
you're about to copy it row by row.

> Using the apex `ktpcuse.com` is the right call here. The From address then
> matches the chapter's real website, which is the single strongest trust
> signal available, and there's nothing at the apex to conflict with. A
> subdomain like `mail.ktpcuse.com` would isolate reputation but throws away
> that recognition.

## Step 2 — Put them in Squarespace

Squarespace → **Settings → Domains → ktpcuse.com → DNS Settings → Custom
Records**. Add one row per record Firebase gave you.

Two gotchas:

- For a record on the bare domain, Squarespace wants `@` in the Host field,
  not `ktpcuse.com`.
- Copy the values exactly. A trailing dot or a missing one fails verification
  silently, and you burn a day waiting on it.

## Step 3 — Wait, then apply

Verification takes up to 24 hours, usually far less. The Templates tab shows a
green **Verification complete** when it lands.

Then click **Apply Custom Domain**. This is a separate button and it is easy
to miss. Verified but not applied means nothing changed.

Repeat for each template you care about. **Password reset** is the one that
matters now. **Email address change** is worth doing while you're there.

## Step 4 — Add DMARC yourself

Firebase gives you SPF and DKIM. It does not give you DMARC, and Microsoft
weighs DMARC heavily when deciding whether a brand-new sending domain is
trustworthy.

Add one more custom record in Squarespace:

| Field | Value |
|---|---|
| Host | `_dmarc` |
| Type | `TXT` |
| Data | `v=DMARC1; p=none; rua=mailto:<an address someone reads>;` |

`p=none` is monitor-only. It never blocks or quarantines anything, so it
cannot make delivery worse. It just tells receiving servers you're paying
attention, and sends you aggregate reports. Tighten to `p=quarantine` later
once those reports show clean authentication, if you ever want to.

## Step 5 — Authorized domains

Firebase console → **Authentication → Settings → Authorized domains**.

Add `ktpcuse.com` and `aharve10.github.io`.

This list currently holds only `localhost`, `*.firebaseapp.com` and
`*.web.app`. It doesn't matter today, because the app uses neither OAuth
popups nor action-link continue URLs. It starts mattering the moment action
links live on a custom domain.

## Step 6 — Check the action URL didn't move. Do not skip this.

This is the one step that can leave reset **more** broken than it is now.

The app reads the `oobCode` off its own URL (`js/app.js`, `readActionLink`).
That only works because the console's **Action URL** points at the GitHub
Pages site rather than Firebase's default handler page. Applying a custom
domain also changes where action links point.

After Step 3, go back to **Authentication → Templates → Password reset** and
confirm the Action URL still resolves to
`https://aharve10.github.io/KTP_Events_App/`. If Firebase swapped it to
`ktpcuse.com`, either set it back, or point `ktpcuse.com` at the app and add
it to Authorized domains first. A reset link that 404s is worse than one that
lands in junk.

## Step 7 — One line in the app

Once the custom domain is applied, open `js/config.js` and set:

```js
export const AUTH_SENDER = "noreply@ktpcuse.com";
```

Use whatever address the console actually shows as the From. The reset screen
tells people to search their junk folder for this exact sender, so a stale
value here recreates the original bug in a new costume.

Then, before committing:

```
node scripts/stamp.mjs
```

There is no pre-commit hook installed despite the script's comment. Skip the
stamp and GitHub Pages' ten-minute cache serves the old JS after deploy.

## Step 8 — Test it

Use the live site, not localhost. Hit **Forgot password?** with a real
`@syr.edu` address that has an account, and check inbox, Junk, and
<https://security.microsoft.com/quarantine> in that order.

---

## What to actually expect

`ktpcuse.com` has never sent an email, so it starts with no sending
reputation at all. The first few messages may still land in Junk. That is
normal and it is not a sign the setup failed.

What changed is that the sender and the links now belong to a domain Syracuse
people recognize, authenticated properly, instead of a shared Google sandbox
with a poisoned reputation. Reputation builds from there as brothers mark the
mail "not junk" — worth asking them to do explicitly in the chapter GroupMe
the first time it goes out.

## If it's still bad after a couple of weeks

The next lever is leaving Firebase's mail sender entirely:

1. Upgrade to Firebase Authentication **with Identity Platform** (free tier
   covers 50k monthly active users; the chapter is nowhere near that).
2. Configure **custom SMTP** in the Templates tab, pointed at a real email
   service — Resend, Postmark, and Mailgun all have free tiers that cover a
   chapter's volume.

The real win there isn't deliverability alone, it's visibility: you get
bounce, delivery and spam-complaint logs, so "did it send?" stops being a
guess. It is more moving parts, so it isn't worth doing until the cheap fix
has had a fair shot.

---

## Sources

- [Use a custom domain for Authentication emails](https://firebase.google.com/docs/auth/email-custom-domain)
- [Customize sender details for Firebase Auth emails](https://support.google.com/firebase/answer/7000714)
