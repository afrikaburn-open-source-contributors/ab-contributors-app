# Private member notes, their POPIA export, and duplicate hints

| Field                  | Value |
| ---------------------- | ----- |
| **Category**           | Product |
| **Doc status**         | `in review`, reviewed as a Spec in this PR; `approved` before merge; `implemented` when the feature work merges |
| **Normative language** | RFC 2119 / RFC 8174 applies |
| **Requirement IDs**    | `CDB-025`, and the section 4 closing line "Ordinary campers must never be able to view another camper's ... private administrative notes"; partial: `CDB-034` (a name-similarity hint among current members of one project; no merge, nothing else compared), `CDB-038` (a new elevating `member_notes` privilege), `CDB-037` / `SEC-014` (notes encrypted at rest with the existing key), `CDB-040` / `SEC-016` (writes and exports audited; reads are not, and no screen shows these rows), `CDB-042` / `SEC-020` (notes deleted when the member leaves or the account is erased; no time limit while they are kept), `CDB-043` / `SEC-013` (a lead-run access path for POPIA s23 only; no notice to the member, no consent record). `CDB-037` to `CDB-043` are written for "sensitive identity information"; a note is not identity information, but the same controls are applied to it |
| **Owner / Updated**    | Repo maintainers, 2026-12-16 |
| **Depends on**         | Spec 15 (team audiences; no migration of its own, so the previous migration is Spec 14's `0041`) |

## Purpose

Port `feature-source` #108 and #111 (migrations `0042` and `0043`): a
project's leads, co-leads, captains and members granted a new privilege keep
private, encrypted notes about the project's members; the leads, co-leads and
captains can export one member's notes as a text file to answer that member's
POPIA section 23 access request; and the roster flags two current members with
similar names as a possible duplicate. This Spec is the ratification contract
for that port (Decision 017).

The notes are personal information about members, kept by other people and
not shown to the member. Implementation gaps and the product questions they
raise are listed at the end and need an owner's decision before merge.

## Behaviour (WHAT ships)

Every rule is a pure function in `packages/core/src/member-records.ts`. The
store (`apps/web/lib/member-records-store.ts`) loads every fact from the
database, never from the request, and re-decides inside the write
transaction. Hiding a control in the UI is never the boundary.

### Who keeps notes (`CDB-025`, `CDB-038`)

- A viewer MAY read and write a project's notes ("note person") only while a
  current (not archived) member of that project who is a structural `lead` or
  `admin`, or holds `member_notes` on a role held with accepted consent
  (`canManageMemberNotes`). The Captain role is locked to every privilege, so
  a captain is a note person.
- Nobody else MUST see a note: not a plain member, not a roster viewer without
  `member_notes`, not a lead of another project, not an org account, not the
  public. The org group is never a notes project
  (`memberRecordsAvailableForGroup` allows theme camps, artworks and mutant
  vehicles only).
- The member MUST NOT see notes about themselves; for that viewer nothing is
  queried. A note person MUST NOT read, write, edit or delete notes about
  themselves.
- `member_notes` MUST NOT be held by the baseline role (every member holds
  it). `enforceKindPermissions` drops it for the baseline kind on write
  (`setRolePermissions`) and on read (`getMemberPermissions`, which this
  port adds; see Implementation gaps), and the role editor hides the switch
  there.
- The role editor's hint for the switch says the member does not see the
  notes, and that the camp's leads, co-leads and captains always can and
  only they may export a member's notes.
- `member_notes` is elevating (`roleGrantsElevatedPrivileges`): a holder of
  `assign_roles` alone MUST NOT hand out a role that carries it.

### What a note is about, edit and delete

- A note MUST be about a current or archived member of the same project on an
  account that is not erased. Anyone else, and an unknown id, gets the same
  "not found" answer.
- A note's text is trimmed, 1 to 2,000 characters (`MemberNoteBody`).
- Only the author MAY edit a note, and only while still a note person.
  Nobody edits another person's words.
- The author (while a note person) MAY delete their own note. A structural
  lead or co-lead MAY delete any note of the project. A captain or
  `member_notes` holder deletes only their own.
- Every write locks the actor's and the subject's membership and account rows
  `FOR SHARE` in one statement, then the note row `FOR UPDATE`, so a write
  racing a leave or an erasure either waits and finds nobody, or commits first
  and is deleted by the cleanup.

### Encryption at rest (`CDB-037`, `SEC-014`)

- The note body MUST be stored as AES-256-GCM ciphertext through the same
  `@quagga/db/crypto` path as `burner_bios.medical_notes`. With no
  `PGCRYPTO_KEY` a note MUST be refused with a sentence and nothing stored.
- A note the current key cannot decrypt shows as unreadable, never as empty.
  It MUST NOT be editable (the server refuses the edit, not only the card) and
  MAY be deleted.

### Audit (`CDB-040`, `SEC-016`)

- Every create, edit, delete, duplicate dismissal and export MUST write one
  `audit_events` row in the same transaction, with ids only, never note text
  (`camp.member_note.create|update|delete|export`,
  `camp.member_duplicate.dismiss`). A repeat dismissal that stores nothing
  writes no row.
- Reading notes on the card is not audited.
- The org console's audit readers (`getAuditTrail` in
  `apps/org/lib/medical-audit.ts`, `getRecentActivity` in
  `apps/org/lib/status-board.ts`) MUST exclude every member-records action in
  the query, for every rank.

