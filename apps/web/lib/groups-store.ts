import "server-only";

import { and, asc, eq, ne, sql, inArray } from "drizzle-orm";
import {
  isRegistered,
  normalizeName,
  isExactNormalizedMatch,
  isSimilarName,
  trigramSimilarity,
  publicMemberName,
  publicBioView,
  defaultPrivacyFlags,
  disambiguateCampPrefix,
  establishedCampPrefix,
  formatMemberRefCode,
  nextMemberSequence,
  parseMemberRefCode,
  CAMP_DESCRIPTION_WORD_LIMIT,
  isWithinWordLimit,
  parseVolunteering,
  type BioExtras,
  type BurnerBioFields,
  type PublicBioView,
} from "@quagga/core";
import type {
  CampHistoryEntry,
  GroupKind,
  Joinability,
  MembershipRole,
  RegistrationStatus,
} from "@quagga/types";
import { activeMembership, formerMembership } from "@quagga/db";
import { removeFromCampTeams } from "./camp-teams-store";
import { removeMemberRecordsForCamp } from "./member-records-store";
import { db, schema, withTransaction, type Tx } from "./db";

/** One category chip on a directory card (org-defined per-edition taxonomy). */
export interface DirectoryCategory {
  id: string;
  label: string;
  emoji: string | null;
}

export interface DirectoryEntry {
  id: string;
  name: string;
  slug: string;
  kind: GroupKind;
  description: string | null;
  joinability: Joinability;
  registered: boolean;
  memberCount: number;
  viewerRole: MembershipRole | null;
  /** Categories this camp has picked, in the org's sort order. */
  categories: DirectoryCategory[];
}

/**
 * The active edition's category catalog (build-spec §"Camp categories") for the
 * directory filter-chip row. Ordered by the org's sort, then label.
 */
export async function listCampCategories(
  editionId: string,
): Promise<DirectoryCategory[]> {
  return db()
    .select({
      id: schema.campCategories.id,
      label: schema.campCategories.label,
      emoji: schema.campCategories.emoji,
    })
    .from(schema.campCategories)
    .where(eq(schema.campCategories.editionId, editionId))
    .orderBy(asc(schema.campCategories.sort), asc(schema.campCategories.label));
}

/** Slugify a camp name: lowercased, alnum runs joined with hyphens. */
export function slugify(name: string): string {
  return (
    name
      .normalize("NFKD")
      .replace(/[̀-ͯ]/g, "")
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, "-")
      .replace(/^-+|-+$/g, "") || "camp"
  );
}

async function memberCounts(groupIds: string[]): Promise<Map<string, number>> {
  if (groupIds.length === 0) return new Map();
  const rows = await db()
    .select({
      groupId: schema.memberships.groupId,
      count: sql<number>`count(*)::int`,
    })
    .from(schema.memberships)
    .where(
      and(inArray(schema.memberships.groupId, groupIds), activeMembership()),
    )
    .groupBy(schema.memberships.groupId);
  return new Map(rows.map((r) => [r.groupId, r.count]));
}

/**
 * The directory listing (build-spec §apps/web `/directory`): registered camps
 * are public; unregistered (free) camps appear only to their own members. An
 * optional `search` filters by normalized name substring.
 */
