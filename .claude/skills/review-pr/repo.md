# Reviewing pull requests in ab-contributors-app

The part of [`review-pr`](SKILL.md) that is about this repository. It points at the rules; it
doesn't replace them. When a rule moves, fix the pointer here.

**This app is live, with real people's data and no staging.** A merged migration runs against
production on the next deploy. `main` is deployed code, so a security or privacy hole already
on `main` is always withheld (SKILL.md step 5).

## Which passes to run

| The PR changes | OCR | Guidance | Architecture |
| --- | --- | --- | --- |
| Code in `apps/`, `packages/` | yes | yes | yes |
| Only tests, `e2e/`, `scripts/` or CI | yes, if OCR lists reviewable files | yes | no |
| Only documents or `design/` | no | yes | no |
| Only dependency versions | no | yes | no |

## What to read

Always: `AGENTS.md`, `CONTRIBUTING.md` §The house rule, and `docs/README.md` §Direction of
information travel, which says which document wins.

| The PR touches | Also read |
| --- | --- |
| New behaviour, anywhere | The specification it links in `docs/specifications/` (its status must be `approved`), and the requirement IDs that cites |
| `packages/auth`, sign-in, sessions | `docs/technical-spec/01-auth-and-identity.md`, `02-accounts-and-account-security.md`, `23-security-threat-model.md` |
| Personal data, bios, rosters, exports | `packages/core/src/privacy.ts`, `medical-access.ts`; `docs/technical-spec/03-burner-bio-and-profiles.md`, `14-audit-trail-and-medical-access.md` |
| Permissions, roles, org console | `docs/technical-spec/05-camp-roles-and-officers.md`, `16-org-permissions-and-system-panel.md` |
| `packages/db` | `AGENTS.md` §Hard engineering rules 1 and 2, `docs/build-spec.md` §Schema |
| Any other feature | Its file in `docs/technical-spec/` |
| `e2e/` | `e2e/README.md` §Selector traps |
| `design/` | `design/qa/REVIEW.md`, `design/pen-lessons.md`. Never judge the canvas from its JSON diff; say it needs a design owner |
| `docs/requirements/` | `docs/requirements/AGENTS.md` |
| `.github/`, `scripts/`, dependencies | `SECURITY.md`, `docs/supply-chain-incident-response.md` |

Architecture pass: `docs/technical-spec/00-architecture.md`, `docs/build-spec.md`
§Hard constraints and §Monorepo layout, and each touched package's `package.json`. Domain
rules belong in `packages/core`, shared interface in `packages/ui`. Apps use packages, never
each other.

## What to look for

Check these on every PR they could apply to. Each one is a hard rule or has gone wrong before.

- **Access.** Every server action and route checks access on the server, with a predicate
  from `@quagga/core`, and validates its input with Zod. Hiding a control is not a check.
  Look for the refused case in the tests: another camp's lead, a lower role.
- **Privacy.** `HARD_LOCKED_PRIVATE_FIELDS` reach no public projection, list, export, log or
  email, with no way to reveal them. Medical notes appear only on a member's detail view, and
  each read writes a `bio.medical.view` audit row. Don't ask for reveal prompts or
  access-volume alerts: both were removed on purpose.
- **Undiscoverable camps.** Free camps stay out of directories, profiles and type-aheads.
- **Migrations.** Generated, with the SQL and its `meta/NNNN_snapshot.json` both present, and
  no committed migration edited. Read the SQL for data loss, for locks on a full table, and
  for whether the code now running survives it, because the three apps deploy separately. Ask
  whether the app's real queries were run, upserts included, not only the constraint.
- **Audiences.** A bulletin or notification that reaches the wrong people is a privacy
  incident, not an interface bug.
- **Lockout.** At least one System manager always remains, and structural roles keep every
  project permission.
- **Boots without configuration**, in all three apps.
- **Pins.** `better-auth` stays at the exact version `AGENTS.md` names, and
  `@radix-ui/react-slot` in its range. A bump of `better-auth` that isn't a deliberate,
  documented change is High, Dependabot's included.
- **Dependencies.** Published at least 48 hours ago (`.aikido`), lockfile in step, and the
  changelog read for breaking changes.
- **Seeds** hold only reference data. No seeded accounts or camps.
- **Fixtures and copy** use the fictional cast in `AGENTS.md`, and no feature exists for one
  camp's benefit (`GOVERNANCE.md` §The neutrality rule).
- **Proposed decisions** are the current build stance, not settled. Don't report a PR for
  breaking one; do report code that treats one as accepted.

## Severity here

- **Critical**: personal data reaches someone it shouldn't; an access check is missing or can
  be passed; a migration loses data or will fail the production build; a secret is committed.
- **High**: a hand-written or edited migration; a moved pin; new behaviour with no approved
  specification; a bug fix with no regression test in auth, privacy or permissions.
- **Medium**: a missing regression test elsewhere; a domain rule outside `@quagga/core`; copy
  that claims something untrue.
- **Low**: naming, wording, a hand-rolled component that already exists in shadcn.

## What CI already covers

Don't report these. Read the check results instead: lint, types, unit tests, builds, coverage,
the Playwright personas, shell script tests, the Safe Chain canary, and commit and PR titles.

CI doesn't check: whether a specification is approved, document links and requirement IDs,
migration safety, privacy, or that a test can fail. The e2e personas are skipped when a PR
changes only documents and process files.
