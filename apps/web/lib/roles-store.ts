import "server-only";

import { cache } from "react";
import { and, asc, eq, inArray } from "drizzle-orm";
import {
  cleanRoleName,
  defaultProjectRoleRows,
  officerRoleRows,
  teamLeadScopePatch,
  canDeleteRoleKind,
  canRenameRoleKind,
  enforceKindPermissions,
  holdsCaptainRole,
  isInReviewStatus,
  isRegisteredStatus,
  isValidRoleName,
  normalizeRoleName,
  officerAcceptedNotification,
  officerAssignmentRequestNotification,
  officerRequirements,
  officerTriggersFromRegistration,
  officerSlotFilled,
  outstandingOfficers,
  roleGrantsElevatedPrivileges,
  PROJECT_ROLE_CAP,
  roleCapReached,
  roleNameConflicts,
  type OfficerRequirement,
  type OfficerTriggerInput,
  type OutstandingOfficers,
} from "@quagga/core";
import type {
  MembershipRole,
  OfficerKey,
  ProjectPermissions,
  ProjectRoleKind,
  RoleAssignmentConsent,
  RoleColor,
} from "@quagga/types";
import { activeMembership, formerMembership } from "@quagga/db";
import { db, schema, withTransaction } from "./db";
import { insertNotifications } from "./notifications";

/** Camp name + slug for an officer notification (best-effort lookup). */
async function campNameAndSlug(
  groupId: string,
): Promise<{ name: string; slug: string } | null> {
  const [g] = await db()
    .select({ name: schema.groups.name, slug: schema.groups.slug })
    .from(schema.groups)
    .where(eq(schema.groups.id, groupId))
    .limit(1);
  return g ?? null;
}

// Custom per-project roles (docs/technical-spec/05-camp-roles-and-officers.md §"Roles v2" + §"Officer roles").
// Labels for organisation + questionnaire audiences + officer registrations —
// separate from the structural `memberships.role` ladder. All authz is enforced
// by the calling server actions (via @quagga/core predicates); this store is the
// persistence layer only.

export interface ProjectRole {
  id: string;
  name: string;
  isDefault: boolean;
  sort: number;
  kind: ProjectRoleKind;
  color: RoleColor;
  emoji: string | null;
  permissions: ProjectPermissions;
  officerKey: OfficerKey | null;
}

/**
 * Seed the Roles v2 default + officer roles for a group that has none yet, or
 * top up a pre-feature group. Idempotent: `unique(group_id, name_normalized)`
 * makes concurrent double-seeds a no-op. Also re-scopes Team lead's
 * questionnaire audience to the baseline role id once the rows exist.
 *
 * ## Why this is `cache()`d, and why the insert is one statement
 *
 * This runs on a READ path — `listRoles` calls it first — and the camp
 * dashboard reaches `listRoles` THREE times in one render (directly, and
 * inside `getMemberPermissions` and `getOfficerStatus`). All three run
 * concurrently in the page's `Promise.all`, so on a camp whose roles do not
 * exist yet all three saw an empty table, all three decided to seed, and each
 * then issued EIGHT separate inserts one after another (3 default roles + 5
 * officer roles) — 24 sequential round trips to write eight rows, plus three
 * redundant existence probes.
 *
 * Measured against the local stack on 28 Jul: a single camp-member spec issued
 * 72 `insert into project_roles` statements across its camps. On a laptop that
 * is invisible; through the dev SQL proxy at 152 ms a statement it was not.
 * It was NOT the main cause of the `/camps/[slug]` timeouts — the proxy itself
 * was, and that is documented where it belongs (packages/db/src/index.ts).
 * This is a real cost on its own terms, in production too, which is why it is
 * fixed here rather than left to the transport.
 *
 * `cache()` collapses the three calls to one per request, exactly as
 * `ensureCampUser` does for the same reason (see lib/session.ts — also a write
 * on a read path). One multi-row insert collapses the eight round trips to one.
 * Together: 27 statements down to 2. The conflict target is unchanged, so
 * two concurrent REQUESTS still race harmlessly.
 */
export const ensureDefaultRoles = cache(async function ensureDefaultRoles(
  groupId: string,
): Promise<void> {
  const existing = await db()
    .select({
      id: schema.projectRoles.id,
      kind: schema.projectRoles.kind,
      officerKey: schema.projectRoles.officerKey,
    })
    .from(schema.projectRoles)
    .where(eq(schema.projectRoles.groupId, groupId));

  const haveOfficer = existing.some((r) => r.kind === "officer");
  const haveAny = existing.length > 0;

  const rows = [
    ...(haveAny ? [] : defaultProjectRoleRows(groupId)),
    ...(haveOfficer ? [] : officerRoleRows(groupId)),
  ];
  if (rows.length > 0) {
    await db()
      .insert(schema.projectRoles)
      .values(rows)
      .onConflictDoNothing({
        target: [
          schema.projectRoles.groupId,
          schema.projectRoles.nameNormalized,
        ],
      });
  }

  if (!haveAny) {
    const seeded = await db()
      .select({ id: schema.projectRoles.id, kind: schema.projectRoles.kind })
      .from(schema.projectRoles)
      .where(eq(schema.projectRoles.groupId, groupId));
    const patch = teamLeadScopePatch(seeded);
    if (patch) {
      await db()
        .update(schema.projectRoles)
        .set({ permissions: patch.permissions, updatedAt: new Date() })
        .where(eq(schema.projectRoles.id, patch.roleId));
    }
  }
});

