# Work Access Pass requests, allocation and review

| Field                  | Value |
| ---------------------- | ----- |
| **Category**           | Product |
| **Doc status**         | `in review`, reviewed as a Spec in this PR; `approved` before merge; `implemented` when the feature work merges |
| **Normative language** | RFC 2119 / RFC 8174 applies |
| **Requirement IDs**    | `WAP-001`, `WAP-003`, `WAP-004`, `WAP-005`, `WAP-007`, `WAP-008`, `WAP-009`, `WAP-015`; partial: `WAP-006` (one pass per member per list; a person on two projects' lists is shown, not prevented), `WAP-011` / `WAP-012` (build and strike are recorded on the pass, not used as an eligibility rule), `WAP-014` (arrival is recorded on the pass; it is the approved one only while the list stays unchanged), `CORE-005`, `CREATIVE-014` (the request moves from the registration form to a Passes page), `STATS-030` / `STATS-031` (lead's Passes tile only); changes the surface of `REG-018` (see Implementation gaps) |
| **Owner / Updated**    | Repo maintainers, 2026-12-16 |
| **Depends on**         | Spec 06 (`0035`) |

## Purpose

Port `feature-source` #95 (migration `0036`), with its follow-up #96: a Work
Access Pass (WAP) workflow on the existing `registrations` row, for theme
camps, artworks and mutant vehicles. The org opens requests for an edition, a
project asks for a number of passes, the org grants up to that number, the
project's leads name who gets them, and the org approves or returns the whole
list. This Spec is the ratification contract for that port (Decision 017).

```
org opens requests -> project requests N -> org grants M <= N
  -> lead allocates names (<= total granted) -> submits list -> org approves
  (the project may ask for more at any time requests are open)
```

## Behaviour (WHAT ships)

All rules are pure functions in `packages/core/src/work-access-passes.ts` and
are re-decided server-side inside the write transaction; hiding a control in
the UI is never the boundary.

### Request window (`WAP-001`)

- An edition carries `wap_requests_open_at` and `wap_requests_close_at`. The
  window is open when it has been opened and not closed since
  (`wapRequestWindowState`). A close stamped before the latest opening belongs
  to an earlier round and does not shut the new one.
- Org staff with `update` on `registrations` MUST be the only ones who open or
  close the window (`setWapRequestWindow`). Opening stamps now and clears the
  close; closing stamps now (`wapWindowPatch`). Opening an already open window,
  or closing one that is not open, MUST be refused.
- Every opening, a reopen included, notifies (in app, kind `wap`) the leads and
  co-leads of every theme camp, artwork and mutant vehicle in that edition whose
  registration is `submitted`, `under_review`, `changes_requested` or
  `approved` (`WAP_REQUESTABLE_REGISTRATION_STATUSES`).

### Requests and grants (`WAP-001`)

- A project MAY ask for passes only while the window is open, only through its
  structural lead or co-lead (`lead` / `admin`, `canManageWorkAccessPasses`),
  only when its registration for the edition is in one of the requestable
  statuses, and only when it has no pending request (`decideWapRequest`). The
  database also allows at most one `pending` request per registration (partial
  unique index).
- A request is a whole number from 1 to 10,000 with an optional reason of at
  most 500 characters (`WapRequestInput`). A later request is an ask for more;
  each is its own `wap_requests` row.
- Org staff with `update` on `registrations` MAY grant a pending request with a
  number from 1 to the amount asked, never more (`decideWapGrant` and the
  `wap_requests_granted_within_ask` check), or decline it. A granted row is
  never edited; grants only go up.
- Total granted is the sum of `granted` over the registration's rows. It is
  derived, never stored, and is not carried into the next edition.
- Leads and co-leads are notified of each grant (with the number, and the
  number asked when fewer were granted) and each decline.

### Allocation (`WAP-003`, `WAP-004`, `WAP-005`, `WAP-006`)

- Only the project's lead and co-leads MAY add, edit or remove passes. Only a
  current (not archived) member of that same project is eligible
  (`isWapEligibleMember`).
- A member MUST NOT hold two passes on one list (unique
  `(registration_id, membership_id)`; `already_on_list` refusal).
