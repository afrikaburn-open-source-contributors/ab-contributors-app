# Requirements coverage — gap register

| Field                  | Value                                                                                                                      |
| ---------------------- | -------------------------------------------------------------------------------------------------------------------------- |
| **Category**           | Product                                                                                                                    |
| **Doc status**         | Active                                                                                                                     |
| **Normative language** | Descriptive only — this document reports build status; it does not itself impose requirements                              |
| **Requirement IDs**    | Exhaustive — full 1:1 section mirror of the Requirements. Every section below cites the `PREFIX-NNN` IDs it addresses |
| **Owner / Updated**    | Repo maintainers, 2026-09-11                                                                                               |

Companion to the **Requirements** — the authoritative,
Requirement-ID-tagged source of truth for what the product should do; its
link and the full precedence chain are in
[`../README.md`](../README.md#direction-of-information-travel). That
document says what the product should do; this one says what is built, how,
and what each unbuilt part would actually take. Section numbers match the
Requirements so the two can be read side by side.

This is the App-Spec-shaped **gap register**: a 1:1 mirror by section
number, corrected against the code as of 2026-09-11. For a feature-by-feature
account with routes, tables and tests, see the individual docs under
[`docs/technical-spec/`](README.md) — each is cross-linked from the relevant
section below. Drift (a repo position that opposes an unaccepted Requirements
Decision Record) is flagged in each feature doc, not duplicated here.

| Label            | Meaning here                                     |
| ---------------- | ------------------------------------------------ |
| ✅ **Built**     | Working in the deployed apps, with tests         |
| 🚧 **Partial**   | Some of it works; the rest is named below        |
| ❌ **Not built** | No code, no database tables                      |
| ⚠️ **Blocked**   | Cannot be built yet, and the blocker is not code |

**Three facts that shape every answer below.**

1. **It is live.** Real people's phone numbers, emergency contacts and
   medical notes are in the database. There is no practice copy.
2. **Three apps, one account pool.**
3. **Rules live in one place** (`@quagga/core`), not in hidden buttons.

Diagrams: [`00-architecture.md`](00-architecture.md).

---

## 1. Product purpose 🚧

**Requirement IDs:** 🚧 PURPOSE-001, PURPOSE-002 _(Requirements §1 — the only two tagged bullets; the rest of §1 is narrative)_

Built: identity, camps and rosters, the annual registration and its review
loop, questionnaires, bulletins and notifications, the supplier repository,
an audit trail, wrangler assignment, and an in-app bug reporter — several of
these (suppliers, the reporter, wranglers, bulletins) extend beyond what §1
itself names. Camp shifts are partly built (§6). Not built: the other
camp-operations modules — budgets, tickets, layout.

**Deployment scope note:** the current build is single-organisation
(one seeded `groups.kind='org'` row), single-edition-at-a-time, and
AfrikaBurn-branded by construction (copy, export filenames). "AfrikaBurn or
similar participatory events" in the Requirements own framing is aspirational
multi-tenancy that is not built.

## 2. Core modules — technical state 🚧

**Requirement IDs:** ✅ CORE-009 · 🚧 CORE-001, CORE-003, CORE-005, CORE-010 · ❌ CORE-004, CORE-007, CORE-011 · ⚠️ CORE-002, CORE-006, CORE-008 _(Requirements §2)_

| Module                                | State                                                                           | Doc                                                                                                                                              |
| ------------------------------------- | ------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------ |
| Camper onboarding                     | 🚧                                                                              | [`03-burner-bio-and-profiles.md`](03-burner-bio-and-profiles.md)                                                                                 |
| Camper database / camp list           | ⚠️                                                                              | [`03-burner-bio-and-profiles.md`](03-burner-bio-and-profiles.md), [`04-camps-directory-invites-roster.md`](04-camps-directory-invites-roster.md) |
| Shift management                      | 🚧                                                                              | [Spec 05](../specifications/05-camp-shifts.md)                                                                                                   |
| Budget and financial tracking         | ❌                                                                              | [`20-payment-reference-tracking.md`](20-payment-reference-tracking.md)                                                                           |
| Work Access Pass allocation           | 🚧                                                                              | [`06-registration-and-review.md`](06-registration-and-review.md)                                                                                 |
| Ticket allocation                     | ⚠️                                                                              | —                                                                                                                                                |
| Tent placement under Bedouin tents    | ❌                                                                              | —                                                                                                                                                |
| Placement and layout design           | ⚠️                                                                              | [`08-placement-codes-and-erf.md`](08-placement-codes-and-erf.md)                                                                                 |
| Annual registration and submission    | ✅                                                                              | [`06-registration-and-review.md`](06-registration-and-review.md)                                                                                 |
| Previous-year records and duplication | ✅ _(was 🚧 — corrected 2026-09-11: carry-forward and comparison both shipped)_ | [`07-previous-year-carry-forward.md`](07-previous-year-carry-forward.md)                                                                         |
| Camp reporting and statistics         | ❌                                                                              | [`17-org-status-board.md`](17-org-status-board.md) is a distinct org-side board, not this                                                        |

## 3. Camper onboarding 🚧

**Requirement IDs:** ✅ ONBOARD-019, ONBOARD-020 _(corrected 2026-09-11 — camp-lead-authored blocking questionnaires and per-respondent completion tracking both work)_ · 🚧 ONBOARD-004, ONBOARD-005, ONBOARD-010, ONBOARD-014, ONBOARD-015, ONBOARD-017, ONBOARD-018, ONBOARD-021 · ❌ ONBOARD-001–ONBOARD-003, ONBOARD-006–ONBOARD-009, ONBOARD-011–ONBOARD-013, ONBOARD-016, ONBOARD-022–ONBOARD-028 _(Requirements §3)_

Full detail: [`03-burner-bio-and-profiles.md`](03-burner-bio-and-profiles.md).

**Corrected 2026-09-11**: the previous claim that "camp-lead authorship of
onboarding content is not yet wired" was stale. `apps/web/app/(app)/camps/[slug]/questionnaires/new/page.tsx`
and `packages/core/src/questionnaire-authz.ts` show it is built. Document
upload (ONBOARD-017) also moved from ❌ to 🚧 — a respondent can upload a
file to a questionnaire field, though not as camp-published media.

## 4. Camper database and camp list ⚠️

**Requirement IDs:** ✅ CDB-025, CDB-027, CDB-030, CDB-031, CDB-032, CDB-035, CDB-036, CDB-037, CDB-038, CDB-040, CDB-041, CDB-043 · 🚧 CDB-011–CDB-014, CDB-033, CDB-034, CDB-039, CDB-042 · ❌ CDB-026, CDB-028, CDB-029 · ⚠️ CDB-001–CDB-010, CDB-015–CDB-024 _(Requirements §4)_

Full detail and the Decision 008 drift note: [`03-burner-bio-and-profiles.md`](03-burner-bio-and-profiles.md).

**Corrected 2026-09-11**: CDB-035 (carry returning camper details forward)
moved ❌ → ✅ — shipped. CDB-031/CDB-032 (filter/search campers) moved
✅ → 🚧 — verified: nothing filters or searches _campers_; what exists
filters camps and searches org accounts by username/email. CDB-039 (masked
ID numbers) is 🚧 by convention here but is better read as "not built by
design" — see the drift note in the feature doc; masking is not partially
implemented, it is deliberately replaced by non-exposure.

**Updated by port-wave cluster 3 (Spec 03).** Camp projects now have a
roster (`/camps/[slug]/roster`) for members who hold `view_member_details` —
see [Spec 03](../specifications/03-camp-roster-and-placement-notify.md).

- 🚧 **CDB-011–014** (arrival, departure, build, strike) moved ⚠️ → 🚧: each
  member records them for the current edition on their own membership
  (`membership_logistics`); roster viewers of that project see them. They
  are self-owned, not fields on an admin-managed camper record, so the
  Decision 008 question still stands.
- ✅ **CDB-030** (export camper lists) moved ❌ → ✅: roster CSV export, which
  deliberately carries no phone, emergency contact, ID, medical note or
  email.
- ✅ **CDB-031/032** (filter/search campers) moved 🚧 → ✅: the roster filters
  by structural role, project role and bio status, and searches by name or
  username.
- 🚧 **CDB-033** (identify missing information) moved ❌ → 🚧: the roster
  shows and filters bio completeness (complete / incomplete / none); it does
  not name which fields are missing.
- ❌ **CDB-028** (edit camper records) stays ❌: members edit only their own
  logistics; an admin editing another camper is out of scope.

**Updated by port-wave cluster 4 (Spec 04).** ✅ **CDB-036** (archive campers
without permanently deleting historical records) moved ❌ → ✅: a lead or
co-lead can archive a member, who becomes a former member. Archiving revokes
camp access everywhere (`activeMembership()`), while the row, roles held,
logistics, questionnaire answers and audit trail are kept; restore brings the
person back as a plain member. Known edge cases (restore through an invite,
a questionnaire sent while an archive lands, a lead leaving after archiving
everyone) are listed in
[Spec 04](../specifications/04-archive-former-camp-members.md).

**Spec 16 (in review).** [Spec 16](../specifications/16-member-notes-and-duplicate-hints.md)
ports source `573c436` and `55c2ed4` (migrations `0042`, `0043`). The marks
above move when it merges:

- ✅ **CDB-025** (notes visible only to authorised administrators) moved ❌ → ✅: a project's
  leads, co-leads, captains and `member_notes` holders keep encrypted notes
  about members on the member's profile; the member and other campers never
  see them, which also meets the section's closing line on private
  administrative notes.
- 🚧 **CDB-034** (identify duplicate records) moved ❌ → 🚧: the roster flags
  two current members of one project with similar usernames as a possible
  duplicate, for roster viewers to dismiss. Nothing else is compared, other
  projects are not checked, and nothing is merged.
- Notes add free-text personal data kept by leads with no time limit and
  unaudited reads; see the Spec's implementation gaps for `CDB-040`,
  `CDB-042` and `CDB-043`, whose marks are unchanged. Whether camps need
  admin-managed records still waits on Decision 008.

## 4a. Camper communications

**Requirement IDs:** ❌ COMM-001, COMM-002, COMM-005, COMM-009–COMM-011, COMM-020 · 🚧 COMM-003, COMM-008, COMM-012, COMM-013–COMM-016, COMM-018 · ✅ COMM-004, COMM-006, COMM-007, COMM-017, COMM-019 _(Requirements §4a — added to the Requirements 2026-08-10; absent from earlier versions of this document, which is corrected here)_

- ✅ **COMM-004/005/007** (burner details, bio, home location on request):
  a privacy-gated public profile projection exists — see
  [`03-burner-bio-and-profiles.md`](03-burner-bio-and-profiles.md).
- ✅ **COMM-006** (skills): captured on the bio and projected publicly when
  the burner opts in.
- ✅ **COMM-017/019** (camper-controlled visibility, changeable any time):
  per-field privacy flags, changeable at any time, with hard locks that
  cannot be overridden.
- 🚧 **COMM-003** (selecting a tile opens a shared profile): works from a
  camp roster row; there is no cross-camp people directory to select a tile
  from in the first place.
- 🚧 **COMM-012** (group communications): org → audience broadcasts
  (bulletins) and camp announcements (draft, publish, pin, must-acknowledge)
  exist. Scheduled send ships OFF until something calls
  `/api/announcements/dispatch` (`ANNOUNCEMENT_DISPATCH_ENABLED`) — see
  [`11-bulletins-and-notifications.md`](11-bulletins-and-notifications.md) and
  [Spec 02](../specifications/02-camp-announcements-and-direct-messages.md).
- 🚧 **COMM-013–016** (group formation — shifts, functions, friends):
  custom project roles are the only grouping mechanism — see
  [`05-camp-roles-and-officers.md`](05-camp-roles-and-officers.md).
- ❌ **COMM-001/002** (photo-tile dashboard): blocked on there being no
  photo column on `burner_bios` at all.
- 🚧 **COMM-008** (in-app messaging): one-to-one direct messages between
  burners exist (`/messages`): participant-only reads, blocks, disappearing
  timers, and reports to an org safety queue. There are no group threads — see
  [Spec 02](../specifications/02-camp-announcements-and-direct-messages.md).
- 🚧 **COMM-018** (control over being contacted at all): each burner sets who
  may message them (nobody / camp-mates / anyone) and can block; the
  cross-camp directory this was meant to govern does not exist yet
  (COMM-001/002/020).
- ❌ **COMM-009–011** (calling, video invites, scheduling), **COMM-020**
  (cross-camp Village visibility): not built.

**Updated by port-wave cluster 2 (Spec 02).** COMM-008 and COMM-018 moved from ❌
to 🚧; COMM-012 stays 🚧 with its gap description updated.

**Spec 13 (in review).** [Spec 13](../specifications/13-camp-meetings-and-calendar.md)
ports source `f1b2232` (migration `0039`): camp meetings for the whole camp
or chosen roles, with an https call link, agenda, notes, "who came" and an
`.ics` download, plus a read-only camp calendar. It claims COMM-011 and, in
part, COMM-010 (a call link per meeting, not from a directory). It touches
COMM-012 (in-app notices when a meeting is scheduled, moved or cancelled;
Spec 02 owns it) and SHIFT-019 (the calendar lists the viewer's own shifts;
Spec 05 owns it). Meeting notices are in-app only and ignore contact settings
(COMM-018 is left as a product call). This section's marks are updated when
Spec 13 is approved.

**Spec 14 (in review).** [Spec 14](../specifications/14-camp-teams-and-team-chat.md)
ports source `7752fce` (migrations `0040`, `0041`): the camp's shift teams
become camp teams with a page each, team leads, open or leads-add joining,
and one in-app group chat per team. It claims COMM-014 and, in part,
COMM-008, COMM-012, COMM-013 and COMM-016; COMM-015 (friend groups) and
COMM-020 stay unbuilt. When it merges, "There are no group threads" under
COMM-008 and "custom project roles are the only grouping mechanism" under
COMM-013–016 no longer hold. A lead can add a member to a team and its chat
whatever their contact setting (COMM-018 is left as a product call). This
section's marks are updated when Spec 14 is approved.

## 5. Camper statistics 🚧

**Requirement IDs:** 🚧 STATS-017, STATS-018, STATS-019, STATS-022, STATS-024, STATS-025 · ❌ STATS-001–STATS-016, STATS-020, STATS-021, STATS-023, STATS-026–STATS-031 _(Requirements §5 — distinct from the org-facing status board, [`17-org-status-board.md`](17-org-status-board.md))_

The camp roster shows a stats card (`deriveCampRosterStats`): total campers
(STATS-017), new (STATS-018) and returning (STATS-019) campers from the bio's
first-time flag, completed bios (STATS-022, read as bio completion rather
than an onboarding flow), and build- and strike-team numbers (STATS-024/025)
from members' own logistics. All six are 🚧: the counts still include
deleted (sanitised) accounts — source fix `b3bcb7f` is not ported; see
[Spec 03](../specifications/03-camp-roster-and-placement-notify.md). There
are no per-camper statistics (STATS-001–016), nothing counts shift sign-ups,
and nothing counts things that do not exist yet (fees, tickets, passes).

**Updated by port-wave cluster 3 (Spec 03).** STATS-017/018/019/022/024/025
moved from ❌ to 🚧.

**Spec 10 (in review).** [Spec 10](../specifications/10-camp-statistics.md)
ports source `b3bcb7f`: the roster counts skip deleted accounts, and theme
camps get a camp statistics page and a per-member participation summary.
Spec 10 reads STATS-022 as onboarding completion and STATS-018/019 as camp
tenure, not the bio's first-time flag. This section's marks are updated when
Spec 10 is approved.

## 6. Shift management 🚧

**Requirement IDs:** ✅ SHIFT-001, SHIFT-003–SHIFT-005, SHIFT-008, SHIFT-010, SHIFT-012, SHIFT-013, SHIFT-017–SHIFT-019, SHIFT-021, SHIFT-022, SHIFT-025 · 🚧 SHIFT-002, SHIFT-020 · ❌ SHIFT-006, SHIFT-007, SHIFT-009, SHIFT-011, SHIFT-014–SHIFT-016, SHIFT-023, SHIFT-024, SHIFT-026–SHIFT-029 _(Requirements §6)_

Full detail: [Spec 05](../specifications/05-camp-shifts.md).

**Updated by port-wave cluster 5 (Spec 05).** Shift management moved from ❌
to 🚧 (CORE-003 with it). Structural leads and admins create, edit and delete
shifts (date, start, duration, capacity, optional team and required camp
project role, `open` or `assign` sign-up) and keep a starter team list.
Members see every build, event and strike day, sign up for open shifts, see
their own schedule, hand a shift to a named campmate or offer it for anyone
eligible to take, and get an in-app notice when a lead assigns, removes,
changes or cancels their shift. A replacement must accept and hold any
required role before a spot moves, and the holder stays on the shift until
it does.

- 🚧 **SHIFT-002** (repeating shifts): a lead repeats a shift over a bounded
  run of days (`SHIFT_MAX_REPEAT`), not an open-ended recurrence.
- 🚧 **SHIFT-020** (request a swap): "swap" is a give-away or hand-on to a
  named campmate, not a two-way exchange.
- ❌ **SHIFT-023** (administrator approval for swaps): deferred. Swaps and
  hand-ons need no lead approval in this port; building the approval step
  later is still open.
- ❌ **SHIFT-006/007** (shift lead, free-text skills), **SHIFT-009**
  (compulsory flag), **SHIFT-011** (Village-wide shifts), **SHIFT-014–016**
  (attendance, late cancellations, no-shows), **SHIFT-024** and
  **SHIFT-026–029** (reminders on any channel): not built. A camp project
  role stands in for skills (SHIFT-008).

## 7. Working budget 🚧

**Requirement IDs:** 🚧 BUDGET-001 (one optional integer, `s6ExpectedBudgetZar`) · ❌ BUDGET-002–BUDGET-062 _(Requirements §7)_

See [`20-payment-reference-tracking.md`](20-payment-reference-tracking.md).
No decision record exists at all for §7's broader scope (working budget
tool vs. permanently out of scope) — see the drift note there.

