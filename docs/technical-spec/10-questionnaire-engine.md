# Questionnaire engine

| Field                  | Value                                                                                                                                                                              |
| ---------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| **Category**           | Product                                                                                                                                                                            |
| **Doc status**         | Active                                                                                                                                                                             |
| **Normative language** | Descriptive only — engineering-invented mechanism; the Requirements has no dedicated "questionnaire" section                                                                           |
| **Requirement IDs**    | Partial — `ONBOARD-*`, `REG-*`, `SEC-*`, `COMM-012` (this is repo-extends-spec: the mechanism itself is not named by any Requirements section, though it implements pieces of several) |
| **Owner / Updated**    | Repo maintainers, 2026-12-14                                                                                                                                                       |

A general-purpose questionnaire builder, audience targeting and
notification-gate engine. It is the substrate the Burner Bio, camp
onboarding, the January registration form, and org bulletins-adjacent
required-actions all run on.

## Implements (Requirements)

| Requirements §                | IDs                                                                                                                                                                                                 | Status | Notes                                                                                                                                                                                                           |
| ------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------ | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| §3, §14                   | See [`03-burner-bio-and-profiles.md`](03-burner-bio-and-profiles.md) and [`06-registration-and-review.md`](06-registration-and-review.md) for how this engine implements ONBOARD-* and REG-* pieces | —      | This doc covers the mechanism itself                                                                                                                                                                            |
| §3 Camper onboarding      | ONBOARD-019, ONBOARD-020, ONBOARD-022 (camp onboarding preset)                                                                                                                                      | —      | Mechanism in §"Camp onboarding preset" below; behaviour is Spec [`06-camp-onboarding-preset.md`](../specifications/06-camp-onboarding-preset.md); status stays in [`03-burner-bio-and-profiles.md`](03-burner-bio-and-profiles.md) |
| §4a Camper communications | COMM-012 (group communications)                                                                                                                                                                     | 🚧     | Org → audience only via this engine's activation mechanism; no camp-level broadcast exists here (see [`11-bulletins-and-notifications.md`](11-bulletins-and-notifications.md) for the separate bulletin system) |

## Authoring levels and audiences

Three authoring levels:

1. **Org level — internal**: audience is org members; appears only inside
   the organiser console (a pending-questionnaire gate there, never in the
   participant app).
2. **Org level — outbound**: an audience selector resolving one or more of
   `all_current_burners`, `camp_leads`, `registered_camp_leads`,
   `mv_leads`, `mv_grant_requesters`, `art_leads`, `art_grant_requesters`,
   or `officer:<key>` (every holder of a given officer role across
   registered camps — see
   [`05-camp-roles-and-officers.md`](05-camp-roles-and-officers.md)).
3. **Project level**: authored by a project's lead/admin (or a member
   holding `manage_questionnaires`), targeting the project's own custom
   roles or "everyone."

## Engine mechanics

- A **definition** is a versioned JSON of fields (`questionnaire_definitions`).
- An **activation** = definition × edition × audience spec × options
  (`blocking` bool, `due_at` nullable). Activating resolves the audience at
  send time into `required_actions` rows per targeted user.
- **Notification gates**: on activation, each targeted user gets a
  required-action; if `blocking`, the app routes them to the fill page
  before anything else — the only reachable pages while gated are the fill
  page and sign-out. Non-blocking activations surface as a dashboard banner
  / pending item. An email is also sent via Resend (console-logged when
  unset).
- Submitting responses (`questionnaire_responses`, JSONB by field id) flips
  the required-action to completed.
- **Blocking status is explicit everywhere** a questionnaire surface
  appears: "Required — blocks the app until done" (destructive/warning
  treatment) vs. "Optional" (muted).
- **Completion tracking**: an author-side per-activation list (sent /
  completed / per-user status).
- **Audience resolution is a pure, tested core function**
  (`resolveAudience(spec, editionId)`), returning user ids.