- Allocations MUST NOT exceed total granted, and nothing can be allocated
  before a grant (`decideWapAllocate`). The store re-reads the counts after
  locking the caller's membership and account `FOR SHARE` and then the
  registration row `FOR UPDATE` (`apps/web/lib/wap-store.ts`), so two tabs
  cannot overshoot the cap.
- A pass shows arrival, departure, build and strike. Each is the lead's
  override when set, else the member's own roster plan
  (`membership_logistics`); arrival falls back once more to the registration's
  `s4_first_arrival_date` (`effectiveWapPass`). An override equal to the
  member's plan is stored as null so the pass keeps following the plan
  (`normalizeWapOverrides`). Override dates MUST sit inside the edition's
  logistics window and arrival MUST NOT fall after departure
  (`validateWapOverrides`, plus a database check on the stored pair).

### Flags (`WAP-007`, `WAP-015`, `WAP-006`)

- A pass holder is flagged "Bio incomplete" when their bio is not complete
  (`isBioComplete`) and "Onboarding unfinished" when they have a pending
  required action on a sent onboarding preset of this project for this
  edition (Spec 06). Flags MUST NOT block allocation, submission or approval.
- A person who also holds a pass on another project's list in the same edition
  is shown "Also has a pass from {project}" (`wapDuplicateHolders`). It is
  shown, not blocked. The other project is named even when it is a free camp;
  the name is shown only to the leads and co-leads of a project that holds the
  same person, and to org reviewers, only next to that person, and nothing but
  the project's name leaves (see Implementation gaps on the free-camp rule).

### List lifecycle (`WAP-008`)

- `registrations.wap_list_status` is `draft`, `submitted`, `approved` or
  `returned`, default `draft`.
- The list is editable in `draft`, `returned` and `approved`. Editing an
  approved list moves it back to `draft`; a returned list stays `returned`
  until it is submitted again. A `submitted` list MUST be locked until the org
  acts (`isWapListEditable`, `wapListStatusAfterEdit`).
- Leads and co-leads MAY submit a `draft` or `returned` list that is not empty
  and not over the cap (`decideWapSubmit`).
- Org staff with `update` on `registrations` MAY approve a submitted list
  (whole list, not per name) or return it with a required note of at most
  1,000 characters (`decideWapApprove`, `decideWapReturn`). Approval stores
  `wap_list_approved_snapshot`, ids and effective values only, never a name
  (`WapApprovedPass`).
- On approval the leads and co-leads and every pass holder are notified; on
  return the leads and co-leads are notified with the note. Notifications to
  the org are not sent when a project asks or submits.
- Archiving a member (`apps/web/lib/member-archive-store.ts`) or erasing an
  account (`apps/web/lib/account-sanitize.ts`, every edition) deletes that
  person's allocations. An approved list that loses a name stays approved and
  shows "N removed since approval".