export async function listDirectory(input: {
  editionId: string;
  viewerId: string | null;
  search?: string;
}): Promise<DirectoryEntry[]> {
  const groups = await db()
    .select()
    .from(schema.groups)
    .where(ne(schema.groups.kind, "org"));

  const groupIds = groups.map((g) => g.id);

  // Approved registrations for this edition ⇒ the "registered" predicate.
  const approved =
    groupIds.length === 0
      ? []
      : await db()
          .select({
            groupId: schema.registrations.groupId,
            status: schema.registrations.status,
          })
          .from(schema.registrations)
          .where(eq(schema.registrations.editionId, input.editionId));
  const regByGroup = new Map<string, { status: RegistrationStatus }[]>();
  for (const r of approved) {
    const list = regByGroup.get(r.groupId) ?? [];
    list.push({ status: r.status });
    regByGroup.set(r.groupId, list);
  }

  // The viewer's memberships (for free-camp visibility + role badge).
  const viewerRoles = new Map<string, MembershipRole>();
  if (input.viewerId) {
    const memberships = await db()
      .select({
        groupId: schema.memberships.groupId,
        role: schema.memberships.role,
      })
      .from(schema.memberships)
      .where(
        and(eq(schema.memberships.userId, input.viewerId), activeMembership()),
      );
    for (const m of memberships) viewerRoles.set(m.groupId, m.role);
  }

  const counts = await memberCounts(groupIds);

  // Category chips per group (edition-scoped catalog), in the org's sort order.
  const categoriesByGroup = new Map<string, DirectoryCategory[]>();
  if (groupIds.length > 0) {
    const catRows = await db()
      .select({
        groupId: schema.groupCategories.groupId,
        id: schema.campCategories.id,
        label: schema.campCategories.label,
        emoji: schema.campCategories.emoji,
      })
      .from(schema.groupCategories)
      .innerJoin(
        schema.campCategories,
        eq(schema.campCategories.id, schema.groupCategories.categoryId),
      )
      .where(
        and(
          inArray(schema.groupCategories.groupId, groupIds),
          eq(schema.campCategories.editionId, input.editionId),
        ),
      )
      .orderBy(
        asc(schema.campCategories.sort),
        asc(schema.campCategories.label),
      );
    for (const r of catRows) {
      const list = categoriesByGroup.get(r.groupId) ?? [];
      list.push({ id: r.id, label: r.label, emoji: r.emoji });
      categoriesByGroup.set(r.groupId, list);
    }
  }

  const needle = input.search ? normalizeName(input.search) : "";

  const entries: DirectoryEntry[] = [];
  for (const g of groups) {
    const registered = isRegistered(regByGroup.get(g.id) ?? []);
    const viewerRole = viewerRoles.get(g.id) ?? null;
    // Visibility: registered ⇒ public; otherwise members-only.
    if (!registered && !viewerRole) continue;
    if (needle && !g.nameNormalized.includes(needle)) continue;
    entries.push({
      id: g.id,
      name: g.name,
      slug: g.slug,
      kind: g.kind,
      description: g.description,
      joinability: g.joinability,
      registered,
      memberCount: counts.get(g.id) ?? 0,
      viewerRole,
      categories: categoriesByGroup.get(g.id) ?? [],
    });
  }
  entries.sort((a, b) => {
    if (a.registered !== b.registered) return a.registered ? -1 : 1;
    return a.name.localeCompare(b.name);
  });
  return entries;
}

export interface CampMember {
  /** The `memberships.id` — the key custom project-role assignments hang off. */
  membershipId: string;
  userId: string;
  role: MembershipRole;
  displayName: string;
  isViewer: boolean;
  /** Camp-scoped EFT reference code, e.g. `MAH-M017`. Null for legacy rows. */
  refCode: string | null;
}

/**
 * Compute the next camp-scoped member reference code for a group. Reuses the
 * camp's already-established prefix when it has coded members; otherwise derives
 * a fresh prefix made unique against every OTHER camp's prefix (deterministic).
 * The `memberships_group_ref_code_idx` unique index is the real guarantee — the
 * caller retries on a unique violation.
 */
export async function nextMemberRefCode(
  groupId: string,
  groupName: string,
): Promise<string> {
  // former members: an archived member KEEPS their ref code (a re-invite
  // restores it), so the sequence must count them or it would hand out a code
  // that is already taken.
  const rows = await db()
    .select({ refCode: schema.memberships.refCode })
    .from(schema.memberships)
    .where(eq(schema.memberships.groupId, groupId));
  const existing = rows
    .map((r) => r.refCode)
    .filter((c): c is string => c !== null);

  let prefix = establishedCampPrefix(existing);
  if (!prefix) {
    // First coded member of this camp — pick a prefix distinct from all others.
    // former members: prefixes are camp identity, archived rows included.
    const otherRows = await db()
      .select({ refCode: schema.memberships.refCode })
      .from(schema.memberships)
      .where(ne(schema.memberships.groupId, groupId));
    const takenPrefixes = new Set<string>();
    for (const r of otherRows) {
      if (!r.refCode) continue;
      const parsed = parseMemberRefCode(r.refCode);
      if (parsed) takenPrefixes.add(parsed.prefix);
    }
    prefix = disambiguateCampPrefix(groupName, takenPrefixes);
  }

  return formatMemberRefCode(prefix, nextMemberSequence(existing));
}

/**
 * Insert a membership (no-op if the user is already a member of the group),
 * assigning a fresh camp-scoped ref code on creation. Runs on the caller's
 * transaction handle so the join commits atomically with the rest of that action
 * (e.g. the invite-claim in {@link redeemInvite}).
 *
 * Retries on the `memberships_group_ref_code_idx` unique-index race so two
 * concurrent joins can't collide on a sequence. Each attempt runs inside a
 * SAVEPOINT (`tx.transaction`), because a raw unique-violation would otherwise
 * poison the whole enclosing transaction — the savepoint lets a colliding
 * attempt roll back on its own and the loop recompute the next sequence.
 */
