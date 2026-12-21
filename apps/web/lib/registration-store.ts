import "server-only";

import { and, asc, desc, eq, inArray, isNull, lt } from "drizzle-orm";
import {
  buildCarryForwardPatch,
  changedFields,
  completedSectionsFor,
  completedSectionsWithLayout,
  normalizeFireAnswer,
  deriveOnboardingProgress,
  filterPickerEligible,
  isSubmittable,
  isValidCarryForwardSource,
  pastSubmittedRegistrations,
  publicMemberName,
  resolveCampAction,
  selectComparisonPrior,
  shouldPinLayoutSnapshot,
  type CampAction,
  type ComparisonBasis,
  type FieldChange,
  type RegistrationSectionData,
  campPlacementOf,
  type CampPlacement,
} from "@quagga/core";
import type {
  MembershipRole,
  RegistrationStatus,
  SectionReviewStatus,
  SupplierStanding,
} from "@quagga/types";
import { activeMembership } from "@quagga/db";
import { db, schema, withTransaction, type Tx } from "./db";
import { pinLayoutSnapshot, registrationHasLayout } from "./camp-layout-store";

// Camp-side data access + mutations for the registration wizard. Server-only;
// the state machine + completeness predicates live in @quagga/core so this
// layer only persists and reads. Statuses that permit editing are `draft` and
// `changes_requested` (the resubmit loop); everything else is read-only.

/** The registration statuses in which the wizard is editable. */
export const EDITABLE_STATUSES: readonly RegistrationStatus[] = [
  "draft",
  "changes_requested",
];

export function isEditableStatus(status: RegistrationStatus): boolean {
  return EDITABLE_STATUSES.includes(status);
}

export interface RegistrationCampContext {
  group: {
    id: string;
    name: string;
    slug: string;
    description: string | null;
  };
  editionId: string;
  editionYear: number;
  editionName: string;
  role: MembershipRole | null;
}

/** Load the camp + active-edition context the wizard needs, from the viewer's
 * perspective. Null when the camp doesn't exist. */
export async function getRegistrationCampContext(
  slug: string,
  viewerId: string | null,
  edition: { id: string; year: number; name: string },
): Promise<RegistrationCampContext | null> {
  const [group] = await db()
    .select({
      id: schema.groups.id,
      name: schema.groups.name,
      slug: schema.groups.slug,
      description: schema.groups.description,
      kind: schema.groups.kind,
    })
    .from(schema.groups)
    .where(eq(schema.groups.slug, slug))
    .limit(1);
  if (!group || group.kind === "org") return null;

  let role: MembershipRole | null = null;
  if (viewerId) {
    const [membership] = await db()
      .select({ role: schema.memberships.role })
      .from(schema.memberships)
      .where(
        and(
          eq(schema.memberships.userId, viewerId),
          eq(schema.memberships.groupId, group.id),
          activeMembership(),
        ),
      )
      .limit(1);
    role = membership?.role ?? null;
  }

  return {
    group: {
      id: group.id,
      name: group.name,
      slug: group.slug,
      description: group.description,
    },
    editionId: edition.id,
    editionYear: edition.year,
    editionName: edition.name,
    role,
  };
}

export type RegistrationRow = typeof schema.registrations.$inferSelect;

/** The registration row for this camp × edition, or null if not started. */
export async function getRegistration(
  groupId: string,
  editionId: string,
): Promise<RegistrationRow | null> {
  const [row] = await db()
    .select()
    .from(schema.registrations)
    .where(
      and(
        eq(schema.registrations.groupId, groupId),
        eq(schema.registrations.editionId, editionId),
      ),
    )
    .limit(1);
  return row ?? null;
}

/**
 * The camp's placement for an edition — camp code and erf, read from the ONE
 * place they live (epic #48, ERF-019: propagation means reading this, never
 * copying it). Selects those two columns only. Null when there is nothing to
 * show. Callers check `canViewCampPlacement` first: this is a read, not a gate.
 */
export async function getCampPlacement(
  groupId: string,
  editionId: string,
): Promise<CampPlacement | null> {
  const [row] = await db()
    .select({
      campCode: schema.registrations.campCode,
      erf: schema.registrations.erf,
    })
    .from(schema.registrations)
    .where(
      and(
        eq(schema.registrations.groupId, groupId),
        eq(schema.registrations.editionId, editionId),
      ),
    )
    .limit(1);
  return campPlacementOf(row);
}

/** One camp-or-org reply threaded under a section review (design frame P0Tcl). */
export interface CampReviewReply {
  id: string;
  authorUserId: string | null;
  /** Display label for the author: their Burner Bio display name, "AfrikaBurn"
   * for org staff (the review team speaks as one), or "A camp member" fallback. */
  authorName: string;
  /** True when the author is org staff (god / org_staff) — renders as AfrikaBurn. */
  isOrg: boolean;
  body: string;
  createdAt: Date;
}

export interface CampSectionReview {
  id: string;
  sectionKey: string;
  status: SectionReviewStatus;
  comment: string;
  createdAt: Date;
  /** The camp/AB reply conversation under this review, oldest first. */
  replies: CampReviewReply[];
}