**Spec 11 (in review).** [Spec 11](../specifications/11-camp-budget-dues-and-claims.md)
ports source `f065be2` (migration `0037`): theme camps get a money page with
a budget by category (planned and actual, draft or approved), member dues and
expense claims, as records. Its Requirement IDs list which `BUDGET-*` IDs it
meets fully or in part. The plan stays editable after approval, which the
section's closing line ("without deleting or overwriting the original
approved budget") does not allow; Spec 11 lists this as a gap. Still no
decision record for §7's scope. This section's marks are updated when Spec 11
is approved.

## 8. Camp fees and payment gateway ⚠️

**Requirement IDs:** ❌ PAY-001–PAY-021 _(Requirements §8)_

Full detail and the Decision 009 drift note: [`20-payment-reference-tracking.md`](20-payment-reference-tracking.md).
**Corrected 2026-09-11**: this document previously stated "payments are
recorded — staff reconcile EFT and cash manually." Verified false in the
present tense — `payments` has zero application readers or writers today;
the tracking logic is built and dormant, not active.

**Spec 11 (in review).** [Spec 11](../specifications/11-camp-budget-dues-and-claims.md)
records camp dues and money received in new `member_dues` and
`dues_payments` tables, shows each member their existing
`memberships.ref_code` to quote, and takes any number of recorded
instalments. It covers `PAY-010`–`012` and
`PAY-018`–`020` as records only, and `PAY-004` in part. It does not use the
`payments` table and adds no gateway, card capture, payment link or payout;
`PAY-013` (due dates) is not built. This section's marks are updated when
Spec 11 is approved.

