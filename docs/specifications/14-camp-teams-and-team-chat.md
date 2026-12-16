# Camp teams and team chat

| Field                  | Value |
| ---------------------- | ----- |
| **Category**           | Product |
| **Doc status**         | `in review`, reviewed as a Spec in this PR; `approved` before merge; `implemented` when the feature work merges |
| **Normative language** | RFC 2119 / RFC 8174 applies |
| **Requirement IDs**    | `COMM-014`; partial: `COMM-013` (a group per shift team, not per shift; being on a team is separate from signing up for its shifts), `COMM-016` (teams belong to the camp, not an edition, so they carry across Burns, but only current camp members stay on them), `COMM-008` (adds group threads to the 1:1 messages of Spec 02), `COMM-012` (a team chat is group communication; team-scoped announcements are not built), `CORE-003` (team pickers on shifts); touches `COMM-018` (see Implementation gaps) |
| **Owner / Updated**    | Repo maintainers, 2026-12-16 |
| **Depends on**         | Spec 13 (`0039`) |

## Purpose

Port `feature-source` #101 (migrations `0040` and `0041`): every camp team
gets a page and an in-app chat. The camp's existing shift teams (Kitchen, Tea
bar, ...) are these teams: one list, the `shift_teams` table. The team chat is
built on the direct messages of Spec 02 (same reporting, disappearing timer,
blocks, no phone numbers). This Spec is the ratification contract for that
port (Decision 017).

Release condition: team chat is a new surface for the direct messages and
safety reports that issue #97 says "should not be opened to the full public"
until its data, safeguarding and comms decisions are settled. Team chat ships
under the same condition (see Implementation gaps).

## Behaviour (WHAT ships)

Every rule is a pure function in `packages/core/src/camp-teams.ts`; the stores
(`apps/web/lib/camp-teams-store.ts` and the team half of
`apps/web/lib/messages-store.ts`) load the facts from the database and
re-decide inside the write transaction.

### Who sees and manages a team (`COMM-013`, `COMM-014`)

- Every current (not archived) member of the camp, on an account that is not
  erased, MAY see the camp's team list and each team page: name, description,
  leads, members by handle, member count, join mode, upcoming shifts.
  Everyone else MUST get the camp's not-found (`canSeeCampTeams`;
  `listCampTeams` and `getCampTeam` return null).
- Camp leads and co-leads (the structural backstop, `isCampLeadRole`) MAY
  create, edit and archive or restore any team, add and remove anyone, and
  appoint any team's leads (`canCreateTeam`, `canArchiveTeam`,
  `canManageTeam`).
- A team lead MAY edit their own team's page, add and remove its members and
  appoint its leads, only while the team is not archived. Creating and
  archiving are the camp leads' alone.
