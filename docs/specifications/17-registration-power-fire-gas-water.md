# Registration power, fire, gas and water

| Field                  | Value |
| ---------------------- | ----- |
| **Category**           | Product |
| **Doc status**         | `in review`, reviewed as a Spec in this PR; `approved` before merge; `implemented` when the feature work merges |
| **Normative language** | RFC 2119 / RFC 8174 applies |
| **Requirement IDs**    | Partial: `REG-013` (whether a generator comes; no size or power source), `REG-015` (whether there is fire, and which kinds; extinguisher guidance derived from the layout), `REG-016` (whether gas or liquid fuel comes, plus an optional gas and fuel record), `REG-017` (a rough water guide, not a water requirement or order), `REG-021` (policy links only; nothing is confirmed), `PREVYR-006` / `PREVYR-007` (the gas and fuel record carries forward as a draft; the gates do not). Not built here: `REG-020`, `PREVYR-017`, `PREVYR-019`, `PREVYR-020`, `PREVYR-021` (see Out of scope). Reads, does not implement: `LAYOUT-021`, `LAYOUT-024`, `LAYOUT-025` |
| **Owner / Updated**    | Repo maintainers, 2026-12-16 |
| **Depends on**         | Spec 16 (`0043`); reads the camp layout and layout snapshots from Spec 12 (`0038`) |

## Purpose

Port `feature-source` #117 (migration `0044`), designed in source #116: three
yes/no questions about power, fire and gas or fuel in registration section 4,
a follow-up on the kinds of fire, an optional camp record of the gas and fuel
a camp brings, and read-outs the app works out without asking (a rough water
guide and the extinguishers a layout implies). It also makes officer status
read the real answers instead of a hard-coded "no". This Spec is the
ratification contract for that port (Decision 017).

The scope comes from decisions the source owner, Ryan, took on 18 Oct 2026
after asking the Theme Camps portfolio what they use
(`docs/registration-safety-spec.md`, "Decisions (Ryan, 18 Oct 2026)", in the
source repo). Our corpus has no decision record for any of them. Where this
Spec depends on one, it says so.

## Behaviour (WHAT ships)

Rules are pure functions in `packages/core/src/registration-safety.ts`;
shapes and the fire kind keys are in `packages/types/src/registration-safety.ts`.
Server code re-reads the facts it decides on; the UI is never the boundary.

### The three gates and the fire follow-up (section 4)

- Section 4 (Camp Size and Logistics, a Form 2 section) MUST ask three yes/no
  gates: G1 "Will you bring a generator?", G2 "Will your camp have any
  fire?", G3 "Will you bring LPG gas or liquid fuel (petrol, diesel,
  paraffin)?". When G2 is yes it MUST ask G2a "Which kinds of fire?" with at
  least one kind.
- Fire kinds are stored as stable keys: `braai_brazier`, `fire_pit`,
  `burn_barrel`, `gas_cooking_heating`, `flame_effect`, `fire_performance`,
  `other` (`FireKind`). The registration action accepts only these keys
  (`apps/web/app/(app)/camps/[slug]/registration/actions.ts`, `s4FireKinds`).
- Answering G2 = no MUST clear the stored kinds (`normalizeFireAnswer`,
  called in `saveRegistrationDraft`).
- The `size_logistics` completeness predicate now also requires G1 to G3, and
  G2a when G2 is yes (`safetyGatesComplete` in
  `packages/core/src/registration-sections.ts`). Stored `completed_sections`
  are not recomputed: a row marked complete before this change stays so until
  its next save.
- The gates MUST NOT hold submit. The wizard's submit button now opens on the
  Form 1 sections (`isSubmittable` / `missingSections`), the same gate the
  server already applies. Before this port the wizard asked for all six
  sections on the client.
- The gates are Form 2 answers and are not carried into a new edition
  (`NON_CARRIED_FIELDS` is derived from Form 2). They appear in the
  year-on-year diff, with fire kinds shown as labels (`displayValueForField`).
- Layout suggestions: when the camp's live layout has a `generator`,
  `fire-pit` or `gas-storage` object, the matching gate is shown as Yes with
  "Filled in from your layout" (`suggestGatesFromLayout`). A suggestion is not
  an answer: nothing is written until the camp saves section 4
  (`adoptGateSuggestions`), and the layout never suggests No or changes a saved
  answer.