/**
 * The camp-visible section-review threads (AB feedback + the two-way reply
 * conversation) for a registration. Replies live in `section_review_replies`
 * (org-authored `section_reviews` carry only the AB comment). Author labels are
 * account-level usernames, and org staff authors collapse to "AfrikaBurn" to
 * match how review comments present.
 */
export async function getSectionReviews(
  registrationId: string,
  /** Kept so every registration loader takes the same pair; author names are no
   * longer edition-scoped now that the handle lives on `users`. */
  _editionId: string,
): Promise<CampSectionReview[]> {
  const reviews = await db()
    .select({
      id: schema.sectionReviews.id,
      sectionKey: schema.sectionReviews.sectionKey,
      status: schema.sectionReviews.status,
      comment: schema.sectionReviews.comment,
      createdAt: schema.sectionReviews.createdAt,
    })
    .from(schema.sectionReviews)
    .where(eq(schema.sectionReviews.registrationId, registrationId))
    .orderBy(asc(schema.sectionReviews.createdAt));
  if (reviews.length === 0) return [];

  const reviewIds = reviews.map((r) => r.id);
  const replyRows = await db()
    .select({
      id: schema.sectionReviewReplies.id,
      reviewId: schema.sectionReviewReplies.reviewId,
      authorUserId: schema.sectionReviewReplies.authorUserId,
      body: schema.sectionReviewReplies.body,
      createdAt: schema.sectionReviewReplies.createdAt,
    })
    .from(schema.sectionReviewReplies)
    .where(inArray(schema.sectionReviewReplies.reviewId, reviewIds))
    .orderBy(asc(schema.sectionReviewReplies.createdAt));

  const authorIds = [
    ...new Set(
      replyRows
        .map((r) => r.authorUserId)
        .filter((id): id is string => Boolean(id)),
    ),
  ];
  const { names, orgStaff } = await resolveReplyAuthors(authorIds);

  const repliesByReview = new Map<string, CampReviewReply[]>();
  for (const r of replyRows) {
    const isOrg = r.authorUserId ? orgStaff.has(r.authorUserId) : false;
    const authorName = isOrg
      ? "AfrikaBurn"
      : ((r.authorUserId ? names.get(r.authorUserId) : null) ??
        "A camp member");
    const list = repliesByReview.get(r.reviewId) ?? [];
    list.push({
      id: r.id,
      authorUserId: r.authorUserId,
      authorName,
      isOrg,
      body: r.body,
      createdAt: r.createdAt,
    });
    repliesByReview.set(r.reviewId, list);
  }

  return reviews.map((r) => ({
    ...r,
    replies: repliesByReview.get(r.id) ?? [],
  }));
}

/** Resolve reply-author names (account-level usernames) + which are org staff. */
async function resolveReplyAuthors(
  authorIds: string[],
): Promise<{ names: Map<string, string>; orgStaff: Set<string> }> {
  const names = new Map<string, string>();
  const orgStaff = new Set<string>();
  if (authorIds.length === 0) return { names, orgStaff };

  const authors = await db()
    .select({
      userId: schema.users.id,
      username: schema.users.username,
      sanitizedAt: schema.users.sanitizedAt,
    })
    .from(schema.users)
    .where(inArray(schema.users.id, authorIds));
  for (const a of authors) {
    if (a.username || a.sanitizedAt) {
      names.set(
        a.userId,
        publicMemberName(a.username, { sanitizedAt: a.sanitizedAt }),
      );
    }
  }

  const [org] = await db()
    .select({ id: schema.groups.id })
    .from(schema.groups)
    .where(eq(schema.groups.kind, "org"))
    .limit(1);
  if (org) {
    const orgMembers = await db()
      .select({ userId: schema.memberships.userId })
      .from(schema.memberships)
      .where(
        and(
          eq(schema.memberships.groupId, org.id),
          inArray(schema.memberships.userId, authorIds),
          inArray(schema.memberships.role, ["god", "org_staff"]),
          activeMembership(),
        ),
      );
    for (const m of orgMembers) orgStaff.add(m.userId);
  }

  return { names, orgStaff };
}

export interface SupplierOption {
  id: string;
  name: string;
  services: string | null;
  standing: SupplierStanding;
  /** `watch` standing — render a subtle caution. */
  caution: boolean;
  /** Onboarded properly for this edition (drives the "incomplete" tag). */
  onboardingComplete: boolean;
}

/**
 * The suppliers repository for the Section 6 multi-select picker, keyed off the
 * supplier model v2: standing drives visibility (`suspended` excluded here via
 * @quagga/core `filterPickerEligible`), and onboarding completeness for the
 * given edition is surfaced as a tag. The old vetting labels are gone.
 */
