# Camp layout editor, read-only plan and pinned snapshot

| Field                  | Value |
| ---------------------- | ----- |
| **Category**           | Product |
| **Doc status**         | `in review`, reviewed as a Spec in this PR; `approved` before merge; `implemented` when the feature work merges. **Must not merge until Decision 011 is accepted**, and `AGENTS.md` and `docs/roadmap.md` principle 5 are updated through that decision; it also touches Decision 016's "rejected for 2027" alternative and the out-of-scope line of `docs/technical-spec/21-gis-spatial-data-research.md` (see Implementation gaps) |
| **Normative language** | RFC 2119 / RFC 8174 applies |
| **Requirement IDs**    | `CORE-008`, `LAYOUT-001`–`LAYOUT-039`, `LAYOUT-043`, `TENT-001`–`TENT-003`, `TENT-005`–`TENT-010`, `TENT-013`, `TENT-014`, `TENT-016`–`TENT-027`, `TENT-029`, `REG-012`, `PREVYR-005`; partial: `LAYOUT-040` (a free-text label only), `TENT-004` (the rigging zone is the structure's clearance halo outside its covered area), `TENT-028` (a blocked walkway only), `ERF-002` (the camp's own plot size, not an allocated erf), `PREVYR-011` (layout snapshots only), `CORE-007`, `RELEASE-014`–`RELEASE-016`, `SEC-016` (create, carry-forward and pin are audited; saves are not) |
| **Owner / Updated**    | Repo maintainers, 2026-12-16 |
| **Depends on**         | Spec 11 camp budget, dues and claims (`0037`) |

## Purpose

Port `feature-source` #99 (migration `0038`), with the layout part of its
docs follow-up #115: a scale plan of a theme camp in metres. A camp sizes a
rectangle itself, drags objects onto it from a palette, and opens a shade
structure (a Bedouin, stretch tent, dome, shade structure or gazebo) as its
own small plot to place private tents under it. Every current member sees the
plan; editors draw it; AfrikaBurn sees the copy pinned when the camp submits
its registration. This Spec is the ratification contract for that port
(Decision 017).

It reads no AfrikaBurn map data and calls no GIS service. The plot outline is
stored in plot-local metres and typed as a rectangle or a polygon, so an
allocated outline could replace the rectangle later without a migration.
That later step is not part of this Spec.

```
lead / co-lead / manage_layout: create plot (W x D) or start from last year
  -> place, resize, rotate objects (autosave, compare-and-set)
  -> open a shade structure -> place tents, poles, walkways inside it
every current member: read-only plan, object list, PNG, print
registration submit or resubmit -> snapshot pinned -> org reads section 4
```

## Behaviour (WHAT ships)

Rules are pure functions in `packages/core/src/camp-layout.ts` and
`packages/core/src/layout-catalog.ts`, with plane geometry in the new
`packages/geo` package. The store (`apps/web/lib/camp-layout-store.ts`)
re-decides every rule inside the write transaction; hiding a control in the
UI is never the boundary.

### Who sees and who edits (`CORE-008`)

- Layouts exist for theme camps only (`layoutAvailableForGroup`). Artworks and
  mutant vehicles have none.
- Every current member of the camp MAY view the plan (`canViewCampLayout`).
  Strangers, members of other camps and archived members MUST get the camp's
  not-found page, and write actions MUST answer "Camp not found.", the same
  answer as a slug that does not exist.
- The structural lead and admin (co-lead), and holders of the new custom-role
  privilege `manage_layout` ("Edit the camp layout"), MAY edit
  (`canEditCampLayout`). `manage_layout` is in the captain set
  (`allProjectPermissions`) and counts as an elevating privilege
  (`roleGrantsElevatedPrivileges`), so an `assign_roles`-only holder cannot
  hand it out. It lives in the existing `permissions` jsonb; no column.
- Warnings MUST be shown to editors only (`canSeeLayoutWarnings`), never to
  plain members, on the print page or in the org's snapshot view.
- Every current member MAY download a PNG and print the plan
  (`canExportCampLayout`).
- The plan is never public: no public projection, directory or export carries
  it, apart from the plot size in the placement CSV (below).

### The layout document (`LAYOUT-032`–`LAYOUT-039`, `LAYOUT-043`)

