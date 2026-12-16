# Team audiences for camp announcements and meetings

| Field                  | Value |
| ---------------------- | ----- |
| **Category**           | Product |
| **Doc status**         | `in review`, reviewed as a Spec in this PR; `approved` before merge; `implemented` when the feature work merges |
| **Normative language** | RFC 2119 / RFC 8174 applies |
| **Requirement IDs**    | Partial: `COMM-012` (camp announcements gain chosen teams as a group audience), `COMM-011` (camp meetings from Spec 13 gain chosen teams as an audience); touches `COMM-014` (the function teams of Spec 14 become addressable; forming them is Spec 14's). Changes the send rule of Spec 02 (see Implementation gaps) |
| **Owner / Updated**    | Repo maintainers, 2026-12-16 |
| **Depends on**         | Spec 14, camp teams (`0040`) |

## Purpose

Port `feature-source` #104 (no migration): a camp announcement or a camp
meeting MAY be addressed to one or more of the camp's teams (Spec 14), not
only to the whole camp or to chosen roles. A team's leads MAY address their
own teams without the camp-wide `post_announcements` or `schedule_meetings`
privilege. This Spec is the ratification contract for that port
(Decision 017).

## Behaviour (WHAT ships)

Every rule is a pure function in `packages/core/src/team-audience.ts`,
`packages/core/src/announcements.ts` or `packages/core/src/camp-meetings.ts`
and is decided again on the server inside the write transaction (saving an
announcement draft re-checks on an unlocked read instead; see below). Hiding
a control in the UI is never the boundary.

### The audience shape

- `ProjectAudience.mode` and `MeetingAudience.mode` gain `"teams"` with an
  optional `teamIds` array of `shift_teams.id` values, at most 100
  (`AUDIENCE_MAX_TEAMS`). `teamIds` is ignored unless `mode` is `teams`.
  Rows stored before this change have no `teamIds` and keep their meaning.
- Stored team ids are de-duplicated and sorted
  (`decideTeamAudienceTargets`).
- Teams MUST NOT be mixed with roles in one audience: `mode` is one of
  `everyone`, `roles` or `teams`.

### Surfaces that refuse a team audience

- Questionnaire activations and org bulletins MUST refuse `mode: "teams"` at
  their input boundary (`AudienceSpecWithoutTeams` in
  `packages/types/src/audience.ts`, used by `QuestionnaireActivationInput`,
  `BulletinComposeInput` and the org bulletin audience preview in
  `apps/org/components/bulletins/audience-count.ts`).
- `canAuthorAudience`, `canAuthorProjectQuestionnaire` and
  `projectAudienceTargetRoleIds` in `packages/core/src/questionnaire-authz.ts`
  MUST treat a team audience as unauthorised (it targets no role, so no role
  scope covers it).
- The onboarding autosave input accepts only `everyone` or `roles`, and the
  onboarding builder page returns not-found for a row that carries a team
  audience.
- A caller of the shared resolver that does not pass team seats resolves a
  team audience to nobody, never to everyone (`resolveAudience`,
  `packages/core/src/audience.ts`).

### Who is reached

- A team audience reaches the camp's current members who hold a seat on any
  chosen team of that camp. Seats of another camp's team are ignored, and
  former members and erased accounts are never reached.
- An archived team keeps its seats, so it still resolves to its members. A
  deleted team has no seats and resolves to nobody.
- **Announcements:** the inbox notice and, for a must-acknowledge send, the
  acknowledge gate go only to the reached team members, minus the author
  (`resolveCampAnnouncementRecipients`). The camp's leads are not sent a
  team announcement unless they sit on a chosen team.
- **Meetings:** the meeting notice goes to everyone who can see the meeting
  (below), the camp's leads and co-leads and whoever scheduled it included,
  never the person who made the change (`resolveMeetingRecipients`).

### Who may address teams

- **Camp-wide reach:** a camp lead or co-lead, or a holder of
  `post_announcements` whose role scope is every role
  (`hasCampWideAnnouncementReach`), MAY pick any of the camp's live teams for
  an announcement. A holder of `schedule_meetings` (or a lead or co-lead)
  MAY pick any live team for a meeting (`hasCampWideMeetingReach`).
- **Team leads:** anyone else MAY pick only the live teams they lead at that
  moment, and only by team, never the whole camp and never roles. A
  `post_announcements` grant scoped to some roles adds no teams; its holder
  reaches only the teams they lead (`decideTeamAudienceTargets`).
- A new send MUST NOT name an archived team or a team of another camp
  (`unknown_team`). A meeting edit MAY keep teams already on the stored
  audience even if archived since (`keepTeamIds`), but only an editor with
  camp-wide reach can use that: a team lead's reach is their live led teams.
- A team lead MAY open the announcement composer when they lead at least one
  live team (`canComposeCampAnnouncements`), and "Schedule a meeting" on the
  same condition (`canScheduleAnyMeeting`).
- Saving a draft checks the same predicate on an unlocked read. The
  announcement store reads the camp's live team rows, then the sender's lead
  seats, `FOR SHARE` inside the publish transaction and again when a
  scheduled announcement is dispatched (`apps/web/lib/announcements-store.ts`,
  `loadSenderTeams` and `lockSenderContext`). A lead removed, or a team archived, before the send
  commits is refused; a scheduled send whose author no longer leads the team
  is skipped at dispatch.
- The meeting store locks the camp's team rows `FOR SHARE`, then the actor's
  seats, after the membership lock, on every meeting write
  (`apps/web/lib/camp-meetings-store.ts`).

### Must acknowledge

- A camp lead or co-lead, or a holder of `post_announcements` with
  `mayRequireAck`, MAY require acknowledgement of any audience they may reach.
- A team lead MAY require acknowledgement of a team announcement when every
  chosen team is one they lead, with or without `post_announcements`
  (`mayRequireTeamAnnouncementAck`). If any chosen team is not one they lead,
  the `mayRequireAck` grant decides.
- The composer enables "Must acknowledge" per pick from the same predicate
  (`scope.ackTeamIds` in `apps/web/app/(app)/camps/[slug]/announcements/context.ts`).

### Who sees a team announcement or meeting

- **Announcement, as a reader:** only members with a delivery notification
  for it (Spec 02), that is the team members reached at publish time.
- **Announcement, on the camp's announcements page:** its author, and anyone
  who could have sent it to those teams: camp leads and co-leads, camp-wide
  `post_announcements` holders, and the leads of every chosen team
  (`canPinCampAnnouncement`). They see read and acknowledged counts only, and
  MAY pin or unpin it, also after a team was archived or deleted.
- **Meeting:** members currently seated on any chosen team (archived teams
  included), the camp's leads and co-leads, and whoever scheduled it
  (`canViewMeeting`, `isInMeetingAudience`). This is decided at read time from
  current seats, so a member who joins a team later sees its meetings and one
  who leaves stops seeing them. Everyone else gets the meeting's not-found.

### Editing a team meeting

- A team lead without `schedule_meetings` MAY edit, move, cancel and write
  notes and attendance for a meeting whose every chosen team is a live team
  they lead (`canEditMeeting`, `canEditMeetingNotes`). The new audience after
  an edit MUST also be within their teams (`decideMeetingAudience` with
  `meetingTeamReach`). The member who scheduled a meeting keeps the notes
  right they already had.

### Chips and copy

- The audience chip reads "Kitchen team" for one team (a name already ending
  in "team" is not doubled) and "Kitchen + Build & strike" for several, in
  the camp's list order (`sort`, then name). Names of deleted teams are left
  out; with none left it reads "Deleted team" (`teamAudienceLabel`,
  `teamNamesFor`). The reader's bulletin page uses the same chip
  (`apps/web/lib/bulletin-audience-chip.ts`).
- The announcement reach line says the count is the team members and that
  the camp's leads can read it on the announcements page
  (`announcementTeamReach`). A team lead without the camp-wide privilege reads
  one line saying which teams they lead and which privilege the other options
  need (`teamLeadNotice`).
- Refusals read "Pick at least one team.", "One of those teams doesn't exist
  any more. Reload and pick again." and "You can only send to the teams you
  lead." (or "...schedule meetings for the teams you lead." on the meeting
  form).

