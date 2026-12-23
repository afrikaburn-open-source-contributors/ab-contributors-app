import { NextResponse, type NextRequest } from "next/server";

import { sweepExpiredIdDocuments } from "@/lib/id-retention-sweep";
import { isDatabaseConfigured } from "@/lib/config";
import { refuseSweepRequest } from "@/lib/sweep-auth";

// The ID-retention purge (docs/technical-spec/02-accounts-and-account-security.md §"ID document — lawful
// purpose + retention"). Finds every bio whose edition ended more than
// ID_RETENTION_GRACE_DAYS ago and nulls its SA ID / passport ciphertext. The
// active edition is never purged, whatever its `end_date` says.
//
// WHY THIS EXISTS. `packages/core/src/id-retention.ts` owns the rule, and ID
// fields are in the carry-forward set — so an identity document propagates into
// every new edition and, without this route, nothing ever removes it. A
// storage-limitation control that is written, tested and never invoked is not a
// control.
//
// SHAPE SHARED WITH `../deletion-sweep`: a route rather than a build step so it
// is triggered on purpose and never as a side effect of deploying, and the one
// auth rule in `@/lib/sweep-auth` — `ACCOUNT_SWEEP_SECRET` required, 503 when it
// is unset (an unauthenticated endpoint that erases identity documents should
// not exist even briefly), 401 for any other caller, GET and POST alike. A
// partial failure answers 500 so the scheduler's alerting sees it.
//
// NOT SCHEDULED YET. Nothing calls this route on a timer; #78 tracks a daily
// GitHub Actions job that will POST to it with `ACCOUNT_SWEEP_SECRET`.

export const dynamic = "force-dynamic";

const JOB = "bio.id_retention_purge";

const DISABLED_MESSAGE =
  "ACCOUNT_SWEEP_SECRET is not set. The ID-retention purge refuses to run unauthenticated — nothing was erased.";

/** Run the purge and shape the response (shared by POST and GET). */
async function runPurge(): Promise<NextResponse> {
  if (!isDatabaseConfigured()) {
    return NextResponse.json(
      { ok: false, job: JOB, status: "no_database" },
      { status: 503 },
    );
  }

  let result: Awaited<ReturnType<typeof sweepExpiredIdDocuments>>;
  try {
    result = await sweepExpiredIdDocuments();
  } catch (err) {
    // The editions or bios read failed before any write: nothing was erased,
    // and that must not look like a run either.
    console.error(
      `[id-retention-sweep] failed: ${err instanceof Error ? err.message : String(err)}`,
    );
    return NextResponse.json(
      { ok: false, job: JOB, status: "failed" },
      { status: 500 },
    );
  }

  // A FAILED PURGE IS NOT A SUCCESSFUL RUN — same reasoning as the deletion
  // sweeper. Identity documents that should have been erased and were not is
  // exactly the state that must not look healthy on a dashboard.
  if (result.failures.length > 0) {
    console.error(
      `[id-retention-sweep] ${result.failures.length} of ${result.identified} bios were not purged: ${result.failures[0]?.error ?? "unknown"}`,
    );
  }

  return NextResponse.json(
    {
      ok: result.failures.length === 0,
      job: JOB,
      identified: result.identified,
      purged: result.purged,
      editions: result.editionIds.length,
      failed: result.failures.length,
    },
    { status: result.failures.length > 0 ? 500 : 200 },
  );
}

export async function POST(request: NextRequest): Promise<NextResponse> {
  const refused = refuseSweepRequest(request, JOB, DISABLED_MESSAGE);
  if (refused) return refused;
  return runPurge();
}

/** GET follows the same rule as POST: no status page that reads as healthy. */
export async function GET(request: NextRequest): Promise<NextResponse> {
  return POST(request);
}