/** All roles for a group, ordered by sort then name (default-seeded first). */
export async function listRoles(groupId: string): Promise<ProjectRole[]> {
  await ensureDefaultRoles(groupId);
  const rows = await db()
    .select({
      id: schema.projectRoles.id,
      name: schema.projectRoles.name,
      isDefault: schema.projectRoles.isDefault,
      sort: schema.projectRoles.sort,
      kind: schema.projectRoles.kind,
      color: schema.projectRoles.color,
      emoji: schema.projectRoles.emoji,
      permissions: schema.projectRoles.permissions,
      officerKey: schema.projectRoles.officerKey,
    })
    .from(schema.projectRoles)
    .where(eq(schema.projectRoles.groupId, groupId))
    .orderBy(asc(schema.projectRoles.sort), asc(schema.projectRoles.name));
  return rows.map((r) => ({
    ...r,
    officerKey: (r.officerKey as OfficerKey | null) ?? null,
  }));
}

/** An assignment with its consent state (officer roles carry pending/accepted). */
export interface RoleAssignmentRow {
  projectRoleId: string;
  consent: RoleAssignmentConsent;
  orgVisible: boolean;
}

/**
 * membership_id → its role assignments (with consent), for every member of the
 * group. The join scopes it so stray assignments can't leak across projects.
 */
export async function getRoleAssignments(
  groupId: string,
  /** Whose assignments: the camp's current members (default — every
   * decision and count), or its FORMER members, whose roles held are history
   * the "Former members" roster shows (CDB-036). */
  status: "current" | "former" = "current",
): Promise<Map<string, RoleAssignmentRow[]>> {
  const rows = await db()
    .select({
      membershipId: schema.memberRoleAssignments.membershipId,
      projectRoleId: schema.memberRoleAssignments.projectRoleId,
      consent: schema.memberRoleAssignments.consentStatus,
      orgVisible: schema.memberRoleAssignments.orgVisible,
    })
    .from(schema.memberRoleAssignments)
    .innerJoin(
      schema.memberships,
      eq(schema.memberships.id, schema.memberRoleAssignments.membershipId),
    )
    .where(
      and(
        eq(schema.memberships.groupId, groupId),
        status === "former" ? formerMembership() : activeMembership(),
      ),
    );
  const map = new Map<string, RoleAssignmentRow[]>();
  for (const r of rows) {
    const list = map.get(r.membershipId) ?? [];
    list.push({
      projectRoleId: r.projectRoleId,
      consent: r.consent,
      orgVisible: r.orgVisible,
    });
    map.set(r.membershipId, list);
  }
  return map;
}

export type RoleMutationResult = { ok: true } | { ok: false; error: string };

/** Add a custom role to a group (validated + normalized-unique). */
export async function createRole(
  groupId: string,
  rawName: string,
  opts?: { color?: RoleColor; emoji?: string | null },
): Promise<RoleMutationResult> {
  const name = cleanRoleName(rawName);
  if (!isValidRoleName(name)) {
    return { ok: false, error: "Give the role a short, non-empty name." };
  }
  const existing = await listRoles(groupId);
  if (roleCapReached(existing.length)) {
    return {
      ok: false,
      error: `A camp can have at most ${PROJECT_ROLE_CAP} roles. Remove one before adding another.`,
    };
  }
  if (
    roleNameConflicts(
      existing.map((r) => r.name),
      name,
    )
  ) {
    return { ok: false, error: "A role with that name already exists." };
  }
  const nextSort = existing.reduce((max, r) => Math.max(max, r.sort), -1) + 1;
  try {
    await db()
      .insert(schema.projectRoles)
      .values({
        groupId,
        name,
        nameNormalized: normalizeRoleName(name),
        isDefault: false,
        sort: nextSort,
        kind: "custom",
        color: opts?.color ?? "neutral",
        emoji: opts?.emoji ?? null,
        permissions: {},
      });
  } catch {
    return { ok: false, error: "A role with that name already exists." };
  }
  return { ok: true };
}