## Surfaces

| App | Audience | Notable routes |
| --- | -------- | -------------- |
| `web` | Camp leads, `post_announcements` holders, team leads | `/camps/[slug]/announcements/new`: "By team" option beside "Everyone in this camp" and "By role", with a reach count; a team lead without the privilege sees only their teams. `?team=<id>` preselects a team only when the form offers it to this viewer (`preselectedTeamIds`) |
| `web` | Camp leads, `schedule_meetings` holders, team leads | `/camps/[slug]/meetings/new` and `/camps/[slug]/meetings/[id]/edit`: "Teams" option; `?team=<id>` as above |
| `web` | Team's leads, camp leads and co-leads | `/camps/[slug]/teams/[id]`: "Post to the team" and "Schedule a team meeting" shortcuts, shown when the viewer may manage the team (`canManageTeam`) and the team is not archived |
| `web` | Senders, members | `/camps/[slug]/announcements`, `/camps/[slug]/announcements/[id]`, `/camps/[slug]/meetings`, `/bulletins/[id]`: team names on the audience chip |
| `org` | Org bulletin authors | bulletin audience preview refuses a team audience |

## Database

No migration. The audience lives in the existing `bulletins.audience`,
`questionnaire_activations.audience` and camp meeting audience `jsonb`
columns; only the JSON shape gains `mode: "teams"` and `teamIds`. No backfill
and no UPDATE: rows written before keep their meaning. Team rows and seats
are Spec 14's `shift_teams` and `team_members`; nothing here adds an index.

## Out of scope (this PR)