## 9. Work Access Pass allocation 🚧

**Requirement IDs:** 🚧 WAP-001 · ❌ WAP-002–WAP-017 _(Requirements §9)_

_Spec 09 (in review) ports named pass lists, org review and an approved-list
CSV. Its own Requirements table lists which `WAP-*` IDs it meets fully or in
part; this section is updated to match when Spec 09 is approved._

See [`06-registration-and-review.md`](06-registration-and-review.md) and
[`09-exports-and-scheduled-jobs.md`](09-exports-and-scheduled-jobs.md).
WAP-009 (export allocation lists): the placement CSV export carries a
_requested-count_ column per camp, which is not an allocation list — do not
cite the export against WAP-009.

## 10. Ticket allocation ⚠️

**Requirement IDs:** ❌ TICKET-001–TICKET-017 _(Requirements §10 — Quicket remains system of record; governed by Decision 010, proposed)_

Nothing built. See the drift note in [`../roadmap.md`](../roadmap.md) and
`AGENTS.md`'s product-positions section — this is a build stance pending
Decision 010, not a permanent exclusion.

## 11. Theme-camp layout tool ⚠️

**Requirement IDs:** ⚠️ LAYOUT-001–LAYOUT-043 _(Requirements §11 — governed by Decision 011, proposed)_