- A member changing their own roster plan moves the non-overridden values on
  their pass without moving the list. An approved list stays approved and is
  marked "Changed since approval", with each change, on the org review, on the
  export, and (from #96) as a warning badge on the lead's page
  (`wapChangesSinceApproval`, `wapSinceApprovalNote`).

### Member's own pass

- On the project page a current member sees only their own line, and only when
  the list is not a draft: "You have a Work Access Pass", with "approved by
  AfrikaBurn", "waiting for AfrikaBurn to approve the list" or "the list is
  being updated" (`wapOwnPassLine`, `getOwnWapPass`).

### Org review and export (`WAP-008`, `WAP-009`)

- The review tab and the overview MUST require `read` on `registrations`.
  Deciding (window, grant, decline, approve, return) MUST require `update`;
  the controls render disabled with the refusal sentence for anyone without it
  and every action re-checks.
- The overview lists every theme camp, artwork and mutant vehicle in the
  active edition whose registration is in a requestable status, asked or not,
  with requested, granted and allocated counts and a status that is "Not
  asked" for a project that never asked. A project that asked and later left
  those statuses stays listed. It filters by status, project type and pending
  requests, and counts projects that have not asked.
- **Export approved lists** MUST require `personal_information` on
  `registrations` (the file holds email) and MUST hold only people on approved
  lists (`isWapListExported`, enforced again in `buildWapCsv`). Columns are
  exactly: Project, Project type, List status, Name, Username, Email, Arrival,
  Departure, Build, Strike, Flags, Changed since approval
  (`WAP_EXPORT_COLUMNS`). No phone, emergency contact, ID, passport or medical
  field. Every cell goes through `escapeCsvField`; UTF-8 BOM and CRLF.

### Registration forms (`CREATIVE-014`, `REG-018`)

- The camp wizard and the artwork and vehicle forms MUST no longer ask for a
  WAP count; projects ask on their Passes page once requests open. The
  `s4_work_access_passes` column stays and is no longer written by the forms,
  so a number an earlier edition recorded survives.
- The org registration review and the registrations CSV show a non-empty old
  count only, as "Asked at registration: N" and in a column "Work Access
  Passes asked at registration" (`legacyWapAsk`).

### Shared UI (from #95 and #96)

- `ResponsiveDataTable` gains a detail cell role and a grid card layout used by
  the pass tables (`packages/ui`).
- `DialogContent` is capped at the screen height and scrolls
  (`max-h-[calc(100dvh-2rem)] overflow-y-auto`). This applies to every dialog
  in the apps, not only the pass dialogs.
- The notification item shows a ticket icon for kind `wap`.

## Surfaces

| App | Audience | Notable routes |
| --- | -------- | -------------- |
| `web` | Project leads / co-leads | `/camps/[slug]/passes`, `/artworks/[slug]/passes`, `/vehicles/[slug]/passes` (one shared page, `app/(app)/_project-passes`): request or ask for more, request history, "N of M allocated", pass list with dates, build, strike and flags, add, edit, remove, submit. Anyone else gets the project's not-found |
| `web` | Project leads / co-leads | `/camps/[slug]` Passes tile (counts only) |
| `web` | Members | `/camps/[slug]` own pass line |
| `org` | `read` / `update` on `registrations` | `/registrations/[id]/passes` review tab (requests, grant or decline, names, approve or return) |
| `org` | `read` on `registrations`; `update` for the window | `/registrations/passes` overview with the window control |
| `org` | `personal_information` on `registrations` | `/api/registrations/passes/export` (CSV) |

## Database

Additive `0036_work_access_passes.sql` (byte-identical to the source):

- Enums `wap_list_status` (`draft`, `submitted`, `approved`, `returned`) and
  `wap_request_status` (`pending`, `granted`, `declined`); `notification_kind`
  gains `wap`.
- Table `wap_requests`: `id`, `registration_id` (cascade), `requested` (> 0),
  `reason`, `status` (default `pending`), `granted` (null, or 1 to
  `requested`; set if and only if `granted`), `requested_by_user_id`,
  `decided_by_user_id` (both set null on user delete), `decided_at`,
  `created_at`. Index on `registration_id`; partial unique index on
  `registration_id` where `status = 'pending'`.
- Table `wap_allocations`: `id`, `registration_id` (cascade), `membership_id`
  (cascade), `allocated_by_user_id` (set null), `arrival_date`,
  `departure_date`, `build`, `strike` (all nullable overrides), `created_at`,
  `updated_at`; check arrival <= departure. Unique
  `(registration_id, membership_id)`; index on `membership_id`.
- `editions`: `wap_requests_open_at`, `wap_requests_close_at`
  (`timestamptz`, nullable).
- `registrations`: `wap_list_status` (not null, default `draft`),
  `wap_list_submitted_at`, `wap_list_submitted_by_user_id`,
  `wap_list_reviewed_at`, `wap_list_reviewed_by_user_id`,
  `wap_list_return_note`, `wap_list_approved_at`, `wap_list_approved_snapshot`
  (jsonb).

No backfill: every existing registration starts with a `draft` list and no
requests; `s4_work_access_passes` is left as it is.

## Out of scope (this PR)

- Pass categories (`WAP-002`); build and strike stand in for now
- Sending lists to a ticketing or AfrikaBurn system (`WAP-010`); the CSV is
  the hand-off
- Functional roles on the pass (`WAP-013`), ticket status (`WAP-016`),
  camp-fee status (`WAP-017`)
- A camp-defined internal approval step (Requirements section 9 closing
  prose); only AfrikaBurn's approval is modelled
- Custom-role privileges for passes; only `lead` / `admin` manage them
- Email for `wap` notifications; in app only
- Village-level pass planning (`VILLAGE-011`) and pass history on a camper
  record (`STATS-013`, `CDB-016`)
- Scheduling a future open or close time from the console
- The source's local e2e tooling changes (`QUAGGA_PG_PORT` in
  `docker-compose.local.yml`, `scripts/e2e-local.sh` process cleanup) and its
  design canvas frames