/** Rename a role (kind-guarded — officers are never renameable). */
export async function renameRole(
  groupId: string,
  roleId: string,
  rawName: string,
): Promise<RoleMutationResult> {
  const name = cleanRoleName(rawName);
  if (!isValidRoleName(name)) {
    return { ok: false, error: "Give the role a short, non-empty name." };
  }
  const existing = await listRoles(groupId);
  const target = existing.find((r) => r.id === roleId);
  if (!target) return { ok: false, error: "That role no longer exists." };
  if (!canRenameRoleKind(target.kind)) {
    return { ok: false, error: "Officer roles can't be renamed." };
  }
  if (
    roleNameConflicts(
      existing.map((r) => r.name),
      name,
      normalizeRoleName(target.name),
    )
  ) {
    return { ok: false, error: "A role with that name already exists." };
  }
  try {
    await db()
      .update(schema.projectRoles)
      .set({
        name,
        nameNormalized: normalizeRoleName(name),
        updatedAt: new Date(),
      })
      .where(
        and(
          eq(schema.projectRoles.id, roleId),
          eq(schema.projectRoles.groupId, groupId),
        ),
      );
  } catch {
    return { ok: false, error: "A role with that name already exists." };
  }
  return { ok: true };
}

/** Recolour / re-emoji a role (free for any kind). */
export async function setRoleAppearance(
  groupId: string,
  roleId: string,
  appearance: { color?: RoleColor; emoji?: string | null },
): Promise<RoleMutationResult> {
  const existing = await listRoles(groupId);
  const target = existing.find((r) => r.id === roleId);
  if (!target) return { ok: false, error: "That role no longer exists." };
  // Officers are org-uniform: their display is fixed by the catalog.
  if (target.kind === "officer") {
    return {
      ok: false,
      error: "Officer roles use the AfrikaBurn catalog styling.",
    };
  }
  await db()
    .update(schema.projectRoles)
    .set({
      color: appearance.color ?? target.color,
      emoji: appearance.emoji === undefined ? target.emoji : appearance.emoji,
      updatedAt: new Date(),
    })
    .where(
      and(
        eq(schema.projectRoles.id, roleId),
        eq(schema.projectRoles.groupId, groupId),
      ),
    );
  return { ok: true };
}

/**
 * Set a role's permissions (kind-aware). Captain permissions are LOCKED to all
 * — enforced here regardless of what the caller passes. Baseline/default/custom/
 * officer keep the supplied permissions.
 */
export async function setRolePermissions(
  groupId: string,
  roleId: string,
  permissions: ProjectPermissions,
): Promise<RoleMutationResult> {
  const existing = await listRoles(groupId);
  const target = existing.find((r) => r.id === roleId);
  if (!target) return { ok: false, error: "That role no longer exists." };
  const safe = enforceKindPermissions(target.kind, permissions);
  await db()
    .update(schema.projectRoles)
    .set({ permissions: safe, updatedAt: new Date() })
    .where(
      and(
        eq(schema.projectRoles.id, roleId),
        eq(schema.projectRoles.groupId, groupId),
      ),
    );
  return { ok: true };
}

/**
 * Remove a role — CUSTOM roles only (its assignments cascade). Captain/baseline/
 * default/officer are permanent fixtures (docs/technical-spec/05-camp-roles-and-officers.md §"Role kinds").
 */
export async function removeRole(
  groupId: string,
  roleId: string,
): Promise<RoleMutationResult> {
  const existing = await listRoles(groupId);
  const target = existing.find((r) => r.id === roleId);
  if (!target) return { ok: false, error: "That role no longer exists." };
  if (!canDeleteRoleKind(target.kind)) {
    return { ok: false, error: "Only custom roles can be deleted." };
  }
  await db()
    .delete(schema.projectRoles)
    .where(
      and(
        eq(schema.projectRoles.id, roleId),
        eq(schema.projectRoles.groupId, groupId),
      ),
    );
  return { ok: true };
}

/**
 * Replace a member's NON-OFFICER, non-baseline role set (the quick-assign path).
 * Baseline is derived (everyone holds it, never stored); officers use the
 * consent flow (`assignOfficer`). Verifies the membership belongs to the group
 * and every role id is an assignable role of this group.
 *
 * `allowElevated` guards privilege escalation: an `assign_roles`-only caller may
 * NOT hand out (or self-assign) a role that carries manage_roles/manage_members
 * or the Captain role (all permissions). Only a manage_roles holder / structural
 * lead·admin passes `allowElevated: true` (docs/technical-spec/05-camp-roles-and-officers.md §"Roles v2" — the
 * escalation clause sanctions only manage_roles holders).
 */