export async function listSuppliersForPicker(
  editionId: string,
): Promise<SupplierOption[]> {
  const rows = await db()
    .select({
      id: schema.suppliers.id,
      name: schema.suppliers.name,
      services: schema.suppliers.services,
      standing: schema.suppliers.standing,
      steps: schema.supplierOnboarding.steps,
    })
    .from(schema.suppliers)
    .leftJoin(
      schema.supplierOnboarding,
      and(
        eq(schema.supplierOnboarding.supplierId, schema.suppliers.id),
        eq(schema.supplierOnboarding.editionId, editionId),
      ),
    )
    .orderBy(asc(schema.suppliers.name));

  const withOnboarding = rows.map((r) => ({
    id: r.id,
    name: r.name,
    services: r.services,
    standing: r.standing,
    isOnboarded: deriveOnboardingProgress(r.steps ?? {}).isOnboarded,
  }));

  return filterPickerEligible(withOnboarding).map((r) => ({
    id: r.id,
    name: r.name,
    services: r.services,
    standing: r.standing,
    caution: r.eligibility.caution,
    onboardingComplete: r.eligibility.onboardingComplete,
  }));
}

/** The supplier ids declared on a registration. */
export async function getDeclaredSupplierIds(
  registrationId: string,
): Promise<string[]> {
  const rows = await db()
    .select({ supplierId: schema.supplierDeclarations.supplierId })
    .from(schema.supplierDeclarations)
    .where(eq(schema.supplierDeclarations.registrationId, registrationId));
  return rows.map((r) => r.supplierId);
}

/** A supplier a registration declared, for the read-only summary. */
export interface DeclaredSupplier {
  id: string;
  name: string;
  /** Standing NOW — a supplier may have been suspended after the declaration. */
  standing: SupplierStanding;
}

/**
 * The suppliers declared on a registration, read straight from the declarations
 * — deliberately NOT through `listSuppliersForPicker`.
 *
 * The locked summary used to name its declared suppliers by filtering the
 * picker list, and the picker excludes `suspended` suppliers by design. So the
 * moment AfrikaBurn suspended a supplier a camp had already declared, that name
 * silently vanished from the camp's own submitted answers: a camp that listed
 * three suppliers would open its registration and see two, with nothing to say
 * one had been dropped. The declaration is a record of what the camp submitted,
 * so it is always shown; standing rides along so the UI can mark a suspended one
 * rather than hide it.
 */
export async function getDeclaredSuppliers(
  registrationId: string,
): Promise<DeclaredSupplier[]> {
  return db()
    .select({
      id: schema.suppliers.id,
      name: schema.suppliers.name,
      standing: schema.suppliers.standing,
    })
    .from(schema.supplierDeclarations)
    .innerJoin(
      schema.suppliers,
      eq(schema.suppliers.id, schema.supplierDeclarations.supplierId),
    )
    .where(eq(schema.supplierDeclarations.registrationId, registrationId))
    .orderBy(asc(schema.suppliers.name));
}

/** The persisted registration field values (excluding server-managed columns). */
export interface RegistrationValues {
  campDescription: string | null;
  s1ContactEmail: string | null;
  s1AltContactName: string | null;
  s1AltContactPhone: string | null;
  s1AltContactEmail: string | null;
  s2LntPlan: string | null;
  s2LntLeadName: string | null;
  s2LntLeadPhone: string | null;
  s2LntLeadEmail: string | null;
  s3ParticipationPlan: string | null;
  s3OperatingHours: string[];
  s3ScheduleDetail: string | null;
  s3GiftingFood: boolean | null;
  s4ExpectedPopulation: number | null;
  s4FirstArrivalDate: string | null;
  s4AreaDimensions: string | null;
  s4LayoutUploadUrls: string[];
  /** The safety gates (docs/specifications/17-registration-power-fire-gas-water.md). Null = not
   * answered; a layout suggestion is never written here until the camp
   * touches section 4. */
  s4HasGenerator: boolean | null;
  s4HasFire: boolean | null;
  s4FireKinds: string[];
  s4HasGasOrFuel: boolean | null;
  s5AmplifiedMusic: string | null;
  s5SoundPlan: string | null;
  s5PlacementFirstChoice: string | null;
  s5PlacementSecondChoice: string | null;
  s5NeighbourRequest: string | null;
  s5FamilyFriendly: string | null;
  s6SuppliersNote: string | null;
  s6PaidPerformers: boolean | null;
  s6FeeStructure: string | null;
  s6ExpectedBudgetZar: number | null;
  s6PlugAndPlayAck: boolean | null;
  supplierIds: string[];
}

/** Build the completeness input from a group name + current values. */
function toSectionData(
  campName: string,
  v: RegistrationValues,
  hasLayout = false,
): RegistrationSectionData {
  return {
    campName,
    hasLayout,
    campDescription: v.campDescription,
    s1ContactEmail: v.s1ContactEmail,
    s2LntPlan: v.s2LntPlan,
    s2LntLeadName: v.s2LntLeadName,
    s2LntLeadPhone: v.s2LntLeadPhone,
    s2LntLeadEmail: v.s2LntLeadEmail,
    s3ParticipationPlan: v.s3ParticipationPlan,
    s3OperatingHours: v.s3OperatingHours,
    s3GiftingFood: v.s3GiftingFood,
    s4ExpectedPopulation: v.s4ExpectedPopulation,
    s4FirstArrivalDate: v.s4FirstArrivalDate,
    s4AreaDimensions: v.s4AreaDimensions,
    s4HasGenerator: v.s4HasGenerator,
    s4HasFire: v.s4HasFire,
    s4FireKinds: v.s4FireKinds,
    s4HasGasOrFuel: v.s4HasGasOrFuel,
    s5AmplifiedMusic: v.s5AmplifiedMusic,
    s5SoundPlan: v.s5SoundPlan,
    s5PlacementFirstChoice: v.s5PlacementFirstChoice,
    s5FamilyFriendly: v.s5FamilyFriendly,
    s6PaidPerformers: v.s6PaidPerformers,
    s6FeeStructure: v.s6FeeStructure,
    s6PlugAndPlayAck: v.s6PlugAndPlayAck,
  };
}

