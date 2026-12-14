# Requirements Change Record

Parent page: [Requirements](requirements.md)

> **This log records changes to [`requirements.md`](requirements.md) only** — what the official spec now says, why it changed, and which requirements or sections that affects.
>
> Do **not** log meeting minutes, decision-record updates, member-list or links edits, or other corpus housekeeping here. Those belong in their own files.
>
> Keep entries to the point. Skip narration of how the change was made (sync mechanics, tooling steps, export artifacts).

| Date | Description of Change |
| --- | --- |
| 29/07/2026 | Initial Spec provided |
| 29/07/2026 | Kick-off alignment updates (development direction, offline scope, open architecture question) |
| 29/07/2026 | MVP gap-analysis reconciliation: implementation-status section, group-chat annotations |
| 29/07/2026 | Spec-wide implementation weaving: per-feature status labels (implemented / in progress / not implemented / at risk) embedded in every major feature section |
| 05/08/2026 | Introduced requirement ID system: every specification bullet tagged with a stable `PREFIX-NNN` ID; added Requirement ID Conventions section and companion Requirement Index |
| 10/08/2026 | Pulled new "4a. Camper Communications" section from Superhuman (untagged narrative idea, no requirement IDs yet) |
| 10/08/2026 | Cleaned up spelling/grammar in "4a. Camper Communications" (meaning unchanged) |
| 10/08/2026 | Formalized "4a. Camper Communications" into grouped requirements with new `COMM` prefix (COMM-001–020); added to Requirement Index |
| 11/08/2026 | Corrected Requirement ID Conventions prefix rule to cover lettered subsections (e.g. 4a), per PR #25 review |
| 11/08/2026 | Flagged unresolved visibility/permission ambiguity between COMM-001, COMM-002, COMM-017–COMM-019, and COMM-020 with inline cross-references; no decision recorded, detail to follow later |
| 10/09/2026 | Section 8 MVP-observation note replaced with a pointer to Decision 009; Section 13 flagged a new open ambiguity on cross-module erf propagation (ERF-019) |
| 19/09/2026 | §11 / §13 context notes: GIS workshops held, Decision 012 stays proposed, 2027 spatial work is Container App integration (Decision 016) not the layout tool; §16 context notes Graeme's unratified large-camp enforcement idea. No requirement IDs added, changed, or removed |
| 19/09/2026 | §16 context notes the ~30-person unratified variant alongside existing >20. `PNP-009` unchanged |
| 08/10/2026 | §7 context note: Ruchir camp-finance first-slice proposal (Decision 009); §18 context note: Scheepers project-abstraction insight. No requirement IDs added, changed, or removed |
| 08/10/2026 | Corpus renamed Requirements and moved to `docs/requirements/`; Superhuman sync retired (Decision 018). No requirement IDs added, changed, or removed |

## 2026-07-29 - Kick-off Alignment Updates
Owner: Beyers Nel
Type: spec-change
Status: active
Related: [requirements.md](requirements.md)

### What changed
- Added a development-direction section that distinguishes core camp-management features from optional community-led extensions.
- Captured the current implementation focus on placement tools and container-related management.
- Recorded the architecture integration question as open pending AfrikaBurn feedback.
- Restricted offline functionality to the container, gas, and water organization projects.
- Noted the need for a simplified fallback path for minimum mandatory flows.

### Why it changed
- The kick-off meeting established a practical early demo scope and clarified which parts of the platform should remain universally available versus optional.

### Impact
- Affected features: core camp management, placement, container management, offline support, fallback onboarding/submission flows
- Affected decisions: architecture strategy, offline-scope decision, presentation strategy

### Validation / Gap Analysis
- Expected outcome: the baseline spec reflects the agreed early direction without pretending the architecture question is settled.
- Drift risk addressed: prevents later implementation work from treating the early demo scope as the full product boundary.
- Follow-up checks: confirm any org feedback that changes the open architecture question is reflected in the spec and its governing decision records.

## 2026-07-29 - MVP Gap-Analysis Reconciliation
Owner: Beyers Nel
Type: spec-change
Status: active
Related: [requirements.md](requirements.md)

### What changed
- Added an "MVP Implementation Status (as of 2026-07-29)" section to the spec, recording: what the MVP has built and we are aligned on; what the MVP contains that the original spec did not; what the spec requires that the MVP lacks; and what remains open or unresolved.
- Added inline notes to the affected spec sections (camper database, working budget, camp fees and payment gateway, ticket allocation, theme-camp layout tool) so readers see implementation reality and open questions in context.
- Annotated the spec with group-chat references (dates and senders) wherever chat discussion had a bearing on scope, direction or ownership.

