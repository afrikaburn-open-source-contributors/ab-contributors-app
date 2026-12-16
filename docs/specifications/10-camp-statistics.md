# Camp statistics page and member participation

| Field                  | Value |
| ---------------------- | ----- |
| **Category**           | Product |
| **Doc status**         | `in review`, reviewed as a Spec in this PR; `approved` before merge; `implemented` when the feature work merges |
| **Normative language** | RFC 2119 / RFC 8174 applies |
| **Requirement IDs**    | `STATS-017`, `STATS-018`, `STATS-019`, `STATS-022`, `STATS-023`, `STATS-024`, `STATS-025`, `STATS-026`, `STATS-027`, `STATS-030`, `STATS-031`, `STATS-011`; partial: `STATS-001` (a count of the bio's attended years, only where the viewer may see that field), `STATS-002` (the year the member joined, not a number of years), `STATS-003` (shift spots held on a day that has passed; there is no attendance record), `STATS-005` / `STATS-006` (this edition's plans only, no history), `STATS-007` (shifts held on this camp in earlier editions only), `STATS-013` (this camp's pass lists only), `STATS-014` (roles held now, not roles held before), `STATS-015` (the bio's skills list); theme camps only |
| **Owner / Updated**    | Repo maintainers, 2026-12-16 |
| **Depends on**         | Spec 09 (`0036`) |

## Purpose

Port `feature-source` #97 (no migration): a camp statistics page at
`/camps/[slug]/stats` and a per-member participation summary. Every figure is
derived from rows the platform already holds; nothing new is asked of
members. This Spec is the ratification contract for that port (Decision 017).

## Behaviour (WHAT ships)

All rules are pure functions in `packages/core/src/camp-stats.ts`. The web
store `apps/web/lib/camp-stats-store.ts` loads rows only after the access
predicate has said yes, and hands them to core.

### Access

- The stats page MUST use the roster's own predicate: `canViewCampStats` is
  `canViewCampRoster` narrowed to `CAMP_STATS_GROUP_KINDS` (`theme_camp`
  only). A viewer therefore needs an active membership of this camp holding
  `view_member_details` (the structural lead and co-leads, or a custom role
  that grants it).
- Anyone else, a slug that does not exist, the org group, an artwork and a
  mutant vehicle MUST get the camp's ordinary not-found (`loadCampStats`
  returns `null`, the page calls `notFound()`). A signed-out visitor is sent to
  sign in. The access gate (`enforceGate`) runs before the store.
- A member's participation summary (`canViewMemberParticipation`) MAY be seen
  by the member themself, or by a roster viewer of the same camp. The subject
  MUST hold an active membership of that camp and MUST NOT be a deleted
  (sanitised) account; otherwise the summary is refused.

### The camp page (`STATS-017` to `STATS-031` as listed)

Every figure is for the active edition unless it says otherwise. Counts only:
`CampStatsView` has no field for a name, phone, emergency contact, ID number
or medical note.

- **People** (`STATS-017`, `018`, `019`): current members; new to this camp
  and returning, from `classifyCampTenure` over camp-held records (membership
  start date and earlier logistics rows), never the bio; first AfrikaBurn ever,
  from this edition's bio first-time flag; former (archived) members as a
  separate count, never in current.
- **Onboarding** (`STATS-022`, `023`): for the most recently created
  onboarding of this edition that is not a draft, how many current members it
  reached and how many completed, are in progress (runner opened) or have not
  started. Waived rows are not counted (`tallyOnboardingCompletion`). Hidden
  when no onboarding was sent.
- **Bios**: complete and incomplete (`isBioComplete`); a member with no bio
  this edition counts as incomplete.
- **Build and strike** (`STATS-024`, `025`): joining build, joining strike and
  arrival not set, from members' own logistics (the same
  `deriveCampRosterStats` the roster card uses). Arrivals per day as a bar
  chart, every day from the first arrival to the last, a day with no arrivals
  shown as 0, each day marked build, event or strike against the edition's
  dates.
