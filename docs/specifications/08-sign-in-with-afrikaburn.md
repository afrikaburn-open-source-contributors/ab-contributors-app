# Sign in with AfrikaBurn (TMI Identity)

| Field                  | Value                                                                                                                                                                                                                                                                                                                                         |
| ---------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| **Category**           | Security                                                                                                                                                                                                                                                                                                                                      |
| **Doc status**         | `in review`: a proposal open for objections. It MUST NOT move to `approved` until every item under [Before approval](#before-approval) is closed                                                                                                                                                                                              |
| **Normative language** | RFC 2119 / RFC 8174 applies                                                                                                                                                                                                                                                                                                                   |
| **Requirement IDs**    | `SEC-024` (sign in with an existing AfrikaBurn identity). Touches `SEC-013` (POPIA), `SEC-014` (encryption), `SEC-015` (MFA), `SEC-016` (audit logs). Prepares for `SEC-025`, which a later Spec covers                                                                                                                                       |
| **Owner / Updated**    | Repo maintainers, 2026-12-14 (revised after a security review of the plan, and again after PR review)                                                                                                                                                                                                                                         |
| **Depends on**         | [Decision 019](../requirements/decisions-record/decision-019-accepted-unified-login-with-afrikaburn-identity.md) (`accepted`); [Decision 002](../requirements/decisions-record/decision-002-proposed-architecture-integration-strategy-open-pending-org-feedback.md) (`proposed`, waiting on AfrikaBurn IT); a client issued by AfrikaBurn IT |

## Purpose

AfrikaBurn runs its own sign-in service, **TMI Identity**, at
`login.afrikaburn.net`. Apps can connect to it as standard OpenID Connect
(OIDC) clients ([research notes](../technical-spec/22-afrikaburn-tmi-identity-research.md)).
[Decision 019](../requirements/decisions-record/decision-019-accepted-unified-login-with-afrikaburn-identity.md)
agreed one login across the working group's apps, using the AfrikaBurn
identity participants already have, so nobody has to make new credentials
for us (`SEC-024`). This Spec delivers that for the Contributors App: it adds
**"Continue with AfrikaBurn"** to all three surfaces as the main way to sign
in.

Better Auth stays our session layer. AfrikaBurn becomes a sign-in provider,
in the same way Google is one today. Email/password, Google and passkeys stay
available, because some people (suppliers, for example) will not have an
AfrikaBurn account. Nothing existing is removed, and no existing account is
migrated.

The same decision has the Contributors App offer its members' identity to
the container and gas apps (`SEC-025`). Those apps decide their own other
sign-in methods. That is a separate Spec. This one only has to leave the
account it creates fit to be trusted by those apps later.

**Why add it rather than replace Better Auth:**

- Existing accounts keep working with no migration and no lockouts.
- TMI Identity has no password reset today. Our own email and password route
  stays available as a recovery path, wherever an email provider is
  configured (password reset sends an email).
- Sessions, 2FA, passkeys, the deletion grace period and the sanitized
  tombstone all keep their current behaviour.

Whether AfrikaBurn should later become the _only_ way in is a separate
decision. This Spec does not make it.

### The one rule behind most of this Spec

**We do not take AfrikaBurn's word that an email address belongs to the
person signing in.** An account that comes from AfrikaBurn starts with an
**unconfirmed** email, and only our own verification email can confirm it.
Two things in this app trust a confirmed email: the `GOD_EMAILS` System
manager grant and the automatic claim of supplier listings. Better Auth also
uses a confirmed email to join accounts automatically. Trusting the email
AfrikaBurn sends could therefore hand someone else's account, admin rights
or a supplier listing to whoever controls the matching AfrikaBurn account.
This rule can be relaxed only by amending this Spec, after IT has answered
question 3.

## Behaviour (WHAT ships)

### The button

- When the provider is configured (see [Configuration](#configuration)), the
  sign-in and sign-up forms in `web`, `org` and `suppliers` MUST show a
  **Continue with AfrikaBurn** button. It SHOULD be the first and most
  prominent option, above Google and the email form, because it is the
  route Decision 019 expects most participants to use.
- When it is not configured (for example on preview deployments, in local
  development without a test provider, or in production before IT issues a
  client), the button MUST NOT render. The rest of sign-in MUST keep working.
- The button MUST send the person to AfrikaBurn's sign-in page and bring them
  back to the app they started from. They MUST NOT be asked for their
  AfrikaBurn password inside our app.
- **AfrikaBurn MUST ask for the password every time** someone uses the
  button. A person who is still signed in at AfrikaBurn MUST NOT be let
  straight in. Otherwise, on a shared phone or laptop at the event, the next
  person to tap the button would become the previous person, with a session
  fresh enough to add a passkey, remove the owner's password or request
  deletion. Signing in once still covers all three of our apps, through our
  own shared session.
- An invite link MUST survive the round trip in the same way it does for
  Google: the invite value stays with us and is never sent to AfrikaBurn.

### First sign-in: new person

- A person with no existing account who signs in with AfrikaBurn MUST get a
  new account, the same way a first Google sign-in does.
- The new account's email MUST start **unconfirmed**, whatever AfrikaBurn
  says about it, and the person MUST be sent our own verification email.
  Until they confirm it, the account works, but it gets no `GOD_EMAILS`
  grant and claims no supplier listing.
- The new account MUST take only the minimum profile fields: the identifier,
  email and display name (`SEC-013`). Anything further needs an amendment to
  this Spec.

### First sign-in: person who already has an account

- The app MUST NOT join an AfrikaBurn sign-in to an existing account because
  the email addresses match, ever. Because AfrikaBurn emails start
  unconfirmed, every such case is refused.
- The person MUST land on our own page with a plain message, not on the
  library's default error page. The wording depends on the case:
  - Existing account with a confirmed email: _"You already have an account
    with this email. Sign in the way you usually do, then connect AfrikaBurn
    from Account → Sign-in methods."_
  - Existing account with an unconfirmed email: _"There is an unconfirmed
    account with this email. Check your inbox for our confirmation email, or
    reset your password."_
  - Other failures (expired attempt, AfrikaBurn already connected to a
    different account, missing name): one plain message each.
  - No account is created or changed in any of these cases.
- A signed-in person MUST be able to connect AfrikaBurn from **Account →
  Sign-in methods**, with three conditions:
  - Connecting MUST require that they signed in to our app recently (a fresh
    session), so a stolen or borrowed session cannot quietly add a lasting
    way in. "Recently" means within the last **24 hours**, Better Auth's
    default `freshAge`. The app does not set `freshAge` today, so the same
    window already applies to disconnecting (`/unlink-account`). A shorter
    window for connecting alone would need its own check on the session's
    age in the `/oauth2/link` hook.
  - AfrikaBurn MUST ask for the password, as for the button.
  - The AfrikaBurn email MUST match the account's email. The page MUST say
    so: if your emails differ, you cannot connect, and signing in with
    AfrikaBurn would create a separate account.
- Connecting MUST be recorded as a security event (`recordSecurityEvent`,
  `SEC-016`) and MUST show up in the account's security activity.
- A person MUST be able to **disconnect** AfrikaBurn from the same page,
  with a fresh session and under the existing last-method rule
  (`canUnlinkSignInMethod`). Disconnecting MUST sign the account out
  everywhere else and MUST be recorded as a security event. AfrikaBurn
  connecting MUST NOT ship without disconnecting: a wrong or hijacked
  connection has to be removable by the owner.
- **Pre-claimed accounts.** Someone could create an AfrikaBurn-linked
  account with another person's email before that person ever joins us. The
  real owner then receives our "confirm your email" message (we send it on
  sign-up, and anyone can ask for it to be sent again) or resets the
  password. Either way, they prove the email is theirs while the account is
  still connected to someone else's AfrikaBurn login. Confirming the email
  on its own would hand that person a confirmed account, and with it the
  `GOD_EMAILS` grant or a supplier claim, at their next AfrikaBurn sign-in.
  So, while the account's email is still **unconfirmed**:
  - Proving the email (clicking our verification link, or completing a
    password reset) **outside a signed-in session of that same account**
    MUST count as the owner taking the account back. Before the email is
    marked confirmed, every way in that the other person could have added
    MUST be removed: every AfrikaBurn connection, every passkey,
    two-factor sign-in (they could turn it on to lock the owner out of
    password sign-in), and any AfrikaBurn connection still waiting to
    finish. Every session on the account MUST end. On the verification-link
    path the password MUST be removed too whenever the account was in use
    before confirmation (any of the above was attached, or anyone was
    signed in), because whoever set that password is the person we cannot
    vouch for. A password reset needs no such step: it has just replaced
    the password with the owner's. A password-only account that nobody is
    signed in to keeps its password, because that is what every ordinary
    email sign-up looks like when its link is opened (sign-up signs nobody
    in while confirmation is required). The owner MUST be told by email,
    and the removal MUST be recorded as a security event (`SEC-016`). If
    any of this fails, the email MUST NOT be confirmed. This removal
    overrides the last-method rule: the verification link signs the owner
    in, and password reset stays open to them.
  - Proving it from inside a signed-in session of that same account (the
    usual case: someone signs up with AfrikaBurn and clicks the link in the
    same browser) keeps the connection. Only the person signed in to that
    account could have done that.
  - Once the email is confirmed, a later password reset leaves AfrikaBurn
    connected. The owner confirmed the email while it was connected, and
    the reset already signs the account out everywhere.
  - A person who signed up with AfrikaBurn and confirms on another device
    (for example, the email opens on their phone) is treated as taking the
    account back: AfrikaBurn is disconnected, and the link signs them in on
    that device. They can connect AfrikaBurn again from **Account → Sign-in
    methods**. See [Open design questions](#open-design-questions).

### Later sign-ins

- A connected person MUST be able to sign in with AfrikaBurn from any of the
  three apps and land in the same account. Cross-subdomain SSO behaves
  exactly as it does today.
- The account is found by AfrikaBurn's subject identifier (`sub`) only.
  The app MUST NOT fall back to email. If AfrikaBurn ever sends a different
  `sub` for the same person, they land on the "already have an account" path
  and are never rejoined automatically.
- A sign-in through AfrikaBurn MUST cancel a pending account deletion, as any
  sign-in does (the existing session-create hook). Two limits follow:
  - AfrikaBurn sign-in MUST NOT be used as the re-authentication step inside
    the deletion flow, because it would cancel the deletion being requested.
  - The later `SEC-025` Spec MUST make sure that a sign-in to the container
    or gas app does not cancel a deletion without the person knowing.
- After a deletion completes, the Better Auth identity, the AfrikaBurn
  connection and all sessions are gone. Signing in with AfrikaBurn again
  creates a **new, empty account**. Nothing from the deleted account
  (memberships, roles, profile) MUST come back.
- The local email MUST change only through our own email-change flow, never
  because AfrikaBurn sends a different email.
- Sign-in method labels MUST read **AfrikaBurn**
  (`SIGN_IN_METHOD_LABELS` in `packages/auth/src/account.ts`).

### Second factor (`SEC-015`)

AfrikaBurn sign-in does not pass through our TOTP check: the library only
asks for the code on password sign-ins. Our 15-character password rule does
not apply to AfrikaBurn passwords either.

- An account with two-factor sign-in turned on MUST NOT be able to sign in
  with AfrikaBurn, and MUST NOT be able to connect it. The person sees:
  _"Your account uses two-factor sign-in. Sign in with your password and
  code."_
- This rule stays until IT tells us what MFA it enforces (question 6). It is
  then reviewed and recorded in an amendment to this Spec.

### Signing out

- Signing out MUST end the session in our app, as it does today.
- Because AfrikaBurn asks for the password every time (see
  [The button](#the-button)), a session left open at AfrikaBurn cannot be
  used to get back in here.
- Ending the AfrikaBurn session as well (OIDC RP-initiated logout) MAY be
  added if IT supports it without an ID token (question 5). We do not store
  ID tokens (see [Technical approach](#technical-approach-for-engineer-review)).

### Revocation

- Revoking sessions in our app (one, others or all) works as today. It does
  not sign the person out of AfrikaBurn.
- If AfrikaBurn disables a person, we are not told. Our sessions renew
  themselves while they are in use (7 days, extended daily), so **a person
  who keeps using the app keeps access** until they are removed here or stop
  for 7 days. Back-channel logout is out of scope. Whether to cap the total
  age of a session is an [open design question](#open-design-questions).

## Technical approach (for engineer review)

All of these were checked against the pinned Better Auth 1.6.25 source.
Engineers MUST re-check them if the pin moves.

**Provider configuration** (generic OAuth plugin, `providerId:
"afrikaburn"`):

- `issuer` set to `AFRIKABURN_OIDC_ISSUER`, and `discoveryUrl` derived from
  it. Endpoints are never hard-coded.
- `requireIssuerValidation: true` (needs IT to confirm the `iss` response
  parameter: question 10).
- `pkce: true`. The library's default is off.
- `prompt: "login"`, so AfrikaBurn asks for the password every time.
- `authorizationUrlParams: { max_age: "0" }`. OIDC only requires the ID
  token to carry `auth_time` when `max_age` is sent, so this is what makes
  the `auth_time` check below possible. The library passes these
  parameters on both the sign-in and the link routes.
- Scopes `openid email profile` only.
- No `redirectURI` override: setting one breaks linking. The callback path
  is `/api/auth/oauth2/callback/afrikaburn` on each app.
- `mapProfileToUser` MUST return `id: profile.sub`, `emailVerified: false`,
  and the email and name. This single mapping delivers the rule above:
  - it blocks implicit linking, because Better Auth only links when the
    provider's email is verified;
  - it stops the provider from marking a local email verified on a later
    sign-in;
  - it gives new users an unconfirmed email;
  - it stops an `id` claim from overriding `sub`.
- `overrideUserInfo` stays off.
- `allowDifferentEmails` stays off.
- Do not add `afrikaburn` to `accountLinking.trustedProviders`.
- Do not use the global `disableImplicitLinking`: it would also change
  Google.

**Verify the ID token ourselves.** The library only decodes the ID token. A
custom `getUserInfo` MUST check:

- its signature, against AfrikaBurn's published keys (JWKS);
- `iss` (exactly the configured issuer), `aud` (our client ID) and `exp`;
- `auth_time`: it MUST be no older than a few minutes (proposed: 5).

The check MUST fail closed. If the token response has no ID token, or the
ID token has no `auth_time`, the sign-in or link MUST be refused, never
let through.

The `auth_time` check is what really enforces "password every time".
`prompt=login` alone can be skipped through Better Auth's generic
`/sign-in/social` route.

**Close the side doors.** Better Auth registers the provider in two places,
so a `hooks.before` MUST refuse `/sign-in/social` and `/link-social` when the
provider is `afrikaburn`. Sign-in and linking then each have exactly one
route.

**Fresh session for linking.** A `hooks.before` on `/oauth2/link` MUST
require a fresh session. Disconnecting already uses one (`/unlink-account`).

**Second factor.** `databaseHooks.session.create.before` MUST throw an
`APIError` with its own code, `two_factor_account`, when all of these hold:

- `ctx.path === "/oauth2/callback/:providerId"` (Better Auth reports the
  route template, not the actual URL),
- `ctx.params.providerId === "afrikaburn"`,
- the user has `twoFactorEnabled`.

Returning `false` is not enough. The callback would then redirect with
`unable_to_create_session`, the same code a database failure produces, so
the person could not be told why. The library creates the session outside
its own error handling, so a thrown `APIError` reaches the callback, which
forwards `e.body.code` to our error page. Linking is refused for the same
users, with the same code, in the `/oauth2/link` hook.

**Error page.** Every AfrikaBurn sign-in and link MUST pass an
`errorCallbackURL` pointing to an app route. That route maps each error to
the messages above: `account_not_linked`, `email_doesn't_match`,
`account_already_linked_to_different_user`, `state_mismatch`,
`name_is_missing` and `two_factor_account`. Any other code, including
`unable_to_create_session` and `unable_to_create_user`, MUST show a plain
fallback message ("We couldn't sign you in with AfrikaBurn. Try again, or
sign in another way.") rather than the raw code.

**Taking the account back.** Two hooks deliver the
[pre-claimed accounts](#first-sign-in-person-who-already-has-an-account)
rule. Both run only while the user's `emailVerified` is `false`, and both
treat the request as coming "from inside the account" only when it carries a
valid session whose user is that same user. A request with no session, or
with another user's session, counts as outside.

- `emailVerification.beforeEmailVerification` (verification link). The
  library calls it before it sets `emailVerified` and before
  `autoSignInAfterVerification` signs the clicker in. From outside, it MUST
  delete the user's `afrikaburn` rows in `account`, their passkeys and their
  `twoFactor` row (setting `twoFactorEnabled` to `false`), delete all of the
  user's sessions, record the security event and send the notice. If any
  step fails it MUST throw, so the email stays unconfirmed. The auto sign-in
  that follows then gives the owner the only session on the account.
- `emailAndPassword.onPasswordReset` (password reset). From outside, it MUST
  remove the same things, record the event and send the notice.
  `revokeSessionsOnPasswordReset: true` already ends every session
  straight after it. A reset does not set `emailVerified` in 1.6.25, so the
  email stays unconfirmed until our verification link is used.

**Security events.** The connection is created inside Better Auth's callback,
so no app server action runs. Record it from
`databaseHooks.account.create.after`, checking the provider and path.

**Tokens at rest (`SEC-014`).** We need no AfrikaBurn token after sign-in.
`databaseHooks.account.create.before` and `update.before` MUST drop the
access, refresh and ID tokens for `afrikaburn`, so none is ever stored. (The
library's `encryptOAuthTokens` would not cover ID tokens.)

**Client type.** One **confidential** client shared by the three apps (all
of them run server-side), with three exact redirect URIs.

**Wiring.** Configure it only when the environment provides all three
values, mirroring `isGoogleConfigured`. Boot without them MUST still work.

**No direct access.** The app MUST NOT connect to AfrikaBurn's directory,
database or admin console. Only the published OIDC interface is used.

### Configuration

New environment variables, set in all three Vercel projects, never committed,
with the secret delivered privately by IT:

| Variable                        | Notes                                                    |
| ------------------------------- | -------------------------------------------------------- |
| `AFRIKABURN_OIDC_ISSUER`        | The issuer URL IT provides; discovery is derived from it |
| `AFRIKABURN_OIDC_CLIENT_ID`     | Issued by IT                                             |
| `AFRIKABURN_OIDC_CLIENT_SECRET` | Issued by IT, delivered out of band                      |

The button MUST NOT be configured in a deployment that has no email provider.
Accounts that come from AfrikaBurn need our verification email to be
confirmed, and the recovery route needs password reset.

The console's System panel SHOULD show whether AfrikaBurn sign-in is
configured, as a yes/no only. It MUST never show the secret.

## Surfaces

| App                       | Audience            | Notable routes                                                                                                  |
| ------------------------- | ------------------- | --------------------------------------------------------------------------------------------------------------- |
| `web`, `org`, `suppliers` | Everyone signing in | Sign-in / sign-up forms (`components/auth/auth-form.tsx`): the new button                                       |
| `web`, `org`, `suppliers` | Everyone signing in | A new sign-in error route: the messages under [First sign-in](#first-sign-in-person-who-already-has-an-account) |
| `web`, `org`, `suppliers` | Signed-in people    | Account → Sign-in methods (`account-sign-in-methods.tsx`): connect and disconnect AfrikaBurn                    |
| `web`, `org`, `suppliers` | —                   | `/api/auth/[...all]`: the provider callback (no new route file)                                                 |
| `org`                     | System managers     | System panel: "AfrikaBurn sign-in configured: yes/no"                                                           |

## Database

The link lives in Better Auth's existing `account` table (`providerId =
"afrikaburn"`, `accountId` = the issuer's `sub`).

One additive migration: a **unique index on `account (provider_id,
account_id)`**, so that one AfrikaBurn identity can never be attached twice.
Generate it with `db:generate`, never by hand, and commit the snapshot.
Before merging, engineers MUST check that existing rows (for example Google)
do not already break the index.

If IT provides a stable AfrikaBurn participant identifier that is distinct
from `sub`, storing it on `users` needs another additive migration. That
comes as an amendment to this Spec once IT has answered.

## Testing

- We MUST NEVER test against `login.afrikaburn.net`. It is live, it serves
  real people, and our own rule forbids testing against any live deployment.
- `pnpm e2e:local` MUST run a **local** OIDC provider (a Keycloak container
  with a throwaway realm and synthetic users) and cover, at minimum:
  - a new person signs up with AfrikaBurn, gets an unconfirmed email and a
    verification email, and gets no `GOD_EMAILS` grant before confirming,
    even when their email is on the list;
  - an existing confirmed account whose email AfrikaBurn marks
    `email_verified: true` is **not** joined, and the person sees the right
    message;
  - an unconfirmed account that connects AfrikaBurn does not become
    confirmed on a later AfrikaBurn sign-in;
  - **taking the account back by the verification link:** person A signs up
    with AfrikaBurn using person B's email (an email on the `GOD_EMAILS`
    list), then adds a passkey and turns on two-factor sign-in. B clicks
    the verification link in a browser with no session. The AfrikaBurn
    connection, the passkey and two-factor are removed, A's sessions end,
    B is signed in
    and emailed, and the event shows in the security activity. A's next
    AfrikaBurn sign-in does not reach B's account, and A gets no `god`
    grant;
  - **taking the account back by password reset:** the same set-up, with B
    resetting the password instead. The same things are removed, every
    session ends and B is emailed;
  - **a pre-claimed password account, taken back by the link:** A signs up
    with B's email and A's own password, then connects AfrikaBurn. B opens
    the verification link in a browser with no session. The connection,
    A's sessions and A's password are removed, and A's password no longer
    signs in;
  - **an ordinary email sign-up confirmed on another device:** nobody is
    signed in, nothing else is attached, and the password still works
    after the link is opened;
  - **confirming from inside the account:** a person signs up with
    AfrikaBurn and clicks the verification link in the same browser. The
    email is confirmed and AfrikaBurn stays connected;
  - if removing the connection fails during verification, the email stays
    unconfirmed;
  - a signed-in person with a fresh session connects AfrikaBurn, then signs
    in with it; with a stale session, connecting is refused;
  - disconnecting signs the account out elsewhere;
  - an account with TOTP turned on cannot sign in with AfrikaBurn or connect
    it, and sees the two-factor message (not the fallback);
  - an unknown error code shows the fallback message;
  - `/sign-in/social` and `/link-social` with `afrikaburn` are refused;
  - an ID token with the wrong issuer, wrong audience, a bad signature, an
    old `auth_time` or no `auth_time` is refused, and so is a token response
    with no ID token;
  - the authorization request carries `max_age=0`, on sign-in and on link;
  - no AfrikaBurn token is stored in `account`;
  - after a deletion completes, an AfrikaBurn sign-in creates a new, empty
    account with a different id and no old memberships or roles;
  - the button is hidden when the provider, or an email provider, is not
    configured.
- Unit tests cover the configuration guard, the profile mapping, the hook
  conditions (including "inside" versus "outside" the account for both
  take-back hooks), the error mapping with its fallback, the ID-token
  checks and the method label.
- Gate: `pnpm turbo run lint typecheck test build`, plus `pnpm e2e:local`.
  This change touches auth, so both are required.

## Out of scope

- Letting Contributors App members sign in to the container and gas apps
  (`SEC-025`). A separate Spec covers it, under the security conditions in
  Decision 019
- Replacing Better Auth, or making AfrikaBurn the only way in
- Migrating or bulk-linking existing accounts
- Mapping AfrikaBurn roles or groups to our org roles or permissions
- Back-channel logout, and reacting to accounts disabled at AfrikaBurn
- Closing the same TOTP gap for Google sign-in (an existing gap; see
  [Open design questions](#open-design-questions))
- An SDK or "Login with AfrikaBurn" for external apps
  ([Decision 005](../requirements/decisions-record/decision-005-proposed-backend-first-platform-api-mcp-sdk-no-community-plugins.md))
- Any direct connection to AfrikaBurn's directory, database or admin tools

## Before approval

This Spec cannot move to `approved` until all of these are done:

1. ~~**A Requirement exists.**~~ Done: `SEC-024`, from
   [Decision 019](../requirements/decisions-record/decision-019-accepted-unified-login-with-afrikaburn-identity.md).
2. **Decision 002 is updated** with AfrikaBurn IT's agreement to integrate.
3. **IT has answered** the questions below, and the answers are recorded in a
   decision record (who decided, and how it reached us).
4. **The open design questions are settled** in review, and this Spec is
   amended to match.
5. ~~**An `ENG-` decision is recorded.**~~ Done:
   [ENG-015](../engineering-decisions/decision-015-better-auth-stays-session-layer-afrikaburn-sign-in-provider.md)
   records that Better Auth stays the session layer, with AfrikaBurn as a
   sign-in provider.

## Questions for AfrikaBurn IT

1. Will you issue a client for the Contributors App? We are asking for one
   confidential client with three redirect URIs (app, org, suppliers).
2. Which claims may we receive? We want only `sub`, email, `email_verified`
   and a display name.
3. How do you confirm email addresses? In particular:
   - Is `email_verified` true for directory accounts whose email nobody has
     confirmed?
   - Can people change their email in your account console without
     confirming the new one?
   - Is self-registration turned off?
4. Is `sub` stable for a person (also across directory re-syncs), and is it
   never reissued to someone else? Is there another participant identifier
   we should store instead?
5. Is RP-initiated logout available with a `client_id` and post-logout
   redirect URI, without an ID token? Which post-logout URIs will you allow?
6. What MFA, if any, do you enforce at sign-in?
7. Is there a non-production client or realm for development? If not, we
   will run our own local Keycloak for tests.
8. How are client secrets delivered and rotated, and who do we contact about
   an incident?
9. Our container and gas apps will let Contributors App members sign in with
   their Contributors App account, which may itself have come from an
   AfrikaBurn sign-in (Decision 019). Those apps would not connect to you
   directly. Are you happy with that, or do you need each of them to have its
   own client with you?
10. Do you include `iss` in the authorization response (RFC 9207), and
    `auth_time` in the ID token when we send `max_age=0`? Do you honour
    `prompt=login` and `max_age`?

## Open design questions

For reviewers. Each answer needs a recorded decision, or a product owner's
call where a user would notice it.

- **Password every time:** is asking for the AfrikaBurn password on every
  use of the button acceptable to users? It is the shared-device protection.
  The alternative is a server-side age limit on AfrikaBurn's own session.
- **Privileged accounts without TOTP:** should org-console and god accounts
  be required to turn on TOTP, which would then block AfrikaBurn sign-in for
  them under the rule above?
- **Google:** Google sign-in skips TOTP today too. Fix it the same way, in a
  separate change?
- **Session age:** should sessions created through AfrikaBurn have a maximum
  total age, so that an account disabled at AfrikaBurn loses access here in
  bounded time? Sessions do not record their provider today, so this needs a
  migration.
- **Button wording:** is "Continue with AfrikaBurn" the right label? Placing
  it first needs a design-canvas update (frame `u87N7`).
- **Confirming on another device:** under the
  [pre-claimed accounts](#first-sign-in-person-who-already-has-an-account)
  rule, someone who signs up with AfrikaBurn and opens our confirmation
  email on another device loses the AfrikaBurn connection and has to
  connect it again. Is that acceptable? The alternative is a page that
  offers two choices: sign in with AfrikaBurn on this device first (which
  makes it a confirmation from inside the account), or confirm and
  disconnect AfrikaBurn. A simple "Did you create this account?" question
  MUST NOT be used: the real owner could answer yes without understanding
  it. Either way, the email MUST NOT be confirmed while the connection
  could belong to someone else.
