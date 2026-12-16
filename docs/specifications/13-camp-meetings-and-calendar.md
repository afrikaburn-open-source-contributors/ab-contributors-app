# Camp meetings and the camp calendar

| Field                  | Value |
| ---------------------- | ----- |
| **Category**           | Product |
| **Doc status**         | `in review`, reviewed as a Spec in this PR; `approved` before merge; `implemented` when the feature work merges |
| **Normative language** | RFC 2119 / RFC 8174 applies |
| **Requirement IDs**    | `COMM-011`; partial: `COMM-010` (a meeting carries an https call link for its audience, opened from the meeting page, not "from the directory"); touches `COMM-012` (in-app notices when a meeting is scheduled, moved or cancelled; Spec 02 owns `COMM-012`) and `SHIFT-019` (the calendar also lists the viewer's own shifts; Spec 05 owns `SHIFT-019`) |
| **Owner / Updated**    | Repo maintainers, 2026-12-16 |
| **Depends on**         | Spec 12, camp layout editor (`0038`) |

## Purpose

Port `feature-source` #100 (migration `0039`): a project's meetings live on
the project, with the time, place, call link, agenda, notes and who came in
one place, plus one read-only camp calendar that shows build, event and strike
days, the viewer's meetings and the viewer's own shifts. This Spec is the
ratification contract for that port (Decision 017).

## Behaviour (WHAT ships)

Access, scheduling and refusal rules are pure functions in
`packages/core/src/camp-meetings.ts`. The store
(`apps/web/lib/camp-meetings-store.ts`) loads every fact itself and re-decides
inside the write transaction; hiding a control in the UI is never the
boundary.

### Who sees a meeting (`COMM-011`)

- Meetings belong to a project group (theme camp, artwork or mutant vehicle,
  `meetingsAvailableForGroup`), never to the org group, and to the edition
  that was active when the meeting was scheduled. Every page reads the active
  edition only.
- Every meetings and calendar page MUST answer a stranger, a former
  (archived) member, an erased account and a member of another project with
  the project's ordinary not-found (`loadMeetingsContext`), so a free camp's
  meetings are as undiscoverable as the camp.
- A current member MUST see a meeting only when it is for the whole camp, or
  for a camp role they hold with accepted consent (naming the baseline role
  counts as the whole camp). The camp's lead and co-leads see every meeting,
  and whoever scheduled a meeting keeps seeing it (`canViewMeeting`).
  `schedule_meetings` alone does not open a meeting.
- A member outside a meeting's audience MUST get exactly the answer an
  unknown meeting id gets: not-found on the page and the `.ics`, and the
  meeting is left out of the list, the camp page tile and the calendar.

### Scheduling, editing, moving and cancelling

- A new camp privilege `schedule_meetings` ("Schedule meetings") joins the
  roles editor. Leads and co-leads hold it as the permission backstop; the
  captain role holds it because captains hold everything. Granting it counts
  as an elevating privilege (`roleGrantsElevatedPrivileges`), so only a
  `manage_roles` holder may hand out a role that carries it.
- Only a member who may schedule (`canScheduleMeetings`) MAY schedule a
  meeting, and only a scheduler who can see a meeting MAY edit, move or cancel
  it (`canEditMeeting`). The schedule and edit forms answer everyone else with
  not-found.
- A meeting has a title (1 to 120 characters), a day (`YYYY-MM-DD`, a real
  calendar day from 2000 to 2100), a start minute (0 to 1439), a length (5 to
  1440 minutes in the form; the database allows 1 to 1440), an optional place
  (up to 200 characters), an optional call link, an audience and a markdown
  agenda (up to 20,000 characters). Nothing ties the day to the edition window
  or refuses a past day.
- The call link MUST be `https://` (the shared `MeetingUrl` rule from Spec 02,
  plus a database check). It renders as a plain external link with
  `target="_blank"` and `rel="noopener noreferrer"`; it is never embedded.
- The audience is the whole camp or one or more of this camp's roles
  (`decideMeetingAudience`). A role from another camp MUST be refused, never
  resolved to nobody. The form offers custom, default and captain roles; the
  server accepts any role of this camp, officer roles included.
- Edits and cancels MUST be compare-and-set on the meeting's `version`; a
  stale version is refused with "Someone else saved this meeting while you
  were editing. Reload to see their changes." A cancelled meeting MUST NOT be
  edited again.
- A cancelled meeting stays readable with its agenda and notes, moves to
  "Past and cancelled", gets no `.ics` and no new "who came" ticks.
- Scheduling, editing, cancelling and saving notes write an `audit_events`
  row in the same transaction (`camp.meeting.create`, `.update`, `.cancel`,
  `.notes`) holding ids, versions and counts only, never a title, link or
  note. Ticking who came is not audited.

### Agenda, notes and local drafts

- Everyone who can see a meeting MAY read its agenda and notes (markdown,
  rendered by the shared read-only view).
- A scheduler who can see the meeting, or the member who scheduled it, MAY
  write the notes (`canEditMeetingNotes`), up to 50,000 characters. The
  person who scheduled it keeps this right after losing `schedule_meetings`
  while they remain a member who can see it. Notes MAY still be written on a
  cancelled meeting.
- Notes save only with an explicit "Save notes" button, as one
  compare-and-set write on the version the editor opened. There is no
  autosave to the server. A stale save is refused with the text kept in the
  editor. A retry of a save that committed but whose response was lost
  (the row is one version on, holds the same notes, and this writer wrote
  them) is answered as saved (`isRetryOfStoredNotes`). Details and notes
  share one `version`, so a details edit makes an open notes editor stale.
- While someone types, the notes are kept as a local draft in this browser's
  `localStorage` (`apps/web/lib/editor-draft.ts`), keyed by editor, user,
  meeting and the version opened. A draft is offered back to the same user on
  the same meeting at the same version ("Draft restored", with Discard). It is
  removed after a save, on Discard or Cancel, when the version has moved on,
  and for every editor when the user presses Sign out
  (`apps/web/components/sign-out-button.tsx`). Nothing in a draft reaches the
  server until Save.

### Who came

- A note-taker (as for notes) MAY tick or untick people on "Who came". This
  is a set: ticking twice or two note-takers ticking different people never
  conflicts, and no version is needed.
- Only a current, non-erased member who can see the meeting MAY be ticked.
  The store holds that person's membership and account rows `FOR SHARE`
  before inserting, so an account erasure in flight is seen and the tick is
  refused. Unticking always works.
- Everyone who can see the meeting sees the names of who came. Only
  note-takers see the tick list of every current member who can see it.
- There is no RSVP.

### Time

- A meeting's time has no zone, like shifts: a date, a start minute and a
  length, shown exactly as typed.
- Two places need a real instant and both MUST read the typed time as South
  African Standard Time (UTC+02:00, no daylight saving): the upcoming/past
  split (`sastWallClock`, `isMeetingUpcoming`) and the `.ics` file. A meeting
  that has started but not ended is still upcoming. The calendar's "today" is
  the SAST date as well.

### Add to my calendar (`COMM-010`, partial)

- A viewer who can see a live (not cancelled) meeting MAY download it as an
  `.ics` file (`/camps/[slug]/meetings/[id]/ics`). Every other case gets a
  bare 404, and the response is `private, no-store` because it carries the
  call link.
- The file names `TZID=Africa/Johannesburg` with that zone's definition
  embedded (`buildMeetingIcs`). The event's `SEQUENCE` is the version minus
  one, so a calendar app that imported an earlier copy takes the newer one.
  The description holds the camp name, the call link and the meeting page's
  address, built from the request's origin.
- There is no subscribed feed and no sync with Google or Outlook.

### Notices (`COMM-012`, touches)

- Notifications of kind `meeting` are in-app only (the email digest is a
  stub and `shouldSendImmediateEmail` returns false for this kind). They go
  out after the commit, best effort: a failed notice never undoes the change.
- Scheduling tells everyone who can see the meeting, never the person who made
  the change and never an erased account (`resolveMeetingRecipients`, built on
  Spec 02's `resolveCampAnnouncementRecipients`). For a chosen-roles meeting
  that includes the leads, co-leads and the person who scheduled it.
- An edit tells people newly in the audience that it was scheduled, and
  people already in it that it moved, but only when the day, start or length
  changed (`meetingUpdateNotices`). People taken out of the audience hear
  nothing. A title, place, link, agenda or notes change tells nobody.
- Cancelling tells everyone the meeting was for.
- A notice holds the camp's name, the name of the person who scheduled,
  moved or cancelled the meeting, the meeting title and its time (a move also
  gives the old day and start) and links to the meeting page; never the call
  link, the place or the notes.

### Camp calendar (`SHIFT-019`, touches)

- `/camps/[slug]/calendar` is read-only and derived (`buildCampCalendar`): the
  edition's build, event and strike days (the same days as the shifts board),
  the meetings this viewer can see (cancelled ones marked), and the viewer's
  own shift assignments in this camp, never anyone else's. There is no data
  entry.
- Wide screens show a six-week Monday-first month grid; the 360 phone shows an
  agenda of the month's days with something on. The month switcher runs from
  the earlier of today and the first day with something on to the later of
  today and the last.

### Camp page

- A current member sees a Meetings tile with the next meeting meant for them
  (or a line saying there is none), and links to all meetings and to the
  calendar. "Schedule meeting" is on the meetings list, for schedulers only.

### Account erasure and archive

- Account erasure (`apps/web/lib/account-sanitize.ts`) deletes the person's
  "who came" rows in every camp and edition. What they wrote (title, agenda,
  notes) stays as the camp's record; their name on it reads "Departed Burner".
- Archiving a member, or a member leaving, does not delete their "who came"
  rows; a former member who came stays on the record by name. A former member
  loses all access to the camp's meetings.

### Shared UI changes

- `packages/ui` markdown: the read-only view drops the editor's trailing empty
  paragraph, and `h2` headings in both the editor and the view keep the case
  as typed instead of the global heading caps. This applies to every
  announcement and bulletin view and composer, not only meetings.
- The notification item shows a calendar icon for kind `meeting`, and the org
  console's source label map gains "Camp meetings".
- The shifts page header keeps its actions beside the copy from `sm` up.

## Surfaces

| App | Audience | Notable routes |
| --- | -------- | ---------- |
| `web` | Current members | `/camps/[slug]/meetings` (Upcoming; Past and cancelled), `/camps/[slug]/meetings/[id]` (time, place, Join call, agenda, notes, who came, `.ics`), `/camps/[slug]/meetings/[id]/ics` |
| `web` | Schedulers (leads, co-leads, `schedule_meetings`) | `/camps/[slug]/meetings/new`, `/camps/[slug]/meetings/[id]/edit`, Cancel on the meeting page |
| `web` | Note-takers (schedulers who can see it, and whoever scheduled it) | notes editor and tick list on the meeting page |
| `web` | Current members | `/camps/[slug]/calendar` (month grid, phone agenda); Meetings tile on `/camps/[slug]` |
| `web` | Holders of `manage_roles` | "Schedule meetings" switch in the role privileges editor |

Anyone else gets the project's not-found, or a bare 404 for the `.ics`.

## Database

Additive `0039_camp_meetings.sql` (byte-identical to the source, with its
snapshot and journal entry):

- `notification_kind` gains `meeting`.
- Table `camp_meetings`: `id`, `group_id` (cascade), `edition_id` (cascade),
  `title`, `meeting_date` (date), `start_minute`, `duration_minutes`,
  `location`, `video_link`, `audience` (jsonb), `agenda_md` and `notes_md`
  (default `''`), `version` (default 1), `cancelled_at`,
  `cancelled_by_user_id`, `notes_updated_at`, `notes_updated_by_user_id`,
  `created_by_user_id`, `updated_by_user_id` (every user reference set null on
  delete), `created_at`, `updated_at`.
  Checks: start minute 0 to 1439; length 1 to 1440; version at least 1; call
  link null or `like 'https://%'`; audience `kind` is `project` and its
  `groupId` equals `group_id`; `cancelled_by_user_id` only with `cancelled_at`.
  Index on `(group_id, edition_id, meeting_date)`.
- Table `camp_meeting_attendees`: `meeting_id` (cascade), `user_id`
  (cascade), `marked_by_user_id` (set null), `created_at`; primary key
  `(meeting_id, user_id)`; index on `user_id`.
- `schedule_meetings` is a new key in the existing project-role permissions
  JSON, not a column.

No backfill and no UPDATE of existing rows.

## Out of scope (this PR)

- Calling via WhatsApp (`COMM-009`); phone numbers stay hard-locked
- Inviting a group to a call from the directory (the rest of `COMM-010`)
- Group formation around shifts, functions or friends (`COMM-013` to
  `COMM-016`)
- Village meetings and cross-camp visibility (`COMM-020`)
- RSVP, reminders, email notices, subscribed calendar feeds and Google or
  Outlook sync
- Decisions and action items as structured rows
- Meetings from earlier editions (every page reads the active edition)
- The source's design canvas frames (`design/ab-initial-app.pen`)
- The source's `rebase` addition to `apps/web/lib/layout-autosave.ts` and its
  tests (no production caller uses it; see Implementation gaps)

## Acceptance

- Gate: `pnpm -w exec turbo run lint typecheck test build` for touched
  workspaces
- E2E (when run): `e2e/specs/camp-lead/meetings.spec.ts` (a chosen-role
  meeting: reach line, Join call as a plain external link, the member in the
  role reads it and downloads the `.ics`, a member outside it gets not-found
  for the page and the `.ics`, local draft restored after reload, Save notes,
  a stale save refused with text kept, who came, cancel, stranger gets the
  camp's not-found); `e2e/specs/camp-lead/meetings-calendar.spec.ts` (a
  member holding only "Schedule meetings" schedules a whole-camp meeting, a
  plain member cannot open the form, the `.ics` carries the SAST time, month
  grid and 360 agenda with build, event and strike days, move and cancel
  notices)
- Unit: `packages/core/src/__tests__/camp-meetings.test.ts`,
  `packages/core/src/__tests__/project-permissions.test.ts`,
  `packages/types/src/__tests__/camp-meetings.test.ts`,
  `packages/db/src/__tests__/schema-invariants.test.ts`,
  `apps/web/lib/__tests__/camp-meetings-store.test.ts` (database mocked; the
  persona suite drives the real SQL),
  `apps/web/lib/__tests__/meeting-actions.test.ts`,
  `apps/web/lib/__tests__/meeting-view.test.ts`,
  `apps/web/lib/__tests__/meeting-notes-state.test.ts`,
  `apps/web/lib/__tests__/editor-draft.test.ts`,
  `apps/web/lib/__tests__/account-sanitize-runner.test.ts`,
  `packages/ui/src/components/__tests__/tier2-3.test.tsx`
- Spec status -> `implemented` once the feature work merges

## Provenance

`feature-source` `f1b2232` (#100); source spec `docs/camp-meetings-spec.md`
(dated 15 Oct 2026). Stacked on Spec 12. Code comments that cite
`docs/camp-meetings-spec.md` are repointed to this file.

## Implementation gaps / drift

Findings from reading the source code against the source spec and our
Requirements. These are review notes; they do **not** change Behaviour above.

- **Decisions not ours:** the source spec lists its rules as "defaults taken
  overnight" while building at Ryan's request (who schedules, audience,
  notes, no RSVP, derived calendar, `.ics` only, in-app notices). One is
  recorded as Ryan's own (15 Oct 2026: notes save like the minutes editor
  of Camp 404, the source owner's other app, not autosave to the server). Its open questions sit in a file
  outside the repo (`quagga-board/drafts/morning-questions-2.md`). Our corpus
  has no Decision Record for any of these; reviewers ratify them through this
  Spec.
- **Requirement claim:** the source spec cites `COMM-016` ("Supporting group
  formation before and after the Burn"). Meetings form no groups, so this
  Spec does not claim it.
- **Drift (erased name):** the source spec says an erased writer's name shows
  as "Deleted account"; the code uses `publicMemberName`, which shows
  "Departed Burner".
- **Drift (source spec model):** the model lists `created_by` and
  `updated_by` only; the migration also adds `cancelled_by_user_id`,
  `notes_updated_at`, `notes_updated_by_user_id` and
  `camp_meeting_attendees.marked_by_user_id`.
- **Drift (length):** the form and types require 5 to 1440 minutes; the
  database check allows 1 to 1440.
- **Drift (notes writers):** the source spec says "the scheduler, leads and
  `schedule_meetings` holders" write notes. As built, a lead or holder writes
  only on meetings they can see, and the person who scheduled it keeps the
  right after losing the privilege.
- **Note (officer roles):** the form hides officer roles from the audience
  picker, but `decideMeetingAudience` accepts any role id of the camp, so a
  crafted request can address a meeting to an officer role.
- **Note (layout autosave):** the source commit also adds `rebase` and a
  second `onSaved` argument to Spec 12's `layout-autosave.ts`, left over from
  an autosave approach the notes editor no longer uses. No production code
  calls `rebase`, here or on the source's later `main`.
- **Note (local drafts):** drafts have no expiry. They are cleared on Sign out
  but not when a session simply expires or the account is erased from another
  device, so unsaved notes can stay in that browser's storage. A reviewer may
  want a time limit.
- **Note (time zone):** meetings carry their own SAST helper
  (`SAST_OFFSET_MINUTES`, `sastWallClock`). Our open PR #104 fixes the shifts
  "next shift" date separately (issue #83). After both merge there are two
  SAST helpers; a follow-up could share one.
- **Open (edition):** meetings are filed under the edition active when they
  were scheduled and only the active edition is ever read, so when the active
  edition changes, earlier meetings and their notes drop out of every page.
- **Open (`COMM-018`):** notices reach everyone in the audience whatever their
  contact settings, as Spec 02 announcements do. Whether contactability
  should apply to camp notices is a product call.
- **Note (later source work):** source #104 (our Spec 15, team audiences)
  extends meeting audiences to teams; nothing in this port depends on it.
- **Note (references):** source comments cite canvas frames G1 to G4 (29
  places), "canvas S1–S4" (1, the shifts header) and Camp 404 (4 places).
  The frames are in the source's `.pen`, which we do not port; in this port
  those comments say "source canvas", and the Camp 404 ones name it as the
  source owner's other app.