- **Shifts** (`STATS-026`, `027`): shifts, spots, filled, open and percent
  filled; the same by team (the lead's team order, "No team" last); shifts with
  an open spot from today to six days on. "Today" is the South African date
  (`campStatsToday`, UTC+2). Hidden when the camp has no shifts this edition.
- **Work Access Passes** (`STATS-030`, `031`): granted, allocated, left
  (granted minus allocated, never below 0), list status, and the number asked
  in a request the org has not answered. Hidden when the project has made no
  request this edition.
- Figures link to the list behind them: the roster (`?status=former`,
  `?bio=complete`, `?bio=incomplete`), shifts (`?team=`, `?day=`), and, only
  when this viewer may open them, the onboarding results
  (`canViewActivationResults`, lead and co-lead) and the passes page
  (`canManageWorkAccessPasses`, lead and co-lead). Each linked page re-checks.

### Who counts

- Current members only, except in the former count.
- A deleted (sanitised) account MUST count in no figure on the stats page and
  on the roster's stats card: not current, not former, not on a shift, not on
  a pass, not in onboarding. `deriveCampRosterStats` skips such rows itself;
  the roster still lists the row so a lead can archive it.
- The roster card's former count (`countFormerMembers`) MUST also leave out
  deleted accounts, so the card and the stats page agree.

### Participation summary (`STATS-001` to `STATS-015` as listed)

Shown in two places:

- On the camp page, "Your participation", for the member themself (theme
  camps only).
- On a burner's profile (`/burners/[id]`), one block per theme camp the
  subject is an active member of and the viewer may view the roster of
  (`loadProfileParticipation`). A plain campmate, a lead of another camp and a
  stranger get no block. A plain member gets no block on their own profile.

Each summary shows:

- **Burns attended** (`STATS-001`): the number of AfrikaBurn years in this
  edition's bio. It MUST be read through the same projection the profile page
  applies (`participationBioView`: own bio in full, otherwise the campmate
  view when the two share a camp and the bio is confirmed, otherwise the
  public view). A field the member keeps private reads "Not shared"; a shared
  but empty list reads 0.
- **With the camp since** (`STATS-002`): an edition year, the earlier of the
  first edition not yet ended when the membership was created and the
  earliest edition the membership has logistics for (`campSinceYear`).
- **Shifts held** this edition and **before** (`STATS-003`, `007`): spots the
  member holds on this camp's shifts whose day has passed. A shift running
  today is not counted.
- **Build and strike** (`STATS-005`, `006`): this edition's plans, if set.
- **Onboarding** (`STATS-011`): completed, in progress or not started; waived;
  "not sent to" them when the camp sent one that did not reach them; "none
  sent" only when the camp sent none this edition.
- **Roles now** (`STATS-014`): structural role and accepted, non-baseline
  project roles of this camp.
- **Skills** (`STATS-015`): from the bio, same projection rule as burns
  attended.
- **Work Access Pass** (`STATS-013`): this edition's list status when the
  member is on this camp's list. A draft list MUST be shown only to a viewer
  who manages passes (lead or co-lead) and never to the member themself; a
  viewer not shown drafts is never told "not on the list". Earlier editions
  list the years the member was on this camp's list once it had left draft.

### Data the store never reads

No query in `camp-stats-store.ts` selects a phone, emergency contact, ID
column or medical note. The participation summary selects only `skills`,
`attended_years`, `privacy_flags` and `completed_at` from the bio
(`participationFields` fills every other bio slot with `null`).

## Surfaces

| App | Audience | Notable routes |
| --- | -------- | -------------- |
| `web` | Roster viewers (lead, co-lead, `view_member_details`) | `/camps/[slug]/stats`; "Statistics" button on `/camps/[slug]`; "All statistics" link on the roster's stats card |
| `web` | The member themself | "Your participation" card on `/camps/[slug]` |
| `web` | Roster viewers of a camp the subject is in | Participation block on `/burners/[id]` |

## Database

None. No migration. Reads existing tables: `memberships`, `users`
(`sanitized_at`), `burner_bios`, `membership_logistics`, `editions`, `shifts`,
`shift_teams`, `shift_assignments`, `registrations` (`wap_list_status`),
`wap_requests`, `wap_allocations` (Spec 09, `0036`), `required_actions`,
`onboarding_progress` (Spec 06, `0035`), `member_role_assignments`,
`project_roles`.

## Out of scope (this PR)

- Shifts missed (`STATS-004`): there is no attendance record.
- Fees paid and outstanding, paid campers (`STATS-009`, `010`, `020`, `021`).
- Tickets (`STATS-012`, `028`, `029`).
- External AfrikaBurn volunteering and training (`STATS-008`, `016`): the
  platform holds no such record.
- Artworks and mutant vehicles.
- Exports, and charts across editions.
- The design canvas frames the source added (C1, C2, C3); our canvas is not
  ported.

## Acceptance

- Gate: `pnpm -w exec turbo run lint typecheck test build` for touched workspaces
- Unit (core): `packages/core/src/__tests__/camp-stats.test.ts` (access,
  every derivation, no name or private field on the view, bio projection never
  wider than the profile, `campSinceYear`, draft and earlier-list rules);
  `packages/core/src/__tests__/camp-roster.test.ts` (a deleted account counts
  in nothing on the roster card)
- Unit (web): `apps/web/lib/__tests__/camp-stats-store.test.ts` (refusals
  before any member row is read, deleted and former members out of current, no
  sensitive column selected, no ambiguous column in the subqueries, the same
  queries for 2 members as for 60, profile blocks per camp);
  `apps/web/lib/__tests__/participation-lines.test.ts`;
  `apps/web/lib/__tests__/roster-store.test.ts` (former count excludes deleted
  accounts)
- E2E (when run): `e2e/specs/camp-lead/camp-stats.spec.ts` (lead reaches the
  page from the camp page and the roster; a plain member gets not-found;
  member sees their own summary and the lead sees the member's; figures move
  when a member joins, sets build and fills a shift spot; a
  `view_member_details` custom role is let in, another camp's lead and a
  signed-out visitor are not). Selector updates in
  `e2e/specs/camp-lead/roles.spec.ts`, `camp-lifecycle.spec.ts` and
  `e2e/specs/camp-member/camp-member-lifecycle.spec.ts`.
- Spec status moves to `implemented` once the feature work merges.

## Provenance

`feature-source` `b3bcb7f` (#97); source spec `docs/camp-stats-spec.md`.
Stacked on Spec 09 (`feature-source` #95, #96).

## Implementation gaps / drift

Review notes from reading the source spec against the code. They do not change
Behaviour above.

- **Decisions without a record here:** the source spec records three choices
  as "Decisions (Ryan, 13 Oct 2026)": a separate stats page per project, its
  audience being roster viewers, and a per-person summary on the profile for
  roster viewers plus the member's own card. Our corpus has no matching
  decision record. Reviewer sign-off on this Spec stands in for one.
- **Widening to custom roles:** a custom role with `view_member_details` sees,
  per member, the onboarding status and the pass list status. The pages
  behind those (onboarding results, passes) are lead and co-lead only. Product
  owner to confirm.
- **Two meanings of "new":** the roster card's "new" and "returning" read the
  bio's first-time flag (first AfrikaBurn ever); the stats page's "new to the
  camp" and "returning" use camp tenure, and shows the first-time count as
  "first burn ever". `requirements-coverage.md` maps `STATS-018` / `019` to the
  roster card's reading. Which one the Requirements mean is a product question.
- **`STATS-022` reading changes:** coverage today reads `STATS-022` as bio
  completion. The stats page reads it as onboarding completion and shows bios
  separately. Coverage should follow.
- **One onboarding only:** Spec 06 allows more than one onboarding per
  edition when started from the preset. The page counts only the most recently
  created one that is not a draft.
- **Earlier passes:** the summary reads "Held one in YEAR" for an earlier list
  that left draft, which includes a list left `submitted` or `returned` and
  never approved. Only `approved` means a pass was issued. Consider filtering
  on `approved`.
- **Source spec wording:** the source spec says burns attended and skills
  show "only if the roster already shows it to this viewer". The roster shows
  neither; the code applies the profile page's projection
  (`participationBioView`). Behaviour above follows the code.
- **"Today":** `campStatsToday` (core, fixed UTC+2) and the shifts view's
  South African date in our open #104 are two helpers for the same thing.