export async function setMemberRoles(
  groupId: string,
  membershipId: string,
  roleIds: readonly string[],
  opts?: { allowElevated?: boolean },
): Promise<RoleMutationResult> {
  const membership = await db()
    .select({ id: schema.memberships.id })
    .from(schema.memberships)
    .where(
      and(
        eq(schema.memberships.id, membershipId),
        eq(schema.memberships.groupId, groupId),
        activeMembership(),
      ),
    )
    .limit(1);
  if (!membership[0]) {
    return { ok: false, error: "That member isn't in this camp." };
  }

  const groupRoles = await listRoles(groupId);
  // Assignable via quick-assign: not baseline (derived), not officer (consent).
  const assignable = new Map(
    groupRoles
      .filter((r) => r.kind !== "baseline" && r.kind !== "officer")
      .map((r) => [r.id, r]),
  );
  const wanted = [...new Set(roleIds)].filter((id) => assignable.has(id));

  // Escalation guard: only manage_roles holders may hand out roles that grant
  // role-/member-management (or Captain). Prevents an assign_roles-only holder
  // from self-assigning Captain and acquiring every project permission.
  if (!opts?.allowElevated) {
    const grantsElevated = wanted.some((id) => {
      const role = assignable.get(id);
      return role
        ? roleGrantsElevatedPrivileges(role.kind, role.permissions)
        : false;
    });
    if (grantsElevated) {
      return {
        ok: false,
        error:
          "Only a role manager can assign roles that manage roles or members.",
      };
    }
  }

  // Replace the assignable (non-officer, non-baseline) assignment set: remove the
  // old ones then add the wanted ones, atomically. Without a transaction a
  // failure between the delete and the insert would strip a member of their roles
  // without granting the replacements — a silent authz downgrade.
  const assignableIds = [...assignable.keys()];
  await withTransaction(async (tx) => {
    if (assignableIds.length > 0) {
      await tx
        .delete(schema.memberRoleAssignments)
        .where(
          and(
            eq(schema.memberRoleAssignments.membershipId, membershipId),
            inArray(schema.memberRoleAssignments.projectRoleId, assignableIds),
          ),
        );
    }
    if (wanted.length > 0) {
      await tx
        .insert(schema.memberRoleAssignments)
        .values(
          wanted.map((projectRoleId) => ({
            membershipId,
            projectRoleId,
            consentStatus: "accepted" as RoleAssignmentConsent,
            orgVisible: false,
          })),
        )
        .onConflictDoNothing({
          target: [
            schema.memberRoleAssignments.membershipId,
            schema.memberRoleAssignments.projectRoleId,
          ],
        });
    }
  });
  return { ok: true };
}

// --- Officer registrations (consent flow) --------------------------------

/**
 * Assign a member to an OFFICER role — creates a PENDING officer registration
 * the member must accept (docs/technical-spec/05-camp-roles-and-officers.md §"Officers are ALSO
 * registrations"). Re-assigning resets to pending (not org-visible).
 *
 * `allowElevated` means the same thing it means on `setMemberRoles`: the caller
 * has verified the actor holds `manage_roles` (`setMemberRolesAction` computes
 * exactly that with `hasProjectPermission(membership, "manage_roles")`). Left
 * unset it REFUSES an elevating role — a path whose only permission gate is
 * `assign_roles` has to fail closed.
 */
export async function assignOfficer(
  groupId: string,
  membershipId: string,
  roleId: string,
  opts?: { allowElevated?: boolean },
): Promise<RoleMutationResult> {
  const roles = await listRoles(groupId);
  const role = roles.find((r) => r.id === roleId && r.kind === "officer");
  if (!role) return { ok: false, error: "That officer role doesn't exist." };

  // THE SAME ESCALATION GUARD `setMemberRoles` APPLIES — this path never had it.
  //
  // Officer roles seed with no permissions, but they are ordinary `project_roles`
  // rows and the officer accordion renders the PrivilegeEditor beside them ("you
  // can still choose what this officer may do inside your camp",
  // components/roles/officer-row.tsx), so a camp CAN give Safety Baron
  // manage_roles. And an officer assignment is self-acceptable: the person named
  // is the person who accepts it, and acceptance is what makes the role count in
  // `getMemberPermissions`. So a member holding only `assign_roles` could name
  // THEMSELVES to that officer role, click Accept on their own consent banner,
  // and walk out holding the very authority the quick-assign path refuses to
  // hand them — the guard was one function away, on a route nobody had joined up.
  if (
    !opts?.allowElevated &&
    roleGrantsElevatedPrivileges(role.kind, role.permissions)
  ) {
    return {
      ok: false,
      error:
        "Only a role manager can assign roles that manage roles or members.",
    };
  }

  const membership = await db()
    .select({ id: schema.memberships.id })
    .from(schema.memberships)
    .where(
      and(
        eq(schema.memberships.id, membershipId),
        eq(schema.memberships.groupId, groupId),
        activeMembership(),
      ),
    )
    .limit(1);
  if (!membership[0])
    return { ok: false, error: "That member isn't in this camp." };

  await db()
    .insert(schema.memberRoleAssignments)
    .values({
      membershipId,
      projectRoleId: roleId,
      consentStatus: "pending",
      acceptedAt: null,
      orgVisible: false,
      // Cleared on (re)assignment: a pending row carries no disclosure, and a
      // row left over from a previous edition must not keep that edition's
      // consent while it waits to be accepted again.
      consentEditionId: null,
    })
    .onConflictDoUpdate({
      target: [
        schema.memberRoleAssignments.membershipId,
        schema.memberRoleAssignments.projectRoleId,
      ],
      set: {
        consentStatus: "pending",
        acceptedAt: null,
        orgVisible: false,
        consentEditionId: null,
      },
    });

  // Event hook: tell the assigned member they have an officer registration to
  // accept (consent flow). Thin + best-effort — never fails the assignment.
  try {
    const [m] = await db()
      .select({ userId: schema.memberships.userId })
      .from(schema.memberships)
      .where(and(eq(schema.memberships.id, membershipId), activeMembership()))
      .limit(1);
    const camp = await campNameAndSlug(groupId);
    if (m && camp) {
      await insertNotifications(db(), [
        {
          ...officerAssignmentRequestNotification({
            officerLabel: role.name,
            campName: camp.name,
            campSlug: camp.slug,
          }),
          userId: m.userId,
          // A camp asked one of its own members to take a role.
          origin: "camp" as const,
          linkApp: "web" as const,
        },
      ]);
    }
  } catch (err) {
    console.error("[notifications] officer assignment hook failed", err);
  }
  return { ok: true };
}