export type SaveDraftResult =
  | { ok: true; completedSections: string[]; created: boolean }
  | { ok: false; error: string };

/**
 * Persist the wizard's current values to the draft (autosave). Creates the
 * registration row on first save. Camp description is written to `groups`; the
 * 60-word cap is enforced only as a completeness signal here (autosave never
 * discards in-progress text). Recomputes `completed_sections` from the core
 * predicates — the client is never trusted for completeness.
 */
export async function saveRegistrationDraft(input: {
  group: { id: string; name: string };
  editionId: string;
  values: RegistrationValues;
}): Promise<SaveDraftResult> {
  const existing = await getRegistration(input.group.id, input.editionId);
  if (existing && !isEditableStatus(existing.status)) {
    return {
      ok: false,
      error: "This registration is locked while AfrikaBurn reviews it.",
    };
  }

  const v = input.values;
  let completed = completedSectionsFor(toSectionData(input.group.name, v));
  // A drawn layout makes the area dimensions optional (Spec 12).
  // Asked only when it could change the answer.
  if (
    existing &&
    !completed.includes("size_logistics") &&
    (await registrationHasLayout(existing.id))
  ) {
    completed = completedSectionsFor(toSectionData(input.group.name, v, true));
  }

  const columns = {
    s1ContactEmail: v.s1ContactEmail,
    s1AltContactName: v.s1AltContactName,
    s1AltContactPhone: v.s1AltContactPhone,
    s1AltContactEmail: v.s1AltContactEmail,
    s2LntPlan: v.s2LntPlan,
    s2LntLeadName: v.s2LntLeadName,
    s2LntLeadPhone: v.s2LntLeadPhone,
    s2LntLeadEmail: v.s2LntLeadEmail,
    s3ParticipationPlan: v.s3ParticipationPlan,
    s3OperatingHours: v.s3OperatingHours,
    s3ScheduleDetail: v.s3ScheduleDetail,
    s3GiftingFood: v.s3GiftingFood,
    s4ExpectedPopulation: v.s4ExpectedPopulation,
    s4FirstArrivalDate: v.s4FirstArrivalDate,
    // `s4_work_access_passes` is no longer written (docs/specifications/09-work-access-pass-requests.md §"The old
    // registration-form field"): passes are asked on the Passes page once
    // AfrikaBurn opens requests. Leaving it out of the upsert keeps a value an
    // earlier edition's form wrote, which the org sees as "Asked at
    // registration: N".
    s4AreaDimensions: v.s4AreaDimensions,
    s4LayoutUploadUrls: v.s4LayoutUploadUrls,
    s4HasGenerator: v.s4HasGenerator,
    s4HasFire: v.s4HasFire,
    // Answering G2 = No clears the kinds (spec §"Questionnaire vs columns").
    s4FireKinds: normalizeFireAnswer(v.s4HasFire, v.s4FireKinds),
    s4HasGasOrFuel: v.s4HasGasOrFuel,
    s5AmplifiedMusic: v.s5AmplifiedMusic,
    s5SoundPlan: v.s5SoundPlan,
    s5PlacementFirstChoice: v.s5PlacementFirstChoice,
    s5PlacementSecondChoice: v.s5PlacementSecondChoice,
    s5NeighbourRequest: v.s5NeighbourRequest,
    s5FamilyFriendly: v.s5FamilyFriendly,
    s6SuppliersNote: v.s6SuppliersNote,
    s6PaidPerformers: v.s6PaidPerformers,
    s6FeeStructure: v.s6FeeStructure,
    s6ExpectedBudgetZar: v.s6ExpectedBudgetZar,
    s6PlugAndPlayAck: v.s6PlugAndPlayAck,
    completedSections: completed,
    updatedAt: new Date(),
  };

  // The camp-description write (on `groups`), the registration upsert, and the
  // supplier-declaration replace (delete-then-insert) are ONE transaction. The
  // delete-then-insert is the sharpest hazard: without a transaction, a failure
  // between the two leaves the registration with NO supplier declarations at all
  // (silent data loss). Committing them together means an autosave either lands
  // whole or not at all.
  const result = await withTransaction(
    async (tx): Promise<{ registrationId: string; created: boolean }> => {
      // Camp description lives on the group row.
      await tx
        .update(schema.groups)
        .set({ description: v.campDescription, updatedAt: new Date() })
        .where(eq(schema.groups.id, input.group.id));

      let registrationId: string;
      let created = false;
      if (existing) {
        await tx
          .update(schema.registrations)
          .set(columns)
          .where(eq(schema.registrations.id, existing.id));
        registrationId = existing.id;
      } else {
        const [row] = await tx
          .insert(schema.registrations)
          .values({
            groupId: input.group.id,
            editionId: input.editionId,
            status: "draft",
            ...columns,
          })
          .returning({ id: schema.registrations.id });
        if (!row) throw new Error("Could not start the registration.");
        registrationId = row.id;
        created = true;
      }

      await replaceSupplierDeclarations(tx, registrationId, v.supplierIds);
      return { registrationId, created };
    },
  );

  return { ok: true, completedSections: completed, created: result.created };
}

