# Hardening: invite revoke reliability and ID-retention sweep

| Field                  | Value |
| ---------------------- | ----- |
| **Category**           | Engineering / fix |
| **Doc status**         | `in review` — shipped with the feature work in this PR; `approved` once a reviewer accepts it as a Spec, `implemented` when the feature work merges |
| **Normative language** | RFC 2119 / RFC 8174 applies |
| **Requirement IDs**    | `SEC-020` (ID retention); invite lifecycle (no dedicated Requirement ID — hardens `CDB-027` invite path) |
| **Owner / Updated**    | Repo maintainers, 2026-10-14 |
| **Depends on**         | Spec 06 / cluster-6 (`0035`) |

## Purpose

Port remaining `feature-source` fixes that are **not** new product features:

- `#29` — wire the ID-retention purge caller + placement-panel resync coverage
- `#94` — revoke invites reliably (hydration bug) + e2e 360 role-spec fixes

Canvas UI fix `#80` already lands in Spec 03. This Spec is the ratification
contract for the hardening cluster (Decision 017).

## Behaviour (WHAT ships)

### 1. Invite revoke reliability (invite lifecycle / `CDB-027`)

- Camp leads MUST be able to revoke an unused invite from the camp invites
  UI (`revokeInvite` scoped to the group).
- The invites list MUST NOT read `window.location.origin` during render in a
  way that disagrees between server HTML and the first client paint. A
  hydration mismatch that throws away the subtree MUST NOT swallow revoke
  clicks (fix: `useOrigin` via `useSyncExternalStore` in
  `apps/web/components/camp-invites.tsx`).
- After a successful revoke, the UI MUST remove the invite from the list and
  refresh; failures MUST surface an error toast.

### 2. ID-retention sweep (`SEC-020`)

- The pure rule in `@quagga/core` `id-retention` (`identifyPurgeableIdBios` /
  `buildIdPurgePatch`, grace `ID_RETENTION_GRACE_DAYS`) MUST have a caller
  that applies it: the route below. A daily scheduler for it is NOT part of
  this Spec (see "Not scheduled yet").
- The ACTIVE edition (`editions.is_active`) MUST NEVER be purged, whatever its
  `end_date` says. A mistyped end date on the live edition must not make
  current ID data purgeable (`isIdRetentionExpired` returns false for it).
- Route `GET|POST /api/account/id-retention-sweep` MUST:
  - Require bearer auth with `ACCOUNT_SWEEP_SECRET` only, compared
    timing-safe, for GET and POST alike. `CRON_SECRET` MUST NOT be accepted.
  - Answer 503 `disabled` and erase nothing when `ACCOUNT_SWEEP_SECRET` is
    unset, and 401 and erase nothing for a missing or wrong bearer. No GET
    MUST answer 2xx unless the purge ran, so a monitor never reads an idle
    route as healthy.
  - Share this rule (`apps/web/lib/sweep-auth.ts`) with the deletion sweep and
    the messages expiry sweep, so all three erasure routes need the same one
    secret.
  - Run `sweepExpiredIdDocuments` (bounded batch, idempotent)
  - NEVER load ID ciphertext into memory to decide presence — presence is
    `IS NOT NULL` only
  - Write a run-level audit marker `bio.id_retention_purge` (not per-burner
    “we erased your ID” rows)
  - Return non-success when any purge in the batch failed
  - Count as purged (in the result and the audit marker) only the rows the
    UPDATE actually changed, so overlapping runs never both claim one erasure

#### Not scheduled yet