/**
 * What {@link ensureMembershipWithRefCode} actually did to the row, read from
 * the write itself. A caller must decide restore-only side effects (dropping
 * custom roles, the restore audit) from THIS, not from a read taken before
 * its transaction: two redemptions racing for one former member both see
 * "former" up front, but only one of them restores the row.
 */
export type EnsureMembershipOutcome = "inserted" | "restored" | "unchanged";

export async function ensureMembershipWithRefCode(
  tx: Tx,
  input: {
    userId: string;
    groupId: string;
    groupName: string;
    role: MembershipRole;
  },
): Promise<EnsureMembershipOutcome> {
  for (let attempt = 0; attempt < 5; attempt++) {
    const refCode = await nextMemberRefCode(input.groupId, input.groupName);
    try {
      return await tx.transaction(async (sp) => {
        const [row] = await sp
          .insert(schema.memberships)
          .values({
            userId: input.userId,
            groupId: input.groupId,
            role: input.role,
            refCode,
          })
          // An ACTIVE member: nothing changes (the old do-nothing). A FORMER
          // member (CDB-036): the invite restores their archived row — same
          // ref code, same history — rather than failing on the (user, group)
          // unique index or leaving them archived with a spent invite. The
          // role is the one THIS invite grants, never the one they held when
          // archived: a plain member invite must not quietly hand a former
          // co-lead their structural role back.
          .onConflictDoUpdate({
            target: [schema.memberships.userId, schema.memberships.groupId],
            set: { archivedAt: null, archivedByUserId: null, role: input.role },
            setWhere: formerMembership(),
          })
          // No row: an ACTIVE member, left alone. A row: inserted, or the
          // archived row restored — Postgres's `xmax = 0` holds only for a
          // freshly inserted tuple, never for one the conflict updated.
          .returning({ inserted: sql<boolean>`(xmax = 0)` });
        if (!row) return "unchanged";
        return row.inserted ? "inserted" : "restored";
      });
    } catch (err) {
      // A ref-code collision (different unique index) — the savepoint rolled
      // back, so recompute and retry without poisoning the outer transaction.
      if (isUniqueViolation(err)) continue;
      throw err;
    }
  }
  throw new Error("Could not assign a member reference code.");
}

export interface CampDetail {
  id: string;
  name: string;
  slug: string;
  kind: GroupKind;
  description: string | null;
  joinability: Joinability;
  registered: boolean;
  registrationStatus: string | null;
  /**
   * The camp's wrangler for this edition, or null.
   *
   * NAME ONLY, and it is the same public member name the roster uses — never an
   * email, never a phone. A camp is told WHO their guardian angel is so the
   * notification ("Sipho from the theme camp leads team is now your wrangler")
   * lands on a page that agrees with it; how to reach them is org business and
   * goes through the channels AfrikaBurn already runs.
   */
  wranglerName: string | null;
  createdByUserId: string | null;
  members: CampMember[];
  viewerRole: MembershipRole | null;
}

