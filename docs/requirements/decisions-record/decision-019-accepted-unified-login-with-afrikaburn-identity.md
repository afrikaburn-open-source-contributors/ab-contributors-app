---
id: decision-019
title: Unified login with the AfrikaBurn identity; Contributors App members can use it on the container and gas apps
date: 2026-12-13
author: Beyers Nel
status: accepted
type: decision
related:
  - ../requirements.md
  - decision-002-proposed-architecture-integration-strategy-open-pending-org-feedback.md
  - decision-016-proposed-2027-container-app-integration.md
  - ../../specifications/08-sign-in-with-afrikaburn.md
  - ../../technical-spec/22-afrikaburn-tmi-identity-research.md
tags:
  - identity
  - security
  - integration
---

# Decision 019: Unified login with the AfrikaBurn identity; Contributors App members can use it on the container and gas apps
Date: 2026-12-13
Owner: Beyers Nel
Status: accepted
Related: [Requirements §19](../requirements.md#19-permissions-and-security-), [Decision 002](decision-002-proposed-architecture-integration-strategy-open-pending-org-feedback.md), [Decision 016](decision-016-proposed-2027-container-app-integration.md), [Spec 08](../../specifications/08-sign-in-with-afrikaburn.md), [TMI Identity research](../../technical-spec/22-afrikaburn-tmi-identity-research.md)

## Context

The working group is building several apps: this Contributors App, the
container app and the gas app. Many people will use more than one of them. A
camp lead, for example, runs their camp in the Contributors App and also
orders containers and gas. If each app had its own accounts, they would need
a separate login for each one.

AfrikaBurn already runs a live login system, TMI Identity, at
`login.afrikaburn.net`. Participants already have accounts there. Other apps
can connect to it as standard sign-in clients
([research notes](../../technical-spec/22-afrikaburn-tmi-identity-research.md)).

Not everyone who uses the container and gas apps is part of the AfrikaBurn
community. External suppliers, for example, may have no link to AfrikaBurn
and no reason to join the Contributors App.

## Decision

Basis: Graeme Allan (product owner), in his answers of 2026-12-14 to the
working group's questions form on the container and gas apps. Asked whether
he had any concerns about camp leads signing in to those apps with their
Contributors App account, he answered "None", and added that all the apps
should be reached with one login. That supports point 2. He marked the
answer as still to be confirmed with AfrikaBurn and the rest of the team.
His answer does not cover point 1, signing in with the AfrikaBurn identity,
which still needs AfrikaBurn IT's agreement (see Risks below). Beyers Nel
wrote this record on 2026-12-13 and added this basis on 2026-12-15.

1. **People use the AfrikaBurn identity they already have.** The Contributors
   App connects to AfrikaBurn's login system, so participants do not have to
   create new credentials for it (`SEC-024`).
2. **The Contributors App offers its members' identity to the container
   and gas apps.** It gives those apps a way to sign its members in, so a
   member who wants to use either app (a camp lead, for example) can sign
   in to it with the account they already have here, where that app offers
   it (`SEC-025`).
3. **The Contributors App does not ask to be those apps' only sign-in.** It
   offers its sign-in as an extra option. Which other sign-in methods the
   container and gas apps keep, for example for external suppliers, is
   decided in their own repositories, not here.

This record is the Contributors App's side of the agreement. The container
and gas apps record their side, including their own sign-in methods, in
their own repositories.

### Security conditions

Added 2026-12-13 after a security review of the plan. These are conditions
of the decision, not options. The Specs that deliver it turn them into
technical requirements.

1. **A standard, published sign-in interface only.** The container and gas
   apps connect to the Contributors App only through a standard sign-in
   interface, each as its own registered app. They never get the
   Contributors App's database, its secret keys or its login cookies.
   Anyone holding the secret key can sign in as any member.
2. **Separate web addresses.** The container and gas apps are hosted outside
   the Contributors App's web domain. Our login cookie covers that whole
   domain, so an app hosted inside it would receive every visiting member's
   session.
3. **Accounts are matched by a fixed number, never by email.** The
   Contributors App identifies each member to another app by a stable
   account number. The email is for display only. The other apps never join
   accounts automatically because an email matches: anyone who could put a
   victim's email on an account could otherwise walk into the victim's
   account there.
4. **Only confirmed members are passed on.** The Contributors App offers an
   account to the other apps only once it has confirmed the account's email
   itself. It also says how the person signed in (for example with a second
   factor), so those apps can require more for sensitive actions.
5. **Contributors App powers need a Contributors App sign-in.** A power that
   comes from the Contributors App, such as being a camp lead, is given only
   to someone who signed in through the Contributors App. It is never given
   to an account made with the other app's own sign-in. Otherwise that
   app's own sign-in would become an easier way into the same powers.
6. **Ending access here ends it there.** When a member's access ends here
   (account deleted, password reset, a role removed, account suspended), it
   ends in the other apps too, within a stated time, including on devices
   that were working offline when it happened.
7. **We do not take AfrikaBurn's word for an email address.** An account
   that comes from AfrikaBurn starts with an unconfirmed email until we have
   confirmed it ourselves
   ([Spec 08](../../specifications/08-sign-in-with-afrikaburn.md)).

## Alternatives considered

- **A separate login per app.** Rejected: members would need several
  accounts for what is, to them, one community toolset.
- **Our own accounts only (no AfrikaBurn identity).** Rejected: it forces
  participants to make new credentials they don't need.
- **Asking to be the *only* way to sign in to the container and gas apps.**
  Not chosen: external suppliers and others outside the community would be
  forced to join the Contributors App just to sign in. Those apps make that
  choice themselves.
- **Each app connects to AfrikaBurn's login on its own.** Not chosen: the
  working group wants Contributors App members to bring the same account,
  with the same profile and camp, into the other apps.

## Consequences

- Positive:
  - Members get one account across our apps, and anyone with an AfrikaBurn
    account needs no new password.
  - The Contributors App does not require anyone to join it in order to use
    the container or gas apps.
- Negative: the Contributors App takes on a new job: letting other apps sign
  its members in. If that is down, members cannot use their Contributors App
  powers in the container or gas app until it is back. Under condition 5,
  that app's own sign-in does not stand in for them.
- Risks:
  - The connection to AfrikaBurn's login needs AfrikaBurn IT's agreement and
    a client issued by them. [Decision 002](decision-002-proposed-architecture-integration-strategy-open-pending-org-feedback.md)
    stays `proposed` until that happens.
  - AfrikaBurn IT may expect each app to connect to its login on its own,
    not through the Contributors App. This needs to be confirmed with them.
  - A person may end up with two accounts in the container or gas app: one
    made with that app's own sign-in, and one made through the Contributors
    App. Those apps decide how to join them, within condition 3: never
    automatically on a matching email.
  - The container and gas apps' own records may not match this one. Their
    current drafts say members don't create a separate account there, and
    that the gas supplier (Gas24) signs in through the Contributors App's
    Suppliers app. This record only says what the Contributors App offers,
    and leaves those apps' own sign-in to them. The difference is raised as
    a `needs-decision` question in each of those repositories. Their product
    owners decide it there; this record does not.

## Follow-up

- Requirements: `SEC-024` and `SEC-025` (§19).
- Specifications: [Spec 08](../../specifications/08-sign-in-with-afrikaburn.md)
  covers signing in with AfrikaBurn. A separate Spec will cover letting the
  container and gas apps sign Contributors App members in. That Spec MUST
  meet every [security condition](#security-conditions) above.
- Review date: once AfrikaBurn IT has answered the questions in Spec 08.