- Policy links (`SAFETY_POLICY_LINKS`) sit with each gate and at the foot of
  section 4: Generator policy, "Fire, Fire Safety", Gas and Fuel Storage policy,
  Theme Camp Safety Checklist, Be Waterwise. They are plain links. Nothing
  records that a policy was read.

### Officer status

- `officerTriggersFromRegistration` maps G1, G2 and G3 to `hasGenerators`,
  `hasOpenFlame` and `hasFuelStorage` (null reads as false). The org status
  board (`apps/org/lib/queries.ts`, `getStatusBoard`) and the camp's officer
  status (`apps/web/lib/roles-store.ts`) both use it.
- No officer requirement changes: `officerRequirements` ignores the three
  flags, and the fire safety officer stays required for every camp.

### Derived read-outs (never asked)

- Water guide (`waterEstimateLitres`): 5 L a person a day x expected
  population x days from first arrival to the edition's end date, inclusive,
  rounded to 5 L. Null when population or arrival is missing. Shown under the
  population field in section 4, on the camp dashboard's gas and fuel tile and
  as "Water estimate" in the org review. It MUST be labelled a rough guide and
  not a water order.
- Extinguishers (`extinguisherEstimate`), from the layout only: for every
  covered structure (catalogue entries with `nestable: true`), 2 x 4.5 kg DCP
  for each 100 m2, or part of 100 m2, of its footprint; for every
  `generator`, 1 x 1.5 kg close by. Private tents and fuel trailers are not
  counted. The count always comes with "Extinguishers must be serviced. The
  Safety Officer checks them on site." Nothing about extinguishers is
  collected or stored. The app never suggests buckets of sand (Ryan's
  decision).
- Camp surfaces compute extinguishers from the live layout: an Extinguishers
  card in the layout editor and the read-only layout view, and a guidance box
  in section 4. The org review computes them from the latest pinned layout
  snapshot only, and leaves them out with no snapshot.

### Gas and fuel record (optional camp record)

- Route `/camps/[slug]/gas-fuel`, theme camps only (the layout's
  `layoutAvailableForGroup`), one record per registration. Linked from section
  4 when G3 is yes and from a dashboard tile. It is never required and never
  counts towards registration completeness.
- Fields: LPG rows of bottle size (3, 5, 9, 14, 19 or 48 kg offered) and
  count, 20 L jerry cans, 200 L barrels, fuel trailers, and a note of up to
  500 characters. Totals are computed, never stored.
- Every current member MAY read it; only leads, co-leads and holders of
  `manage_layout` MAY save it (`canViewGasFuelRecord`,
  `canEditGasFuelRecord`). The save re-decides this inside its transaction.
- Carry-forward: an editor with no record this edition MAY copy the most
  recent earlier edition's saved record in as a draft ("Start from {year}").
  A draft counts for nothing (no tile, section 4 line, org review field or
  notice) until saved.
- Fuel depot advice (`fuelDepotItems`, `fuelDepotAdvice`) is true when total
  LPG is more than 90 kg, jerry cans are more than 2, or there is any 200 L
  barrel or fuel trailer. Exactly 90 kg is within the limit.
- "The policy allows at most 100 kg of gas per camp" is shown inside the depot
  warning only (`GAS_POLICY_MAX_KG`). It is advice. A record over 100 kg saves
  without error.
- Notices, edge-triggered (`decideFuelDepotNotice`): a non-draft save that
  turns the advice from false to true MUST send one in-app notice to each
  active lead and admin of the camp, and to the assigned wrangler if there is
  one. A save that turns it false clears both stamps, so a later return to
  true sends again. With no wrangler yet, assigning one later sends the
  wrangler's copy (`notifyDeferredFuelDepot` in
  `apps/org/lib/actions/wranglers.ts`); reassigning to a different wrangler
  sends the new one a copy. A wrangler who also leads the camp gets the
  wrangler copy only. Notices use kind `wrangler`, `origin: "system"`, carry
  no amounts, and send no immediate email. A notice failure never rolls back
  the save or the assignment.
- Saves and wrangler assignment both lock the registration row `FOR UPDATE`,
  so a save and an assignment cannot both miss the wrangler copy.

### Org review

- Section 4 of `apps/org/app/(console)/registrations/[id]/page.tsx` adds
  Generator, Fire (with kinds), Gas or fuel, Water estimate, Extinguishers
  (from layout) and Structures (from the pinned layout) for anyone who can
  open the page; unanswered gates read "Not answered yet (Form 2)". It adds
  Fuel depot and Gas and fuel record only when a saved record exists and the
  actor has `read` in the `registrations` domain (`getSavedGasFuelForReview`
  in `apps/org/lib/gas-fuel.ts`).

