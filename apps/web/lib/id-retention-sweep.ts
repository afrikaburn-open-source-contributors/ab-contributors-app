import "server-only";

import { and, asc, eq, inArray, isNotNull, notInArray, or } from "drizzle-orm";
import {
  ID_RETENTION_GRACE_DAYS,
  buildIdPurgePatch,
  identifyPurgeableIdBios,
  isIdRetentionExpired,
  type RetentionBio,
  type RetentionEdition,
} from "@quagga/core";
import { db, schema, withTransaction } from "@/lib/db";
import { isDatabaseConfigured } from "@/lib/config";

// THE CALLER `packages/core/src/id-retention.ts` WAS WRITTEN FOR.
//
// That module owns the RULE — which editions have aged out, and what a purge
// patch looks like. ID fields are in the carry-forward set, so an SA ID or
// passport number propagates into each new edition's bio. Under POPIA's
// storage-limitation principle, a rule with no caller is retention growing
// without bound, with the control written down and switched off.
//
// This is that caller. It does the I/O the pure module refuses to do: select
// the editions and the bios, hand them to `identifyPurgeableIdBios`, and apply
// `buildIdPurgePatch()` to what comes back.
//
// CIPHERTEXT IS NEVER LOADED. `RetentionBio` types the two columns as
// `string | null` because the rule only asks whether ID data is PRESENT —
// `bioHasIdData` compares against null and never looks at the value. So this
// selects `isNotNull(...)` booleans and rebuilds the shape with a sentinel,
// rather than pulling encrypted identity documents into application memory to
// decide whether to delete them. Reading a thing in order to erase it is the
// one access this job has no need of.

/** What a single bio's purge did. `ok: false` carries the reason. */
export interface IdPurgeOutcome {
  ok: boolean;
  bioId: string;
  editionId: string;
  error?: string;
}

export interface IdRetentionSweepResult {
  /** Bios examined — those holding ID data on an expired edition. */
  identified: number;
  purged: number;
  failures: IdPurgeOutcome[];
  /** Editions whose window had elapsed and which held purgeable data. */
  editionIds: string[];
}

/** Audit action for the run marker. One row per run, never per burner: an audit
 *  trail that pairs a person with "their ID document was erased" would recreate
 *  a thinner version of the record this job exists to remove. */
export const ID_PURGE_AUDIT_ACTION = "bio.id_retention_purge";

/**
 * Purge ID documents whose retention window has elapsed.
 *
 * `limit` bounds one run so a first execution against years of accumulated
 * editions cannot take a statement timeout with it; the job is idempotent and
 * a daily schedule drains the backlog. Returns what it did so the route can
 * answer honestly — a partial failure is not a successful run.
 */
