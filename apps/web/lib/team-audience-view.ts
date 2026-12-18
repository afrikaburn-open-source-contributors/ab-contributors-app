// Team audiences on the announcement and meeting forms
// (docs/specifications/15-team-audiences.md; source canvas frames knWLt /
// y2O4gf and bIVG2 / YGauR).
// PURE — the words and counts the "By team" / "Teams" picker shows. Nothing
// here decides anything: the server re-checks every pick in @quagga/core.

/** A team the picker offers. */
export interface TeamOption {
  id: string;
  name: string;
}

/** "Kitchen", "Kitchen and Sound", "Kitchen, Sound and Tea bar". */
function joinNames(names: readonly string[]): string {
  if (names.length <= 1) return names[0] ?? "";
  return `${names.slice(0, -1).join(", ")} and ${names[names.length - 1]}`;
}

/**
 * The chosen teams as the reach line names them: "the Kitchen team" for one
 * team (a name already ending in "team" is not doubled), "Kitchen and Build &
 * strike" for several. Empty when nothing is chosen.
 */
export function teamReachPhrase(names: readonly string[]): string {
  if (names.length === 1) {
    const only = names[0] as string;
    return /\bteam$/i.test(only) ? `the ${only}` : `the ${only} team`;
  }
  return joinNames(names);
}

/**
 * The tail of the announcement form's reach line for a by-team pick (source
 * canvas frame knWLt): which teams are sent it, and where the camp's leads
 * read it. The count before it is the inbox count (team members only): leads
 * are NOT sent a by-team announcement (Ryan, 16 Oct 2026), so the line must
 * not say they are reached — it says they can read it on the announcements
 * page.
 */
export function announcementTeamReach(names: readonly string[]): string {
  if (names.length === 0) return "— pick at least one team.";
  return `right now — ${teamReachPhrase(names)}. The camp's leads can also read it on the announcements page.`;
}

/**
 * The one-line explanation a team lead without the camp-wide privilege reads
 * above their teams: what they may address, and why the other options are
 * missing. Words follow the form they sit on (source canvas frames knWLt
 * and bIVG2).
 */
export function teamLeadNotice(
  ledNames: readonly string[],
  form: "announcement" | "meeting",
): string {
  const pronoun = ledNames.length === 1 ? "it" : "them";
  if (form === "announcement") {
    return `You lead ${joinNames(ledNames)}, so you can send to ${pronoun}. Everyone in this camp and By role need the “Post announcements” privilege.`;
  }
  return `You lead ${joinNames(ledNames)}, so you can schedule for ${pronoun}. Whole camp and Chosen roles need the “Schedule meetings” privilege.`;
}

/** The names of the chosen teams, in the order the picker lists them. */
export function chosenTeamNames(
  teams: readonly TeamOption[],
  chosen: readonly string[],
): string[] {
  const wanted = new Set(chosen);
  return teams.filter((t) => wanted.has(t.id)).map((t) => t.name);
}

/**
 * How many of these members are on at least one chosen team. The forms'
 * guide count; the server's fan-out is the real number.
 */
export function teamMemberCount(
  members: readonly { teamIds?: readonly string[] }[],
  chosen: readonly string[],
): number {
  if (chosen.length === 0) return 0;
  const wanted = new Set(chosen);
  return members.filter((m) => (m.teamIds ?? []).some((id) => wanted.has(id)))
    .length;
}

/**
 * The team a team page's shortcut asked the form to start with (`?team=`),
 * when the form offers it to this viewer — else none. Only an exact match
 * against the offered ids counts, so a team the viewer may not address, a
 * malformed id, or a repeated parameter all open the form without a team
 * chosen; they never widen what the picker shows.
 */
export function preselectedTeamIds(
  param: string | string[] | undefined,
  offered: readonly TeamOption[],
): string[] {
  if (typeof param !== "string") return [];
  return offered.some((t) => t.id === param) ? [param] : [];
}

/** Team seats grouped by person: user id → the team ids they are on. */
export function teamIdsByUser(
  seats: readonly { teamId: string; userId: string }[],
): Map<string, string[]> {
  const byUser = new Map<string, string[]>();
  for (const seat of seats) {
    const list = byUser.get(seat.userId) ?? [];
    list.push(seat.teamId);
    byUser.set(seat.userId, list);
  }
  return byUser;
}