### Why it changed
- A gap analysis (2026-07-29) between this spec and the MVP codebase (`afrikaburn-contributors-app`) surfaced contradictions of direction. Group-chat review and the kick-off minutes resolved or reframed several of them; the spec is updated so it stops silently disagreeing with the implementation.

### Impact
- Affected features: camper database model, budgets, payments, ticketing, WAPs, layout/placement tooling, shifts, villages, suppliers, questionnaires, notifications.
- Affected decisions: Decision 002 (architecture open), Decision 004 (first slice), new Decisions 005 and 006.

### Validation / Gap Analysis
- Expected outcome: the spec presents a truthful, annotated picture of build state and open questions, so stakeholder reporting matches reality.
- Drift risk addressed: the spec and the MVP repository no longer both claim unqualified authority over contradictory directions (ticketing, payments, camper-data model, placement).
- Follow-up checks: revisit Sections 11–13 after mapping work with AfrikaBurn; confirm ticketing direction after research; record an explicit decision on the camper-data model once AfrikaBurn's data posture is known.

## 2026-07-29 - Spec-wide Per-Feature Status Weaving
Owner: Beyers Nel
Type: spec-change
Status: active
Related: [requirements.md](requirements.md)

### What changed
- Removed dependence on a single centralized MVP status section.
- Embedded explicit status labels into each major product section in the specification: `Implemented`, `In progress`, `Not implemented`, or `At risk`.
- Added section-level context statements directly under headings so divergence, blockers, and active work are visible at point of use.
- Kept and expanded group-chat-derived context in sections where it materially affects direction (budgeting, ticketing, layout/mapping, architecture).

### Why it changed
- The team requested that implementation reality be visible where each feature is specified, rather than requiring readers to cross-reference a standalone summary section.

### Impact
- Affected features: all major feature modules and release sections in the master specification.
- Affected process: review and prioritization can now happen section-by-section with immediate status visibility.
- Affected risk tracking: directional divergence is now explicitly marked as `At risk` where applicable.

### Validation / Gap Analysis
- Expected outcome: clearer product alignment by making status and risk explicit at every feature definition.
- Drift risk addressed: reduces the chance of teams treating unsupported sections as implicitly delivered.
- Follow-up checks: update section statuses continuously as work lands, and escalate any `At risk` section that remains unresolved through decision records.

## 2026-08-05 - Requirement ID System Introduced
Owner: Beyers Nel
Type: spec-change
Status: active
Related: [requirements.md](requirements.md), [requirement-index.md](requirement-index.md)

### What changed
- Tagged all 564 substantive specification bullets across Sections 1–21 with a stable, section-scoped ID (`PREFIX-NNN`, e.g. `WAP-003`), bolded inline immediately before the requirement text. Status-legend, document-structure, cross-reference, and per-section "Context" commentary bullets were deliberately left untagged (not requirements).
- Added a "Requirement ID Conventions" section to the spec (under Implementation Status Tracking) documenting the prefix-per-section table and the append-only / never-renumber / strike-through-on-removal rules.
- Added a new companion page, [Requirement Index](requirement-index.md), listing every ID grouped by section with its requirement text and a "Last Changed" column, and linked it from Document Structure and Cross-references.
- No requirement wording was altered — verified programmatically that every changed line differs only by the inserted `**PREFIX-NNN** ` marker.

### Why it changed
- The spec previously had no way to reliably reference an individual requirement (only section numbers), making it hard to track implementation against a specific line item from a decision record or code, and making additions/removals invisible unless read as a full-document diff.

### Impact
- Affected features: every section of the specification (Sections 1–21).
- Affected process: future spec edits should cite affected `PREFIX-NNN` IDs in this Change Record (see Requirement ID Conventions) and update the Requirement Index's "Last Changed" column; this is a documented convention, not an enforced checklist.

### Validation / Gap Analysis
- Expected outcome: any future reference to a requirement (in decisions or code) can cite a `PREFIX-NNN` ID that stays valid indefinitely, and the Requirement Index makes drift (additions/removals) visible without reading the full spec.
- Drift risk addressed: previously, inserting, removing, or reordering a bullet was indistinguishable from a passive rewrite unless someone diffed the whole document.
- Follow-up checks: as sections are revised, confirm new bullets get the next sequential ID for that section's prefix (never inserted mid-sequence) and that removed requirements are struck through with a Change Record reference rather than deleted outright.