/** Full camp dashboard data by slug, from the viewer's perspective. */
export async function getCampBySlug(
  slug: string,
  editionId: string,
  viewerId: string | null,
): Promise<CampDetail | null> {
  const rows = await db()
    .select()
    .from(schema.groups)
    .where(eq(schema.groups.slug, slug))
    .limit(1);
  const group = rows[0];
  if (!group || group.kind === "org") return null;

  const regs = await db()
    .select({ status: schema.registrations.status })
    .from(schema.registrations)
    .where(
      and(
        eq(schema.registrations.groupId, group.id),
        eq(schema.registrations.editionId, editionId),
      ),
    )
    .limit(1);
  const registrationStatus = regs[0]?.status ?? null;

  // NB: never select the account email here — this list renders on the public
  // (registered) camp page, and email is POPIA-relevant PII. The name comes from
  // the account-level username and falls back to a neutral placeholder, never to
  // email and never to a legal name.
  const memberRows = await db()
    .select({
      membershipId: schema.memberships.id,
      userId: schema.memberships.userId,
      role: schema.memberships.role,
      refCode: schema.memberships.refCode,
      username: schema.users.username,
      sanitizedAt: schema.users.sanitizedAt,
    })
    .from(schema.memberships)
    .innerJoin(schema.users, eq(schema.users.id, schema.memberships.userId))
    .where(and(eq(schema.memberships.groupId, group.id), activeMembership()));

  const members: CampMember[] = memberRows.map((m) => ({
    membershipId: m.membershipId,
    userId: m.userId,
    role: m.role,
    refCode: m.refCode,
    displayName: publicMemberName(m.username, { sanitizedAt: m.sanitizedAt }),
    isViewer: m.userId === viewerId,
  }));
  // Display order for a camp's roster. Org ranks sort first only because an org
  // account appearing in a camp is exceptional enough to want at the top; within
  // the org, seniority (System manager → org staff → engineer).
  const roleRank: Record<MembershipRole, number> = {
    god: 0,
    org_staff: 1,
    engineer: 2,
    lead: 3,
    admin: 4,
    member: 5,
  };
  members.sort((a, b) => roleRank[a.role] - roleRank[b.role]);

  const viewerRole = members.find((m) => m.userId === viewerId)?.role ?? null;

  // The wrangler, if one has been assigned this edition (migration 0026). Left
  // join on `users` because `wrangler_user_id` is SET NULL when an account goes
  // — a row with nobody in it is a camp whose wrangler has left, and telling
  // them "your wrangler is —" would be worse than saying nothing, so it reads
  // as unassigned here and shows as vacant on the org board where it can be
  // acted on.
  const wranglerRows = await db()
    .select({
      username: schema.users.username,
      sanitizedAt: schema.users.sanitizedAt,
    })
    .from(schema.wranglerAssignments)
    .innerJoin(
      schema.users,
      eq(schema.users.id, schema.wranglerAssignments.wranglerUserId),
    )
    .where(
      and(
        eq(schema.wranglerAssignments.groupId, group.id),
        eq(schema.wranglerAssignments.editionId, editionId),
      ),
    )
    .limit(1);
  const wranglerName = wranglerRows[0]
    ? publicMemberName(wranglerRows[0].username, {
        sanitizedAt: wranglerRows[0].sanitizedAt,
      })
    : null;

  return {
    id: group.id,
    name: group.name,
    slug: group.slug,
    kind: group.kind,
    description: group.description,
    joinability: group.joinability,
    registered: registrationStatus === "approved",
    registrationStatus,
    wranglerName,
    createdByUserId: group.createdByUserId,
    members,
    viewerRole,
  };
}

export interface CampSearchResult {
  id: string;
  name: string;
  slug: string;
  kind: GroupKind;
  registered: boolean;
}

/**
 * Type-ahead over the platform camp directory for the Burner Bio camp-history
 * editor (build-spec §"Burner Bio v3 additions"). Matches non-org groups by
 * normalized name substring. Visibility mirrors the directory rule so free camps
 * stay undiscoverable to strangers: a group surfaces only if it is REGISTERED
 * for this edition OR the viewer is already a member. Unlisted free camps are
 * meant to be recorded as free text instead.
 */
export async function searchCampDirectory(
  query: string,
  editionId: string,
  viewerId: string | null,
): Promise<CampSearchResult[]> {
  const needle = normalizeName(query);
  if (needle.length < 2) return [];

  const groups = await db()
    .select({
      id: schema.groups.id,
      name: schema.groups.name,
      slug: schema.groups.slug,
      kind: schema.groups.kind,
      nameNormalized: schema.groups.nameNormalized,
    })
    .from(schema.groups)
    .where(ne(schema.groups.kind, "org"));

  const matches = groups.filter((g) => g.nameNormalized.includes(needle));
  if (matches.length === 0) return [];
  const matchIds = matches.map((g) => g.id);

  const approved = await db()
    .select({ groupId: schema.registrations.groupId })
    .from(schema.registrations)
    .where(
      and(
        eq(schema.registrations.editionId, editionId),
        eq(schema.registrations.status, "approved"),
        inArray(schema.registrations.groupId, matchIds),
      ),
    );
  const registeredSet = new Set(approved.map((r) => r.groupId));

  const memberSet = new Set<string>();
  if (viewerId) {
    const memberships = await db()
      .select({ groupId: schema.memberships.groupId })
      .from(schema.memberships)
      .where(
        and(
          eq(schema.memberships.userId, viewerId),
          inArray(schema.memberships.groupId, matchIds),
          activeMembership(),
        ),
      );
    for (const m of memberships) memberSet.add(m.groupId);
  }

  return matches
    .filter((g) => registeredSet.has(g.id) || memberSet.has(g.id))
    .map((g) => ({
      id: g.id,
      name: g.name,
      slug: g.slug,
      kind: g.kind,
      registered: registeredSet.has(g.id),
    }))
    .sort((a, b) => a.name.localeCompare(b.name))
    .slice(0, 10);
}

export interface CampHistoryDisplay {
  /** `linked` ⇒ resolved to a real, still-existing group; `text` otherwise. */
  kind: "linked" | "text";
  label: string;
  /** The group slug — present only for `linked` entries. */
  slug: string | null;
  /** Whether the linked group is registered this edition (public-link gate). */
  registered: boolean;
  event: string | null;
  years: string | null;
}

