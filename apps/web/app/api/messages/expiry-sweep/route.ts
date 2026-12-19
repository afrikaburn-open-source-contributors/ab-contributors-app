import { NextResponse, type NextRequest } from "next/server";

import { sweepExpiredMessages } from "@/lib/messages-store";
import { isDatabaseConfigured } from "@/lib/config";
import { refuseSweepRequest } from "@/lib/sweep-auth";

// The disappearing-messages sweep (epic #69). HARD-deletes every direct
// message whose own `expires_at` has passed (the timer the participants
// chose), and every message REPORT whose fixed retention
// (@quagga/core `REPORT_COPY_RETENTION_DAYS`, 180 days) has elapsed — its
// copied messages cascade with it.
//
// The read path already filters `expires_at > now()`, so nothing expired is
// ever SHOWN between runs; this is what makes "deleted" true on disk too.
//
// SHAPE SHARED WITH `../../account/deletion-sweep` and
// `../../account/id-retention-sweep`: a route rather than a build step, and the
// one auth rule in `@/lib/sweep-auth` — `ACCOUNT_SWEEP_SECRET` required, 503
// when it is unset, 401 for any other caller, GET and POST alike. A failure
// answers 500 so the scheduler's alerting sees it.
//
// NOT SCHEDULED YET. Nothing calls this route on a timer; #78 tracks a daily
// GitHub Actions job that will POST to it with `ACCOUNT_SWEEP_SECRET`.

export const dynamic = "force-dynamic";

const JOB = "messages.expiry_sweep";

async function runSweep(): Promise<NextResponse> {
  if (!isDatabaseConfigured()) {
    return NextResponse.json(
      { ok: false, job: JOB, status: "no_database" },
      { status: 503 },
    );
  }
  try {
    const result = await sweepExpiredMessages();
    return NextResponse.json({ ok: true, job: JOB, ...result });
  } catch (err) {
    console.error(
      `[messages-expiry-sweep] failed: ${err instanceof Error ? err.message : String(err)}`,
    );
    return NextResponse.json(
      { ok: false, job: JOB, status: "failed" },
      { status: 500 },
    );
  }
}

const DISABLED_MESSAGE =
  "ACCOUNT_SWEEP_SECRET is not set. Expired messages stay hidden from every read, but are not deleted from the database.";

export async function POST(request: NextRequest): Promise<NextResponse> {
  const refused = refuseSweepRequest(request, JOB, DISABLED_MESSAGE);
  if (refused) return refused;
  return runSweep();
}

/** GET follows the same rule as POST: no status page that reads as healthy. */
export async function GET(request: NextRequest): Promise<NextResponse> {
  return POST(request);
}