### Where notes appear

- On a member's profile (`/burners/[id]`): one Private notes card per shared
  project where the viewer is a note person, newest first, each note with its
  author's username, date and an "edited" mark, and the line "Only the camp's
  leads and note-keepers see these. The member can request them under POPIA."
- On the theme-camp roster: a "Notes N" count chip on a member's row for note
  people (a count, never text, never on the viewer's own row).
- Notes MUST NOT appear in the roster table's text, any CSV export, stats,
  search, the org console or a notification.

### Export for a POPIA access request (`CDB-043`, `SEC-013`)

- A structural lead or co-lead of the project, or a holder of its Captain role
  (the role's kind, accepted; never inferred from permissions), MAY export the
  notes about one current or archived member who is not themselves
  (`canExportMemberNotes`). A `member_notes` holder alone, the member, another
  project's lead or captain, and the org MUST NOT.
- `GET /camps/[slug]/member-notes/[userId]/export` decides again on every
  call from the database (rows locked `FOR SHARE`, permissions loaded live).
  Every refusal, including a malformed id, an unknown project and a signed-out
  caller, is the same 404. A request the browser marks `cross-site` or
  `same-site` (`Sec-Fetch-Site`) is refused; `HEAD` is a 405. Responses carry
  `Cache-Control: private, no-store`.
- With no key, or a key that reads none of the member's notes, the route MUST
  answer 503 with a sentence and no file. One unreadable note among readable
  ones is listed as "[This note could not be read]".
- The file is plain UTF-8 text: the project name, the member's username, the
  export date, a paragraph citing POPIA section 23 and saying authors are not
  named, then every note oldest first with the day written, the day last
  edited if it was, and the text. It MUST NOT carry an author name or any id.
  A member with no notes gets a file saying so.
- The filename is `member-notes-<project-slug>-<username-slug>-<YYYY-MM-DD>.txt`,
  every part reduced to ASCII letters, digits and hyphens.
- Each export writes one audit row (actor, project, member id, note count).
  Nothing is sent to anyone: the person who exports sends the file. The button
  says "A text file to send {member} if they ask for their notes. Read it
  first: notes can mention other people."

### Retention (`CDB-042`, `SEC-020`)

- Archiving a member MUST keep the notes about them; restoring them brings
  the notes back into view.
- Leaving the project (`leaveCamp`) MUST delete that project's notes about the
  person and every dismissal naming them, in the leave transaction, only
  when the leave's membership delete (active rows only) removed a row. A
  leave that loses a race with an archive deletes nothing, and the archived
  member's notes stay. The team cleanup (Spec 14) runs on the same
  condition.
- Account erasure (`sanitizeAccount`) MUST delete every project's notes about
  the person and every dismissal naming them, in the erasure transaction.
- Notes a person wrote about others stay when that person leaves or is
  erased; an erased author reads as "Departed Burner".
- Deleting a project deletes its notes and dismissals (foreign key cascade).
- No other time limit applies.

### Duplicate hints (`CDB-034`)

- Within one project, two current members on accounts that are not erased are
  flagged "Possible duplicate" when the names the roster shows (their
  usernames, via `publicMemberName`) have a trigram similarity of at least
  0.55 (`isSimilarName`). Placeholder names ("Unnamed Burner", "Departed
  Burner") are never compared.
- Only those names are compared. Phone, ID, emergency contacts and every
  other hard-locked field MUST NOT be read for this.
- Hints are computed on every roster read and never stored. They are shown
  only to roster viewers (`view_member_details`; leads always).
- A roster viewer MAY dismiss a pair ("Not the same person"); this hides it
  for the whole project. The dismissal is accepted only for two current
  members whose names are in fact similar, so a row cannot be planted about
  arbitrary people. Nothing is merged.

## Surfaces

| App | Audience | Notable routes |
| --- | -------- | -------------- |
| `web` | Note people of a shared project | `/burners/[id]`: Private notes card (list, add, edit own, delete own; leads and co-leads delete any) |
| `web` | Leads, co-leads, captains | `/burners/[id]`: "Export notes about this member"; `GET /camps/[slug]/member-notes/[userId]/export` |
| `web` | Roster viewers; note people | `/camps/[slug]/roster`: "Possible duplicate" chip with dismiss; "Notes N" chip (note people only) |
| `web` | `manage_roles` | Role editor: "Can keep private member notes" switch (hidden on the baseline role) |
| `org` | All ranks | `/audit` and the overview feed no longer list member-records actions |

## Database

Additive. `0042_member_records.sql` and `0043_cooing_rockslide.sql`,
byte-identical to the source:

- Table `member_notes`: `id` (uuid, default `gen_random_uuid()`),
  `group_id` (cascade), `subject_user_id` (cascade), `body` (text, not null,
  ciphertext), `author_user_id` and `edited_by_user_id` (set null),
  `created_at`, `updated_at`. Indexes on
  `(group_id, subject_user_id, created_at)` and `(subject_user_id)`.
- Table `member_duplicate_dismissals`: `group_id` (cascade), `user_a_id`,
  `user_b_id` (cascade), `dismissed_by_user_id` (set null), `created_at`.
  Primary key `(group_id, user_a_id, user_b_id)`; check
  `user_a_id < user_b_id`; indexes on `user_a_id` and `user_b_id`.
- `0042` creates a check `char_length(body) between 1 and 2000`; `0043` drops
  it and adds `member_notes_body_ciphertext_length` (1 to 8,040, the base64
  length of an encrypted 2,000-character note).
- `project_roles.permissions` (jsonb) gains the optional key `member_notes`;
  no column change.

No backfill and no UPDATE: both tables start empty and no existing role holds
`member_notes`.

## Out of scope (this PR)

- Showing a member the notes about them in the app (the export is the access
  path)
- An export of everything held about one member across the platform
- Notice to members that notes may be kept, and a consent or processing
  record for notes
- A time-based retention period for notes
- Duplicate detection on anything but usernames, across projects, or
  merging accounts
- Notes on org accounts
- A screen that reads the member-records audit rows
- The source's design canvas frames (R1, R1b, R2) and its `#113` drawing of
  the export action

## Acceptance

- Gate: `pnpm -w exec turbo run lint typecheck test build` for touched workspaces
- E2E (when run): `e2e/specs/camp-lead/member-records.spec.ts` (add, edit,
  delete; roster count; member and plain camp-mate see no card until given the
  privilege; another camp's lead sees nothing; export by lead and captain,
  refused for a note-keeper, the member and another camp's lead; duplicate
  chip for a roster viewer without a count chip, dismissal survives reload;
  archive keeps notes, leave deletes them)
- Unit: `packages/core/src/__tests__/member-records.test.ts`,
  `packages/core/src/__tests__/project-permissions.test.ts`,
  `packages/types/src/__tests__/member-records.test.ts`,
  `packages/db/src/__tests__/schema-invariants.test.ts`,
  `apps/web/lib/__tests__/member-records-store.test.ts`,
  `apps/web/lib/__tests__/member-records-view.test.ts`,
  `apps/web/lib/__tests__/member-notes-export-route.test.ts`,
  `apps/web/lib/__tests__/account-sanitize-runner.test.ts`,
  `apps/web/lib/__tests__/groups-store.test.ts`,
  `apps/web/lib/__tests__/roles-store.test.ts`,
  `apps/org/lib/__tests__/medical-audit-surface.test.ts`,
  `apps/org/lib/__tests__/status-board-reads.test.ts`
- The store tests run against a mocked database: they check the SQL each call
  sends (locks, scoping, no author column in the export) but do not run two
  transactions at once. The race claims in Behaviour rest on that SQL, not on
  a concurrent test.
- Spec status -> `implemented` once the feature work merges

## Provenance

`feature-source` `573c436` (#108) and `55c2ed4` (#111); source spec
`docs/member-records-spec.md` as of `55c2ed4` (not ported; this Spec replaces
it). No later source commit changes these files except `33e2b59` (#113,
canvas only).

The source spec records these as decisions by Ryan, the source owner: who
keeps notes, that the member does not see them, name-only duplicate hints,
archive-keeps and leave-deletes retention (16 Oct 2026); encryption at rest
and captains as note-keepers (17 Oct 2026); the lead export, its defaults (no
author, plain text, no notification) and captains as exporters (18 Oct 2026,
source issue #105, "built now, the working group confirms later"). Our corpus
has no decision record for any of them.

## Implementation gaps / drift

Findings from reading the source at `55c2ed4` against Behaviour and the cited
Requirements. Items marked **Fixed in this port** describe the source and the
change this port makes; Behaviour above already states the fixed rule. The
other items are review notes; they do **not** change Behaviour above.

- **Fixed in this port (baseline clamp on read):** source #108's message
  says the baseline clamp applies "on write and on every read". In the
  source, `getMemberPermissions` (`apps/web/lib/roles-store.ts`,
  `rolePermissions.push(baseline.permissions)`) does not clamp the baseline
  role, and it feeds the profile card and roster reads
  (`loadProfileMemberNotes`, `loadRosterMemberRecords`). Writes and the
  store's own permission load do clamp. A baseline row holding
  `member_notes` (only reachable by a direct database write today) would
  open every note to the whole project. The port passes the baseline
  through `enforceKindPermissions`; a `roles-store` test checks that a
  stored baseline `member_notes` grant is not returned.
- **Fixed in this port (leave versus archive race):** our `leaveCamp`
  deletes active rows only (#42; pinned by open PR #105), so a leave that
  loses a race with an archive deletes no membership. The source runs
  `removeMemberRecordsForCamp` unconditionally after the delete, which
  would then delete the notes of a member who has just been archived,
  against "archive keeps notes". The port reads the delete's `returning()`
  and runs the team and member-records cleanup only when it returned a row;
  a `groups-store` test checks that no member-records delete is issued when
  it returned none.
- **Drift (names compared):** the source spec says "display names"; the code
  compares usernames (the name the roster shows). The e2e test says "similar
  usernames".
- **Drift (scope):** the source spec says "camp". The profile card and the
  export work for any project kind (theme camp, artwork, mutant vehicle), with
  the export URL under `/camps/` for all three. The roster chips appear only
  on the theme-camp roster, the only roster. No e2e covers an artwork or
  vehicle.
- **Gap (audit with no reader):** member-records audit rows are excluded from
  every org reader and no web screen reads `audit_events`, so no one can see
  them in the app. `docs/technical-spec/14-audit-trail-and-medical-access.md`
  calls `getAuditTrail` "the whole trail"; that becomes untrue.
- **Gap (reads not audited):** medical notes audit every read; member notes
  audit none. A note is free text and can hold health or other special
  personal information; nothing guards against that.
- **Gap (retention, `CDB-042`):** notes about a current or archived member
  have no time limit. Erasure deletes them only when the deletion sweep runs,
  which is not yet scheduled in production (#63, #78); during the 14-day grace
  the notes stay readable and exportable.
- **Gap (POPIA notice, `CDB-043`):** the card's line about POPIA is shown to
  note-keepers only. Nothing tells a member that notes may be kept about them,
  and no lawful basis for notes is recorded in
  `docs/compliance-and-incident-response.md`.
- **Fixed in this port (copy):** the source's role editor hint "The member
  doesn't see them; neither does anyone else in the camp" left out that
  leads, co-leads and captains read every note. The port's hint names them
  and says only they may export.
- **Drift (source spec):** "Frame R1 ... still needs the export action drawn"
  was done in source #113; our canvas is not ported.
- **Tension with proposed decisions:** notes are an admin-written layer
  about members, which partly pre-empts Decision 008 (proposed) Option C
  ("self-owned core identity + admin operational layer") without its field
  ownership rules. They add a new class of free-text personal data kept by
  leads, which Decision 014's (proposed) data-liability triggers C1 and C3
  speak to. Decision 007 (proposed) records Finlay's sequencing that defers
  non-compulsory internal camp tools; notes are such a tool.
- **Product questions (owner's decision):**
  - Who answers a POPIA access request for notes: the project's leads (as
    built) or AfrikaBurn as responsible party, which cannot see notes or even
    that they exist? Issue #97 names Havon (AfrikaBurn IT lead) as owner for
    personal data, access and retention.
  - Should note-keepers be able to write notes about the project's own leads
    and co-leads (as built: anyone but themselves)?
  - Should any roster viewer, not only `manage_members`, dismiss a duplicate
    pair for the whole project, with no undo?
  - Should authors' usernames stay on notes after the author leaves the
    project?
  - Is a time limit or an inactivity purge wanted for notes about archived
    members?