Camps upload a layout diagram (up to 4 files) and state text placement
preferences at registration. See
[`06-registration-and-review.md`](06-registration-and-review.md) and
[`08-placement-codes-and-erf.md`](08-placement-codes-and-erf.md) for the
drift note on the "no structured geo data exists" premise, which Decision
012's own record contradicts.

**Spec 12 (in review, held for Decision 011).** [Spec 12](../specifications/12-camp-layout-editor.md)
ports source `2484e22` (migration `0038`): a scale layout editor in metres
for theme camps, with a palette of estimated sizes, advisory warnings, a
read-only plan for every current member, and a snapshot pinned on submit
that the org console shows in section 4. It reads no AfrikaBurn map data.
Its Requirement IDs list which `LAYOUT-*` IDs it meets fully or in part.
This section's marks are updated only if Decision 011 is accepted and Spec
12 is approved.

## 12. Private tent placement under Bedouin tents ❌

**Requirement IDs:** ❌ TENT-001–TENT-034 _(Requirements §12 — depends entirely on §11)_

Depends entirely on §11.

**Spec 12 (in review, held for Decision 011).** [Spec 12](../specifications/12-camp-layout-editor.md)
lets a shade structure open as its own covered area where private tents are
placed, with free-text labels only (no link to a member) and warnings for
walkways, support poles, rigging zones and the covered area's edge. No
auto-arrange or capacity estimate (`TENT-011`, `TENT-012`, `TENT-015`,
`TENT-030`–`TENT-034`). Its Requirement IDs list which `TENT-*` IDs it meets.