/**
 * Resolve stored camp-history entries into display rows. Linked entries are
 * looked up: an existing group yields its current name + slug + registration
 * status; a stale link falls back to plain text. Free-text entries pass through
 * as text. Callers decide whether to render a link (own profile: always;
 * third-party: only when `registered`).
 */
export async function resolveCampHistoryDisplay(
  entries: CampHistoryEntry[],
  editionId: string,
): Promise<CampHistoryDisplay[]> {
  const linkedIds = entries
    .filter((e) => e.kind === "linked" && e.groupId)
    .map((e) => e.groupId as string);

  const groupById = new Map<string, { name: string; slug: string }>();
  const registeredSet = new Set<string>();
  if (linkedIds.length > 0) {
    const rows = await db()
      .select({
        id: schema.groups.id,
        name: schema.groups.name,
        slug: schema.groups.slug,
      })
      .from(schema.groups)
      .where(inArray(schema.groups.id, linkedIds));
    for (const r of rows) groupById.set(r.id, { name: r.name, slug: r.slug });

    const approved = await db()
      .select({ groupId: schema.registrations.groupId })
      .from(schema.registrations)
      .where(
        and(
          eq(schema.registrations.editionId, editionId),
          eq(schema.registrations.status, "approved"),
          inArray(schema.registrations.groupId, linkedIds),
        ),
      );
    for (const r of approved) registeredSet.add(r.groupId);
  }

  return entries.map((e) => {
    const event = e.event?.trim() ? e.event.trim() : null;
    const years = e.years?.trim() ? e.years.trim() : null;
    if (e.kind === "linked" && e.groupId) {
      const g = groupById.get(e.groupId);
      if (g) {
        return {
          kind: "linked" as const,
          label: g.name,
          slug: g.slug,
          registered: registeredSet.has(e.groupId),
          event,
          years,
        };
      }
    }
    return {
      kind: "text" as const,
      label: e.label,
      slug: null,
      registered: false,
      event,
      years,
    };
  });
}

export interface BurnerCamp {
  name: string;
  slug: string;
  kind: GroupKind;
  role: MembershipRole;
}

export interface PublicBurnerProfile {
  userId: string;
  /** Always safe to show — falls back to a neutral placeholder, never email. */
  displayName: string;
  /** Only the fields the burner flagged public; hard-locked fields never leak. */
  publicFields: PublicBioView;
  /** Public camp history, resolved: linked entries render as camp links ONLY
   * when registered (free camps stay undiscoverable); the rest are plain text. */
  campHistory: CampHistoryDisplay[];
  /** Registered camps the burner belongs to (free camps are members-only, so
   * they are never broadcast on a public profile). */
  camps: BurnerCamp[];
}

/**
 * The third-party (public) profile for a burner. Returns null if the user does
 * not exist. Surfaces ONLY public bio fields (via `publicBioView` — the hard
 * privacy lock is enforced there) and the burner's REGISTERED camp memberships;
 * free-camp memberships are omitted so a stranger can't discover them.
 */