- A team has a name (1 to 40 characters, unique per camp, case-insensitive),
  an optional markdown description (up to 5,000 characters), a join mode
  `open` or `leads_add`, and up to 10 team leads (`TEAM_MAX_LEADS`, enforced
  on create and on appointment, counted under the team row's lock). A camp
  MAY have up to 30 teams (`SHIFT_MAX_TEAMS`); archived teams count.
- A team is archived, never deleted, from the team pages. An archived team
  leaves the list except for camp leads and people still on it; its chat
  stays readable for its members and is read-only; team leads lose their
  rights on it; camp leads keep theirs.

### Joining and leaving

- A current camp member MAY join an `open` team that is not archived
  (`decideJoinTeam`). A `leads_add` team refuses self-join to everyone but a
  camp lead.
- Anyone on a team MAY leave it at any time (`decideLeaveTeam`).
- A manager MAY add up to 50 current camp members at a time; one person who
  is not a current member, or already on the team, refuses the whole add
  (`decideAddTeamMember`). Each person added by someone else gets an in-app
  notice "You were added to {team}" (kind `team`, sent after commit, no
  email). Joining yourself sends nothing.
- Team leads are appointed from people already on the team
  (`decideSetTeamLead`).
- Being removed from or leaving a team MUST NOT change the person's shift
  sign-ups.
- Every team write locks the memberships and accounts it depends on `FOR
  SHARE` in one statement, then the team row `FOR UPDATE`, and changes
  `team_members` and the chat's `conversation_participants` in the same
  transaction. Each write is audited (`TEAM_AUDIT`, ids only).
- Creating a team MUST lock the camp's `groups` row `FOR UPDATE` after the
  people lock and before counting the camp's teams, so two leads cannot both
  pass the 30-team cap (`createCampTeam`; our fix, not in the source).

### Leaving the camp, archive, restore, erasure

- Leaving the camp (`groups-store.ts` `leaveCamp`), being archived from it or
  restored to it (`member-archive-store.ts`), and restoring by invite
  (`invites-store.ts`) MUST take the person off every team of that camp and
  out of those teams' chats, in the same transaction
  (`removeFromCampTeams`). `leaveCamp` deletes the membership first, then the
  team rows (see Implementation gaps for how this combines with our
  active-row filter).
- Account erasure (`account-sanitize.ts`) MUST remove every team seat and
  every team-chat participant row in every camp (`removeFromAllTeams`). The
  person's messages are already deleted by sender in the same run; a direct
  chat's participant row stays for the departed stub.

### Team chat (`COMM-008`, `COMM-012`)

- One chat per team: a `conversations` row of kind `team` with a unique
  `team_id`. It is created with a new team, or on the first join or add for a
  team that has none (`ensureTeamConversation`, conflict-safe). Its timer
  starts `off`.
- Reading MUST require both a participant row and a current team seat with
  an active camp membership on an account that is not erased
  (`canReadTeamChat`). There is no role parameter: a camp lead, org staff or
  the System manager who is not on the team MUST be refused like a stranger.
  A camp lead who wants to read a team chat joins the team, which its members
  can see.
- A member MUST see only messages sent at or after they joined (the
  participant row's `joined_at`). Leaving deletes the row; rejoining starts a
  new cut.
- A block between two people (either direction) MUST hide each one's
  messages from the other in every team chat they share
  (`visibleTeamMessages`). Neither is removed from the team, and neither is
  stopped from posting to everyone else.
- Posting MUST be re-decided in the write transaction with the viewer's
  membership, account and team seat held `FOR SHARE` (`sendTeamMessage`).
  Posting into an archived team's chat MUST be refused. Sends are rate-limited
  like direct messages; a body is 1 to 2,000 characters (`MESSAGE_MAX_LENGTH`).
- Team leads, and camp leads who are on the team, MAY set the timer (`off`,
  `24h`, `7d`, `90d`); a system line announces the change and it applies to
  later messages only (`canSetTeamChatTimer`). A camp lead not on the team
  has no write path into the chat.
- The direct-message paths (`getConversation`, `sendMessage`,
  `setConversationTimer`, `reportMessages`) MUST refuse a team chat's id.
  `/messages/[id]` serves a team chat only through `loadTeamChatByConversation`,
  which applies the same gate.
- The inbox and unread badge include the chats of teams the viewer is still
  on, counting only messages they can see. An inbox row shows the team name,
  an unread count and the last visible sender, never a body (`teamInboxLine`).

### Reporting

- A member MAY report up to 20 selected team-chat messages with an optional
  reason, as in direct messages. Every selected message MUST be live, in this
  chat, and visible to the reporter (after they joined, not hidden by a
  block); otherwise the whole report is refused (`canReportTeamMessages`).
- The report copies only the selected messages into `message_report_items`
  and names as the reported person whoever sent most of them, the earliest on
  a tie (`reportedTeamSender`). The copies keep the 180-day retention of
  Spec 02.
- The report snapshots the camp's and the team's names at report time
  (`message_reports.source_camp_name` / `source_team_name`, migration
  `0041`). The org safety queue row and report page show "{camp} · {team}
  team chat" (`teamChatReportSource`). The org reads only the report row,
  never the team or its chat. Direct-message reports show as before.

### Shifts (`CORE-003`)

- Shift team pickers and filters MUST list only live teams
  (`listShiftTeams`). A shift MUST NOT be newly put on an archived team; a
  shift already on one keeps it through an edit (`teamBelongs`).
- The shift form's add, rename and remove team dialog (`teams-editor.tsx`)
  and the store functions behind it (`addShiftTeam`, `renameShiftTeam`,
  `removeShiftTeam`) are removed. The form and the shifts page link to the
  Teams pages instead.

## Surfaces

| App | Audience | Notable routes |
| --- | -------- | -------------- |
| `web` | Current camp members | `/camps/[slug]/teams` (list: name, leads, member count, Join or Joined, join mode); `/camps/[slug]/teams/[id]` (description, upcoming shifts, leads, members, Join or Leave, "Team chat" button for members of the team; edit, add, remove, lead and archive controls for managers) |
| `web` | Current camp members | `/camps/[slug]` Teams tile (number of teams, how many the viewer is on) |
| `web` | Members of a team | `/messages` (team chats beside direct chats), `/messages/[id]` (team chat thread, timer, report) |
| `web` | Camp leads | `/camps/[slug]/shifts` "Teams" link; shift form "Edit teams" link |
| `org` | `canReviewMessageReports` (unchanged) | `/safety`, `/safety/[id]` show the team-chat source line |

## Database

`0040_nice_solo.sql` (byte-identical to the source):

- Enums `conversation_kind` (`direct`, `team`) and `team_join_mode`
  (`open`, `leads_add`); `notification_kind` gains `team`.
- Table `team_members`: `team_id` (cascade on team delete), `user_id`
  (cascade), `is_lead` (default false), `added_by_user_id` (set null),
  `created_at`, `updated_at`; primary key `(team_id, user_id)`; index on
  `user_id`.
- `shift_teams` gains `description` (text, nullable), `join_mode` (not null,
  default `open`), `archived_at` (nullable).
- `conversations`: `pair_key` drops NOT NULL (its plain unique constraint
  stays, so the direct-message `ON CONFLICT (pair_key)` path is unchanged);
  adds `kind` (not null, default `direct`) and `team_id` (unique, cascade on
  team delete); check `conversations_kind_keys` ties `direct` to a pair key
  and no team, and `team` to a team and no pair key.

`0041_dapper_deadpool.sql`: `message_reports` gains `source_camp_name` and
`source_team_name` (text, nullable) with check `message_reports_source_both`
(both null or both set).

Both are additive. No backfill and no UPDATE: existing conversations become
`direct` by the default and pass the check; every existing shift team becomes
an `open`, unarchived team with no members and no chat until someone joins or
is added.

## Out of scope (this PR)

- Member-made friend groups (`COMM-015`) and Village-wide groups (`COMM-020`)
- Team announcements and team-only meetings (Spec 15 adds team audiences)
- Mentions, attachments, reactions, editing or deleting a message, read
  receipts, per-message notifications
- Moderation tools for team or camp leads (removing a message, muting); the
  only lever is removing a person from the team
- Team budgets
- Email for `team` notifications; in app only
- The source's design canvas frames (T1 to T4)

## Acceptance

- Gate: `pnpm -w exec turbo run lint typecheck test build` for touched workspaces
- E2E (when run): `e2e/specs/camp-member/camp-teams.spec.ts` (only the
  team's current members read its chat, not the camp lead);
  `e2e/specs/camp-member/camp-team-chat-rules.spec.ts` (team leads, join
  modes, a two-way chat, the timer, the stranger's not-found, a later joiner
  sees no history, a block hides two members from each other while a third
  sees both, a report sends only the selected copy to the safety queue);
  `e2e/specs/org-staff/message-report-resolve-reopen.spec.ts` (a DM report
  shows no team-chat source)
- Unit: `packages/core/src/__tests__/camp-teams.test.ts`,
  `packages/types/src/__tests__/camp-teams.test.ts`,
  `apps/web/lib/__tests__/camp-teams-store.test.ts`,
  `apps/web/lib/__tests__/team-chat-store.test.ts`,
  `apps/web/lib/__tests__/messages-store.test.ts`,
  `apps/web/lib/__tests__/groups-store.test.ts`,
  `apps/web/lib/__tests__/member-archive-store.test.ts`,
  `apps/web/lib/__tests__/account-sanitize-runner.test.ts`,
  `apps/web/lib/__tests__/shifts-store.test.ts`,
  `apps/web/lib/__tests__/shift-actions.test.ts`,
  `apps/org/lib/__tests__/message-reports.test.ts`,
  `packages/ui/src/components/__tests__/tier2-3.test.tsx`
- The port keeps the team-cap lock from our main on team creation, proved
  by the `camp-teams-store.test.ts` case "locks the camp row FOR UPDATE after
  the people and before counting" (see Implementation gaps)
- Spec status -> `implemented` once the feature work merges

## Provenance

`feature-source` `7752fce` (#101); source spec `docs/camp-teams-spec.md`
(decisions by Ryan, 15 Oct 2026). Stacked on Spec 13. Code comments that cite
`docs/camp-teams-spec.md` are repointed to this file. This Spec amends
Spec 05 (the team list is edited on the Teams pages; remove becomes archive)
and extends Spec 02 (group threads, which Spec 02 lists as out of scope).

## Implementation gaps / drift

Findings from reading the source code against the source spec and our
Requirements. These are review notes; they do **not** change Behaviour above.

- **Decisions without a record:** the source spec's "Decisions (Ryan, 15 Oct
  2026)" (in-app chat rather than an outside group app, shift teams are the
  teams, camp leads read a chat only by joining, new members see no history,
  removal keeps shifts) and the report source line were taken by the source
  owner. Our corpus has no matching decision record.
- **Open (`COMM-018`):** Requirements asks for "Camper-controlled ability to
  be contacted at all". A camp lead or team lead can add any current camp
  member to a team, and so to its chat, whatever their contact setting
  (`nobody`, `camp_mates`, `anyone`); the store does not read it. The person
  can leave the team or block people. Whether adding needs consent, or must
  respect `nobody`, is a product call.
- **Open (issue #97):** team chat is a new messaging surface that inherits
  every open point of #97: messages are kept until a lead sets a timer
  (default `off`), and expiry relies on the sweep that does not yet run in
  production (#63, #78); report copies keep the undecided 180-day retention
  with no hold (#66); team-chat reports go to the same inherited reviewer
  audience (`canReviewMessageReports`); filing a report notifies no one; and
  participant-facing copy (camp leads read only by joining, no history before
  joining, blocks hide but do not remove) has not had the comms review.
- **Open (migrated teams):** every existing shift team becomes an `open` team
  any member can join, with a chat. Whether existing teams should start as
  `leads_add` is a product call.
- **Note (cap):** archived teams still count toward the 30-team cap, so a
  camp with 30 teams, some archived, cannot create another.
- **Note (project kinds):** the store accepts any project kind
  (`isProjectKind`), not only theme camps; the routes live under
  `/camps/[slug]` only.
- **Note (team-cap race, our fix):** our main serialises `addShiftTeam` with
  a lock on the camp's `groups` row before counting (#43, and #104 proposes
  `FOR NO KEY UPDATE`). The source removes `addShiftTeam`; its replacement,
  `createCampTeam`, counts without that lock. This port carries the lock
  into `createCampTeam` as `FOR UPDATE` (#104 has not merged), after the
  people lock and before the count. If #104 merges first, the lock in
  `createCampTeam` and its test change to `no key update` with it.
- **Note (leave race, our fix):** our main's `leaveCamp` deletes only an
  active membership (`activeMembership()`, #42; PR #105 pins it). This port
  keeps that filter on the membership delete inside the new transaction.
  When an archive has landed first the delete matches nothing and the team
  cleanup that follows is a no-op, because archiving already took the person
  off the camp's teams.
- **Drift (source spec):** "A team's chat is created with the team" holds for
  new teams only; an existing or starter team gets its chat on the first join
  or add.
- **Drift (source spec):** the source spec says the timer is set by "team
  leads and camp leads"; as built a camp lead must also be on the team.
- **Drift (input limit):** `SendTeamMessageInput` accepts up to 4,000
  characters but the store refuses more than 2,000 (`MESSAGE_MAX_LENGTH`).
- **Note (reports):** a report from a multi-person chat names one reported
  person; the copies show every selected sender's handle to the org reviewer.
- **Note (ids):** the team page returns the chat's conversation id to any
  camp member, on the team or not; `/messages/[id]` still refuses a
  non-member.
- **Note (references):** source comments cite "epic #69", "epic #53",
  "epic #57" and frames T1 to T4, which point to the source repo's issues and
  canvas. This port keeps them as provenance, written "feature-source epic"
  and "source canvas frame". "App Spec §4a" appears only in the source's flat
  spec, which is not ported.