/**
 * Replace the supplier declarations for a registration with the given ids.
 *
 * Defense-in-depth: the picker hides suspended suppliers via `filterPickerEligible`
 * at display time, but the client is never trusted — a camp admin could POST a
 * suspended supplier's id directly. So we re-check standing at this write boundary
 * through the same core predicate and drop any ineligible (suspended) ids before
 * persisting, rather than inserting whatever ids arrived.
 */
async function replaceSupplierDeclarations(
  tx: Tx,
  registrationId: string,
  supplierIds: string[],
): Promise<void> {
  await tx
    .delete(schema.supplierDeclarations)
    .where(eq(schema.supplierDeclarations.registrationId, registrationId));
  const unique = [...new Set(supplierIds)];
  if (unique.length === 0) return;

  // Re-filter against standing (suspended excluded) at the write boundary. Only
  // standing gates eligibility here; onboarding completeness merely tags a row,
  // so pass `isOnboarded: true` (it never changes the eligible verdict). The
  // standing read may use the HTTP client — it reads committed supplier rows,
  // which are unrelated to the declarations being rewritten in this transaction.
  const rows = await db()
    .select({ id: schema.suppliers.id, standing: schema.suppliers.standing })
    .from(schema.suppliers)
    .where(inArray(schema.suppliers.id, unique));
  const eligible = filterPickerEligible(
    rows.map((r) => ({ id: r.id, standing: r.standing, isOnboarded: true })),
  ).map((r) => r.id);
  if (eligible.length === 0) return;

  await tx
    .insert(schema.supplierDeclarations)
    .values(eligible.map((supplierId) => ({ registrationId, supplierId })))
    .onConflictDoNothing();
}

export type TransitionResult =
  | { ok: true; status: RegistrationStatus; registrationId: string }
  | { ok: false; error: string };

/**
 * Apply a camp action (submit / resubmit / withdraw) through the core state
 * machine. Submit/resubmit also enforce the all-six-complete gate. Stamps
 * `submitted_at` on a (re)submit. Does NOT send email — the server action does
 * that so this stays pure persistence.
 */
export async function applyCampAction(input: {
  groupId: string;
  editionId: string;
  action: CampAction;
  /** Who acted — recorded on a pinned layout snapshot and its audit row. */
  actorUserId?: string | null;
}): Promise<TransitionResult> {
  const existing = await getRegistration(input.groupId, input.editionId);
  if (!existing) {
    return { ok: false, error: "There's no registration to update yet." };
  }

  let target: RegistrationStatus;
  try {
    target = resolveCampAction(existing.status, input.action);
  } catch {
    return {
      ok: false,
      error: `You can't ${input.action} a registration that's ${existing.status.replace("_", " ")}.`,
    };
  }

  if (input.action === "submit" || input.action === "resubmit") {
    if (!isSubmittable(existing.completedSections)) {
      return {
        ok: false,
        error: "Complete all six sections before submitting.",
      };
    }
  }

  // TOCTOU guard — the same compare-and-set the org console's decide path uses.
  // `existing.status` was read a moment ago (and the camp's page may have been
  // open for an hour), and the transition above was validated against THAT
  // value, not against whatever the row holds now. Without re-checking the
  // status in the WHERE clause, a camp lead sitting on a stale page could
  // resubmit a registration AfrikaBurn had meanwhile REJECTED, or one already
  // withdrawn — both terminal states the state machine forbids — because the
  // check and the write were not the same instant. Guarding on the exact status
  // makes the losing writer update zero rows, and zero rows is reported back
  // rather than silently accepted as a success.
  //
  // A SUBMIT PINS THE LAYOUT (docs/specifications/12-camp-layout-editor.md). The pin
  // is written in the same transaction as the status change, stamped with
  // the same `submitted_at`, so AfrikaBurn can never see a submission without
  // the plan the camp sent with it, or a plan from a submission that lost
  // this compare-and-set.
  const pin = shouldPinLayoutSnapshot(input.action);
  const now = new Date();
  const values = {
    status: target,
    updatedAt: now,
    // THE REVIEWER'S WORDS BELONG TO THE STATE THEY WERE SAID ABOUT.
    // `decision_reason` holds the reason for the CURRENT state, and a camp
    // moving itself out of `changes_requested` has acted on that feedback —
    // carrying it into `submitted` left "From the reviewer: your LNT section
    // needs more detail" sitting under "Submitted — awaiting review", which
    // reads as though AfrikaBurn is still asking. Same for a withdrawal.
    // The org's own decide path already clears it on any transition that
    // carries no reason; this is the camp-side half of the same invariant
    // (migration 0027 corrected the rows 0025's backfill wrote).
    decisionReason: null,
    ...(target === "submitted" ? { submittedAt: now } : {}),
  };
  const sameStatus = and(
    eq(schema.registrations.id, existing.id),
    eq(schema.registrations.status, existing.status),
  );
  const updated = pin
    ? await withTransaction(async (tx) => {
        const rows = await tx
          .update(schema.registrations)
          .set(values)
          .where(sameStatus)
          .returning({ id: schema.registrations.id });
        if (rows.length > 0) {
          const pinned = await pinLayoutSnapshot(tx, {
            registrationId: existing.id,
            submittedAt: now,
            actorUserId: input.actorUserId ?? null,
          });
          // `completed_sections` is written by the wizard's autosave, so a
          // layout drawn after the last save left section 4 stored as
          // incomplete although the layout answers its dimensions
          // (Spec 12). The submitted record must say what was sent.
          const refreshed =
            pinned === null
              ? null
              : completedSectionsWithLayout(existing.completedSections, {
                  s4ExpectedPopulation: existing.s4ExpectedPopulation,
                  s4FirstArrivalDate: existing.s4FirstArrivalDate,
                  s4AreaDimensions: existing.s4AreaDimensions,
                  s4HasGenerator: existing.s4HasGenerator,
                  s4HasFire: existing.s4HasFire,
                  s4FireKinds: existing.s4FireKinds,
                  s4HasGasOrFuel: existing.s4HasGasOrFuel,
                });
          if (refreshed) {
            await tx
              .update(schema.registrations)
              .set({ completedSections: refreshed })
              .where(eq(schema.registrations.id, existing.id));
          }
        }
        return rows;
      })
    : await db()
        .update(schema.registrations)
        .set(values)
        .where(sameStatus)
        .returning({ id: schema.registrations.id });
  if (updated.length === 0) {
    return {
      ok: false,
      error:
        "This registration changed since you opened it — reload and try again.",
    };
  }

  return { ok: true, status: target, registrationId: existing.id };
}