/** Remove an officer assignment (frees the slot). */
export async function unassignOfficer(
  groupId: string,
  membershipId: string,
  roleId: string,
): Promise<RoleMutationResult> {
  // SCOPED TO THE CAMP, exactly as `assignOfficer` above is.
  //
  // This took `groupId` and never used it, deleting on (membershipId, roleId)
  // alone. Both of those arrive FROM THE CLIENT
  // (apps/web/app/(app)/camps/[slug]/actions.ts:302), while the permission check
  // upstream authorises the caller only for the camp named by `slug`. So a lead
  // of camp A could post camp B's membership and role ids, clear the permission
  // gate on their own camp, and strip an officer from a camp they have nothing to
  // do with — a cross-camp write, in the officer model that decides who
  // AfrikaBurn may contact about safety.
  //
  // The role lookup is per-group and the membership must belong to the same
  // group, so a foreign id now fails the same way an unknown one does.
  const roles = await listRoles(groupId);
  const role = roles.find((r) => r.id === roleId && r.officerKey !== null);
  if (!role) return { ok: false, error: "That officer role doesn't exist." };

  const [membership] = await db()
    .select({ id: schema.memberships.id })
    .from(schema.memberships)
    .where(
      and(
        eq(schema.memberships.id, membershipId),
        eq(schema.memberships.groupId, groupId),
        activeMembership(),
      ),
    )
    .limit(1);
  if (!membership) {
    return { ok: false, error: "That member isn't in this camp." };
  }

  await db()
    .delete(schema.memberRoleAssignments)
    .where(
      and(
        eq(schema.memberRoleAssignments.membershipId, membershipId),
        eq(schema.memberRoleAssignments.projectRoleId, roleId),
      ),
    );
  return { ok: true };
}

/** A pending officer invitation awaiting the current user's consent. */
export interface PendingOfficerConsent {
  membershipId: string;
  roleId: string;
  officerKey: OfficerKey;
  officerName: string;
  emoji: string | null;
  groupId: string;
  groupName: string;
  groupSlug: string;
  /** `pending` — awaiting their answer; `accepted` — consent they can withdraw. */
  consent: "pending" | "accepted";
}

/**
 * The user's own officer registrations: the ones awaiting an answer AND the
 * ones they have already accepted.
 *
 * Accepted rows are included because consent that cannot be withdrawn is not
 * consent. This query fed the only control a member had, and it filtered to
 * `pending` — so the moment someone accepted, the banner vanished and their
 * phone number was shared with AfrikaBurn with no way back. The only remaining
 * unassign path belongs to the camp LEAD, on a settings page that 404s a plain
 * member: to stop sharing their own number, a person had to ask the person who
 * assigned them.
 */