## 2026-08-10 - Pulled New "Camper Communications" Section from Superhuman
Owner: Beyers Nel
Type: spec-change
Status: active
Related: [requirements.md](requirements.md#4a-camper-communications)

### What changed
- Added new section "4a. Camper Communications" between Section 4 (Camper Database and Camp List) and Section 5 (Camper Statistics): a proposed camper directory/profile feature (photo tiles, self-managed shared profile, in-app contact/messaging, per-camper sharing permissions, Village-level camper discovery). Pulled verbatim from Superhuman, no other section changed.

### Why it changed
- New content authored directly in Superhuman; pulled into the spec so it doesn't sit undiscovered outside the source of truth.

### Impact
- Affected features: Section 4 area gains an adjacent, not-yet-scoped idea. No requirement IDs assigned yet (pure narrative, no bulleted items).

### Validation / Gap Analysis
- Follow-up: the section's status marker (`✅ New`) doesn't match the doc's status legend (Implemented/In progress/Not implemented/At risk) — needs the author to clarify intended status. Also needs a decision on whether this becomes a formal numbered section with its own requirement prefix.

## 2026-08-10 - Copyedited "Camper Communications" Section
Owner: Beyers Nel
Type: spec-change
Status: active
Related: [requirements.md](requirements.md#4a-camper-communications)

### What changed
- Fixed spelling and grammar in the "4a. Camper Communications" section (source text had typos from an informal draft). Meaning is unchanged.

### Why it changed
- The section was pulled verbatim from source; readability needed a pass before it's usable as a spec reference.

### Impact
- Affected features: none — wording only, no requirement change.

## 2026-08-10 - Formalized "Camper Communications" into Grouped Requirements
Owner: Beyers Nel
Type: spec-change
Status: active
Related: [requirements.md](requirements.md#4a-camper-communications), [requirement-index.md](requirement-index.md)

### What changed
- Rewrote "4a. Camper Communications" from prose into six thematic groups (directory & discovery, profile content, communication & contact, group formation, privacy & permissions, Village integration), each with a bolded `COMM-NNN` ID — 20 requirements total (COMM-001–020).
- Added `COMM` to the Prefix reference table and added the section to the [Requirement Index](requirement-index.md) (total tracked requirements: 564 → 584).
- Changed the section's status marker from `✅ New` (not a legend value) to `❌ Not implemented`, since nothing is built — resolves the mismatch flagged in the 2026-08-10 pull entry above.

### Why it changed
- Every other section uses tagged, grouped requirements rather than free narrative; formalizing makes this section referenceable from decisions and code like the rest of the spec.

### Impact
- Affected features: Section 4a now has citable requirement IDs.
- Affected tooling: Requirement Index total updated to 584.

## 2026-08-11 - PR #25 Review Follow-Ups: Prefix Rule Fix and Ambiguity Cross-References
Owner: Beyers Nel
Type: spec-change
Status: active
Related: [requirements.md](requirements.md#4a-camper-communications), [requirement-index.md](requirement-index.md)

### What changed
- Corrected the "Prefix per section" rule in [Requirement ID Conventions](requirements.md#requirement-id-conventions) to explicitly cover lettered subsections (e.g. `4a`), which the wording didn't account for when `COMM` was added.
- Added inline `(⚠️ ambiguity — see COMM-NNN)` cross-references to COMM-001, COMM-002, COMM-017, COMM-018, COMM-019, and COMM-020, plus a summary note under Section 4a's Context, flagging that camper-controlled visibility/contact permissions (COMM-017–019) and cross-camp Village discovery (COMM-020) don't yet state whether they constrain directory listing (COMM-001–002).
- Updated the Requirement Index "Last Changed" date to 2026-08-11 for the six flagged IDs.

### Why it changed
- Addressing valid findings from the CodeRabbit review on PR #25: the prefix rule was inconsistent with its own new usage, and the directory-vs-permissions requirements as written don't state which one wins.

### Impact
- Affected features: none — no new capability or behavior specified, only a conventions-doc correction and inline pointers marking where detail is still needed.
- Not addressed: the review's requests for a full profile-data lifecycle contract (COMM-004–007) and a bounded external-integration contract (COMM-009–010) were assessed as out of scope for this spec's current level of detail (no other section defines either) and are intentionally left as-is.
- Follow-up: the flagged ambiguity needs its actual resolution (does opt-out override directory/Village listing, and how) filled in later; this change only marks where that answer belongs.

## 2026-09-10 - Section 8 pointer and Section 13 erf-propagation ambiguity
Owner: Beyers Nel
Type: spec-change
Status: active
Related: [requirements.md](requirements.md#8-camp-fees-and-payment-gateway), [requirements.md](requirements.md#13-afrikaburn-map-and-erf-placement), [Decision 009](decisions-record/decision-009-proposed-payment-direction-tracking-vs-gateway.md)

### What changed
- Replaced Section 8's inline MVP-observation note with a pointer to [Decision 009](decisions-record/decision-009-proposed-payment-direction-tracking-vs-gateway.md). The spec section remains the authoritative requirement until that decision is accepted.
- Flagged a new open ambiguity in Section 13: once an erf is allocated and accepted (ERF-019), should that number auto-propagate to other logistics modules? Not yet reflected in ERF-017–ERF-023.

### Why it changed
- Observation/context detail belongs in the governing decision record, not duplicated inline in the spec. The erf-propagation question is a spec gap, so it is marked on the spec.

### Impact
- Affected features: §8 Camp Fees and Payment Gateway (note only), §13 AfrikaBurn Map and Erf Placement (ambiguity on ERF-019)
- Affected decisions: Decision 009 now holds the MVP-observation context previously inlined in §8

### Validation / Gap Analysis
- Expected outcome: §8 no longer restates Decision 009's observations; §13 names the erf-propagation gap without changing ERF-* wording.
- Drift risk addressed: ERF-019 is not rewritten to imply auto-propagation.
- Follow-up checks: resolve the §13 ambiguity via a decision before changing ERF-017–ERF-023.

## 2026-09-19 - §11 / §13 / §16 context notes after GIS workshops
Owner: Beyers Nel
Type: spec-change
Status: active
Related: [requirements.md](requirements.md#11-theme-camp-layout-tool), [requirements.md](requirements.md#13-afrikaburn-map-and-erf-placement), [requirements.md](requirements.md#16-plug-and-play-and-turnkey-camp-prevention), [Decision 012](decisions-record/decision-012-proposed-map-erf-integration-strategy-readiness-gate.md), [Decision 016](decisions-record/decision-016-proposed-2027-container-app-integration.md)

### What changed
- §11 context notes that 2027 spatial work with AfrikaBurn is **integration** with the standalone Container App ([Decision 016](decisions-record/decision-016-proposed-2027-container-app-integration.md)), not this layout tool, and that mapping meetings have been held.
- §13 context notes GIS workshops have been held; read-only vector-layer access is agreed in principle but **not yet formally granted**, so [Decision 012](decisions-record/decision-012-proposed-map-erf-integration-strategy-readiness-gate.md) stays proposed.
- §16 context notes Graeme's unratified idea of enforcing accountability for large camps via mandatory budget/roster submission. **No `PREFIX-NNN` IDs added, changed, or removed.**

### Why it changed
- Section-level context was stale: it still implied mapping meetings were ahead, and it did not distinguish the layout tool from Container App integration.

### Impact
- Affected features: §11 Theme-Camp Layout Tool, §13 AfrikaBurn Map and Erf Placement, §16 Plug-and-Play (context notes only)
- Affected decisions: 011, 012, 016 (cited from context notes; none accepted by this change)

### Validation / Gap Analysis
- Expected outcome: a reader of §11/§13/§16 sees current status without treating GIS access or large-camp enforcement as settled requirements.
- Drift risk addressed: Decision 012 is not marked done without a formal access grant; no new `PNP-*` IDs.
- Follow-up checks: D012 moves off proposed only when access is formally granted.

## 2026-09-19 - §16 context notes ~30-person unratified variant
Owner: Beyers Nel
Type: spec-change
Status: active
Related: [requirements.md](requirements.md#16-plug-and-play-and-turnkey-camp-prevention)

### What changed
- §16 Plug-and-Play context notes the ~30-person unratified variant alongside the existing >20 figure. **`PNP-009` stays >20.** No other `PREFIX-NNN` IDs added, changed, or removed.

### Why it changed
- The 2026-09-17 alignment restated the large-camp threshold with a ~30-person figure (also "or maybe 20"). That is a surfaced candidate, not a requirement change.

### Impact
- Affected features: §16 Plug-and-Play (context note only)
- Affected decisions: none

### Validation / Gap Analysis
- Expected outcome: the candidate threshold is visible next to `PNP-009` without rewriting it.
- Drift risk addressed: `PNP-009` is not silently changed from 20 to 30.
- Follow-up checks: `PNP-009` changes only when a decision accepts a new threshold.

## 2026-10-08 - §7 / §18 context notes from recent WhatsApp capture
Owner: Beyers Nel
Type: spec-change
Status: active
Related: [requirements.md](requirements.md), [Decision 009](decisions-record/decision-009-proposed-payment-direction-tracking-vs-gateway.md), [2026-09-22 Ruchir camp finance](meeting-minutes/2026-09-22-ruchir-camp-finance-proposal.md), [2026-09-19 Scheepers notes](meeting-minutes/2026-09-19-scheepers-project-abstraction-notes.md)

### What changed
- §7 Working Budget context notes Ruchir’s proposed first camp-finance slice (tracking only; no fund holding) and points at Decision 009 / the 2026-09-22 minutes.
- §18 Creative Project Mode context notes Scheepers’ shared project-submodule insight and named gaps (project management, resource/inventory). No `PREFIX-NNN` IDs added, changed, or removed.

### Why it changed
- Recent WhatsApp discussion produced durable product signal that belongs next to the relevant sections without pretending Options A–D or a project-abstraction decision are settled.

### Impact
- Affected features: §7 Working Budget, §18 Creative Project Mode (context notes only)
- Affected decisions: 009 (cited); no new creative-project decision opened

### Validation / Gap Analysis
- Expected outcome: readers see the proposed finance slice and project-abstraction insight without new requirements appearing settled.
- Drift risk addressed: payment Options A–D stay proposed; no CREATIVE-* IDs invented for Scheepers’ gaps.
- Follow-up checks: Decision 009 accept/reject; optional future decision if project-type abstraction becomes binding.

## 2026-10-08 - Requirements rename and in-repo primary source
Owner: Beyers Nel
Type: requirements-change
Status: active
Related: [requirements.md](requirements.md), [Decision 017](decisions-record/decision-017-accepted-spec-driven-feature-delivery.md), [Decision 018](decisions-record/decision-018-accepted-requirements-corpus-moves-in-repo-superhuman-retired.md)

### What changed
- Renamed the corpus from “App Specification” to **Requirements**; moved from `docs/sources/app-specification/` to `docs/requirements/`.
- Retired Superhuman sync for this product; archived sync skills under `docs/archive/superhuman-sync/`.
- No `PREFIX-NNN` requirement IDs added, changed, or removed.

### Why it changed
- Superhuman hand-editing was not leveraged enough to justify sync complexity; the document was misnamed (Requirements ≠ Specifications). See Decisions 017 and 018.

### Impact
- Affected features: documentation and delivery process only
- Affected decisions: Decision 017 (accepted), Decision 018 (accepted)

### Validation / Gap Analysis
- Expected outcome: repo is the sole editable primary source; Specifications live under `docs/specifications/`.
- Drift risk addressed: removes dual Superhuman/git authority.
- Follow-up checks: terminology sweep across repo docs and PR templates.

## 2026-12-13 - §19 unified login with the AfrikaBurn identity
Owner: Beyers Nel
Type: requirements-change
Status: active
Related: [requirements.md §19](requirements.md#19-permissions-and-security-), [Decision 019](decisions-record/decision-019-accepted-unified-login-with-afrikaburn-identity.md), [Spec 08](../specifications/08-sign-in-with-afrikaburn.md)

### What changed
- Added `SEC-024`: sign in with an existing AfrikaBurn identity, so participants do not need new credentials.
- Added `SEC-025`: the Contributors App offers the container and gas apps a way to sign its members in with their Contributors App identity; those apps decide their own other sign-in methods (for example, for external suppliers).
- Added a §19 note that both are not built yet, although the section is marked Implemented.

### Why it changed
- Graeme Allan and Beyers Nel agreed on a unified login built on AfrikaBurn's existing login system, so participants need no new credentials. The Contributors App offers that identity to the container and gas apps, and leaves their other sign-in methods to them. See Decision 019.

### Impact
- Affected features: sign-in in all three Contributors App surfaces; a Contributors App sign-in option on the container and gas apps
- Affected decisions: Decision 019 (accepted), Decision 002 (still proposed, waiting on AfrikaBurn IT), Decision 016 (still proposed; dated update for the sign-in part of the Container App integration)

### Validation / Gap Analysis
- Expected outcome: Spec 08 can cite `SEC-024`; a later Spec cites `SEC-025`.
- Drift risk addressed: the login direction is recorded before any build starts.
- Follow-up checks: §19's Implemented status is inherited by the index for both new IDs; the note above corrects that until they ship.