// --- Previous-year duplication (roadmap R1) -------------------------------
// The flagship fewer-forms feature: a returning camp confirms deltas instead of
// re-typing four hundred words about how it will leave no trace. The policy —
// which fields carry and which must be re-answered — is @quagga/core
// `registration-carry-forward`; this layer only finds the prior row and applies
// the patch.

/** A prior edition's registration, offered as the seed for this year's draft. */
export interface CarryForwardSource {
  registrationId: string;
  editionId: string;
  editionYear: number;
  editionName: string;
  status: RegistrationStatus;
}

/**
 * The most recent registration this camp filed BEFORE the given edition, or
 * null for a first-timer.
 *
 * Any status, deliberately. A withdrawn or rejected registration still contains
 * the camp's own words about its own camp, and those words are what the feature
 * exists to save them re-typing. The caller shows the year and the status, so
 * nobody is carrying something forward without knowing what it was.
 */
export async function findCarryForwardSource(
  groupId: string,
  currentEditionYear: number,
): Promise<CarryForwardSource | null> {
  const [row] = await db()
    .select({
      registrationId: schema.registrations.id,
      editionId: schema.editions.id,
      editionYear: schema.editions.year,
      editionName: schema.editions.name,
      status: schema.registrations.status,
    })
    .from(schema.registrations)
    .innerJoin(
      schema.editions,
      eq(schema.editions.id, schema.registrations.editionId),
    )
    .where(
      and(
        eq(schema.registrations.groupId, groupId),
        lt(schema.editions.year, currentEditionYear),
      ),
    )
    .orderBy(desc(schema.editions.year))
    .limit(1);
  return row ?? null;
}

/** A prior edition's registration row, with the edition it belongs to. */
export interface PriorRegistration extends CarryForwardSource {
  groupId: string;
  submittedAt: Date | null;
  row: RegistrationRow;
}

/**
 * Every registration this camp filed BEFORE the given edition, newest first,
 * whole rows included. A camp has one row per edition, so this is a handful of
 * rows at most — cheaper than a second round trip for whichever one a caller
 * then needs.
 *
 * NOT AN AUTHZ BOUNDARY. Callers gate on `canViewCampRegistration` before they
 * ask; this only reads.
 */
export async function listPriorRegistrations(
  groupId: string,
  currentEditionYear: number,
): Promise<PriorRegistration[]> {
  const rows = await db()
    .select({
      row: schema.registrations,
      editionYear: schema.editions.year,
      editionName: schema.editions.name,
    })
    .from(schema.registrations)
    .innerJoin(
      schema.editions,
      eq(schema.editions.id, schema.registrations.editionId),
    )
    .where(
      and(
        eq(schema.registrations.groupId, groupId),
        lt(schema.editions.year, currentEditionYear),
      ),
    )
    .orderBy(desc(schema.editions.year));
  return rows.map(toPrior);
}