## Surfaces

- **Org console** `/questionnaires`: list, builder, activation flow
  (audience picker with a live resolved-count preview, blocking toggle, due
  date), results view.
- **Participant app** `/camps/[slug]/questionnaires` (lead/admin, or a
  member holding `manage_questionnaires`): the same builder scoped to the
  project.
- **Participant app, member side**: the blocking gate page, or a
  non-blocking "Pending questionnaires" dashboard card.

## Guardrails

- Responses are visible only to the authoring level that sent them — org
  sends to the org console, project sends to that project's leads/admins;
  never cross-project.
- The fewer-forms principle applies to the builder itself: authoring UI
  warns "every question you add is a question someone in the desert has to
  answer."

## Builder v2 — content and question types

Target parity with common form builders, adapted to this platform's
constraints:

- **Content blocks**: section/page break, standalone info text, image block.
  Video is deliberately excluded (no-connectivity culture and file weight).
- **Question types**: short answer, paragraph, single/multi-select
  (including dropdown rendering and "Other…" free text), yes/no, linear
  scale, rating, multiple-choice/checkbox grids, date, time, number, file
  upload.
- **Logic**: per-question required flag, response validation (length,
  regex, numeric range, email/URL presets), min/max selection counts,
  branching (go-to-section based on a radio/dropdown answer).
- **Respondent UX**: multi-page navigation with a progress bar, per-page
  validation, draft autosave, author-set confirmation message, an
  edit-after-submit toggle, an author preview mode.
- **Author features**: duplicate as template, manual close/reopen, a
  response-summary view with per-question charts, CSV export of responses.
- **Explicitly excluded** (the platform makes them irrelevant, or a product
  decision cut them): email-collection lists (accounts + gates + Resend
  cover it), quiz mode/points/answer keys, collaborator sharing (org/camp
  roles cover it), fixed themes, prefilled-link generation, add-ons/scripts,
  embedding.

## Camp onboarding preset

Shipped in #44, governed by Spec
[`06-camp-onboarding-preset.md`](../specifications/06-camp-onboarding-preset.md).
A camp onboarding is an ordinary **project** questionnaire whose definition
carries `preset: "onboarding"`. It uses the definition → activation →
`required_actions` → responses path above; there is no separate table for
onboarding definitions or sends. The pure rules live in
`packages/core/src/camp-onboarding.ts`, persistence in
`apps/web/lib/onboarding-store.ts`, and the server actions in
`apps/web/app/(app)/camps/[slug]/questionnaires/onboarding-actions.ts`.

### The preset and its marker

- `Questionnaire.preset` is an optional enum with one value, `onboarding`
  (`packages/types/src/questionnaire.ts`). `isOnboardingDefinition` reads
  it; the store matches it in SQL on the activation's definition snapshot
  (`definition ->> 'preset' = 'onboarding'`).
- Only the onboarding actions write the marker. The blank camp
  questionnaire action refuses a definition that carries any `preset`
  (`apps/web/app/(app)/camps/[slug]/questionnaires/actions.ts`), and the org
  console strips it in `normalizeDefinition`
  (`apps/org/lib/questionnaires/actions.ts`).
- `buildOnboardingPreset()` returns five info sections (Welcome, Our
  culture, Camp rules, What the camp provides, Build & strike) and a last
  "Before you arrive" section with two required acknowledgements. The title
  defaults to `Welcome to <camp name>` (`onboardingTitleFor`). All of it is
  starter text the lead edits.
- Two block types were added for it: `acknowledgement`, a tick box whose
  only valid value is `true`, so it is always required; and `video_link`, a
  content block holding an `https://` link and a title, never an embed.
- `validateOnboardingDefinition` runs on every save and send. On top of the
  shared structural checks, it requires the marker, normal `questions`
  pages only, no `next` branching and no shuffled sections, only
  `info_block`, `video_link` and `acknowledgement` blocks
  (`ONBOARDING_BLOCK_KINDS`), and the size caps in `ONBOARDING_LIMITS`. It
  does not check that acknowledgements come last.