Nothing calls this route, the deletion sweep or the messages expiry sweep on
a timer. `apps/web/vercel.json` registers no cron, so Vercel Cron does not run
them. Until a scheduler exists, old ID numbers are erased only when an
operator POSTs to the route with `ACCOUNT_SWEEP_SECRET`. A daily GitHub
Actions schedule is tracked in
[#78](https://github.com/afrikaburn-open-source-contributors/ab-contributors-app/issues/78);
production has not set `ACCOUNT_SWEEP_SECRET` yet
([#63](https://github.com/afrikaburn-open-source-contributors/ab-contributors-app/issues/63)).
Anyone with access to the project's Vercel team can check both: the web
project's Cron Jobs settings list no jobs, and its environment variables show
whether the secret is set.

### 3. Placement panel resync (regression guard)

- After a successful placement save, the org placement panel MUST adopt the
  **normalized stored** camp code / erf values (not the raw typed draft), so
  the form is not left dirty against a no-op. Guarded by
  `apps/org/lib/__tests__/placement-panel-resync.test.ts` (+ e2e registration
  review coverage).

### 4. E2E / viewport hygiene

- Persona specs touched in this cluster (god access-expiry, camp-lead roles /
  officers) MUST remain green at 360 width where this PR adjusted them.

## Surfaces

| App | Audience | Notable routes / files |
| --- | -------- | ---------------------- |
| `web` | Camp leads | Camp invites revoke UI (`camp-invites.tsx`) |
| `web` | Operator (scheduler: #78) | `/api/account/id-retention-sweep` |
| `org` | Staff | Placement panel resync after assign |

## Database

No new migration. Uses existing bio ID columns and invite rows; purge nulls
ciphertext per `buildIdPurgePatch`.

## Out of scope (this PR)

- New product features (those are Specs 01–06)
- Changing the retention grace policy itself (rule already in core)
- Per-burner audit rows that re-identify whose ID was purged
- Rewriting tech-spec drift register entries (call out only — see gaps)

## Acceptance

- Gate: `pnpm -w exec turbo run lint typecheck test build` for touched workspaces
- Unit: `apps/web/lib/__tests__/id-retention-sweep.test.ts`;
  `apps/web/lib/__tests__/sweep-routes.test.ts` (the auth rule, for all three
  sweep routes);
  `apps/org/lib/__tests__/placement-panel-resync.test.ts`
- E2E: `e2e/specs/camp-lead/invites.spec.ts` "a revoked invite is dead on
  arrival" fails on any hydration error or page error on the camp page, and
  invite revoke still works; god access-expiry
  / camp-lead roles·officers specs adjusted in this PR stay green
- Spec status → `approved` when a reviewer accepts it as a Spec, `implemented` once the feature work merges; the SEC-020 tech-spec notes are already updated in this PR

## Provenance

`feature-source` `51b65e2`, `8566586`. Stacked on cluster-6.

## Implementation gaps / drift

Findings from reading this PR’s branch against Behaviour + cited Requirements.
These are review notes; they do **not** change Behaviour above.

- **Resolved (as-built docs):** [`docs/technical-spec/02-accounts-and-account-security.md`](../technical-spec/02-accounts-and-account-security.md)
  and [`23-security-threat-model.md`](../technical-spec/23-security-threat-model.md)
  (B7) described the ID purge as a pure rule with no caller; both are updated
  in this PR to say the route exists and is not scheduled yet (#78).
- **Resolved (cron entries):** earlier versions of this PR registered the
  sweeps as Vercel Cron jobs in `apps/web/vercel.json` and said they ran
  daily. No scheduled run was ever shown, so the claim could not be checked.
  This PR removes the cron entries and says plainly that the sweeps are not
  scheduled; #78 tracks a scheduler that anyone can see run.
- **Gap (Requirements):** Invite revoke has no `PREFIX-NNN` ID; Behaviour is
  engineering hardening of the invite path (`CDB-027`), not a new
  Requirements statement.
- **Note:** All three erasure sweeps share `ACCOUNT_SWEEP_SECRET` on purpose
  (same operator, same runbook, one secret to set) — not a Gap. The
  non-destructive dispatch and reminder routes keep their own secrets and
  still accept `CRON_SECRET`; they are outside this Spec.