### Smaller changes carried by the same commit

- The dashboard's disabled "Water / Ice / Gas" tile is retitled "Water, ice &
  gas orders" (still "Pending AB, separate delivery apps").
- The notification reads now project `origin`, so system notices are not
  credited to AfrikaBurn in the inbox.
- `apps/web` vitest also runs `components/**/__tests__` (render checks).
- The seeded Form 2 questionnaire gains `has_generator`, `has_fire`,
  `fire_kinds` and `has_gas_or_fuel`, and `mapForm2Answers` gains an
  `invalid` list.

## Surfaces

| App | Audience | Notable routes |
| --- | -------- | -------------- |
| `web` | Camp leads and editors of the registration | `/camps/[slug]/registration` section 4 (gates, water guide, extinguisher guidance, record link) |
| `web` | Camp members (read), leads, co-leads, `manage_layout` (edit) | `/camps/[slug]/gas-fuel`; dashboard tile on `/camps/[slug]` |
| `web` | Camp members with layout access | Extinguishers card in the layout editor and read-only layout view |
| `web` | Camp leads and admins | In-app fuel depot notice |
| `org` | Console users who can open a registration; record fields need `read` in `registrations` | `/registrations/[id]` section 4; status board officer triggers |
| `org` | Wranglers | In-app fuel depot notice, on save or on assignment |

## Database

Additive, generated `0044_rainy_peter_quill.sql`; no backfill and no
`UPDATE` of existing rows:

- `registrations` gains `s4_has_generator boolean`, `s4_has_fire boolean`,
  `s4_fire_kinds jsonb`, `s4_has_gas_or_fuel boolean`, all nullable with no
  default (null means not answered).
- New table `camp_gas_fuel_records`: `id` uuid primary key,
  `registration_id` uuid not null (foreign key to `registrations`, on delete
  cascade), `record` jsonb not null, `is_draft` boolean not null default
  false, `camp_notified_at` and `wrangler_notified_at` timestamptz,
  `updated_by_user_id` uuid (foreign key to `users`, on delete set null),
  `created_at`, `updated_at`.
- Unique index `camp_gas_fuel_records_registration_idx` on
  `registration_id`.
- No enum change (the notice reuses `wrangler`). The migration, its snapshot
  and the journal entry MUST stay byte-identical to the source.

## Out of scope (this PR)

- Safety document upload, expiry and certificate tracking for theme camps
  (`REG-020`, `PREVYR-017`, `PREVYR-019` to `PREVYR-021`), and certificate
  carry-forward. The source records this as Ryan's decision ("Safety
  documents: none"); our corpus has no decision record for it, so here these
  requirements stay not built, not "out by decision". The artwork and vehicle
  safety documents of Spec 01 (`registration_safety_documents`) are untouched.
- Policy read confirmations (`REG-021` beyond links).
- Generator size, main power source, fuel litres, a carbon estimate, a
  grey-water question and the water order.
