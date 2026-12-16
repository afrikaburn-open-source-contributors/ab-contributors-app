# Camp budget, dues and claims

| Field                  | Value |
| ---------------------- | ----- |
| **Category**           | Product |
| **Doc status**         | `in review`, reviewed as a Spec in this PR; `approved` before merge; `implemented` when the feature work merges |
| **Normative language** | RFC 2119 / RFC 8174 applies |
| **Requirement IDs**    | `BUDGET-003`, `BUDGET-004`, `BUDGET-005`, `BUDGET-006`, `BUDGET-007`, `BUDGET-008`, `BUDGET-009`, `BUDGET-011`, `BUDGET-012`, `BUDGET-013`, `BUDGET-015`, `BUDGET-016`, `BUDGET-017`, `BUDGET-018`, `BUDGET-021`, `BUDGET-052` (the camp fee), `BUDGET-054`, `BUDGET-057`, `BUDGET-058`, `BUDGET-060`, `BUDGET-061`, `BUDGET-062` (camp level only); partial: `BUDGET-001` / `BUDGET-002` (one set of planned figures with a draft or approved status; the plan stays editable after approval, see Implementation gaps), `BUDGET-010` / `BUDGET-059` (divided by the camp's current members, not by the edition's campers), `BUDGET-022` to `BUDGET-048` (11 starter spending categories; the rest are added by name under `BUDGET-054`), `BUDGET-049` (a contingency percentage, not a category), `BUDGET-019` / `BUDGET-020` (ordinary income categories a camp adds); Requirements section 8 as **records only**: `PAY-010`, `PAY-011`, `PAY-012`, `PAY-018`, `PAY-019`, `PAY-020`, partial `PAY-004` (instalments are any number of recorded amounts; nothing is collected and there is no schedule), and the section's closing line "Administrators must also be able to record EFT, cash or manually reconciled payments"; theme camps only |
| **Owner / Updated**    | Repo maintainers, 2026-12-16 |
| **Depends on**         | Spec 10 (camp statistics, no migration; the last migration before this one is Spec 09's `0036`) |

## Purpose

Port `feature-source` #98 (migration `0037`): a theme camp keeps its budget,
what each member owes the camp and has paid it, and what the camp owes members
who bought things for it, as **records**. The app does not hold, collect,
move or refund money (the current stance pending Decision 009, proposed).
Money moves by EFT between people and the camp's own bank
account; a money person records that it did. This Spec is the ratification
contract for that port (Decision 017).

This is the tracking-only camp-finance slice described in Decision 009's
2026-09-22 update (Ruchir's proposal; Beyers agreed on 2026-09-23 that the
tracking work need not wait on the payment-gateway debate). It does not accept
any of Decision 009's Options A to D, and it MUST NOT be described as settling
them. See Implementation gaps for where it differs from that slice.

## Behaviour (WHAT ships)

All rules are pure functions in `packages/core/src/camp-budget.ts`. The store
(`apps/web/lib/camp-money-store.ts`) loads every fact from the database and
re-decides inside one transaction per write; hiding a control in the UI is
never the boundary.

### Who may (`BUDGET-062`)

- Money is available only on theme camps (`moneyAvailableForGroup`).
  Artworks and mutant vehicles have no money page.
- **Money people** are the structural lead and co-leads (`lead` / `admin`,
  the existing permission backstop) and members holding the new project
  permission **`manage_money`** through a role (`canManageMoney`). The captain
  role kind, locked to every permission, includes it
  (`allProjectPermissions`), and the read path applies that rule to captain
  roles saved before the permission existed (`enforceKindPermissions`).
- Granting a role with `manage_money` counts as an elevating grant, like
  `manage_roles` and `manage_members`: an `assign_roles`-only holder MUST NOT
  hand it out (`roleGrantsElevatedPrivileges`).
- **Every current member** (an active, non-archived membership) sees the
  camp's totals and their own dues and claims. Nobody but the money people
  sees another member's dues, payments or claims (`canViewMemberMoney`).
- A non-member, an archived (former) member, a missing camp and a non-theme
  camp all get the camp's ordinary not-found (`loadMoneyAccess` returns
  `null`), so the page and its actions reveal nothing about a camp's
  existence.

### Budget (`BUDGET-001` to `BUDGET-012`, `BUDGET-054`, `BUDGET-057` to `BUDGET-061`)

- One `camp_budgets` row per camp and edition holds the camp fee
  (`default_dues_cents`), the camp's own free-text payment instructions (at
  most 2,000 characters), a contingency percentage (0 to 50 from the form; the
  database allows 0 to 100) and a status `draft` or `approved`.