export async function getPublicBurnerProfile(
  userId: string,
  editionId: string,
): Promise<PublicBurnerProfile | null> {
  const userRows = await db()
    .select({
      id: schema.users.id,
      username: schema.users.username,
      sanitizedAt: schema.users.sanitizedAt,
    })
    .from(schema.users)
    .where(eq(schema.users.id, userId))
    .limit(1);
  const userRow = userRows[0];
  if (!userRow) return null;

  // Non-sensitive bio columns only — never select phone / emergency / medical /
  // encrypted ID here; publicBioView additionally gates on the privacy flags.
  const bioRows = await db()
    .select({
      legalName: schema.burnerBios.legalName,
      homeCity: schema.burnerBios.homeCity,
      bio: schema.burnerBios.bio,
      skills: schema.burnerBios.skills,
      attendedYears: schema.burnerBios.attendedYears,
      firstTime: schema.burnerBios.firstTime,
      contactEmail: schema.burnerBios.contactEmail,
      about: schema.burnerBios.about,
      campHistory: schema.burnerBios.campHistory,
      volunteeringInterests: schema.burnerBios.volunteeringInterests,
      rangerTraining: schema.burnerBios.rangerTraining,
      rangerCurious: schema.burnerBios.rangerCurious,
      greenDotTraining: schema.burnerBios.greenDotTraining,
      privacyFlags: schema.burnerBios.privacyFlags,
    })
    .from(schema.burnerBios)
    .where(
      and(
        eq(schema.burnerBios.userId, userId),
        eq(schema.burnerBios.editionId, editionId),
      ),
    )
    .limit(1);
  const bioRow = bioRows[0] ?? null;

  const fields: BurnerBioFields = {
    legalName: bioRow?.legalName ?? null,
    homeCity: bioRow?.homeCity ?? null,
    bio: bioRow?.bio ?? null,
    skills: bioRow?.skills ?? [],
    attendedYears: bioRow?.attendedYears ?? [],
    firstTime: bioRow?.firstTime ?? false,
    contactEmail: bioRow?.contactEmail ?? null,
    // Hard-locked fields are never fetched — publicBioView never reads them.
    phone: null,
    onsiteContactName: null,
    onsiteContactPhone: null,
    offsiteContactName: null,
    offsiteContactPhone: null,
    medicalNotes: null,
    idType: null,
    idNumber: null,
  };
  const flags = { ...defaultPrivacyFlags(), ...(bioRow?.privacyFlags ?? {}) };

  const volunteering = parseVolunteering(bioRow?.volunteeringInterests ?? []);
  const extras: BioExtras = {
    about: bioRow?.about ?? null,
    campHistory: bioRow?.campHistory ?? [],
    volunteeringInterests: volunteering.interests,
    volunteeringOther: volunteering.other,
    rangerTraining: bioRow?.rangerTraining ?? false,
    rangerCurious: bioRow?.rangerCurious ?? false,
    greenDotTraining: bioRow?.greenDotTraining ?? false,
  };
  const publicFields = publicBioView(fields, flags, extras);
  // Resolve ONLY the public-gated camp history (empty when the flag is private).
  const campHistory = await resolveCampHistoryDisplay(
    publicFields.campHistory,
    editionId,
  );

  // Memberships → registered camps only.
  const membershipRows = await db()
    .select({
      groupId: schema.groups.id,
      name: schema.groups.name,
      slug: schema.groups.slug,
      kind: schema.groups.kind,
      role: schema.memberships.role,
    })
    .from(schema.memberships)
    .innerJoin(schema.groups, eq(schema.groups.id, schema.memberships.groupId))
    .where(
      and(
        eq(schema.memberships.userId, userId),
        ne(schema.groups.kind, "org"),
        activeMembership(),
      ),
    );

  const groupIds = membershipRows.map((r) => r.groupId);
  const approved =
    groupIds.length === 0
      ? []
      : await db()
          .select({ groupId: schema.registrations.groupId })
          .from(schema.registrations)
          .where(
            and(
              eq(schema.registrations.editionId, editionId),
              eq(schema.registrations.status, "approved"),
              inArray(schema.registrations.groupId, groupIds),
            ),
          );
  const registeredGroupIds = new Set(approved.map((r) => r.groupId));

  const camps: BurnerCamp[] = membershipRows
    .filter((r) => registeredGroupIds.has(r.groupId))
    .map((r) => ({
      name: r.name,
      slug: r.slug,
      kind: r.kind,
      role: r.role,
    }))
    .sort((a, b) => a.name.localeCompare(b.name));

  return {
    userId,
    displayName: publicMemberName(userRow.username, {
      sanitizedAt: userRow.sanitizedAt,
    }),
    publicFields,
    campHistory,
    camps,
  };
}

export interface NameCheck {
  ok: boolean;
  reason: "exact" | null;
  warnings: string[];
}

/** The `/camps/new` dedupe decision: reject an exact normalized collision within
 * the same kind; warn (don't block) on trigram similarity ≥ 0.55. */
export async function checkCampName(
  name: string,
  kind: GroupKind,
): Promise<NameCheck> {
  const existing = await db()
    .select({ name: schema.groups.name })
    .from(schema.groups)
    .where(eq(schema.groups.kind, kind));
  const exact = existing.find((e) => isExactNormalizedMatch(e.name, name));
  if (exact) return { ok: false, reason: "exact", warnings: [] };
  const warnings = existing
    .filter((e) => isSimilarName(e.name, name))
    .sort(
      (a, b) =>
        trigramSimilarity(b.name, name) - trigramSimilarity(a.name, name),
    )
    .map((e) => e.name);
  return { ok: true, reason: null, warnings };
}

export type CreateCampResult =
  { ok: true; slug: string } | { ok: false; error: string };

/** Postgres unique-violation SQLSTATE. The Neon driver surfaces it as `.code`. */
const UNIQUE_VIOLATION = "23505";

/** Whether an unknown error is a Postgres unique-constraint violation. */
function isUniqueViolation(err: unknown): boolean {
  return (
    typeof err === "object" &&
    err !== null &&
    "code" in err &&
    (err as { code?: unknown }).code === UNIQUE_VIOLATION
  );
}