export async function sweepExpiredIdDocuments(
  now: Date = new Date(),
  limit = 500,
  graceDays: number = ID_RETENTION_GRACE_DAYS,
): Promise<IdRetentionSweepResult> {
  const empty: IdRetentionSweepResult = {
    identified: 0,
    purged: 0,
    failures: [],
    editionIds: [],
  };
  if (!isDatabaseConfigured()) return empty;

  const editionRows = await db()
    .select({
      id: schema.editions.id,
      endDate: schema.editions.endDate,
      // The active edition is never purged, whatever its end date says — see
      // `isIdRetentionExpired`. Loaded here so the rule can apply it.
      isActive: schema.editions.isActive,
    })
    .from(schema.editions);
  const editions: RetentionEdition[] = editionRows.map((e) => ({
    id: e.id,
    endDate: e.endDate,
    isActive: e.isActive,
  }));

  // EXPIRED EDITIONS FIRST, then the batch. Carry-forward copies ID ciphertext
  // into every new edition's row, so rows in live editions hold IDs forever. If
  // the `limit` were applied before the edition filter, more than `limit` live
  // rows could fill the window and a run would report `identified: 0` (HTTP 200)
  // every day while the real backlog never drained.
  const expiredEditionIds = editions
    .filter((e) => isIdRetentionExpired(e, now, graceDays))
    .map((e) => e.id);
  if (expiredEditionIds.length === 0) return empty;

  // Only rows that still hold something to purge, in an expired edition. The
  // `or(isNotNull…)` is the same condition `bioHasIdData` applies, pushed into
  // SQL so a sweep on a fully-purged database reads nothing. `orderBy` makes
  // each batch deterministic so repeated runs drain the same backlog.
  const bioRows = await db()
    .select({
      id: schema.burnerBios.id,
      editionId: schema.burnerBios.editionId,
      hasSaId: isNotNull(schema.burnerBios.saIdEncrypted),
      hasPassport: isNotNull(schema.burnerBios.passportEncrypted),
    })
    .from(schema.burnerBios)
    .where(
      and(
        inArray(schema.burnerBios.editionId, expiredEditionIds),
        or(
          isNotNull(schema.burnerBios.saIdEncrypted),
          isNotNull(schema.burnerBios.passportEncrypted),
        ),
      ),
    )
    .orderBy(asc(schema.burnerBios.id))
    .limit(limit);

  // PRESENT-OR-ABSENT, not the value. See the note at the top of this file.
  const PRESENT = "present";
  const bios: RetentionBio[] = bioRows.map((b) => ({
    id: b.id,
    editionId: b.editionId,
    saIdEncrypted: b.hasSaId ? PRESENT : null,
    passportEncrypted: b.hasPassport ? PRESENT : null,
  }));

  const purgeable = identifyPurgeableIdBios({
    now,
    editions,
    bios,
    graceDays,
  });
  if (purgeable.length === 0) return empty;

  const editionIds = [...new Set(purgeable.map((p) => p.editionId))];
  const failures: IdPurgeOutcome[] = [];
  let purged = 0;

  // ONE TRANSACTION, so the audit row and the erasure cannot disagree. A run
  // that half-committed would leave a trail claiming an erasure that did not
  // happen, which is worse than no trail.
  try {
    await withTransaction(async (tx) => {
      // COUNT WHAT THE UPDATE CHANGED, not what was found. Two overlapping runs
      // can identify the same rows; the `isNotNull` guard means only one of them
      // actually erases each row, and only that one may claim it in the audit.
      const erased = await tx
        .update(schema.burnerBios)
        .set(buildIdPurgePatch())
        .where(
          and(
            inArray(
              schema.burnerBios.id,
              purgeable.map((p) => p.bioId),
            ),
            or(
              isNotNull(schema.burnerBios.saIdEncrypted),
              isNotNull(schema.burnerBios.passportEncrypted),
            ),
            // Re-checked at write time: an edition made active after the read
            // above must still never be purged (Spec 07).
            notInArray(
              schema.burnerBios.editionId,
              tx
                .select({ id: schema.editions.id })
                .from(schema.editions)
                .where(eq(schema.editions.isActive, true)),
            ),
          ),
        )
        .returning({ id: schema.burnerBios.id });
      purged = erased.length;

      await tx.insert(schema.auditEvents).values({
        action: ID_PURGE_AUDIT_ACTION,
        subject: `editions:${editionIds.join(",")}`,
        meta: {
          purgedBios: purged,
          editionIds,
          graceDays,
          sweptAt: now.toISOString(),
        },
      });
    });
  } catch (err) {
    purged = 0;
    // The whole batch rolled back — report every row as unpurged rather than
    // letting a caller infer success from an absence of failures.
    const error = err instanceof Error ? err.message : String(err);
    for (const p of purgeable) {
      failures.push({ ok: false, bioId: p.bioId, editionId: p.editionId, error });
    }
  }

  return { identified: purgeable.length, purged, failures, editionIds };
}

/** Re-exported so the route and its tests share one name for the grace window. */
export { ID_RETENTION_GRACE_DAYS };