- The first time a money person opens any money tab, the camp gets a starter
  list of categories, written once per camp and edition by a compare-and-set
  on `camp_budgets.categories_seeded_at` (`ensureStarterCategories`).
  Spending: Tents & structures, Transport, Power, Water, Kitchen & food,
  Sound, Lighting, Décor, Build, MOOP & strike, Other spending. Income: Camp
  dues, Fundraising, Donations, Grants, Sponsorship, Other
  (`MONEY_STARTER_CATEGORIES`).
- Money people MAY add (up to 40 per edition), rename and remove categories.
  A category used by an entry or claim is archived, never deleted; an unused
  one is deleted. Names are unique per camp and edition, ignoring case and
  spacing, archived names included. The "Camp dues" category (system key
  `dues`) MUST NOT be removed.
- "Edit the plan" sets each live category's planned amount and the
  contingency in one save. Approving moves the budget `draft -> approved` and
  stamps who and when; "Back to draft" moves it back and clears the stamp
  (`decideBudgetAction`). Both are a compare-and-set on the current status, so
  of two money people acting at once one wins.
- **Entries** (`budget_entries`) record actual spending (`committed` or
  `paid`) and actual income (always `paid`; committed income is refused). An
  entry MUST NOT be filed under the dues category (dues come from the Dues
  tab) or under an archived category, except that an entry already filed
  under a removed category stays correctable in place (`decideEntry`).
  Entries MAY be corrected or deleted; both are audited.
- **Derived figures** (`deriveMoneyBooks`), all in whole cents:
  - per category: planned, actual, committed, variance = planned minus
    (actual + committed), forecast = max(planned, actual + committed);
  - spending actual = paid entries plus approved and repaid claims; income
    actual = income entries plus, on the dues category, all dues received;
  - projected spend and income = the sum of the forecasts;
  - contingency = the percentage of **planned** spend;
  - surplus or shortfall = projected income minus projected spend minus
    contingency;
  - cash available = income received minus paid entries minus claims repaid;
  - claims owed = approved claims not yet repaid;
  - cost per camper = projected spend divided by the camp's current,
    non-deleted members, or none when there are none.
- An archived category plans nothing (its planned amount is not counted) but
  keeps its actuals.
- Amounts render as en-ZA rand ("R 1 250,00", "−R 2 025,00") by a fixed
  formatter (`formatRand`), so server and browser agree.

### Dues (`BUDGET-013`, `BUDGET-052`, `PAY-010` to `PAY-012`, `PAY-018`)

- Each member owes the camp fee unless a money person sets an amount for
  them (`member_dues`); setting R 0,00 waives their dues and MUST carry a
  reason. Clearing the amount puts them back on the camp fee.
- A money person **records money in** (`dues_payments`): an amount, the date
  it arrived in the camp's account and an optional note. Any number per
  member, so instalments need no plan. A payment recorded in error is deleted
  (audited) and recorded again.
- Per member: owed, received, outstanding = max(0, owed minus received),
  overpaid, and a status: `awaiting`, `part_paid`, `paid`, `waived` (an amount
  of R 0,00 set for the member) or `no_fee` (on the camp fee while the camp fee
  is still R 0,00, so a new camp does not tell every member they are waived)
  (`duesStatus`).
- A money person who holds `manage_money` only through a role MUST NOT set
  their own dues or record money in for themselves (`own_dues`). A structural
  lead or co-lead MAY, so a camp whose only money person is its lead still
  works (`decideDuesWriteFor`).
- The Dues tab lists every current member, and former members and deleted
  accounts only when the camp's books already name them (an amount set or
  money received) (`onDuesList`), marked as former or "Deleted account".