export interface PreparedCampCreate {
  creatorId: string;
  name: string;
  slug: string;
  kind: GroupKind;
  description: string | null;
  joinability: Joinability;
}

/**
 * Validate a camp-create request and resolve a unique slug — the read-only half
 * of {@link createCamp}, split out so a composite flow (e.g. project
 * registration) can validate BEFORE opening its transaction. Reads run on the
 * HTTP client; the caller performs the writes via {@link createCampWrites}.
 */
export async function prepareCampCreate(input: {
  creatorId: string;
  name: string;
  kind: GroupKind;
  description: string | null;
  joinability: Joinability;
}): Promise<
  { ok: true; prepared: PreparedCampCreate } | { ok: false; error: string }
> {
  const name = input.name.trim();
  if (name.length < 2) return { ok: false, error: "Give your camp a name." };
  if (
    input.description &&
    !isWithinWordLimit(input.description, CAMP_DESCRIPTION_WORD_LIMIT)
  ) {
    return {
      ok: false,
      error: `Description must be ${CAMP_DESCRIPTION_WORD_LIMIT} words or fewer.`,
    };
  }

  const check = await checkCampName(name, input.kind);
  if (!check.ok) {
    return {
      ok: false,
      error: "A camp of this kind already uses that name. Pick another.",
    };
  }

  // Ensure a unique slug (append a short suffix on collision).
  const base = slugify(name);
  let slug = base;
  for (let attempt = 0; attempt < 5; attempt++) {
    const clash = await db()
      .select({ id: schema.groups.id })
      .from(schema.groups)
      .where(eq(schema.groups.slug, slug))
      .limit(1);
    if (!clash[0]) break;
    slug = `${base}-${Math.random().toString(36).slice(2, 6)}`;
  }

  return {
    ok: true,
    prepared: {
      creatorId: input.creatorId,
      name,
      slug,
      kind: input.kind,
      description: input.description,
      joinability: input.joinability,
    },
  };
}

/**
 * The WRITE half of camp creation, on a transaction handle: insert the group and
 * the creator's `lead` membership as ONE atomic unit, so a failure can never
 * leave a group with no lead (the no-lockout backstop would be broken by such an
 * orphan). Both writes go through `tx`; the ref-code read is a harmless HTTP
 * read (a brand-new group has no members yet). Returns the new group id + slug.
 *
 * Throws on a unique violation (concurrent same-name create, or a surviving slug
 * collision) — the caller catches it and surfaces the graceful message. Because
 * the group insert is the first write, a throw here rolls the transaction back
 * with nothing persisted.
 */
export async function createCampWrites(
  tx: Tx,
  prepared: PreparedCampCreate,
): Promise<{ slug: string; groupId: string }> {
  const [group] = await tx
    .insert(schema.groups)
    .values({
      kind: prepared.kind,
      name: prepared.name,
      nameNormalized: normalizeName(prepared.name),
      slug: prepared.slug,
      description: prepared.description,
      joinability: prepared.joinability,
      createdByUserId: prepared.creatorId,
    })
    .returning({ id: schema.groups.id, slug: schema.groups.slug });
  if (!group) throw new Error("Could not create the camp.");

  const refCode = await nextMemberRefCode(group.id, prepared.name);
  await tx.insert(schema.memberships).values({
    userId: prepared.creatorId,
    groupId: group.id,
    role: "lead",
    refCode,
  });

  return { slug: group.slug, groupId: group.id };
}

/**
 * Create a project group (instant free camp); the creator becomes its lead.
 *
 * Group + membership are written in a single transaction so a partial failure
 * can never orphan a camp without its lead. `checkCampName` (in `prepareCampCreate`)
 * is a SELECT-then-decide with a TOCTOU window: two concurrent creates with the
 * same normalized name can both pass it. The unique index
 * `groups_kind_name_normalized_idx` is the real guarantee — its violation aborts
 * the transaction and is caught here as the same graceful message rather than a
 * 500. A slug collision that survives the retry loop maps to the same handling.
 */
export async function createCamp(input: {
  creatorId: string;
  name: string;
  kind: GroupKind;
  description: string | null;
  joinability: Joinability;
}): Promise<CreateCampResult> {
  const prep = await prepareCampCreate(input);
  if (!prep.ok) return prep;

  try {
    const { slug } = await withTransaction((tx) =>
      createCampWrites(tx, prep.prepared),
    );
    return { ok: true, slug };
  } catch (err) {
    if (isUniqueViolation(err)) {
      return {
        ok: false,
        error: "A camp of this kind already uses that name. Pick another.",
      };
    }
    throw err;
  }
}

