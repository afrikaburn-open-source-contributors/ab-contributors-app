# Registration and review

| Field                  | Value                                                                      |
| ---------------------- | -------------------------------------------------------------------------- |
| **Category**           | Product                                                                    |
| **Doc status**         | Active                                                                     |
| **Normative language** | Descriptive only                                                           |
| **Requirement IDs**    | Partial — `REG-*` (Requirements §14), `PNP-002/003/005/006/007`, `PNP-016–049` |
| **Owner / Updated**    | Repo maintainers, 2026-09-11                                               |

The six-section annual registration wizard and the org review loop — the
most complete part of the platform, and the journey it exists for.

## Implements (Requirements)

| Requirements §                   | IDs                                                                                                                   | Status | Notes                                                                                                                                                                                                            |
| ---------------------------- | --------------------------------------------------------------------------------------------------------------------- | ------ | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| §14 Annual registration      | REG-001, REG-002, REG-004, REG-005, REG-007, REG-011, REG-012, REG-014, REG-018, REG-021, REG-022–028                 | ✅     | The state machine (draft → submitted → under_review → changes_requested → resubmitted → approved/declined), plus withdrawal and reopening                                                                        |
| §14                          | REG-006 (interactivity)                                                                                               | 🚧     | Folded into the free-text participation-plan field; no distinct field                                                                                                                                            |
| §14                          | REG-013, REG-015 (power, fire)                                                                                        | 🚧     | [Spec 17](../specifications/17-registration-power-fire-gas-water.md) (in review): section 4 asks whether a generator comes and whether there is fire, and which kinds (`s4_has_generator`, `s4_has_fire`, `s4_fire_kinds`); no generator size or power source. Extinguisher guidance is derived from the layout, never collected |
| §14                          | REG-020 (safety documentation)                                                                                        | ❌     | Not built. No safety-document field exists in the theme camp registration; Spec 17 does not add one |
| §14                          | REG-016, REG-017 (gas, water)                                                                                         | 🚧     | Spec 17 (in review): a gas or liquid fuel yes/no (`s4_has_gas_or_fuel`) plus an optional camp record (`camp_gas_fuel_records`, `/camps/[slug]/gas-fuel`); a rough water guide (`waterEstimateLitres`), labelled not a water order |
| §14                          | REG-003, REG-008–010, REG-019 (camper list, build/strike plans, ticket requirements)                                  | ❌     | Depend on modules not built elsewhere (camper list — see §4 drift; budget — see [`20-payment-reference-tracking.md`](20-payment-reference-tracking.md); tickets — not in scope, Decision 010 proposed)           |
| §14                          | REG-029, REG-030 (placement allocated, layout approved)                                                               | 🚧     | A staff-assigned erf now exists (org-only) — see [`08-placement-codes-and-erf.md`](08-placement-codes-and-erf.md). Not a status field, and the camp cannot see its own erf                                       |
| §16 Plug-and-play prevention | PNP-003, PNP-005, PNP-006, PNP-007                                                                                    | ✅     | Baseline declarations                                                                                                                                                                                            |
| §16                          | PNP-002 (camp budget)                                                                                                 | 🚧     | One optional integer — see [`20-payment-reference-tracking.md`](20-payment-reference-tracking.md)                                                                                                                |
| §16                          | PNP-016–038 (23 named external-service/specialist categories)                                                         | ❌     | The built supplier-declaration vocabulary is 8 delivery categories (Stretch Tents, Transport, Generators, Firewood, Sound & Lighting, Water, Ice, Other); only "Transport" overlaps the spec's 23-item list      |
| §16                          | PNP-039, PNP-049                                                                                                      | 🚧     | Budget review (one number); year-on-year comparison (reviewer-side only, gated on the registration having a carry-forward source — see [`07-previous-year-carry-forward.md`](07-previous-year-carry-forward.md)) |
| §16                          | PNP-040, PNP-041, PNP-042 (review camper numbers, fees, external services)                                            | ✅     | All three appear on the review screen                                                                                                                                                                            |
| §16                          | PNP-047 (request corrective measures)                                                                                 | ✅     | `request_changes` requires a reason, written to the row the camp reads                                                                                                                                           |
| §16                          | PNP-001, PNP-004, PNP-008–015, PNP-044, PNP-045 (camper list, disclosure-threshold triggers, complaint-driven review) | ❌     | Thresholds (>20 participants, >R100k) are computable from data already collected; nothing evaluates them automatically                                                                                           |

## Drift

> ⚠️ **REG-013/015/020 — technical-spec-stale (overstated).** These were
> previously marked 🚧 partial. Verified on 2026-09-11: `apps/org/lib/queries.ts`
> hardcoded `hasGenerators: false`, `hasOpenFlame: false` and
> `hasFuelStorage: false` for every registration; there was no form field
> behind any of the three, only an always-required Safety Baron officer role
> standing in for "fire exists at every camp eventually." Reclassified as ❌.