### Who may author, and creation

- Theme camps only (`ONBOARDING_GROUP_KINDS = ["theme_camp"]`). Every action
  resolves the camp from the slug, refuses any other group kind, and checks
  `canAuthorOnboarding`: `manage_questionnaires` plus the same
  `canAuthorProjectQuestionnaire` audience and `may_block` scope check as
  any camp questionnaire, run against the audience and blocking choice being
  written (and, for an existing draft, the stored ones too).
- **Non-members get a not-found answer.** A caller with no membership in the
  camp gets "Camp not found." (`refusalFor`), the same answer as an unknown
  slug, so the actions cannot be used to learn that a free camp exists.
  Save, send and discard run the author check before they look the draft up
  (`refusalBeforeDraftLookup`); start and carry-forward check before doing
  anything else. The builder page answers `notFound()` for a draft to anyone
  who fails `canAuthorOnboarding`.
- Start (`startOnboardingAction` → `createOnboardingDraft`) writes a
  definition in status `draft` and an activation in status `draft`, in one
  transaction. A draft has no `required_actions`, so it reaches nobody. It
  starts non-blocking, with no due date, and with
  `defaultOnboardingAudience`: everyone in the camp (leads, co-leads and
  members, new and returning).
- The lead edits it in the builder at
  `/camps/[slug]/questionnaires/onboarding/[activationId]`. Autosave is a
  compare-and-set on `status = 'draft'`, so a sent onboarding can no longer
  be edited. A draft can be discarded (deleted); a sent one cannot, only
  closed. The camp's close action refuses a draft ("discard the draft
  instead").

### Audience narrowing

`ProjectAudience` gained two optional filters
(`packages/types/src/audience.ts`): `tenure` (`new` / `returning`) and
`structuralRoles` (`lead` / `admin` / `member`). Both only remove people from
what `mode`/`roleIds` reach, and an absent filter means no filter, so
audiences stored before them resolve as before. `resolveAudience` applies
them before the everyone/roles branches (`packages/core/src/audience.ts`). A
membership with no tenure tag never matches a tenure filter.

Tenure is relative to **this camp**, never to AfrikaBurn
(`classifyCampTenure`). Someone is `returning` if their membership began on
or before the last day of the most recent earlier edition, or if it holds
logistics for an earlier edition; otherwise `new`. It reads only camp-held
records (`apps/web/lib/camp-tenure.ts`), never the bio. Leaving a camp
deletes the membership, so someone who left and rejoined reads as new.

### Sending and the gate

- `sendOnboardingDraft` moves the activation from `draft` to `open`,
  publishes the definition and writes one `required_action` per resolved
  member, in one transaction. The claim only succeeds if the draft is still
  the exact row that was authorised (`updatedAt` matches), so a double-click
  or a save in between sends once or not at all. A draft written for an
  earlier edition is refused.
- From there it is the ordinary engine: a blocking onboarding is the hard
  gate described under Engine mechanics, and a non-blocking one appears in
  the pending list. The inbox row and email say "onboarding", and a blocking
  one says it blocks the app, never registration
  (`onboardingReleasedNotification`, `notifyQuestionnaireTargets`).
- Members fill it on the ordinary page `/questionnaires/[activationId]`, one
  section per step. A step with acknowledgements cannot be left until every
  box on it is ticked. The page tells them their camp's leads can see how
  far they have got.
- **Late joiners**: after an invite join commits, `completeInviteJoin`
  (`apps/web/lib/invite-flow.ts`) calls `deliverOpenOnboardingsToNewMember`,
  which re-resolves each open onboarding's audience for the active edition
  and adds an action only if the newcomer is in it. It is best-effort and
  never fails the join. A former member who rejoins has their waived row set
  back to pending. This runs only on the invite-join path.

