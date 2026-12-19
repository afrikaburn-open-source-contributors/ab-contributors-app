# ENG-015 — Better Auth stays the session layer; AfrikaBurn is an extra sign-in provider

```yaml
id: ENG-015
title: Better Auth stays the session layer; AfrikaBurn (TMI Identity) is an extra sign-in provider
date: 2026-12-19
author: Beyers Nel
status: accepted
type: decision
related:
  - ../requirements/decisions-record/decision-019-accepted-unified-login-with-afrikaburn-identity.md
  - ../specifications/08-sign-in-with-afrikaburn.md
  - ../technical-spec/22-afrikaburn-tmi-identity-research.md
  - ../technical-spec/01-auth-and-identity.md
tags:
  - SEC-024
  - identity
  - better-auth
  - keycloak
```

| Field            | Value                                                                                                                   |
| ---------------- | ----------------------------------------------------------------------------------------------------------------------- |
| **Status**       | **Accepted**                                                                                                            |
| **Decided**      | 2026-12-19                                                                                                              |
| **Decided by**   | Beyers Nel (maintainer)                                                                                                 |
| **Implements**   | [Decision 019](../requirements/decisions-record/decision-019-accepted-unified-login-with-afrikaburn-identity.md) point 1 (`SEC-024`) |
| **Spec**         | [Spec 08](../specifications/08-sign-in-with-afrikaburn.md), "Before approval" item 5                                    |

## The question

[Decision 019](../requirements/decisions-record/decision-019-accepted-unified-login-with-afrikaburn-identity.md)
agreed that people sign in with the AfrikaBurn identity they already have.
AfrikaBurn's identity service, TMI Identity, is Keycloak at
`login.afrikaburn.net`, and apps connect to it as OpenID Connect clients.

The [research notes](../technical-spec/22-afrikaburn-tmi-identity-research.md)
left the engineering choice open: does Better Auth stay the Contributors
App's session layer, become a bridge, or get replaced by Keycloak? Spec 08
assumes the first answer and cannot be approved until it is recorded here.

## The decision

**Better Auth stays in charge of sessions. Keycloak is an additional way to
sign in, on the same footing as Google.**

- The three apps keep one shared `betterAuth()` configuration, one database
  of accounts, and the shared cross-subdomain session cookie. Nothing about
  how a session is created, refreshed, revoked or checked changes.
- AfrikaBurn is a Better Auth **generic OAuth provider** (`providerId:
  "afrikaburn"`) configured from the issuer's OIDC discovery document. A
  successful AfrikaBurn sign-in ends in an ordinary Better Auth session.
- The link between a person and their AfrikaBurn identity is a row in
  Better Auth's `account` table, keyed by the issuer's `sub`.
- Email and password, Google and passkeys stay. Every account keeps a way
  in that does not depend on AfrikaBurn.
- We store no AfrikaBurn token after sign-in, and we never talk to
  AfrikaBurn's directory, database or admin console. The published OIDC
  interface is the whole boundary.

The detailed behaviour, including the rule that an email AfrikaBurn sends is
never trusted until we confirm it ourselves, lives in Spec 08 and is not
repeated here.

## Why

- **No migration and no lockouts.** Every existing account, session, passkey
  and second factor keeps working. Replacing the session layer would mean
  moving every account into Keycloak or running two session systems side by
  side.
- **We do not run Keycloak.** TMI Identity belongs to AfrikaBurn IT, and its
  hardening posture disables self-registration and password reset. People
  who have no AfrikaBurn account (suppliers, for example) still need to get
  in, and so does anyone locked out at AfrikaBurn. Our own sign-in is the
  recovery route.
- **Our security behaviour is built on Better Auth.** The deletion grace
  period, the sanitized tombstone, the last-method rule, the security event
  log and two-factor sign-in all hang off Better Auth's sessions and hooks.
  Keeping it means none of that is rebuilt.
- **It is the smallest change that meets Decision 019.** Better Auth 1.6.25
  already has the generic OAuth plugin and every hook Spec 08 relies on
  (issuer validation, extra authorization parameters, a custom profile
  mapping, a custom user-info step and `beforeEmailVerification`).
- **It keeps each app free to choose.** Every app in the working group keeps
  its own regular sign-in. An AfrikaBurn identity can be one more way into
  any of them without any app giving up control of its own sessions.

## Alternatives considered

- **Keycloak takes over sessions.** The apps would trust Keycloak's tokens
  directly and Better Auth would go. Rejected: it needs every account
  migrated into a directory we do not own, it removes our recovery route,
  and it drops the security behaviour above. It also needs AfrikaBurn IT to
  host accounts for people who are not AfrikaBurn participants.
- **A separate auth bridge service.** A small service would sit between
  Keycloak and the apps. Rejected: one more service to run and secure, with
  nothing it does that the generic OAuth plugin does not already do inside
  the existing stack.
- **Better Auth's SSO plugin instead of generic OAuth.** Rejected for now:
  it is built for many identity providers managed at runtime (one per
  organisation). We have one fixed provider, configured from the
  environment, which is what the generic OAuth plugin is for.

## What this does NOT decide

- **How the container and gas apps sign Contributors App members in**
  (`SEC-025`). That is a separate Spec under Decision 019's security
  conditions. Whether those apps also connect to AfrikaBurn directly is
  decided in their own repositories, and would need Decision 019 and
  question 9 in Spec 08 revisited.
- **Whether AfrikaBurn should become the only way in.** It is not, and that
  would need its own decision.
- **Mapping AfrikaBurn roles or groups to our permissions.** Out of scope.

## Consequences

- Spec 08 "Before approval" item 5 is closed by this record.
- The code lives in `@quagga/auth` (provider configuration, ID-token
  checks, hooks) and the three apps' sign-in and account pages. It ships
  switched off: the provider is wired only when the three
  `AFRIKABURN_OIDC_*` variables and an email provider are present.
- If the Better Auth pin moves, the checks Spec 08 lists against 1.6.25
  have to be re-run.
- Development and tests run against a local Keycloak container with a
  throwaway realm, never against `login.afrikaburn.net`.