export async function pendingOfficerConsents(
  userId: string,
): Promise<PendingOfficerConsent[]> {
  const rows = await db()
    .select({
      membershipId: schema.memberRoleAssignments.membershipId,
      roleId: schema.projectRoles.id,
      officerKey: schema.projectRoles.officerKey,
      officerName: schema.projectRoles.name,
      emoji: schema.projectRoles.emoji,
      groupId: schema.groups.id,
      groupName: schema.groups.name,
      groupSlug: schema.groups.slug,
      consent: schema.memberRoleAssignments.consentStatus,
    })
    .from(schema.memberRoleAssignments)
    .innerJoin(
      schema.memberships,
      eq(schema.memberships.id, schema.memberRoleAssignments.membershipId),
    )
    .innerJoin(
      schema.projectRoles,
      eq(schema.projectRoles.id, schema.memberRoleAssignments.projectRoleId),
    )
    .innerJoin(schema.groups, eq(schema.groups.id, schema.memberships.groupId))
    .where(
      and(
        eq(schema.memberships.userId, userId),
        activeMembership(),
        inArray(schema.memberRoleAssignments.consentStatus, [
          "pending",
          "accepted",
        ]),
        eq(schema.projectRoles.kind, "officer"),
      ),
    );
  return rows
    .filter((r) => r.officerKey !== null)
    .map((r) => ({
      membershipId: r.membershipId,
      roleId: r.roleId,
      officerKey: r.officerKey as OfficerKey,
      officerName: r.officerName,
      emoji: r.emoji,
      groupId: r.groupId,
      groupName: r.groupName,
      groupSlug: r.groupSlug,
      consent:
        r.consent === "accepted" ? ("accepted" as const) : ("pending" as const),
    }));
}

/**
 * The current user's response to an officer registration. Accept → org-visible
 * (the SINGLE channel that shares their contact with the org); decline → removes
 * the assignment, leaving the slot unassigned.
 */
export async function respondToOfficer(
  userId: string,
  groupId: string,
  roleId: string,
  accept: boolean,
  /** The edition this consent is GIVEN FOR — it expires with that edition. */
  editionId: string,
): Promise<RoleMutationResult> {
  const membership = await db()
    .select({ id: schema.memberships.id })
    .from(schema.memberships)
    .where(
      and(
        eq(schema.memberships.userId, userId),
        eq(schema.memberships.groupId, groupId),
        activeMembership(),
      ),
    )
    .limit(1);
  const membershipId = membership[0]?.id;
  if (!membershipId) return { ok: false, error: "You're not in this camp." };

  // THE ROLE MUST BE AN OFFICER ROLE OF THIS CAMP before anything is touched.
  //
  // `roleId` arrives straight from the client (actions.ts `OfficerRespondInput`
  // validates only that it is a uuid) and this action carries NO permission gate
  // by design — a member consenting on their own behalf needs none. Without this
  // check that made it a free write on any assignment row of their own
  // membership:
  //   · `accept: false` deleted ANY role they held. A member could quietly drop
  //     the Team lead role their lead had given them — and because questionnaire
  //     audiences are role-scoped (`membershipIdsWithRoles`), dropping the role
  //     is how you leave the audience of a questionnaire aimed at it. No
  //     permission required, nothing in the UI, and the lead's roster just
  //     forgets.
  //   · `accept: true` stamped `org_visible` + an `accepted_at` on a row that was
  //     never a consent moment at all. That flag has exactly one meaning — this
  //     person agreed to AfrikaBurn holding their contact details — and today
  //     only the org's own `kind = officer` filter keeps a mislabelled row out of
  //     the officer contact list (apps/org/lib/queries.ts
  //     `getRegistrationOfficers`). A consent flag you can set on a non-consent
  //     row is not a consent flag.
  const roles = await listRoles(groupId);
  const officerRole = roles.find(
    (r) => r.id === roleId && r.kind === "officer",
  );
  if (!officerRole) {
    return { ok: false, error: "That officer role doesn't exist." };
  }

  if (!accept) {
    // Declining is idempotent on purpose: the row may already be gone (the camp
    // withdrew the ask while the banner sat open), and "leave the slot
    // unassigned" is exactly what a no-op delete achieves. Accepting is NOT
    // idempotent — see below.
    await db()
      .delete(schema.memberRoleAssignments)
      .where(
        and(
          eq(schema.memberRoleAssignments.membershipId, membershipId),
          eq(schema.memberRoleAssignments.projectRoleId, roleId),
        ),
      );
    return { ok: true };
  }

  // REPORT WHAT ACTUALLY HAPPENED. This returned `{ ok: true }` whether or not a
  // row was updated, and the banner turns that into "Thanks — you're
  // registered." (components/roles/officer-consent-banner.tsx). So a member
  // whose assignment had been withdrawn — or removed by the lead while the
  // banner sat open on their phone — was told they were a registered officer
  // while the camp's officer slot still read "not yet assigned" and AfrikaBurn
  // had no contact for the post. For a Safety Baron that is the kind of belief
  // that only gets tested on site.
  const accepted = await db()
    .update(schema.memberRoleAssignments)
    .set({
      consentStatus: "accepted",
      acceptedAt: new Date(),
      orgVisible: true,
      // Consent to share a phone number with AfrikaBurn is consent for ONE
      // burn. Stamped here so next edition's queries read it as absent and the
      // member is asked again.
      consentEditionId: editionId,
    })
    .where(
      and(
        eq(schema.memberRoleAssignments.membershipId, membershipId),
        eq(schema.memberRoleAssignments.projectRoleId, roleId),
      ),
    )
    .returning({
      membershipId: schema.memberRoleAssignments.membershipId,
    });
  if (accepted.length === 0) {
    return {
      ok: false,
      error: "That officer role isn't waiting on you any more.",
    };
  }

  // Event hook: confirm the acceptance back to the officer (org can now reach
  // them). Thin + best-effort. The role was already loaded above, so this no
  // longer re-fetches it.
  try {
    const camp = await campNameAndSlug(groupId);
    if (camp) {
      await insertNotifications(db(), [
        {
          ...officerAcceptedNotification({
            officerLabel: officerRole.name,
            campName: camp.name,
            campSlug: camp.slug,
          }),
          userId,
          origin: "camp" as const,
          linkApp: "web" as const,
        },
      ]);
    }
  } catch (err) {
    console.error("[notifications] officer acceptance hook failed", err);
  }
  return { ok: true };
}