function toPrior(r: {
  row: RegistrationRow;
  editionYear: number;
  editionName: string;
}): PriorRegistration {
  return {
    registrationId: r.row.id,
    groupId: r.row.groupId,
    editionId: r.row.editionId,
    editionYear: r.editionYear,
    editionName: r.editionName,
    status: r.row.status,
    submittedAt: r.row.submittedAt,
    row: r.row,
  };
}

/** Strip the row off, for anything handed to a client component. */
export function toCarryForwardSource(p: PriorRegistration): CarryForwardSource {
  return {
    registrationId: p.registrationId,
    editionId: p.editionId,
    editionYear: p.editionYear,
    editionName: p.editionName,
    status: p.status,
  };
}

/**
 * The camp's "Past registrations" (PREVYR-001, -011): every earlier edition it
 * SUBMITTED, newest first. Which rows qualify is @quagga/core's
 * `pastSubmittedRegistrations`.
 */
export async function listPastRegistrations(
  groupId: string,
  currentEditionYear: number,
): Promise<PriorRegistration[]> {
  const priors = await listPriorRegistrations(groupId, currentEditionYear);
  return pastSubmittedRegistrations(priors, {
    groupId,
    editionYear: currentEditionYear,
  });
}

/**
 * One past registration by edition year, or null when this camp did not submit
 * one that year. The year arrives from the URL; the core filter is what makes
 * "this camp, an earlier edition, actually submitted" true of whatever comes
 * back — an arbitrary year simply finds nothing.
 */
export async function getPastRegistration(
  groupId: string,
  currentEditionYear: number,
  editionYear: number,
): Promise<PriorRegistration | null> {
  const past = await listPastRegistrations(groupId, currentEditionYear);
  return past.find((p) => p.editionYear === editionYear) ?? null;
}

export interface RegistrationComparison {
  priorYear: number;
  basis: ComparisonBasis;
  /** False for a carried-forward source that was never submitted — it has no
   * page under "Past registrations" to link to. */
  priorSubmitted: boolean;
  changes: FieldChange[];
}

/**
 * "What changed since last year" for the camp's own draft (PREVYR-010) — the
 * same diff the reviewer reads (@quagga/core `changedFields`), against the same
 * prior (`selectComparisonPrior`), so the camp sees before submitting exactly
 * what AfrikaBurn will see after.
 */
export async function getRegistrationComparison(input: {
  groupId: string;
  editionYear: number;
  current: RegistrationRow | null;
}): Promise<RegistrationComparison | null> {
  const priors = await listPriorRegistrations(input.groupId, input.editionYear);
  const picked = selectComparisonPrior({
    current: {
      groupId: input.groupId,
      editionYear: input.editionYear,
      carriedForwardFromId: input.current?.carriedForwardFromId ?? null,
    },
    candidates: priors,
  });
  if (!picked) return null;
  return {
    priorYear: picked.prior.editionYear,
    basis: picked.basis,
    priorSubmitted: picked.prior.submittedAt !== null,
    // A camp that has not started this year's draft has, so far, cleared
    // everything — which is true, and is what the diff will say.
    changes: changedFields(picked.prior.row, input.current ?? {}),
  };
}

export type CarryForwardResult =
  | { ok: true; filled: number; source: CarryForwardSource }
  | { ok: false; error: string };

/** The latest prior registration and its row — part one's default source. */
async function loadLatestSource(
  groupId: string,
  editionYear: number,
): Promise<{ source: CarryForwardSource; prior: RegistrationRow } | null> {
  const source = await findCarryForwardSource(groupId, editionYear);
  if (!source) return null;
  const [prior] = await db()
    .select()
    .from(schema.registrations)
    .where(eq(schema.registrations.id, source.registrationId))
    .limit(1);
  return prior ? { source, prior } : null;
}

/** A chosen prior registration by id, with its edition — NOT yet validated. */
async function loadChosenSource(
  registrationId: string,
): Promise<{ source: CarryForwardSource; prior: RegistrationRow } | null> {
  const [found] = await db()
    .select({
      row: schema.registrations,
      editionYear: schema.editions.year,
      editionName: schema.editions.name,
    })
    .from(schema.registrations)
    .innerJoin(
      schema.editions,
      eq(schema.editions.id, schema.registrations.editionId),
    )
    .where(eq(schema.registrations.id, registrationId))
    .limit(1);
  if (!found) return null;
  return {
    source: toCarryForwardSource(toPrior(found)),
    prior: found.row,
  };
}

/** Null, undefined, blank string or empty array — "the camp has not answered". */
function unanswered(value: unknown): boolean {
  if (value === null || value === undefined) return true;
  if (typeof value === "string") return value.trim() === "";
  if (Array.isArray(value)) return value.length === 0;
  return false;
}

/**
 * Seed this edition's draft from a prior registration — the most recent by
 * default, or the one the camp chose (PREVYR-014).
 *
 * ONLY EMPTY FIELDS ARE FILLED. A camp that has already typed this year's
 * participation plan and then clicks "bring last year's answers across" must not
 * lose what they wrote — so the patch is applied field by field against what is
 * currently blank, rather than as a wholesale overwrite. That also makes the
 * action safe to run twice.
 *
 * Refuses once the registration has left the camp's hands, for the same reason
 * autosave does: a registration under review must not change under the reviewer.
 */