/** The viewer's role in a group, or null if not a member. */
export async function getViewerRole(
  userId: string,
  groupId: string,
): Promise<MembershipRole | null> {
  const rows = await db()
    .select({ role: schema.memberships.role })
    .from(schema.memberships)
    .where(
      and(
        eq(schema.memberships.userId, userId),
        eq(schema.memberships.groupId, groupId),
        activeMembership(),
      ),
    )
    .limit(1);
  return rows[0]?.role ?? null;
}

/** Remove the viewer's own membership (leave). A lead may not leave while other
 * members remain — they must transfer lead first. */
export async function leaveCamp(
  userId: string,
  groupId: string,
): Promise<{ ok: boolean; error?: string }> {
  const role = await getViewerRole(userId, groupId);
  if (!role) return { ok: false, error: "You're not a member of this camp." };
  if (role === "lead") {
    const others = await db()
      .select({ count: sql<number>`count(*)::int` })
      .from(schema.memberships)
      .where(
        and(
          eq(schema.memberships.groupId, groupId),
          ne(schema.memberships.userId, userId),
          activeMembership(),
        ),
      );
    if ((others[0]?.count ?? 0) > 0) {
      return {
        ok: false,
        error:
          "Transfer the lead role before leaving — a camp always needs a lead.",
      };
    }
  }
  await withTransaction(async (tx) => {
    // The membership goes FIRST. Every team write locks the person's
    // membership FOR SHARE before inserting a seat and a chat row
    // (camp-teams-store.ts): deleting it first either waits for such a write
    // to commit — and the team cleanup below, a later statement, then sees and
    // deletes its rows — or makes the write find no membership and refuse.
    // The other way round, a racing join/add committed its rows after the
    // cleanup had looked, leaving an orphan seat that came back on rejoin.
    //
    // Active rows only: an archive that lands between the role read above and
    // this delete has made them a FORMER member, and that row and its history
    // are the camp's to keep (CDB-036). Leaving then deletes nothing, and the
    // cleanup below is skipped: the archive already took them off every team,
    // and an archived member's notes are kept (Spec 16).
    const removed = await tx
      .delete(schema.memberships)
      .where(
        and(
          eq(schema.memberships.userId, userId),
          eq(schema.memberships.groupId, groupId),
          activeMembership(),
        ),
      )
      .returning({ id: schema.memberships.id });
    if (removed.length === 0) return;
    // Off every team of this camp and out of their chats, in the same
    // transaction (docs/specifications/14-camp-teams-and-team-chat.md): team rows are keyed by user, so
    // the membership's delete does not cascade to them.
    await removeFromCampTeams(tx, { userId, groupId });
    // The camp's private notes about them and any "not the same person"
    // dismissal naming them go too (docs/specifications/16-member-notes-and-duplicate-hints.md). Keyed by
    // user, so the membership's delete does not cascade to them; after it,
    // so a note write racing this one waits on the membership lock and then
    // finds nobody, or committed first and is deleted here. Only when the
    // delete above removed their ACTIVE row: an archive that won the race
    // keeps the camp's notes about a former member.
    await removeMemberRecordsForCamp(tx, { userId, groupId });
  });
  return { ok: true };
}

/**
 * The structural role `userId` held when archived from `groupId`, or null when
 * they are not a FORMER member of it. Read before an invite is redeemed: the
 * restore that invite would perform (groups-store
 * `ensureMembershipWithRefCode`) must pass @quagga/core `canRestoreMember`
 * with the invite's creator as the actor, and that rule depends on the role
 * the person held (only the lead may restore a former co-lead).
 */
export async function formerMembershipRole(
  userId: string,
  groupId: string,
): Promise<MembershipRole | null> {
  const [row] = await db()
    .select({ role: schema.memberships.role })
    .from(schema.memberships)
    .where(
      and(
        eq(schema.memberships.userId, userId),
        eq(schema.memberships.groupId, groupId),
        formerMembership(),
      ),
    )
    .limit(1);
  return row?.role ?? null;
}

/** Groups the user is a member of (for the nav / home). */
export async function listMyCamps(
  userId: string,
): Promise<
  { name: string; slug: string; role: MembershipRole; kind: GroupKind }[]
> {
  const rows = await db()
    .select({
      name: schema.groups.name,
      slug: schema.groups.slug,
      role: schema.memberships.role,
      kind: schema.groups.kind,
    })
    .from(schema.memberships)
    .innerJoin(schema.groups, eq(schema.groups.id, schema.memberships.groupId))
    .where(and(eq(schema.memberships.userId, userId), activeMembership()));
  return rows.filter((r) => r.kind !== "org");
}
