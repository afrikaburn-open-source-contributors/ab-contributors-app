import { describe, it, expect, beforeEach, afterEach, vi } from "vitest";
import { NextRequest, type NextResponse } from "next/server";

// The three scheduled sweep routes erase data for good, so they share ONE auth
// rule (`@/lib/sweep-auth`): `ACCOUNT_SWEEP_SECRET` is required; unset → 503
// `disabled`, wrong or missing bearer → 401, GET and POST alike. `CRON_SECRET`
// is not accepted. Every refusal must run nothing — the sweep stubs below count
// calls, and each refusal test asserts that count stays at zero.

const stubs = vi.hoisted(() => ({
  runs: 0,
  fail: false,
  throws: false,
}));

vi.mock("@/lib/messages-store", () => ({
  sweepExpiredMessages: async () => {
    stubs.runs += 1;
    if (stubs.fail) throw new Error("db down");
    return { messagesDeleted: 4, reportsDeleted: 1 };
  },
}));

vi.mock("@/lib/id-retention-sweep", () => ({
  sweepExpiredIdDocuments: async () => {
    stubs.runs += 1;
    if (stubs.throws) throw new Error("db down");
    return stubs.fail
      ? {
          identified: 2,
          purged: 1,
          failures: [{ ok: false, bioId: "b2", editionId: "e1", error: "x" }],
          editionIds: ["e1"],
        }
      : { identified: 2, purged: 2, failures: [], editionIds: ["e1"] };
  },
}));

vi.mock("@/lib/account-sanitize", () => ({
  sweepDueDeletions: async () => {
    stubs.runs += 1;
    return [
      {
        ok: !stubs.fail,
        userId: "u1",
        bioRows: 1,
        membershipsPreserved: 0,
        notified: false,
        ...(stubs.fail ? { error: "x" } : {}),
      },
    ];
  },
}));

type Handler = (request: NextRequest) => Promise<NextResponse>;

const routes: { name: string; path: string; GET: Handler; POST: Handler }[] = [
  {
    name: "id-retention purge",
    path: "/api/account/id-retention-sweep",
    ...(await import("../../app/api/account/id-retention-sweep/route")),
  },
  {
    name: "deletion sweep",
    path: "/api/account/deletion-sweep",
    ...(await import("../../app/api/account/deletion-sweep/route")),
  },
  {
    name: "messages expiry sweep",
    path: "/api/messages/expiry-sweep",
    ...(await import("../../app/api/messages/expiry-sweep/route")),
  },
];

const SECRET = "account-sweep-secret";
const CRON = "cron-secret-value";

beforeEach(() => {
  stubs.runs = 0;
  stubs.fail = false;
  stubs.throws = false;
  process.env.DATABASE_URL = "postgres://test";
  process.env.ACCOUNT_SWEEP_SECRET = SECRET;
  process.env.CRON_SECRET = CRON;
});

afterEach(() => {
  delete process.env.DATABASE_URL;
  delete process.env.ACCOUNT_SWEEP_SECRET;
  delete process.env.CRON_SECRET;
});

describe.each(routes)("$name route", ({ path, GET, POST }) => {
  function request(method: "GET" | "POST", token?: string): NextRequest {
    return new NextRequest(`http://localhost${path}`, {
      method,
      headers: token ? { authorization: `Bearer ${token}` } : {},
    });
  }

  it.each(["GET", "POST"] as const)(
    "%s with ACCOUNT_SWEEP_SECRET runs the sweep",
    async (method) => {
      const handler = method === "GET" ? GET : POST;
      const res = await handler(request(method, SECRET));
      expect(res.status).toBe(200);
      expect(await res.json()).toMatchObject({ ok: true });
      expect(stubs.runs).toBe(1);
    },
  );

  it.each(["GET", "POST"] as const)(
    "%s with no bearer is 401 and runs nothing",
    async (method) => {
      const handler = method === "GET" ? GET : POST;
      const res = await handler(request(method));
      expect(res.status).toBe(401);
      expect(await res.json()).toMatchObject({ ok: false });
      expect(stubs.runs).toBe(0);
    },
  );

  it.each(["GET", "POST"] as const)(
    "%s with a wrong bearer of the same length is 401",
    async (method) => {
      const handler = method === "GET" ? GET : POST;
      const wrong = `${SECRET.slice(0, -1)}X`;
      expect((await handler(request(method, wrong))).status).toBe(401);
      expect(stubs.runs).toBe(0);
    },
  );

  it.each(["GET", "POST"] as const)(
    "%s with CRON_SECRET is 401: Vercel Cron's bearer is not accepted",
    async (method) => {
      const handler = method === "GET" ? GET : POST;
      expect((await handler(request(method, CRON))).status).toBe(401);
      expect(stubs.runs).toBe(0);
    },
  );

  it.each(["GET", "POST"] as const)(
    "%s is 503 disabled when ACCOUNT_SWEEP_SECRET is unset, even with CRON_SECRET",
    async (method) => {
      delete process.env.ACCOUNT_SWEEP_SECRET;
      const handler = method === "GET" ? GET : POST;
      for (const token of [undefined, CRON, SECRET]) {
        const res = await handler(request(method, token));
        expect(res.status).toBe(503);
        expect(await res.json()).toMatchObject({
          ok: false,
          status: "disabled",
        });
      }
      expect(stubs.runs).toBe(0);
    },
  );

  it("answers 500 when the sweep fails", async () => {
    stubs.fail = true;
    const res = await POST(request("POST", SECRET));
    expect(res.status).toBe(500);
    expect(await res.json()).toMatchObject({ ok: false });
  });

  it("answers 503 without a database, before running anything", async () => {
    delete process.env.DATABASE_URL;
    const res = await POST(request("POST", SECRET));
    expect(res.status).toBe(503);
    expect(await res.json()).toMatchObject({ status: "no_database" });
    expect(stubs.runs).toBe(0);
  });
});

describe("id-retention purge, when its reads throw", () => {
  const { POST, path } = routes[0]!;
  const request = (method: "POST", token: string) =>
    new NextRequest(`http://localhost${path}`, {
      method,
      headers: { authorization: `Bearer ${token}` },
    });

  it("answers 500 failed with its job name, not a bare error", async () => {
    stubs.throws = true;
    const errors = vi.spyOn(console, "error").mockImplementation(() => {});
    const res = await POST(request("POST", SECRET));
    expect(res.status).toBe(500);
    expect(await res.json()).toEqual({
      ok: false,
      job: "bio.id_retention_purge",
      status: "failed",
    });
    expect(errors).toHaveBeenCalledWith(
      expect.stringContaining("[id-retention-sweep] failed: db down"),
    );
    errors.mockRestore();
  });
});