export async function carryForwardRegistration(input: {
  group: { id: string; name: string };
  editionId: string;
  editionYear: number;
  /**
   * The prior registration the camp CHOSE (PREVYR-014). Omitted means "the most
   * recent one", which is what the offer defaults to. Client-supplied, so it is
   * validated below — same camp, strictly earlier edition — never trusted.
   */
  sourceRegistrationId?: string;
}): Promise<CarryForwardResult> {
  const resolved = input.sourceRegistrationId
    ? await loadChosenSource(input.sourceRegistrationId)
    : await loadLatestSource(input.group.id, input.editionYear);
  if (!resolved) {
    return {
      ok: false,
      error: "We can't find an earlier registration for this camp.",
    };
  }
  const { source, prior } = resolved;

  // THE CHOSEN ID IS AN ASSERTION. Checked against the row the DB actually
  // holds, not against anything the client said about it: another camp's id,
  // or this edition's own row, is refused with the same words as a missing one
  // so the response does not confirm that a foreign id exists.
  if (
    !isValidCarryForwardSource(
      { groupId: prior.groupId, editionYear: source.editionYear },
      { groupId: input.group.id, editionYear: input.editionYear },
    )
  ) {
    return {
      ok: false,
      error: "We can't find an earlier registration for this camp.",
    };
  }

  // ONE TRANSACTION, AND THE READ THAT DECIDES THE PATCH IS INSIDE IT.
  //
  // The wizard autosaves. Reading the current row, deciding which fields are
  // still blank, and then writing them as three separate round trips leaves a
  // window where an autosave lands in between — and the write would then replace
  // text the camp had just typed with last year's, and reset `completed_sections`
  // under them. Both the read and the compare-and-set now happen in the same
  // transaction, and the UPDATE re-asserts the two facts the decision rested on
  // (still editable, still not carried), so a lost race writes nothing and says
  // so instead of silently winning.
  return withTransaction(async (tx): Promise<CarryForwardResult> => {
    const [existing] = await tx
      .select()
      .from(schema.registrations)
      .where(
        and(
          eq(schema.registrations.groupId, input.group.id),
          eq(schema.registrations.editionId, input.editionId),
        ),
      )
      .limit(1);

    if (existing && !isEditableStatus(existing.status)) {
      return {
        ok: false,
        error: "This registration is locked while AfrikaBurn reviews it.",
      };
    }
    if (existing?.carriedForwardAt) {
      return {
        ok: false,
        error: "Last year's answers have already been brought across.",
      };
    }

    const patch = buildCarryForwardPatch(prior);
    const toApply: Record<string, unknown> = {};
    for (const [key, value] of Object.entries(patch)) {
      if (!existing || unanswered((existing as Record<string, unknown>)[key])) {
        toApply[key] = value;
      }
    }

    if (Object.keys(toApply).length === 0) {
      return {
        ok: false,
        error:
          "There's nothing to bring across — every field last year's registration could fill is already answered.",
      };
    }

    // PRE-FILLED IS NOT COMPLETE, and this is the line that enforces it (Ryan,
    // 12 Aug 2026: "consider it pre-filled and they have to update it").
    //
    // No section is marked complete here. A returning camp still makes a NEW
    // proposal — the text is a typing aid, not an answer it has given this year
    // — and `completed_sections` is what the submit gate reads. Recomputing it
    // from the carried text would let a camp press "bring last year's answers
    // across" and submit in the same breath, which is last year's proposal with
    // this year's date on it.
    //
    // The camp walks the wizard; autosave recomputes completeness section by
    // section as they save, exactly as it does for a first-time camp.
    const columns = {
      ...toApply,
      completedSections: [],
      carriedForwardFromId: source.registrationId,
      carriedForwardAt: new Date(),
      updatedAt: new Date(),
    };

    const conflict = {
      ok: false,
      error:
        "This registration changed while you were reading it — reload and try again.",
    } as const;

    if (existing) {
      // COMPARE-AND-SET on the two facts the patch was computed against.
      const updated = await tx
        .update(schema.registrations)
        .set(columns)
        .where(
          and(
            eq(schema.registrations.id, existing.id),
            eq(schema.registrations.status, existing.status),
            isNull(schema.registrations.carriedForwardAt),
          ),
        )
        .returning({ id: schema.registrations.id });
      if (updated.length === 0) return conflict;
    } else {
      // The unique index on (group_id, edition_id) is what makes this safe: an
      // autosave that created the draft first wins, and we decline rather than
      // overwrite the row it just wrote.
      const inserted = await tx
        .insert(schema.registrations)
        .values({
          groupId: input.group.id,
          editionId: input.editionId,
          status: "draft",
          ...columns,
        })
        .onConflictDoNothing({
          target: [
            schema.registrations.groupId,
            schema.registrations.editionId,
          ],
        })
        .returning({ id: schema.registrations.id });
      if (inserted.length === 0) return conflict;
    }

    return { ok: true, filled: Object.keys(toApply).length, source };
  });
}