## 13. AfrikaBurn map and erf placement ⚠️

**Requirement IDs:** 🚧 ERF-017 (a staff-assigned free-text erf/camp-code handle now exists) · ❌ ERF-001–016 · 🚧 ERF-019–023 (the approve/reject/comment/revise loop already exists as the registration review mechanism, reusable once map data is integrated) _(Requirements §13 — governed by Decision 012, proposed)_

Full detail: [`08-placement-codes-and-erf.md`](08-placement-codes-and-erf.md).
**Corrected 2026-09-11**: a staff-assigned, org-only erf/camp-code handle
shipped in the registration-season release. It is not the interactive
map/erf system §13 describes, and the camp side cannot see its own erf at
all — but it is a step this document did not previously record.

## 14. Annual registration and placement submission ✅

**Requirement IDs:** ✅ REG-001, REG-002, REG-004, REG-005, REG-007, REG-011, REG-012, REG-014, REG-018, REG-021, REG-022–REG-028 · 🚧 REG-006, REG-013, REG-015, REG-016, REG-017, REG-029, REG-030 · ❌ REG-003, REG-008, REG-009, REG-010, REG-019, REG-020 _(Requirements §14)_

Full detail: [`06-registration-and-review.md`](06-registration-and-review.md).
**Corrected 2026-09-11**: REG-013/015/020 (power, fire, safety
documentation) moved 🚧 → ❌ — verified no field exists behind any of the
three; `apps/org/lib/queries.ts` hardcodes all three officer-trigger checks
to `false`. REG-029/030 (placement allocated, layout approved) moved
❌ → 🚧 — the staff-assigned erf (§13) is the nearest thing to a placement
status, though it is not a formal status and the camp cannot see it.
Also shipped and now documented: placement CSV export, registration
deadline reminders (built, unscheduled) — see
[`09-exports-and-scheduled-jobs.md`](09-exports-and-scheduled-jobs.md).

