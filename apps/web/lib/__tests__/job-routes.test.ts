import { describe, it, expect, beforeEach, afterEach, vi } from "vitest";
import { NextRequest } from "next/server";

// The two scheduled jobs that act on many camps at once, executed for real with
// their store calls stubbed:
//
//   /api/announcements/dispatch           — sends every camp's due scheduled
//                                           announcements (ANNOUNCEMENT_DISPATCH_SECRET)
//   /api/registrations/deadline-reminders — notifies every camp with an
//                                           unsubmitted registration (REGISTRATION_REMINDER_SECRET)
//
// Each accepts its own secret or Vercel Cron's CRON_SECRET as a bearer, and
// nothing else. What this pins: a caller without the right bearer is refused
// with 401 BEFORE the job runs, on GET and on POST alike; a token one character
// off, a token of another length, a missing "Bearer " prefix and an unset
// secret are all refusals; and an authorised run reports what the job did.
//
// The secret-gated sweeps (account deletion, ID retention, message expiry) are
// pinned in their own route tests.

const stubs = vi.hoisted(() => ({
  dispatchRuns: 0,
  reminderRuns: 0,
  dispatchFailures: [] as { bulletinId: string; error: string }[],
  reminderStatus: "sent" as string,
}));

vi.mock("@/lib/announcements-store", () => ({
  dispatchDueCampAnnouncements: async () => {
    stubs.dispatchRuns += 1;
    return {
      due: 2,
      dispatched: 2 - stubs.dispatchFailures.length,
      skipped: 0,
      deliveries: 14,
      failures: stubs.dispatchFailures,
    };
  },
}));

vi.mock("@/lib/deadline-reminders", () => ({
  runDeadlineReminders: async () => {
    stubs.reminderRuns += 1;
    return stubs.reminderStatus === "sent"
      ? { status: "sent", milestone: 7, camps: 3, notified: 9 }
      : { status: stubs.reminderStatus };
  },
}));

const dispatch = await import("../../app/api/announcements/dispatch/route");
const reminders =
  await import("../../app/api/registrations/deadline-reminders/route");

function request(
  path: string,
  method: string,
  authorization?: string,
): NextRequest {
  return new NextRequest(`http://localhost${path}`, {
    method,
    headers: authorization ? { authorization } : {},
  });
}

const DISPATCH = "/api/announcements/dispatch";
const REMINDERS = "/api/registrations/deadline-reminders";

const ENV_KEYS = [
  "DATABASE_URL",
  "CRON_SECRET",
  "ANNOUNCEMENT_DISPATCH_SECRET",
  "REGISTRATION_REMINDER_SECRET",
] as const;

beforeEach(() => {
  stubs.dispatchRuns = 0;
  stubs.reminderRuns = 0;
  stubs.dispatchFailures = [];
  stubs.reminderStatus = "sent";
  process.env.DATABASE_URL = "postgres://test";
  process.env.CRON_SECRET = "cron-secret-value";
  process.env.ANNOUNCEMENT_DISPATCH_SECRET = "dispatch-secret-value";
  process.env.REGISTRATION_REMINDER_SECRET = "reminder-secret-value";
});

afterEach(() => {
  for (const key of ENV_KEYS) delete process.env[key];
});