- Teams as an audience for questionnaires and onboarding
- Mixing roles and teams in one audience
- An inbox notice to camp leads for a team announcement
- Teams as an audience for org bulletins
- The source's design canvas frames (`design/ab-initial-app.pen`)

## Acceptance

- Gate: `pnpm -w exec turbo run lint typecheck test build` for touched workspaces
- E2E (when run): `e2e/specs/camp-member/team-audiences.spec.ts` (one test:
  shortcuts shown to a team lead and not to a teammate; a team lead
  schedules a team meeting, seen by the teammate and the camp lead and
  not-found for a member on no team; another team is never offered even when
  the URL asks for it; a team lead's must-acknowledge gates the teammate only;
  the camp lead sends to two teams, a member of each team gets it, and the
  member of the second team still has no sign of the team lead's earlier
  first-team-only announcement)
- Unit: `packages/core/src/__tests__/team-audience.test.ts`,
  `apps/web/lib/__tests__/announcement-actions.test.ts`,
  `apps/web/lib/__tests__/announcements-store.test.ts`,
  `apps/web/lib/__tests__/camp-meetings-store.test.ts`,
  `apps/web/lib/__tests__/bulletin-audience-chip.test.ts`,
  `apps/web/lib/__tests__/meeting-view.test.ts`,
  `apps/web/lib/__tests__/team-audience-view.test.ts`
- The store tests run against `@/test/db-mock` and assert the `FOR SHARE`
  reads and their order from the recorded SQL text. They do not run two
  transactions against a real database; the e2e spec says crafted requests
  (a team lead naming another team or the whole camp) are covered only by the
  unit tests
- Spec status -> `implemented` once the feature work merges

## Provenance

`feature-source` `72e95d6` (#104); source spec `docs/team-audiences-spec.md`
(decisions dated 15 and 16 Oct 2026). Stacked on Spec 14. Code comments that
cite `docs/team-audiences-spec.md` are repointed to this file; the two that
cite its "Not built" section point to "Out of scope" here.

## Implementation gaps / drift

Findings from reading the source code against the source spec and our
Requirements. These are review notes; they do **not** change Behaviour above.

- **Decisions without a record:** the source spec records decisions by Ryan
  (the source owner) on 15 Oct 2026 (teams for announcements and meetings
  only; team leads send to their own teams without the camp-wide privilege)
  and 16 Oct 2026 (team leads may require acknowledgement of their own teams;
  camp leads get no inbox notice for a team announcement; a role-limited
  grant reaches only the teams its holder leads). Our corpus has no matching
  Decision Record.
- **Conflict (Spec 02):** Spec 02 section 1 says sending "MUST be gated by
  `canSendCampAnnouncement`: structural lead/admin backstop, otherwise
  `post_announcements` with audience-role scope; must-ack sends require
  `mayRequireAck` on that scope". This port lets a team lead without
  `post_announcements` send, and require acknowledgement, to their own teams.
  Spec 02 section 1 carries an amendment line for this (added with this
  Spec).
- **Open (reach of a team lead):** Spec 14 lets a team lead add camp members
  to their team and appoint other team leads. With this port a team lead can
  therefore put any camp member on their team and then hold that member at a
  must-acknowledge gate, and a lead they appoint gains the same power. Whether
  team leadership should carry that authority is a product call.
- **Drift (source spec, "who sees"):** the source spec says a team
  announcement is seen by "the reached members, the camp's leads and
  co-leads, and the sender". As built, camp-wide `post_announcements` holders
  and the leads of the chosen teams also see it, with counts, on the
  announcements page, and the composer's reach line names only the camp's
  leads.
- **Drift (source spec, deleted teams):** the source spec says a sent item
  "keeps its readers as resolved at read time from the stored team ids". That
  holds for meetings. For announcements, readers are fixed by the delivery
  notifications written at publish, so a later change to a team does not add
  or remove readers.
- **Drift (source spec, notifications):** the source spec says notifications
  "work exactly as for roles". Meetings notify the camp's leads for a team
  meeting, as for a role meeting; announcements do not.
- **Note (archived team on edit):** `keepTeamIds` lets a camp-wide editor keep
  an archived team on a meeting. A team lead loses edit rights over a meeting
  once its team is archived, because their reach counts live led teams only.
- **Note (reader chip):** the reader's chip names every chosen team, so a
  member of one team learns the names of the other teams on the same send.
  Team names are already visible to every camp member on the teams pages
  (Spec 14).
- **Note (over 100 teams):** more than 100 team ids is refused with the
  `unknown_team` sentence ("doesn't exist any more"); the input schemas
  already cap the array at 100, so the form cannot reach it.
- **Note (references):** source code comments cite canvas frames (`knWLt`,
  `y2O4gf`, `bIVG2`, `YGauR`, `Yzft0`, `IyeIT`, G3 `TqtC2` / `Cf5Jm`) and
  "epic #56"; those point to the source repo's canvas and issue, which we do
  not port. In this port the comments mark them as the source canvas's
  frames and read "feature-source epic #56".
