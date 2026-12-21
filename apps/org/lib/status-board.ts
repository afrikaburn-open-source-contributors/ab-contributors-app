import "server-only";

import { and, desc, eq, isNotNull, notInArray } from "drizzle-orm";
import {
  canReadPersonalInformationIn,
  MEMBER_RECORDS_AUDIT_ACTIONS,
  type OrgActor,
} from "@quagga/core";

import { getDb, schema } from "@/lib/db";
import {
  bucketSubmissionsByMonth,
  FEED_EXCLUDED_ACTIONS,
  type SeriesPoint,
} from "@/lib/status-board-format";

// The two read models the status board / overview need on top of
// `getStatusBoard` (lib/queries.ts): the audit-event activity feed and the
// registrations-over-time series. Both are read-only and assume the caller has
// already cleared the gate. The pure formatting/bucketing lives in
// lib/status-board-format.ts (unit-tested) and is re-exported here so the
// components have one import.

export {
  activityLabel,
  activityTone,
  bucketSubmissionsByMonth,
  hasSeries,
  isFeedAction,
  relativeTime,
  FEED_EXCLUDED_ACTIONS,
  type ActivityTone,
  type SeriesPoint,
} from "@/lib/status-board-format";

// --- Recent activity (audit events) ---------------------------------------

export interface ActivityRow {
  id: string;
  action: string;
  actorEmail: string | null;
  meta: Record<string, unknown> | null;
  createdAt: Date;
}

/**
 * The most recent audit events across the console (newest first), minus the
 * actions `FEED_EXCLUDED_ACTIONS` keeps out of a six-row card.
 *
 * Today that is medical reads only: one `bio.medical.view` row lands per
 * disclosing read, so a single roster walk emits dozens in a minute and would
 * evict every registration decision from this feed. They are not hidden — they
 * get `/audit`, which shows them WITH the enumeration alerts a six-row card
 * could never carry. The exclusion is a display decision made in one pure,
 * tested place (lib/status-board-format.ts), never an ad-hoc filter here.
 *
 * WHO did each thing is a staff member's email, so it is selected only for a
 * caller who reads personal information in the `audit` domain — this feed is
 * audit rows from across the whole console, so a grant scoped to one department
 * is not a grant over it; everyone else reads the same feed attributed to
 * "Staff". (Medical reads are already excluded from this card for a display
 * reason, which happens to make the disclosure-census question moot here —
 * `getAuditTrail` is where it is answered on purpose.)
 */
export async function getRecentActivity(
  actor: OrgActor,
  limit = 6,
): Promise<ActivityRow[]> {
  const db = getDb();
  const personal = canReadPersonalInformationIn(actor, "audit");
  const rows = await db
    .select({
      id: schema.auditEvents.id,
      action: schema.auditEvents.action,
      meta: schema.auditEvents.meta,
      createdAt: schema.auditEvents.createdAt,
      ...(personal ? { actorEmail: schema.users.email } : {}),
    })
    .from(schema.auditEvents)
    .leftJoin(schema.users, eq(schema.users.id, schema.auditEvents.actorId))
    .where(
      notInArray(schema.auditEvents.action, [
        ...FEED_EXCLUDED_ACTIONS,
        // Camp-private, not a display choice: never in the console at all
        // (docs/specifications/16-member-notes-and-duplicate-hints.md; `getAuditTrail` excludes them too).
        ...MEMBER_RECORDS_AUDIT_ACTIONS,
      ]),
    )
    .orderBy(desc(schema.auditEvents.createdAt))
    .limit(limit);
  return rows.map((r) => ({
    ...r,
    actorEmail:
      "actorEmail" in r ? ((r.actorEmail as string | null) ?? null) : null,
  }));
}

// --- Registrations over time ----------------------------------------------

/**
 * Registrations-over-time for an edition, from `registrations.submitted_at`.
 * Only submitted registrations carry a timestamp, so drafts never appear —
 * the series is "submissions per month", which is what it says on the card.
 */
export async function getSubmissionSeries(
  editionId: string | null,
): Promise<SeriesPoint[]> {
  if (!editionId) return [];
  const db = getDb();
  const rows = await db
    .select({ submittedAt: schema.registrations.submittedAt })
    .from(schema.registrations)
    .where(
      and(
        eq(schema.registrations.editionId, editionId),
        isNotNull(schema.registrations.submittedAt),
      ),
    );
  return bucketSubmissionsByMonth(
    rows.flatMap((r) => (r.submittedAt ? [r.submittedAt] : [])),
  );
}