describe("announcement dispatch route", () => {
  it("runs for its own secret and for Vercel Cron's, on GET and POST", async () => {
    for (const token of ["dispatch-secret-value", "cron-secret-value"]) {
      const res = await dispatch.GET(
        request(DISPATCH, "GET", `Bearer ${token}`),
      );
      expect(res.status).toBe(200);
      expect(await res.json()).toMatchObject({
        ok: true,
        status: "ran",
        dispatched: 2,
        deliveries: 14,
      });
    }
    const posted = await dispatch.POST(
      request(DISPATCH, "POST", "Bearer dispatch-secret-value"),
    );
    expect(posted.status).toBe(200);
    expect(stubs.dispatchRuns).toBe(3);
  });

  it("refuses every other caller before anything is sent", async () => {
    for (const authorization of [
      undefined,
      "Bearer dispatch-secret-valuX", // one character off
      "Bearer dispatch-secret", // another length
      "dispatch-secret-value", // no Bearer prefix
      "Bearer reminder-secret-value", // the other job's secret
      "Bearer ",
    ]) {
      const get = await dispatch.GET(request(DISPATCH, "GET", authorization));
      expect(get.status).toBe(401);
      expect(await get.json()).toMatchObject({
        ok: false,
        status: "unauthorised",
      });
      const post = await dispatch.POST(
        request(DISPATCH, "POST", authorization),
      );
      expect(post.status).toBe(401);
    }
    expect(stubs.dispatchRuns).toBe(0);
  });

  it("an unset secret never matches, not even an empty bearer", async () => {
    delete process.env.ANNOUNCEMENT_DISPATCH_SECRET;
    delete process.env.CRON_SECRET;
    for (const authorization of ["Bearer ", "Bearer undefined", undefined]) {
      const res = await dispatch.GET(request(DISPATCH, "GET", authorization));
      expect(res.status).toBe(401);
    }
    expect(stubs.dispatchRuns).toBe(0);
  });

  it("answers 503 without a database and 500 when a send fails", async () => {
    delete process.env.DATABASE_URL;
    const noDb = await dispatch.GET(
      request(DISPATCH, "GET", "Bearer cron-secret-value"),
    );
    expect(noDb.status).toBe(503);
    expect(stubs.dispatchRuns).toBe(0);

    process.env.DATABASE_URL = "postgres://test";
    stubs.dispatchFailures = [{ bulletinId: "b-1", error: "deadlock" }];
    const failed = await dispatch.GET(
      request(DISPATCH, "GET", "Bearer cron-secret-value"),
    );
    expect(failed.status).toBe(500);
    expect(await failed.json()).toMatchObject({ ok: false, status: "ran" });
  });
});

describe("registration deadline reminders route", () => {
  it("runs for its own secret and for Vercel Cron's, on GET and POST", async () => {
    for (const token of ["reminder-secret-value", "cron-secret-value"]) {
      const res = await reminders.GET(
        request(REMINDERS, "GET", `Bearer ${token}`),
      );
      expect(res.status).toBe(200);
      expect(await res.json()).toMatchObject({
        ok: true,
        status: "sent",
        camps: 3,
        notified: 9,
      });
    }
    const posted = await reminders.POST(
      request(REMINDERS, "POST", "Bearer reminder-secret-value"),
    );
    expect(posted.status).toBe(200);
    expect(stubs.reminderRuns).toBe(3);
  });

  it("refuses every other caller before anyone is notified", async () => {
    for (const authorization of [
      undefined,
      "Bearer reminder-secret-valuX",
      "Bearer reminder",
      "reminder-secret-value",
      "Bearer dispatch-secret-value",
      "Bearer ",
    ]) {
      const get = await reminders.GET(
        request(REMINDERS, "GET", authorization),
      );
      expect(get.status).toBe(401);
      expect(await get.json()).toMatchObject({
        ok: false,
        status: "unauthorised",
      });
      const post = await reminders.POST(
        request(REMINDERS, "POST", authorization),
      );
      expect(post.status).toBe(401);
    }
    expect(stubs.reminderRuns).toBe(0);
  });

  it("an unset secret never matches, not even an empty bearer", async () => {
    delete process.env.REGISTRATION_REMINDER_SECRET;
    delete process.env.CRON_SECRET;
    for (const authorization of ["Bearer ", "Bearer undefined", undefined]) {
      const res = await reminders.GET(
        request(REMINDERS, "GET", authorization),
      );
      expect(res.status).toBe(401);
    }
    expect(stubs.reminderRuns).toBe(0);
  });

  it("answers 503 when the job reports no database", async () => {
    stubs.reminderStatus = "no_database";
    const res = await reminders.GET(
      request(REMINDERS, "GET", "Bearer cron-secret-value"),
    );
    expect(res.status).toBe(503);
    expect(await res.json()).toMatchObject({
      ok: false,
      status: "no_database",
    });
  });
});