_[Spec 17](../specifications/17-registration-power-fire-gas-water.md) (in review) makes the paragraph above
history. Section 4 stores the three gates (`s4_has_generator`, `s4_has_fire`,
`s4_has_gas_or_fuel`, migration `0044`), and `officerTriggersFromRegistration`
in `packages/core/src/officers.ts` maps them to the officer triggers for both
the org status board (`getStatusBoard` in `apps/org/lib/queries.ts`) and the
camp's officer status (`apps/web/lib/roles-store.ts`); an unanswered gate
reads as false. No officer requirement changes. REG-013 and REG-015 move to
🚧; REG-020 stays ❌ (not built)._

## How it is built

- **Two-form model.** AfrikaBurn's real-world process is two forms at
  different times of year: a September application and a January form
  (size, placement, sound, the mandatory layout diagram). The platform
  splits them the same way: `registrations` carries typed columns for the
  September sections, and the January sections ship as an org-authored
  **questionnaire** (see [`10-questionnaire-engine.md`](10-questionnaire-engine.md)) — no
  developer, no deploy, to change what January asks. Only the September
  sections gate submission.
- **Sections**: `identity`, `lnt`, `participation`, `size_logistics`,
  `sound_placement`, `suppliers_commerce` (`SECTION_KEYS`). A section is
  complete when `isSectionComplete` says so, not a manual tick. Word-count
  limits (`packages/core/src/word-count.ts`) apply to free-text fields.
  Layout diagram uploads (up to 4 files) go via Vercel Blob
  (`apps/web/app/api/registration/upload/route.ts`).

  _[Spec 12](../specifications/12-camp-layout-editor.md) (in review, held for Decision 011)
  makes the `size_logistics` area dimensions answer optional when the camp
  has drawn a layout (`registration-sections.ts`, `hasLayout`), never writes
  `s4_area_dimensions` from it, and pins a layout snapshot in the submit and
  resubmit transaction. The uploads stay._

  _[Spec 17](../specifications/17-registration-power-fire-gas-water.md) (in review) adds the three gates and the
  fire kinds follow-up to `size_logistics` completeness
  (`safetyGatesComplete`); stored `completed_sections` are not recomputed
  until the next save. The gates never hold submit: the wizard's submit now
  opens on the Form 1 sections (`isSubmittable`), as the server already did.
  The org review's section 4 shows the gate answers, the water estimate and
  the extinguishers from the pinned layout snapshot to anyone who can open the
  page; the saved gas and fuel record and the Fuel depot field need `read` in
  `registrations` (`apps/org/lib/gas-fuel.ts`)._
- **Supplier declarations** replace free text with a picker from the
  supplier repository (see [`12-suppliers.md`](12-suppliers.md)).
- **State machine** (`packages/core/src/registration-state.ts`): legal
  transitions only, TOCTOU-guarded on write. Reopening a withdrawn
  registration returns a **draft, never the restored approval** — an
  approval handed back without re-review would be a placement nobody
  looked at. Rejection requires a reason, which reaches the camp.
- **Review**: per-section, two-way (`section_reviews` +
  `section_review_replies` — a genuine reply thread, not one-shot
  feedback). Every decision writes an `audit_events` row.
- **Own questionnaire engine, not Google Forms**: this design choice is
  recorded as an engineering decision —
  [`../engineering-decisions/decision-014-questionnaire-engine-over-google-forms.md`](../engineering-decisions/decision-014-questionnaire-engine-over-google-forms.md).

## Flow: the core loop

```mermaid
stateDiagram-v2
    [*] --> draft: camp created
    draft --> submitted: all 6 sections complete
    submitted --> under_review: org opens it
    under_review --> changes_requested: reviewer asks for a fix
    changes_requested --> submitted: camp edits and resubmits
    under_review --> approved
    under_review --> rejected: reason required
    approved --> withdrawn: camp withdraws
    submitted --> withdrawn
    withdrawn --> draft: reopen — approval NOT restored
    approved --> [*]
    rejected --> [*]
```

```mermaid
sequenceDiagram
    participant C as Camp lead
    participant R as Reviewer
    C->>R: submits registration
    R->>C: comment on §lnt — "who is your LNT lead?"
    Note over R: status → changes_requested
    C->>R: reply on the same thread
    C->>R: edits §lnt, resubmits
    R->>C: approves
    Note over C,R: every action lands in auditEvents
```

## Invariants and tests

`isRegistered` entitlement predicate, the submit-gate (all six sections
complete), and the legal-transitions-only state machine are covered in
`packages/core/src/__tests__/registration-{state,sections}.test.ts` and
`apps/org/lib/__tests__/registration-decision-actions.test.ts`.