// --- Permission lookups (authz for role/officer/questionnaire actions) ----

export interface ViewerPermissionMembership {
  structuralRole: MembershipRole;
  rolePermissions: ProjectPermissions[];
  /** Holds the camp's Captain role (its KIND, accepted consent). Read by the
   * member-notes export (@quagga/core `canExportMemberNotes`); absent = no. */
  holdsCaptainRole?: boolean;
}

/**
 * The viewer's permission inputs for a group: their structural role + the
 * permissions of every role they hold, INCLUDING the derived baseline role
 * (everyone holds it). Feeds `hasProjectPermission` / `canManageQuestionnaire-
 * Audience` at the action layer. Returns null when the user isn't a member.
 */
export async function getMemberPermissions(
  groupId: string,
  userId: string,
): Promise<ViewerPermissionMembership | null> {
  const membership = await db()
    .select({ id: schema.memberships.id, role: schema.memberships.role })
    .from(schema.memberships)
    .where(
      and(
        eq(schema.memberships.userId, userId),
        eq(schema.memberships.groupId, groupId),
        activeMembership(),
      ),
    )
    .limit(1);
  const m = membership[0];
  if (!m) return null;

  const roles = await listRoles(groupId);
  const baseline = roles.find((r) => r.kind === "baseline");

  const held = await db()
    .select({ projectRoleId: schema.memberRoleAssignments.projectRoleId })
    .from(schema.memberRoleAssignments)
    .where(
      and(
        eq(schema.memberRoleAssignments.membershipId, m.id),
        eq(schema.memberRoleAssignments.consentStatus, "accepted"),
      ),
    );
  const heldIds = new Set(held.map((h) => h.projectRoleId));

  const rolePermissions: ProjectPermissions[] = [];
  // Baseline is held by everyone (derived — no stored assignment). Read
  // through the kind rule too, as writes are (`setRolePermissions`): a
  // baseline row stored with `member_notes` (before the rule existed, or by a
  // direct write) must not open the camp's private notes to every member
  // (docs/specifications/16-member-notes-and-duplicate-hints.md).
  if (baseline)
    rolePermissions.push(
      enforceKindPermissions(baseline.kind, baseline.permissions),
    );
  for (const r of roles) {
    if (r.kind === "baseline") continue;
    // Read through the kind rule, not just written through it: a captain row
    // stored before a privilege existed (post_announcements, epic #56) must
    // still resolve to every privilege, because "captains can do everything"
    // is a property of the kind, not of whatever JSON was saved last.
    if (heldIds.has(r.id))
      rolePermissions.push(enforceKindPermissions(r.kind, r.permissions));
  }

  return {
    structuralRole: m.role,
    rolePermissions,
    holdsCaptainRole: holdsCaptainRole(
      roles.filter((r) => heldIds.has(r.id)).map((r) => r.kind),
    ),
  };
}

/** The baseline role id for a group (the "everyone" audience), or null. */
export async function getBaselineRoleId(
  groupId: string,
): Promise<string | null> {
  const roles = await listRoles(groupId);
  return roles.find((r) => r.kind === "baseline")?.id ?? null;
}

// --- Officer status (settings Officers section + dashboard badge) ---------

export interface OfficerAssignmentView {
  membershipId: string;
  consent: RoleAssignmentConsent;
  orgVisible: boolean;
}

export interface OfficerRoleView {
  roleId: string;
  officerKey: OfficerKey;
  name: string;
  emoji: string | null;
  color: RoleColor;
  requirement: OfficerRequirement;
  assignments: OfficerAssignmentView[];
}