**Spec 17 (in review).** [Spec 17](../specifications/17-registration-power-fire-gas-water.md)
ports source `65972d3` (migration `0044`). The marks above move when it
merges, and the 2026-09-11 note that `apps/org/lib/queries.ts` hardcodes the
officer-trigger checks to `false` is then stale: both apps read the section 4
gates through `officerTriggersFromRegistration`.

- 🚧 **REG-013** (power) moved ❌ → 🚧: whether a generator comes, yes or no;
  no size or power source.
- 🚧 **REG-015** (fire) moved ❌ → 🚧: whether there is fire and which kinds;
  extinguisher guidance derived from the layout, nothing collected.
- 🚧 **REG-016** (gas) moved ❌ → 🚧: whether gas or liquid fuel comes, plus
  an optional gas and fuel record; not shared with the Gas app.
- 🚧 **REG-017** (water) moved ❌ → 🚧: a rough water guide from population
  and dates, labelled not a water order.
- **REG-021** (consent and policy confirmations): Spec 17 adds only plain
  policy links beside the gates and records no confirmation, so it is a
  partial contribution; the existing ✅ mark is unchanged.
- **REG-020** (safety documentation) stays ❌, not built.

## 15. Previous-year submissions ✅

**Requirement IDs:** ✅ PREVYR-001, PREVYR-002, PREVYR-003, PREVYR-009, PREVYR-010, PREVYR-011, PREVYR-012, PREVYR-013, PREVYR-014 · 🚧 PREVYR-006, PREVYR-007, PREVYR-008, PREVYR-016, PREVYR-022, PREVYR-024, PREVYR-025 · ❌ PREVYR-004, PREVYR-005, PREVYR-015, PREVYR-017, PREVYR-019–021, PREVYR-023 _(Requirements §15)_

