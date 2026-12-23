import { NextResponse, type NextRequest } from "next/server";
import { timingSafeEqual } from "node:crypto";

// THE ONE AUTH RULE FOR EVERY SCHEDULED SWEEP ROUTE.
//
// `/api/account/deletion-sweep`, `/api/account/id-retention-sweep` and
// `/api/messages/expiry-sweep` all erase data for good. They used to disagree:
// the expiry sweep switched on with `ACCOUNT_SWEEP_SECRET` OR `CRON_SECRET`, the
// other two needed `ACCOUNT_SWEEP_SECRET` but then also accepted `CRON_SECRET`,
// and every GET without a valid bearer answered 200 `ok: true`. A monitor
// polling them saw "healthy" on a day when nothing was erased.
//
// Now, for GET and POST alike:
//   · `ACCOUNT_SWEEP_SECRET` unset → 503 `disabled`, nothing runs.
//   · bearer missing or wrong     → 401, nothing runs.
//   · bearer matches              → the sweep runs.
//
// `CRON_SECRET` is NOT accepted. Nothing in `apps/web/vercel.json` schedules
// these routes; the caller is an operator or an external scheduler (#78) that
// presents `ACCOUNT_SWEEP_SECRET`. One secret to set, one rule to check.

/** The presented `Authorization: Bearer …` token, or "". */
function presentedToken(request: NextRequest): string {
  const header = request.headers.get("authorization") ?? "";
  return header.startsWith("Bearer ") ? header.slice(7) : "";
}

/** Timing-safe equality of the presented token against the secret. */
function tokenMatches(presented: string, secret: string): boolean {
  const a = Buffer.from(presented);
  const b = Buffer.from(secret);
  if (a.length !== b.length) return false;
  return timingSafeEqual(a, b);
}

/**
 * Gate a sweep request. Returns the refusal to send (503 when the sweep is
 * switched off, 401 when the caller is not authorised), or `null` when the
 * caller may run the sweep.
 */
export function refuseSweepRequest(
  request: NextRequest,
  job: string,
  disabledMessage: string,
): NextResponse | null {
  const secret = process.env.ACCOUNT_SWEEP_SECRET;
  if (!secret) {
    return NextResponse.json(
      { ok: false, job, status: "disabled", message: disabledMessage },
      { status: 503 },
    );
  }
  if (!tokenMatches(presentedToken(request), secret)) {
    return NextResponse.json(
      { ok: false, job, error: "Unauthorised" },
      { status: 401 },
    );
  }
  return null;
}
