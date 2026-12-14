import { NextResponse, type NextRequest } from "next/server";

import { sweepDueDeletions } from "@/lib/account-sanitize";
import { isDatabaseConfigured } from "@/lib/config";
import { refuseSweepRequest } from "@/lib/sweep-auth";

// The deletion sweeper (docs/technical-spec/02-accounts-and-account-security.md §Deletion). Finds every
// deletion request whose 14-day grace period has elapsed and SANITIZES the
// account — anonymize to a "Departed Burner" stub, preserving memberships,
// questionnaire responses and audit history.
//
// WHY A ROUTE AND NOT A BUILD STEP OR BOOT HOOK. This is the most destructive
// operation in the system. It must be triggered deliberately, by a scheduler or
// an operator, never as a side effect of deploying — the same discipline that
// keeps migrations out of the build (AGENTS.md §Hard engineering rules 1).
//
// AUTHORISATION. The one sweep rule in `@/lib/sweep-auth`: `ACCOUNT_SWEEP_SECRET`
// as a bearer token, GET and POST alike. When the secret is UNSET the route
// answers 503 `disabled` and erases nothing: an unauthenticated endpoint that
// erases accounts should not exist even briefly. Any other caller gets 401.
// This keeps the env-less boot rule intact — the route exists, responds, and
// declines.
//
// NOT SCHEDULED YET. Nothing calls this route on a timer; #78 tracks a daily
// GitHub Actions job that will POST to it with `ACCOUNT_SWEEP_SECRET`.

export const dynamic = "force-dynamic";

const JOB = "account.deletion_sweep";

const DISABLED_MESSAGE =
  "ACCOUNT_SWEEP_SECRET is not set. The sweeper refuses to run unauthenticated — nothing was erased.";

/** Run the sweep and shape the response (shared by POST and GET). */
async function runSweep(): Promise<NextResponse> {
  if (!isDatabaseConfigured()) {
    return NextResponse.json(
      { ok: false, job: "account.deletion_sweep", status: "no_database" },
      { status: 503 },
    );
  }
  const results = await sweepDueDeletions();
  const failed = results
    .filter((r) => !r.ok)
    .map((r) => ({ userId: r.userId, error: r.error }));

  // A FAILED ERASURE IS NOT A SUCCESSFUL RUN. This used to answer 200 `ok:true`
  // with the failures tucked in the body and nothing written to the log — so a
  // POPIA erasure that had been failing every night for a fortnight looked
  // exactly like a healthy cron entry in the Vercel dashboard. Log each failure,
  // and answer 500 so the scheduler's own alerting sees it.
  for (const f of failed) {
    console.error(
      `[deletion-sweep] sanitization FAILED for user ${f.userId}: ${f.error}`,
    );
  }
  if (failed.length > 0) {
    console.error(
      `[deletion-sweep] ${failed.length} of ${results.length} due deletions did not complete`,
    );
  }

  return NextResponse.json(
    {
      ok: failed.length === 0,
      job: "account.deletion_sweep",
      processed: results.length,
      sanitized: results.filter((r) => r.ok).length,
      failed,
    },
    { status: failed.length > 0 ? 500 : 200 },
  );
}

export async function POST(request: NextRequest): Promise<NextResponse> {
  const refused = refuseSweepRequest(request, JOB, DISABLED_MESSAGE);
  if (refused) return refused;
  return runSweep();
}

/** GET follows the same rule as POST: no status page that reads as healthy. */
export async function GET(request: NextRequest): Promise<NextResponse> {
  return POST(request);
}