## Acceptance

- Gate: `pnpm -w exec turbo run lint typecheck test build` for touched workspaces
- E2E (when run): `e2e/specs/camp-lead/work-access-passes.spec.ts` (window,
  partial grant, cap with a stale tab refused, duplicate holder named across
  an art project, return and resubmit, approve, member's pass line, CSV
  columns, plain member and stranger get not-found);
  `e2e/specs/new-burner/creative-project-parity.spec.ts` (no WAP field on
  project forms)
- Unit: `packages/core/src/__tests__/work-access-passes.test.ts`,
  `packages/core/src/__tests__/registration-export.test.ts`,
  `packages/types/src/__tests__/work-access-passes.test.ts`,
  `packages/db/src/__tests__/schema-invariants.test.ts`,
  `apps/web/lib/__tests__/wap-store.test.ts`,
  `apps/web/lib/__tests__/wap-view.test.ts`,
  `apps/web/lib/__tests__/account-sanitize-runner.test.ts`,
  `apps/web/lib/__tests__/member-archive-store.test.ts`,
  `apps/org/lib/__tests__/wap-actions.test.ts`,
  `apps/org/lib/__tests__/wap-reads.test.ts`,
  `apps/org/lib/__tests__/project-review.test.ts`,
  `packages/ui/src/components/__tests__/responsive-data-table.test.tsx`,
  `packages/ui/src/components/__tests__/dialog.test.tsx`
- Spec status -> `implemented` once the feature work merges

## Provenance

`feature-source` `6591212` (#95) and `62f64da` (#96); source spec
`docs/wap-spec.md` (decisions dated 12 and 13 Oct 2026). Stacked on Spec 06.
Code comments that cite `docs/wap-spec.md` are repointed to this file.

## Implementation gaps / drift

Findings from reading the source code against the source spec and our
Requirements. These are review notes; they do **not** change Behaviour above.

- **Conflict (Spec 01, `REG-018`):** Spec 01 section 3 says artwork and
  vehicle registrations "MUST support Work Access Pass requests"; this port
  removes the count from those forms and the camp wizard and moves the ask to
  the Passes page. Requirements lists WAP needs under the registration
  submission (`REG-018`) and previous-year records (`PREVYR-022`). Spec 01
  section 3 and `docs/technical-spec/19-creative-projects.md` are amended in
  this PR; the reviewer may instead keep the form field (the source marks its
  removal as a default its owner may reverse).
- **Open (`WAP-006`):** Requirements says "Prevent duplicate allocations". The
  code prevents a duplicate within one list but only shows a person who is on
  two projects' lists. Whether that meets `WAP-006` is a product call.
- **Open (free camps):** naming another project, free camps included, next to
  a shared pass holder is an exception to the repo-built rule that free camps
  are undiscoverable to strangers. Our `AGENTS.md` says that rule itself
  deserves a Decision Record. The holding is found on another project's list
  in any status, a draft included, so a lead learns that a co-member is on a
  free camp's working list before that camp has submitted it.
- **Drift (source spec model):** the source spec's model omits
  `wap_list_submitted_by_user_id`, `wap_list_approved_at` and
  `wap_list_approved_snapshot`, which the migration adds and the code uses.
- **Drift (source spec wording):** the source spec says the registration
  review "gets a Work Access Passes panel"; as built it is a separate tab,
  `/registrations/[id]/passes`, linked from the review by `RegistrationTabs`.
- **Note (window):** `wapRequestWindowState` honours a future open or close
  time, but the console writes only "now"; nothing schedules a window.
- **Note (erasure):** account erasure deletes the person's allocations in
  every edition. The approved snapshot keeps their membership and user ids and
  dates; it holds no name.
- **Note (`WAP-014`):** the exported arrival is the current effective value.
  When a roster plan moves after approval the "Changed since approval" column
  carries the change; the approved values live only in the snapshot.
- **Note (references):** source code comments cite "epic #53" and frames
  W1 to W3; those point to the source repo's issue and canvas, which we do
  not port.