- One document per registration: `{ schemaVersion: 1, plot }`, all lengths in
  metres and angles in degrees, origin at the frontage-left corner, x along
  the frontage, y into the depth (`packages/types/src/camp-layout.ts`).
- The plot boundary is `{ kind: "rect", width, depth }`. The stored type also
  allows `{ kind: "polygon", ring, source: "gis", sourceRef }`, for reading an
  outline from AfrikaBurn's map later. Camp writes (save and carry-forward)
  MUST be refused unless the plot and every covered area are rectangles
  (`CampLayoutWriteDocument` in `packages/types/src/camp-layout.ts`), so no
  client can store an outline marked as coming from GIS. This differs from
  the source, which accepted a polygon from the client.
- Each object has an id, a catalogue key, a shape (`rect` or `circle`), a
  centre, width and length or a diameter, a rotation (0 to under 360), a
  clearance halo and a safety halo, an optional label (60 characters) and
  notes (500 characters), a `public` or `private` visibility, and, for shade
  structures only, a `child` area one level deep.
- Every write MUST be parsed by strict Zod objects and refused when it has an
  unknown `schemaVersion`, a non-finite number, a size outside 0.1 to 500 m, a
  plot side over 500 m, a coordinate beyond 2,000 m, a halo over 50 m, more
  than 400 objects in total, nesting deeper than one level, text over its cap,
  stray keys, or a serialised size over 256 kB.
- Every write MUST then pass the catalogue check
  (`checkLayoutAgainstCatalog`): each key is in this edition's palette, in that
  entry's shape, at a level it may sit at, and only nestable entries hold a
  child area. Geometry (overlap, out of bounds) is never a refusal.

### The palette (`LAYOUT-001`–`LAYOUT-031`, `TENT-016`–`TENT-023`)

- `LAYOUT_CATALOG_2027` is edition data keyed by year, like
  `placement-zones.ts`; `getLayoutCatalog(year)` falls back to the 2027 list.
- Groups: shelter, vehicles, infrastructure, safety, areas, and "inside" (the
  palette of a covered area: support poles, walkways, entrances, accessible
  spaces, and the private tents).
- Every entry carries `estimate: true` and the palette says the sizes are
  estimates. No AfrikaBurn source publishes object sizes or setbacks. A camp
  MAY change any size on its own objects.

### Editor (wide screens)

- `/camps/[slug]/layout` mounts the editor only for editors and only once the
  viewport is at least 768 px wide (`WideOnly`); below that the browser never
  mounts it, so a phone gets no palette, warnings panel or autosave.
- The editor (react-konva, loaded with `next/dynamic` and `ssr: false`) has a
  searchable palette, a metre grid and rulers, drag, resize and rotate with a
  live readout, an inspector with numeric inputs, snapping to 0.5 m and 15
  degrees in metres (`packages/geo/src/snap.ts`), client-side undo and redo,
  a warnings panel that selects the objects it names, a mini map, and PNG
  export.
- Opening a shade structure shows its covered area as the root with a
  breadcrumb back to the whole camp (`?area=<objectId>`). The covered area
  defaults to the structure's footprint, is centred on it and turns with it,
  and MAY be resized (`TENT-002`).

### Saving

- Saves MUST be compare-and-set on `camp_layouts.version`. A stale save is
  refused with "This layout changed since you opened it. Reload to carry on
  from the latest version." and the editor names who saved last and when.
- A stale save whose document already equals the stored one (a save that
  committed but whose response was lost) is treated as saved
  (`isRetryOfStoredLayout`).
- Autosave sends pending edits when the editor unmounts and on `pagehide`;
  a full unload with unsaved edits asks first (`apps/web/lib/layout-autosave.ts`).
- The store locks the caller's active membership and users row `FOR SHARE`
  and the layout row `FOR UPDATE`, and resolves the layout through the camp's
  registration for the active edition, never from an id in the request.

### Warnings (`TENT-024`–`TENT-027`, `TENT-029`)