### Progress and completion

- Table `onboarding_progress` (migration `0035_onboarding_progress.sql`):
  `activation_id`, `user_id`, `opened_at`, `acknowledged` (jsonb array of
  acknowledgement ids), `updated_at`; unique on `(activation_id, user_id)`,
  cascading from the activation and the user. It is kept apart from
  `questionnaire_responses` so nothing that reads answers sees partial
  progress.
- The runner reports the ticked boxes after a short debounce, once on
  opening and again whenever the ticks change
  (`saveOnboardingProgressAction`). The store accepts a report
  only for an open onboarding where the caller holds a pending action, and
  keeps only ids of that onboarding's own boxes (`clampOnboardingProgress`).
  `opened_at` is set by the first report and never moved. Saved ticks come
  back ticked on another device.
- Totals come first (`getOnboardingCompletion`,
  `tallyOnboardingCompletion`): complete, outstanding, in progress, and
  new/returning splits. The onboarding's card in the camp questionnaire list
  shows them to anyone who can open that list (`manage_questionnaires`).
  The results page, which for an onboarding shows this completion view in
  place of the per-person response table, is for the camp's leads and
  co-leads only (`canViewActivationResults`). Names are loaded there only
  when asked for with `?names=all|complete|incomplete`; without it the names
  query is not run. Only current members count: rows are joined to active
  memberships and waived rows are excluded.

### Carry-forward

- The camp's questionnaire list offers last edition's onboarding when this
  edition has none. The source is the most recent onboarding this camp sent
  (open or closed) for an earlier edition; drafts never qualify
  (`findOnboardingCarrySource`).
- Carrying (`carryForwardOnboardingAction`) creates a new **draft** for the
  active edition. Sections, video links, acknowledgements, audience and
  blocking come across; the due date is cleared, no ticks or answers are
  copied, and custom roles the camp has since deleted drop out of the
  audience. Nothing is sent until the lead sends it.
- **One onboarding per edition is enforced on carry-forward only.** The
  carry action refuses if the edition already has any onboarding, draft or
  sent. Starting from the preset has no such check. The carry check is a
  read then an insert with no lock or unique index, so a double-click can
  still make two drafts (never two sends).

### Rules #44 added for all camp questionnaires

- **Answers to a closed send are refused.** Closing a camp questionnaire
  sets its pending `required_actions` to `expired`. `submitResponse`
  (`apps/web/lib/questionnaire-store.ts`) now refuses an `expired` action,
  as it already refused `waived`, and the fill page shows "This was closed"
  in place of the form. This applies to every camp questionnaire, not only
  onboarding.
- **The org status board no longer lists camp questionnaires.** Its
  questionnaire completion query counts only open activations with
  `authored_scope = 'org'` (`getStatusBoard` in `apps/org/lib/queries.ts`),
  so a camp's questionnaire titles and completion numbers stay with that
  camp's leads (see Guardrails).
- Acknowledgements are tallied like yes/no answers in the shared results
  aggregation (`packages/core/src/questionnaire-results.ts`).

### Out of scope here

Artwork, mutant-vehicle, village and org onboarding presets; video hosting
and document upload; payment content; anything the registration flow reads.
See Spec 06's Out of scope.

## Invariants and tests

`packages/core/src/__tests__/{questionnaire-engine,questionnaire-activation,questionnaire-authz,questionnaire-snapshot,questionnaire-grid}.test.ts`.

Onboarding preset:
`packages/core/src/__tests__/{camp-onboarding,audience-narrowing}.test.ts`,
`packages/types/src/__tests__/onboarding-blocks.test.ts`,
`apps/web/lib/__tests__/{onboarding-store,onboarding-actions,onboarding-model,camp-tenure}.test.ts`,
the closed-send case in `apps/web/lib/__tests__/questionnaire-store.test.ts`,
and the persona spec `e2e/specs/camp-lead/onboarding.spec.ts`.