Full detail: [`07-previous-year-carry-forward.md`](07-previous-year-carry-forward.md).

**Corrected 2026-09-11 — this section was the most stale in the previous
version of this document.** It previously read "❌ PREVYR-002–010,
PREVYR-013–025 — nothing forward-carrying exists." Verified: registration
duplication, bio carry-forward, and a reviewer-side year-on-year comparison
all shipped in the registration-season release (before this correction).
The rollover rule (blank every Form-2 field, carry only Form-1) is a
deliberate design choice, not an oversight — see the drift note in the
feature doc.

**Updated by port-wave cluster 1 (Spec 01).** PREVYR-001 (view all previous
submissions), PREVYR-009/010 (year-on-year comparison, changed vs unchanged)
and PREVYR-014 (duplicate from any earlier same-camp submission) are ✅:
`/registration/history`, a chooser for the carry-forward source (any strictly
earlier same-camp edition, whatever its status) and `/registration/changes`.

**Spec 17 (in review).** [Spec 17](../specifications/17-registration-power-fire-gas-water.md)
moves two marks when it merges:

- 🚧 **PREVYR-006** and **PREVYR-007** (carry infrastructure and safety
  information forward) moved ❌ → 🚧: the optional gas and fuel record can be
  started from last edition's saved record as a draft that counts for nothing
  until saved. The section 4 gates do not carry.
- **PREVYR-017**, **PREVYR-019** to **PREVYR-021** (safety certificates,
  insurance, fire and gas documentation) stay ❌, not built.

## 16. Plug-and-play and turnkey prevention 🚧

**Requirement IDs:** ✅ PNP-003, PNP-005, PNP-006, PNP-007, PNP-040, PNP-041, PNP-042, PNP-047 · 🚧 PNP-002, PNP-039, PNP-043, PNP-046, PNP-048, PNP-049 · ❌ PNP-001, PNP-004, PNP-008–PNP-015, PNP-016–PNP-038, PNP-044, PNP-045 _(Requirements §16)_

Full detail: [`06-registration-and-review.md`](06-registration-and-review.md).
**Corrected 2026-09-11**: PNP-040/041/042 (review camper numbers, fees,
external services) and PNP-047 (request corrective measures) all moved
❌ → ✅ — all four appear on the org review screen and `request_changes`
requires a written reason. PNP-016–038 (23 named service/specialist
categories) reclassified 🚧 → ❌ — the built vocabulary is 8 generic
delivery categories; only "Transport" overlaps the spec's list. PNP-049
(cross-year comparison) is genuinely built now but gated on the
registration having a carry-forward source.

## 17. Village functionality ❌

**Requirement IDs:** ❌ VILLAGE-001–VILLAGE-015 _(Requirements §17 — nothing built)_

Not built. **Corrected 2026-09-11**: the previous claim that "the `groups`
schema's group-containing-groups shape is structural readiness" overstates
what exists — `groups` is a single flat table with no group-to-group
relation or parent column; a Village would need both a new `group_kind`
value and a new relation table, neither of which exists today.

## 18. Creative Project Mode 🚧