Advisory only: a warning MUST NOT block a save or a submit. Each names its
measurement (`layoutWarnings`). Codes: `overlap`; `clearance` and
`safety_zone` (halos that meet, severity `note`); `out_of_bounds`
(`exceeds_covered_area` inside a covered area, `TENT-029`); `edge_clearance`
and `edge_safety_zone` (a halo crossing the plot edge); `pathway_blocked`
(`TENT-025`); `on_support_pole` (`TENT-026`); `rigging_zone` (`TENT-027`); and
`frontage_obstructed` (a vehicle or private tent within `FRONTAGE_CLEAR_M` =
5 m of the frontage, an estimate based on the theme camps guide's "no cars or
tents up front").

### Read-only plan, phone view, PNG and print

- One server-rendered SVG plan (`packages/ui/src/components/layout-plan.tsx`)
  draws the members' plan, the phone view, the print page, the camp tile and
  the org snapshot. It computes no warnings; an editor's phone view may pass
  the ids to outline.
- Plain members, and everyone below 768 px, get the plan with pinch and pan
  (react-zoom-pan-pinch), the object list, covered areas via `?area=`,
  Download PNG and Print plan.
- `/camps/[slug]/layout/print` prints the plan with rulers and a scale bar, a
  legend, every object with its size and position in metres, and each covered
  area. The app chrome is hidden in print (`apps/web/components/app-shell.tsx`).

### Camp page tile

- The "Layout, Exploring" hint tile on `/camps/[slug]` becomes a real tile for
  current members of a theme camp, with three states: needs a registration,
  not drawn yet, or drawn (plot size, object count, last edited).

### Registration section 4 (`REG-012`)

- The wizard's section 4 shows a layout card: "Draw your layout", the plot
  size "From your layout", and, for editors, "Start from last year's layout".
- When a layout exists, the free-text area dimensions answer becomes optional
  for completing section 4 (`registration-sections.ts`, `hasLayout`). The
  `s4_area_dimensions` column is never written from the layout, and the other
  section 4 answers stay required. The layout uploads stay available.
- A submit refreshes `completed_sections` for a layout drawn since the last
  autosave, in the same transaction as the pin.

### Carry-forward (`PREVYR-005`)

- An editor MAY copy the camp's layout from its most recent earlier edition
  into a new edition that has a registration and no layout yet
  (`decideStartFromLastYear`). It MUST be one click, never automatic.
- The copy gets new object ids; labels and notes carry. A polygon outline
  would become a rectangle of the same bounding size
  (`copyLayoutForNewEdition`). The copied document MUST pass the current
  edition's Zod parse, the rectangle-only write check and the catalogue
  check.

### Pinned snapshot and org console (`REG-012`, `PREVYR-011`)

- Submitting or resubmitting the registration MUST pin a copy of the layout
  in the same transaction as the status change, stamped with the same
  `submitted_at` (`shouldPinLayoutSnapshot`, `pinLayoutSnapshot`). Withdraw
  and reopen do not pin. A camp with no layout pins nothing.
- Snapshots are append-only. Later edits do not reach the org until the camp
  resubmits through the existing `changes_requested` loop.
- The console's registration detail shows, in section 4 under the existing
  `size_logistics` review thread, the latest pinned snapshot drawn by the
  shared SVG plan and "Plot (from the layout)". It MUST require `read` on
  `registrations` (`canOrgViewLayoutSnapshot`), and MUST NOT show the working
  document, who pinned it, or warnings. A stored document that no longer
  parses is shown as no snapshot.

### Placement CSV

- The placement CSV (`/api/registrations/export`) gains three columns from
  each camp's latest pinned snapshot: "Layout width (m)", "Layout depth (m)"
  and "Layout area (m²)". Nothing else of the layout is exported.

### Audit (`SEC-016`, partial)

- Create, carry-forward and pin write an `audit_events` row in the same
  transaction (`camp.layout.create`, `camp.layout.carry_forward`,
  `camp.layout.snapshot_pin`) with ids, versions and counts only, never a label
  or note. Ordinary saves are not audited; `updated_by_user_id` records who
  saved last.

## Surfaces

| App | Audience | Notable routes |
| --- | -------- | -------------- |
| `web` | Leads, co-leads, `manage_layout` holders (768 px and wider) | `/camps/[slug]/layout` editor, `?area=` covered area |
| `web` | Current members of a theme camp | `/camps/[slug]/layout` read-only plan, `/camps/[slug]/layout/print`, Layout tile on `/camps/[slug]` |
| `web` | Leads and co-leads | `/camps/[slug]/registration` section 4 layout card |
| `web` | Holders of `manage_roles` | Role editor gains "Can edit the camp layout" |
| `org` | `read` on `registrations` | `/registrations/[id]` section 4 pinned plan; `/api/registrations/export` plot columns |

## Database

Additive `0038_camp_layouts.sql` (byte-identical to the source, with its
`meta/0038_snapshot.json` and journal entry):

- Table `camp_layouts`: `id`, `registration_id` (not null, cascade, unique
  index `camp_layouts_registration_idx`), `document` (jsonb, not null),
  `version` (int, not null, default 1, check `>= 1`), `created_by_user_id`
  and `updated_by_user_id` (set null), `created_at`, `updated_at`.
- Table `camp_layout_snapshots`: `id`, `layout_id` (not null, cascade to
  `camp_layouts`), `registration_id` (not null, cascade), `version` (int, not
  null, check `>= 1`), `document` (jsonb, not null),
  `registration_submitted_at` (not null), `pinned_at` (default now),
  `pinned_by_user_id` (set null). Indexes on (`registration_id`, `pinned_at`
  desc) and on `layout_id`.
- No enum, no column on existing tables, no backfill and no UPDATE. Deleting
  a registration (or its camp) deletes its layout and snapshots.

## Out of scope (this PR)

- Any AfrikaBurn map or GIS data, an allocated erf outline, erf fit,
  neighbours, suggestions and the propose and approve loop (`ERF-001`,
  `ERF-003`–`ERF-023`); `REG-029`, `REG-030`
- Auto-arrange, capacity estimate, spacing as a rule, and the auto-arrange
  priorities (`TENT-011`, `TENT-012`, `TENT-015`, `TENT-030`–`TENT-034`)
- Power and water figures on objects (`LAYOUT-041`, `LAYOUT-042`), free
  polygons and lines, a cabling tool
- Tents linked to a member (`LAYOUT-040` beyond a label); real-time
  co-editing
- JSON or GeoJSON export and any write-back to AfrikaBurn's GIS
- The noise-zone preference Decision 011 raises
- AI layout (rejected by the working group, Decision 011 signals)
- The source's design canvas frames and its `docs/gis-placement-spec.md`

## Acceptance

- Gate: `pnpm -w exec turbo run lint typecheck test build` for touched
  workspaces, including the new `@quagga/geo`
- E2E (when run): `e2e/specs/camp-lead/camp-layout-editor.spec.ts` (create,
  place, autosave, covered area, a custom role with `manage_layout` edits and
  loses the editor when revoked, a tent label reaches the member's view, edits
  after submit stay out of the console, a first-time camp is not offered last
  year's layout); `e2e/specs/camp-lead/camp-layout-view.spec.ts` (tile states,
  member plan and covered area, PNG, print, stranger's not-found, phone
  view-only, console section 4 snapshot, section 4 card, placement CSV; each
  warning absence asserted after something on the same surface is present)
- Unit: `packages/geo/src/__tests__/collide.test.ts`,
  `polygon.test.ts`, `snap-transform.test.ts`, `vec.test.ts`;
  `packages/types/src/__tests__/camp-layout.test.ts` (including a GIS
  polygon refused on a camp write, as the plot or a covered area, and a
  rectangle accepted);
  `packages/core/src/__tests__/camp-layout.test.ts` (each warning both sides
  of its threshold), `layout-catalog.test.ts`, `project-permissions.test.ts`,
  `registration-export.test.ts`, `registration-sections.test.ts`;
  `packages/db/src/__tests__/schema-invariants.test.ts`;
  `packages/ui/src/components/__tests__/layout-plan.test.tsx`;
  `apps/web/lib/__tests__/camp-layout-store.test.ts`,
  `layout-autosave.test.ts`, `layout-editor-model.test.ts`,
  `layout-view.test.ts`, `registration-store.test.ts`;
  `apps/org/lib/__tests__/layout-snapshot.test.ts`
- Coverage floors: `packages/geo/vitest.config.ts` (95/95/95/90) and a
  per-file floor for `src/camp-layout.ts` in `packages/core/vitest.config.ts`
- Spec status -> `implemented` once the feature work merges

## Provenance

`feature-source` `2484e22` (#99) and the `docs/camp-layout-spec.md` part of
`a5aae27` (#115). Source spec `docs/camp-layout-spec.md` (decisions taken by
Ryan on 14 Oct 2026, plus his frame decisions of the same day) and its
eight-line note added to `docs/gis-placement-spec.md` ("Phase 3 is split").
The source spec rests on the source's own Decision 011 record, which Ryan
reopened as in scope on 26 Sep 2026; our Decision 011 has no such update.
Stacked on Spec 11. Code comments that cite `docs/camp-layout-spec.md` are
repointed to this file; those that cite `docs/gis-placement-spec.md` point
to this Spec and `docs/technical-spec/21-gis-spatial-data-research.md`,
without its section numbers.

## Implementation gaps / drift

Review notes from reading the source code against the source spec and our
corpus. They do **not** change Behaviour above.

- **Conflict (governance):** our `AGENTS.md` lists "placement maps
  (Decisions 011/012, proposed)" as not in scope and says "Changing any of
  these means moving the governing Decision Record forward, not editing this
  file." Decision 011 is `proposed`. `docs/roadmap.md` principle 5 and its
  "Placement & layout tooling" line also park the layout designer. The source
  authorised this build by Ryan's decision of 26 Sep 2026 in the source's own
  record; our corpus has no matching decision. This Spec needs Decision 011
  accepted (Option B or C) before it can be `approved`.
- **Open (which option):** Decision 011's group signals point to Option B,
  "v1: generic planner, no real map data", with the same tool for tents under
  a Bedouin. The build matches that v1 in data use, but it is also an
  "object-based scaled planner ... with assumptions" (Option C wording), with
  estimated sizes and advisory warnings. Product owner to say which option
  this is.
- **Tension (Decision 016):** its alternatives list "Build a full theme-camp
  layout tool in the Theme Camp App now" as "rejected for 2027". The port reads
  no GIS data and does not touch the Container App, so it does not pre-empt
  Decision 012 or 016 gates, but reviewers should record that this is not
  that rejected option.
- **Tension (`docs/technical-spec/21-gis-spatial-data-research.md`):** lists
  "Building a Theme Camp App layout CAD (Decision 011, still proposed)" as out
  of scope, and expects DPW sizes to become "the authoritative object-geometry
  source ... rather than the Theme Camp App inventing them". The palette ships
  invented sizes marked as estimates. Requirements section 11 asks for
  "accurately sized objects".
- **Note (meetings):** the 2026-09-09 GIS meeting describes camps planning
  "after receiving their allocated boundary"; this build plans before any
  allocation. The 2026-09-17 dev alignment records Finlay arguing to defer
  "tent planning" as a non-compulsory internal tool.
- **Open (carry-forward rule):** `docs/roadmap.md` says the Form 2 layout
  diagram "starts empty every year"; this port offers a one-click copy of last
  year's drawn layout. That matches `PREVYR-005`, and
  `docs/technical-spec/07-previous-year-carry-forward.md` already recommends
  a Decision Record for this reconciliation.
- **Fixed in this port (GIS outline from the client):** the source's
  `SaveCampLayoutInput` accepted a polygon boundary with `source: "gis"` from
  any editor, so a camp could store an outline that the org snapshot and CSV
  then carried as if it came from GIS. This port parses saves and
  carry-forward with `CampLayoutWriteDocument`, which refuses any non-`rect`
  boundary on the plot or a covered area (see The layout document).
- **Open (labels are personal data in practice):** the source says the layout
  holds "no personal data beyond the free-text labels". A label such as
  "Alice's tent" shows every member, and org reviewers with `read` on
  `registrations`, where a named person sleeps; the source declined a member
  link for that reason (its decision 7). Labels carry into the next edition
  and are not touched by account erasure.
- **Drift (source spec wording):** the spec gives warnings one severity,
  `warning`; the code adds `note` for halos and four codes the spec does not
  list (`clearance`, `safety_zone`, `edge_clearance`, `edge_safety_zone`). The
  spec's access signature `canViewCampLayout(isCurrentMember)` takes a
  membership in code. #115 removed `ERF-021` from the source spec's IDs: org
  comments on section 4 are the existing section review thread.
- **Note (numbering):** source code comments cite the source spec's own
  numbered list as "decision 5", "decision 11", "decision 12", "decision 16"
  and so on (48 places). These collide with our Decision Record numbers
  (011, 012, 016); this port rewords them as "Spec 12" and marks the source's
  frame ids as "source canvas frame".
- **Note (later stack):** source #117 (Spec 17) builds on this layout (an
  extinguishers card and layout suggestions). Leaving this Spec out changes
  Spec 17.