export interface OfficerStatus {
  isRegisteredOrInFlight: boolean;
  outstanding: OutstandingOfficers;
  officers: OfficerRoleView[];
  /** The registration signals the requirements were read from — the
   * section 4 gates and the sound level. */
  triggers: OfficerTriggerInput;
}

/**
 * The officer picture for a camp: which officers are required/recommended (from
 * its registration triggers), who is assigned to each (with consent), and the
 * outstanding-required count. Free/unregistered camps get `applies=false`.
 */
export async function getOfficerStatus(
  groupId: string,
  editionId: string,
): Promise<OfficerStatus> {
  const reg = await db()
    .select({
      status: schema.registrations.status,
      sound: schema.registrations.s5AmplifiedMusic,
      hasGenerator: schema.registrations.s4HasGenerator,
      hasFire: schema.registrations.s4HasFire,
      hasGasOrFuel: schema.registrations.s4HasGasOrFuel,
    })
    .from(schema.registrations)
    .where(
      and(
        eq(schema.registrations.groupId, groupId),
        eq(schema.registrations.editionId, editionId),
      ),
    )
    .limit(1);
  const registration = reg[0];
  // ONE definition of "registered or in flight" — approved, or somewhere in the
  // review pipeline — composed from the @quagga/core predicates the org console
  // already derives its officer-coverage denominator from.
  //
  // This used to be a private status Set here, and it disagreed with the org's
  // list (apps/org/lib/queries.ts `OFFICER_IN_FLIGHT`) on `draft`: a camp part-way
  // through drafting its registration was told on its own Roles & Officers page
  // that it had required officers outstanding — red badge, count on the dashboard
  // — while the console counted the same camp as not applicable and left it out
  // of coverage entirely. One of the two had to be wrong about the same camp on
  // the same day. `draft` goes, because that is what every other surface says: a
  // draft has not been submitted to anyone, core's `outstandingOfficers` scopes
  // requirements to "an approved registration OR one in flight", and the camp's
  // own settings page promises "requirements apply once you register".
  const status = registration?.status;
  const isRegisteredOrInFlight =
    isRegisteredStatus(status) || isInReviewStatus(status);

  // The section 4 gates (docs/specifications/17-registration-power-fire-gas-water.md §"Officer status:
  // real values instead of false"), mapped by core — the same mapping the org
  // status board uses. No requirement changes (`officerRequirements` ignores
  // the three), but the surface stops asserting "no generator, no fire, no
  // fuel" untruthfully.
  const triggers: OfficerTriggerInput = officerTriggersFromRegistration({
    soundRaw: registration?.sound,
    hasGenerator: registration?.hasGenerator,
    hasFire: registration?.hasFire,
    hasGasOrFuel: registration?.hasGasOrFuel,
  });
  const requirements = officerRequirements(triggers);

  const roles = (await listRoles(groupId)).filter(
    (r) => r.kind === "officer" && r.officerKey !== null,
  );
  const assignments = await getRoleAssignments(groupId);
  const byRole = new Map<string, OfficerAssignmentView[]>();
  for (const [membershipId, list] of assignments) {
    for (const a of list) {
      const arr = byRole.get(a.projectRoleId) ?? [];
      arr.push({ membershipId, consent: a.consent, orgVisible: a.orgVisible });
      byRole.set(a.projectRoleId, arr);
    }
  }

  const officers: OfficerRoleView[] = roles.map((r) => {
    const key = r.officerKey as OfficerKey;
    return {
      roleId: r.id,
      officerKey: key,
      name: r.name,
      emoji: r.emoji,
      color: r.color,
      requirement: requirements.get(key) ?? "recommended",
      assignments: byRole.get(r.id) ?? [],
    };
  });

  const assignedKeys = officers
    .filter((o) => o.assignments.some((a) => officerSlotFilled(a.consent)))
    .map((o) => o.officerKey);

  const outstanding = outstandingOfficers({
    isRegisteredOrInFlight,
    triggers,
    assignedKeys,
  });

  return { isRegisteredOrInFlight, outstanding, officers, triggers };
}

/** Membership ids in a group that hold ANY of the given role ids (ACCEPTED). */
export async function membershipIdsWithRoles(
  groupId: string,
  roleIds: readonly string[],
): Promise<string[]> {
  if (roleIds.length === 0) return [];
  const rows = await db()
    .select({ membershipId: schema.memberRoleAssignments.membershipId })
    .from(schema.memberRoleAssignments)
    .innerJoin(
      schema.memberships,
      eq(schema.memberships.id, schema.memberRoleAssignments.membershipId),
    )
    .where(
      and(
        eq(schema.memberships.groupId, groupId),
        activeMembership(),
        eq(schema.memberRoleAssignments.consentStatus, "accepted"),
        inArray(schema.memberRoleAssignments.projectRoleId, [...roleIds]),
      ),
    );
  return [...new Set(rows.map((r) => r.membershipId))];
}