**Requirement IDs:** ✅ CREATIVE-001, CREATIVE-002, CREATIVE-009, CREATIVE-018, CREATIVE-014, CREATIVE-017, CREATIVE-019 · 🚧 CREATIVE-005, CREATIVE-007 · ❌ CREATIVE-003, CREATIVE-004, CREATIVE-006, CREATIVE-010, CREATIVE-012, CREATIVE-013, CREATIVE-015 · ⚠️ CREATIVE-008, CREATIVE-011, CREATIVE-016 _(Requirements §18)_

Full detail: [`19-creative-projects.md`](19-creative-projects.md).
**Updated by port-wave cluster 1 (Spec 01).** CREATIVE-014 (Work Access
Passes), CREATIVE-017 (safety documents) and CREATIVE-019 (previous-year
duplication) moved ❌ → ✅: projects now carry a WAP request, safety documents
with expiry, and a carry-forward action, and the questionnaire routes mount on
`/artworks` and `/vehicles` (CREATIVE-007 stays 🚧). Known limits, both listed
in the Spec: WAP counts on org review are not capability-gated, and safety
documents are stored as public (unguessable-URL) blobs.

## 19. Permissions and security ✅

**Requirement IDs:** ✅ SEC-001, SEC-002, SEC-010, SEC-011, SEC-012, SEC-013, SEC-014, SEC-015, SEC-016, SEC-021 · 🚧 SEC-005, SEC-006, SEC-007, SEC-009, SEC-017, SEC-019, SEC-020, SEC-023 · ❌ SEC-003, SEC-004, SEC-008, SEC-018, SEC-022 _(Requirements §19)_

Full detail: [`01-auth-and-identity.md`](01-auth-and-identity.md),
[`02-accounts-and-account-security.md`](02-accounts-and-account-security.md),
[`05-camp-roles-and-officers.md`](05-camp-roles-and-officers.md),
[`14-audit-trail-and-medical-access.md`](14-audit-trail-and-medical-access.md),
[`16-org-permissions-and-system-panel.md`](16-org-permissions-and-system-panel.md).

**Corrected 2026-09-11**: SEC-009 (placement coordinator) moved ✅ → 🚧 —
no placement-coordinator role or concept exists in code; a role with that
label could be created as data, but nothing behind it is built, the same
state as SEC-005/006/007. SEC-018 (secure backups) moved 🚧 → ❌ — no
backup policy or code exists; the only "backup" is 2FA backup codes, an
unrelated feature. SEC-004 (Treasurer) and SEC-008 (Shift lead) reclassified
❌ → 🚧 for consistency with SEC-005/006/007, which sit on identical
evidence (a camp can create a custom-role label with that name; nothing
behind the label is built).

## 20. First development release ⚠️

**Requirement IDs:** ✅ RELEASE-001, RELEASE-002, RELEASE-012, RELEASE-013, RELEASE-022, RELEASE-031 · 🚧 RELEASE-003, RELEASE-008, RELEASE-009, RELEASE-021, RELEASE-033 · ⚠️ RELEASE-004, RELEASE-014, RELEASE-016 · ❌ RELEASE-005–RELEASE-007, RELEASE-010, RELEASE-011, RELEASE-015, RELEASE-017–RELEASE-020, RELEASE-023–RELEASE-032 (except 031), RELEASE-034 _(Requirements §20)_

Requirements Phase 1 was written before the current build existed.
**Corrected 2026-09-11**: RELEASE-013 (previous-year duplication) moved
❌ → ✅; RELEASE-031 (supplier management) and RELEASE-022 (organisation
review dashboard) moved ❌ → ✅/🚧 — `apps/suppliers` and the org review
console both exist, which directly contradicted the prior ❌ given this
same document's own §1 already listed the supplier repository as built.

`docs/roadmap.md`'s R0–R3 committed track functions as this repo's proposed
rebaseline of this section, tracked against **Decision 013 (rebaseline
first-release phase scope, proposed)** — it should be read as an input to
that decision, not as a settled replacement for §20.

## 21. Core development principle ✅

**Requirement IDs:** ✅ PRINCIPLE-001–PRINCIPLE-008 _(Requirements §21)_

Held, and visible in the technical choices: the platform records money
without holding it, publishes nothing it was not given permission to
publish, audits access to sensitive things, and asks people for their own
data rather than having administrators enter it for them. Where this
document disagrees with the Requirements — §4 and §8 most sharply — the
disagreement is tracked against **Decision 008** and **Decision 009**
(both proposed), not asserted here as a standing override of the App
Spec's own requirement text.