- Members see their own owed, received and outstanding amounts, their
  payment history (without the money person's note), their existing member
  reference code (`memberships.ref_code`, for example `MAH-M017`) and the
  camp's payment instructions.

### Claims (reimbursements)

- Any current member MAY submit a claim: an amount, a description (at most
  200 characters), optionally a spending category and a receipt. They MAY
  withdraw it (the row is deleted) while it is `submitted`.
- States: `submitted -> approved | rejected`, `approved -> repaid`, and two
  corrections back: `rejected -> submitted` ("Reopen", clears the decision and
  its note) and `repaid -> approved` ("Undo repaid", clears the date)
  (`CLAIM_TRANSITIONS`). An approved claim never goes back to the queue.
- Only a money person MAY approve, reject, mark repaid, reopen or undo
  repaid, and **never on their own claim**, lead or not
  (`decideClaimAction`, `own_claim`). The database backs this with
  `camp_claims_not_decided_by_self` and `camp_claims_not_repaid_by_self`.
- Approval MUST file the claim under a live spending category (the money
  person picks one when the claimant did not, or re-files it). A rejection
  MUST carry a note (at most 500 characters, `RejectClaimInput`), shown to the
  claimant on the claim.
- Every claim decision locks the claim row and compare-and-sets on the status
  it decided from.

### Receipts

- A receipt is a PNG, JPEG, WebP or PDF of at most 4 MB, its type sniffed
  from the bytes (the declared type is ignored) (`checkReceiptUpload`). It is
  uploaded after its record exists, through `POST /api/money/receipts`
  (cross-site requests refused), onto an entry (money people) or the caller's
  own claim while it is `submitted`.
- Receipts are private Vercel Blobs under a per-camp prefix, with the same
  token as profile photos (`BLOB_READ_WRITE_TOKEN`). Without the token,
  uploads are refused with a message and the record is kept without one.
- A receipt is read only through `GET /api/money/receipts/[kind]/[id]`, for a
  money person of that camp or the claim's own current-member claimant
  (`canViewReceipt`). Every refusal is the same 404. Images are served inline
  and PDFs as a download, with `nosniff`, a sandboxing CSP and
  `private, no-store`.

### Audit, notifications, archive and erasure

- Every money write inserts an `audit_events` row in the same transaction,
  with ids, amounts, dates and statuses only, never a description or a note
  (`MONEY_AUDIT`). No screen shows these rows.
- Notifications are in-app only, kind `money`, sent after commit and best
  effort. Members: their dues amount set or changed (a camp fee of R 0,00
  reads "no fee set", never "waived"), money recorded for them, and their
  claim approved, rejected, repaid, reopened or no longer marked repaid. A
  rejection notice does not copy the note. Money people (except the
  claimant): a claim was submitted.
- Archiving a member leaves their money rows untouched.
- Account erasure deletes the person's claim receipts before its transaction
  (a failure stops the erasure, which the next sweep retries), then clears
  claim descriptions and decision notes, dues reasons and payment notes about
  them. Amounts stay and read "Deleted account".

### Money boundary

- There MUST NOT be a pay button, card field, payment link or gateway call on
  any money surface. "Record money in" and "Mark repaid" record EFTs made
  outside the app. The e2e asserts no pay control on either view.
- This is the build's current stance pending Decision 009 (proposed), not a
  settled scope. The existing `payments` table and
  `packages/core/src/payment-tracking.ts` are not used.

## Surfaces

| App | Audience | Notable routes |
| --- | -------- | -------------- |
| `web` | Money people | `/camps/[slug]/money` tabs Budget (plan vs actual by category, figures, entries, approve or back to draft, camp fee, payment instructions), Dues (`?tab=dues`) and Claims (`?tab=claims`, with a status filter) |
| `web` | Every other current member | `/camps/[slug]/money` members' view: the totals card, "Your dues", "Your claims" and the claim form; `?tab=` is ignored |
| `web` | Current members | `/camps/[slug]` Money tile (totals and "You owe R…"; claims waiting for money people) |
| `web` | `manage_roles` holders | Roles editor: "Can manage money" privilege |
| `web` | Money people, claimant | `POST /api/money/receipts`, `GET /api/money/receipts/[kind]/[id]` |
| `org` | none | Only a label for the `money` notification kind; no org surface |

## Database

Additive `0037_camp_money.sql` (byte-identical to the source):

- Enums `budget_category_kind` (`expense`, `income`), `budget_entry_status`
  (`committed`, `paid`), `camp_budget_status` (`draft`, `approved`),
  `camp_claim_status` (`submitted`, `approved`, `rejected`, `repaid`);
  `notification_kind` gains `money`.
- `camp_budgets`: `group_id`, `edition_id` (both cascade),
  `default_dues_cents` (>= 0), `payment_instructions`, `contingency_pct`
  (0 to 100), `status`, `approved_at`, `approved_by_user_id`,
  `categories_seeded_at`, timestamps. Check: approved if and only if
  `approved_at` is set. Unique `(group_id, edition_id)`.
- `budget_categories`: `group_id`, `edition_id`, `kind`, `name`,
  `name_normalized`, `planned_cents` (>= 0), `sort`, `system_key`,
  `archived_at`, timestamps. Unique `(group_id, edition_id,
  name_normalized)`; partial unique `(group_id, edition_id, system_key)` where
  `system_key` is set.
- `budget_entries`: `group_id`, `edition_id`, `category_id` (no action on
  delete), `amount_cents` (> 0), `entry_date`, `description`, `status`
  (default `paid`), `receipt_key` and `receipt_content_type` (both or
  neither), `entered_by_user_id`, timestamps. Indexes on `(group_id,
  edition_id, entry_date)` and `category_id`.
- `member_dues`: `group_id`, `edition_id`, `user_id`, `amount_cents` (>= 0),
  `reason`, `set_by_user_id`, timestamps. Unique `(group_id, edition_id,
  user_id)`; index on `user_id`.
- `dues_payments`: `group_id`, `edition_id`, `user_id`, `amount_cents` (> 0),
  `received_on`, `note`, `recorded_by_user_id`, `created_at`. Indexes on
  `(group_id, edition_id, user_id)` and `user_id`.
- `camp_claims`: `group_id`, `edition_id`, `claimant_user_id`, `category_id`,
  `amount_cents` (> 0), `description`, receipt pair, `status` (default
  `submitted`), `decided_by_user_id`, `decided_at`, `decision_note`,
  `repaid_on`, `repaid_by_user_id`, timestamps. Checks: decided if and only
  if not `submitted`; `repaid_on` if and only if `repaid`; approved or repaid
  has a category; not decided or repaid by the claimant. Indexes on
  `(group_id, edition_id, status)`, `claimant_user_id`, `category_id`.
- Rows are keyed by camp, edition and **user**, not membership, because
  leaving a camp deletes the membership row and the books must outlive it.
  Every user column is `ON DELETE SET NULL`; account erasure keeps the user
  row as a tombstone, so in practice ids stay and the name reads "Deleted
  account".

No backfill and no `UPDATE` of existing rows. `manage_money` lives in the
existing `project_roles.permissions` JSON; no migration for it.

## Out of scope (this PR)

- Bank statement import or CSV matching (part of Ruchir's slice; left out by
  the source owner for this build)
- Any payment gateway, card capture, payment link, payout or refund through
  the app (`PAY-001` to `PAY-009` as transactions, `PAY-015` to `PAY-017`),
  pending Decision 009
- Due dates and instalment schedules (`PAY-013`, `PAY-014`)
- Financial reporting and exports, NPC or PBO bookkeeping, invoice scanning
  (`PAY-021`)
- Org or plug-and-play summary totals (`PNP-002`, `PNP-003`, `PNP-010`); no
  org surface reads these tables
- Village dues and shared village costs (`BUDGET-014`, `BUDGET-055`),
  external-service costs as their own line (`BUDGET-056`), cost assumptions
  (`BUDGET-053`), an editable number of campers (`BUDGET-051`)
- Money for artworks and mutant vehicles
- Viewing an earlier edition's books (the page shows the active edition only)
- Email for `money` notifications
- The source's design canvas frames (M1 to M4)

## Acceptance

- Gate: `pnpm -w exec turbo run lint typecheck test build` for touched workspaces
- E2E (when run): `e2e/specs/camp-lead/camp-money.spec.ts`, three tests:
  the lead's budget, dues and one claim walked with a member and a stranger
  (starter list written once, plan and approve, camp fee and instructions,
  Awaiting then Part paid, the member's view with no tabs and no pay control,
  receipt box without a blob token, own claim not approvable, stranger gets
  not-found); a custom role with "Can manage money" opens the tabs and a
  plain member sees none of them; reopen a rejected claim, undo repaid,
  budget back to draft, and a custom-role money person gets no Reopen on
  their own claim
- Unit: `packages/core/src/__tests__/camp-budget.test.ts`,
  `packages/core/src/__tests__/project-permissions.test.ts`,
  `packages/types/src/__tests__/camp-money.test.ts`,
  `packages/db/src/__tests__/schema-invariants.test.ts`,
  `apps/web/lib/__tests__/camp-money-store.test.ts`,
  `apps/web/lib/__tests__/camp-money-store-paths.test.ts`,
  `apps/web/lib/__tests__/camp-receipt-blob.test.ts`,
  `apps/web/lib/__tests__/money-actions.test.ts`,
  `apps/web/lib/__tests__/money-receipt-routes.test.ts`,
  `apps/web/lib/__tests__/money-view.test.ts`,
  `apps/web/lib/__tests__/account-sanitize-runner.test.ts`,
  `apps/web/lib/__tests__/member-archive-store.test.ts`,
  `packages/ui/src/components/__tests__/tier2-3.test.tsx`
- What the tests do not prove: the store tests run against a database mock
  (`@/test/db-mock`), so row locks, compare-and-set races and the SQL of the
  loaders are exercised only by the e2e, which does not race two money
  people and runs without a blob token (no receipt is stored end to end)
- Spec status -> `implemented` once the feature work merges

## Provenance

`feature-source` `f065be2` (#98); source spec `docs/camp-budget-spec.md`.
Decisions in it are the source owner's (Ryan, 13 and 14 October 2026): the
first build's scope (budget, dues, claims; no bank matching), who sees the
books (open totals, private dues and claims), private receipts, and the
"allow reopen" corrections. Our corpus has no decision record for any of
them; the nearest are the 2026-09-22 Ruchir minutes and Decision 009's update
of that date. Stacked on Spec 10. Code comments that cite
`docs/camp-budget-spec.md` are repointed to this file.

## Implementation gaps / drift

Findings from reading the source code against the source spec and our
Requirements. These are review notes; they do **not** change Behaviour above.

- **Gap (`BUDGET-001` / `BUDGET-002`, section 7 closing line):** Requirements
  says the camp moves "from proposed figures to actual figures without
  deleting or overwriting the original approved budget". Actuals are kept
  apart from the plan, but `setBudgetPlan` does not check the status: planned
  amounts can be changed while the budget is approved, overwriting the
  approved figures in place (the audit row keeps before and after). "Back to
  draft" also clears the approval stamp. Whether an approved plan should be
  frozen, or edits should send it back to draft, is a product call.
- **Drift (source spec vs code, `PAY-013`):** the source spec lists
  `PAY-010` to `PAY-013` as built; there is no due date anywhere in the
  model, so `PAY-013` is not built.
- **Drift (source spec vs code, starters):** the source spec cites
  `BUDGET-022` to `049` for the starter list; the code seeds 11 spending
  starters (`BUDGET-022`, `023`, `026`, `029`, `032`, `035` to `037`, `046` to
  `048`, plus "Other spending") and treats `049` as the contingency
  percentage.
- **Drift (source spec wording, deleted accounts):** the source spec says a
  deleted account's user key "is set null". Erasure keeps the user row as a
  tombstone, so the id stays; "Deleted account" comes from `sanitized_at`
  (`moneyMemberName`). `SET NULL` applies only if a user row is ever deleted.
- **Drift (source spec model):** the source spec shows a claim's receipt as
  required; it is optional in the schema and the form.
- **Difference from the Decision 009 slice (2026-09-22):** Ruchir's slice
  includes bank CSV or EFT matching, "plan vs approved vs actual" and org
  summary totals (budgeted, spent, dues billed and collected, fee, headcount,
  open reimbursements, whether dues cross roughly R100k). This build has
  manual recording only, one planned figure with an approval status, and no
  org surface. Ruchir also asked for a short design note before
  `@quagga/db` tables and said he would build them; whether this port
  replaces that work is for the product owner and Ruchir.
- **Open (`BUDGET-010`):** cost per camper divides by the camp's current
  members, whatever the edition, not by the campers attending this edition.
- **Open (former members):** a member who leaves keeps their dues and claims
  on the books but loses all access to them, including an approved claim
  still owed to them and its receipt.
- **Open (captains):** every existing captain role becomes a money person
  when this ships, without anyone granting it, because captain permissions
  are locked to everything and read through `enforceKindPermissions`.
- **Note (payment instructions):** the camp's own bank details are free text
  shown to every current member, rendered as plain text.
- **Note (`payments` table):** camp dues use their own `dues_payments` table;
  `docs/technical-spec/20-payment-reference-tracking.md` and
  `docs/technical-spec/requirements-coverage.md` sections 7 and 8 carry
  "Spec 11 (in review)" notes in this PR.
- **Note (references):** source code comments cite "AGENTS.md money law",
  the source owner's 26 September 2026 clarification and frames M1 to M4.
  Our `AGENTS.md` has no money law; it lists "camp treasuries/dues as a
  gateway (Decision 009, proposed)" as not currently in scope. In this port
  those comments, and the ones saying a gateway or payment link is "never"
  allowed, say instead that this is the current stance pending Decision 009
  (proposed), pointing at `docs/requirements/decisions-record/` and
  `docs/technical-spec/20-payment-reference-tracking.md`. The camp page
  comment that forbade any budget tile is replaced by one that cites this
  Spec and Decision 009. Frame ids M1 to M4 and canvas node ids are marked
  as the source canvas's; our canvas has no such frames.