- Gas ordering and delivery, which belong to the separate Gas app.
- Sharing the record's LPG rows with the Gas app so a camp types its own
  cylinders once (product owner decision of 16 Dec 2026; needs the Gas
  app's shared spine, its open item S2).
- Any routing of flame effects to FAST, and any on-site use.
- Wiring `mapForm2Answers` into the apps; until then the wizard is the only
  path that writes the gates.
- The source's design canvas frames and `docs/technical-spec.md` changes.

## Acceptance

- Gate: `pnpm -w exec turbo run lint typecheck test build` for touched
  workspaces.
- Unit, core: `packages/core/src/__tests__/registration-safety.test.ts`,
  `form-2.test.ts`, `officers.test.ts`, `registration-sections.test.ts`;
  `packages/db/src/__tests__/form-2-template.test.ts`;
  `packages/ui/src/components/__tests__/registration-changes.test.tsx`.
- Unit, web: `apps/web/lib/__tests__/gas-fuel-store.test.ts`,
  `registration-store.test.ts`, `roles-store.test.ts`,
  `notifications-inbox.test.ts`;
  `apps/web/components/gas-fuel/__tests__/gas-fuel-form.test.ts`,
  `apps/web/components/layout-view/__tests__/extinguishers-card.test.ts`,
  `apps/web/components/registration/__tests__/extinguisher-heading.test.ts`.
- Unit, org: `apps/org/lib/__tests__/gas-fuel.test.ts`,
  `registration-safety-review.test.ts`, `wrangler-actions.test.ts`,
  `queries-projection.test.ts`.
- E2E (when run): `e2e/specs/camp-lead/registration-safety.spec.ts`,
  `e2e/specs/org-staff/registration-safety-review.spec.ts`, plus the updated
  `e2e/specs/camp-lead/registration.spec.ts` and
  `camp-layout-view.spec.ts`.
- Spec status moves to `implemented` once the feature work merges, with
  as-built notes in `docs/technical-spec/06-registration-and-review.md`,
  `07-previous-year-carry-forward.md`, `05-camp-roles-and-officers.md`,
  `13-wranglers.md` and `requirements-coverage.md`.

## Provenance

`feature-source` `65972d3` ("feat(core,db,web,org): add power, fire, gas and
water to registration (#117)"), designed in `73b8333` (#116). Source spec:
`docs/registration-safety-spec.md`, section "Decisions (Ryan, 18 Oct 2026)"
and "Open points for AfrikaBurn". Stacked on Spec 16.

## Implementation gaps / drift

- **Gas threshold.** Code: depot advice when LPG is more than 90 kg
  (`FUEL_DEPOT_GAS_KG`), more than 2 jerry cans, or any barrel or trailer; a
  100 kg maximum is shown as advice only. Our sources disagree: the Gas and
  Fuel Storage policy says no camp may hold more than 100 kg and at most
  2 x 20 L of fuel; the Safety Checklist and Theme Camps Guide say over 90 kg
  goes to the fuel dump; `suppliers.md` says over 19 kg and 50 L. Our product
  owner's answer of 14 Dec 2026 (relayed to this review, not yet in our
  corpus) is 100 kg per camp, enforced through the Gas app's delivery
  schedule. The 90 kg trigger is the source's choice, not ours.
- **Gas app overlap: ask in both, type once (not built).** The record's LPG
  rows ask for bottle sizes and counts. The Gas app asks for the same
  bottles: its decision 003 (accepted 14 Dec 2026) counts a camp's own
  cylinders towards the 100 kg limit, declared when the camp orders. Our
  product owner decided on 16 Dec 2026 that both apps keep their questions,
  and that data is shared across the apps where it makes sense, so a camp
  types it only once. This PR ports the record as the source built it and
  does not share it: there is no link between the two apps yet. The Gas
  app's open item S2 ("the shared spine", what the Contributors App exposes
  beyond login and camps) is where the sharing would be agreed. Until it is
  built, a camp that fills in the record and orders gas types its own
  cylinders twice. The notices go to the camp's theme camp wrangler, not a
  gas wrangler.
- **Decisions without a record in our corpus.** Ryan's decisions 1 to 10
  (for example generator yes or no only, no safety documents, links without
  read checks, extinguishers derived per 100 m2 of each structure, no sand
  buckets) were taken with the Theme Camps portfolio. Our requirements still
  list `REG-020` and `PREVYR-017`, `PREVYR-019` to `PREVYR-021`.
- **Open points the source left for AfrikaBurn:** the extinguisher rule (per
  structure per started 100 m2, and whether private tents count), one 1.5 kg
  extinguisher per generator, the thresholds above, the fire kinds list, and
  FAST for flame effects.
- **Section 4 completeness.** Existing registrations marked
  `size_logistics` complete keep that mark until the next save, then drop to
  in progress until the gates are answered. Intended by the source; no
  backfill.
- **Seeded Form 2.** A fresh database's seeded Form 2 asks the gates, while
  `mapForm2Answers` is not wired into the apps, so those answers reach no
  column. Production Form 2 is data and is not changed by this port.
- **Org review audience.** The gate answers, water estimate and extinguisher
  rows are shown to any console user who can open the review page; only the
  saved record and the Fuel depot field need `read` in `registrations`.
- **Code comments** cite `docs/registration-safety-spec.md`, "epic #49" (a
  source issue; our #49 is a different issue) and design frame ids. The port
  points them at this Spec (and at Spec 12 for the layout snapshot
  decisions), drops "epic #49", writes source PR numbers as
  "feature-source PR #117" and marks frame ids as the source canvas's.
  Nothing else differs from the source.
