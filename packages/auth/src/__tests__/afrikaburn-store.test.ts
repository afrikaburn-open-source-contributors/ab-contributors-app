import { describe, it, expect, beforeEach, afterEach, vi } from "vitest";
import { getTableName, type SQL } from "drizzle-orm";
import { PgDialect } from "drizzle-orm/pg-core";
import { schema } from "@quagga/db";
import type { Database } from "@quagga/db";
import { SecurityEventLogKind } from "@quagga/types";

// THE DATABASE SIDE OF THE TAKE-BACK, AND OF THE CALLBACK'S SECURITY EVENT.
//
// `removeWaysIn` is a DELETE against `account` that runs on a request from
// someone who is, by definition, not signed in to the account. Its WHERE clause
// is the most important line in the feature: drop the provider filter and the
// owner's own password (`credential`) and Google rows go too, and the account
// is locked for good. So the WHERE clauses are rendered to SQL with drizzle's
// real Postgres dialect and asserted, parameters and all — a fake that only
// checked "delete was called" would stay green through exactly that mistake.
//
// One module boundary is stubbed, as in account-reads.test.ts: @quagga/db's
// `createHttpDb`, via importActual. `schema` and drizzle's `eq`/`and` stay
// REAL, so the rendered SQL is the SQL the driver would get. Whether Postgres
// then deletes the right rows is a question for `pnpm e2e:local`.

/** One chained call on a query chain. */
type Call = { method: string; args: unknown[] };

/** Every query chain started, in order, with its calls. */
let chains: Call[][] = [];
/** What each awaited chain resolves to, in order. */
let results: unknown[] = [];
/** When set, the Nth awaited chain (0-based) rejects with this. */
let failAt: { index: number; error: unknown } | null = null;

function fakeDb(): Database {
  const start =
    (method: string) =>
    (...args: unknown[]) => {
      const index = chains.length;
      const calls: Call[] = [{ method, args }];
      chains.push(calls);
      const chain: Record<string, unknown> = {};
      for (const m of [
        "where",
        "returning",
        "from",
        "limit",
        "set",
        "values",
        "onConflictDoNothing",
      ]) {
        chain[m] = (...a: unknown[]) => {
          calls.push({ method: m, args: a });
          return chain;
        };
      }
      chain.then = (
        res: (v: unknown) => unknown,
        rej: (e: unknown) => unknown,
      ) =>
        (failAt?.index === index
          ? Promise.reject(failAt.error)
          : Promise.resolve(results[index] ?? [])
        ).then(res, rej);
      return chain;
    };
  return {
    delete: start("delete"),
    select: start("select"),
    update: start("update"),
    insert: start("insert"),
  } as unknown as Database;
}

vi.mock("@quagga/db", async () => {
  const actual = await vi.importActual<Record<string, unknown>>("@quagga/db");
  return { ...actual, createHttpDb: () => fakeDb() };
});

const {
  endAllSessions,
  pendingLinkPattern,
  recordAuthSecurityEvent,
  removeWaysIn,
} = await import("../afrikaburn-store");

const dialect = new PgDialect();
function rendered(sql: unknown): { sql: string; params: unknown[] } {
  return dialect.sqlToQuery(sql as SQL);
}
function arg(chain: Call[] | undefined, method: string): unknown {
  return chain?.find((c) => c.method === method)?.args[0];
}
function tableOf(chain: Call[] | undefined): string {
  return getTableName(chain?.[0]?.args[0] as never);
}

beforeEach(() => {
  chains = [];
  results = [];
  failAt = null;
});

afterEach(() => {
  vi.restoreAllMocks();
});

describe("removeWaysIn", () => {
  it("deletes ONLY the afrikaburn account rows of this user", async () => {
    await removeWaysIn("auth-1", "reset");
    expect(chains[0]?.[0]?.method).toBe("delete");
    expect(tableOf(chains[0])).toBe(getTableName(schema.account));
    const where = rendered(arg(chains[0], "where"));
    // Both filters, joined by AND: the owner's credential and Google rows
    // must survive.
    expect(where.sql).toMatch(/"user_id" = \$1 and .*"provider_id" = \$2/);
    expect(where.params).toEqual(["auth-1", "afrikaburn"]);
  });

  it("deletes passkeys and the two-factor row, turns the flag off, and ends every session", async () => {
    await removeWaysIn("auth-1", "reset");
    const deleted = chains
      .filter((c) => c[0]?.method === "delete")
      .map(tableOf);
    expect(deleted).toEqual([
      getTableName(schema.account),
      getTableName(schema.passkey),
      getTableName(schema.twoFactor),
      getTableName(schema.session),
      getTableName(schema.verification),
    ]);
    // Every one of them scoped to this user alone: by id, or for the
    // pending-connect state rows, by the user id inside the stored state.
    for (const c of chains.slice(0, -1)) {
      expect(rendered(arg(c, "where")).params[0]).toBe("auth-1");
    }
    expect(rendered(arg(chains.at(-1), "where")).params[0]).toBe(
      '%"userId":"auth-1"%',
    );
    const update = chains.find((c) => c[0]?.method === "update");
    expect(tableOf(update)).toBe(getTableName(schema.user));
    expect(arg(update, "set")).toEqual({ twoFactorEnabled: false });
  });

  it("counts what it removed", async () => {
    results = [
      [{ id: "a1" }], // afrikaburn connections
      [{ id: "p1" }, { id: "p2" }], // passkeys
      [{ enabled: false }], // the twoFactorEnabled flag
      [], // twoFactor rows
      [], // update user
      [{ id: "s1" }, { id: "s2" }, { id: "s3" }], // sessions
    ];
    await expect(removeWaysIn("auth-1", "reset")).resolves.toEqual({
      afrikaburnConnections: 1,
      passkeys: 2,
      twoFactor: false,
      sessions: 3,
      password: false,
    });
  });

  it("reports two-factor from either the row or the flag", async () => {
    // A flag left on with no row (or the reverse) is still a lock the
    // pre-claimer could use against the owner; either one is news.
    results = [[], [], [{ enabled: true }], [], [], []];
    expect((await removeWaysIn("auth-1", "reset")).twoFactor).toBe(true);

    chains = [];
    results = [[], [], [], [{ id: "t1" }], [], []];
    expect((await removeWaysIn("auth-1", "reset")).twoFactor).toBe(true);
  });

  // THE PASSWORD (Spec 08 take-back list). The verification link does not
  // replace the password the way a reset does, so a password set by whoever
  // used the account before it was confirmed would survive the take-back.
  describe("the password, on the verification-link path", () => {
    /** Results for the seven fixed statements, then the credential delete. */
    const inUse = [
      [{ id: "a1" }], // an afrikaburn connection
      [],
      [{ enabled: false }],
      [],
      [],
      [],
      [], // pending connects
      [{ id: "c1" }], // the credential row
    ];

    it("removes ONLY this user's credential row once the account was in use", async () => {
      results = inUse;
      const removed = await removeWaysIn("auth-1", "verify");
      expect(removed.password).toBe(true);
      const last = chains.at(-1);
      expect(last?.[0]?.method).toBe("delete");
      expect(tableOf(last)).toBe(getTableName(schema.account));
      const where = rendered(arg(last, "where"));
      expect(where.sql).toMatch(/"user_id" = \$1 and .*"provider_id" = \$2/);
      expect(where.params).toEqual(["auth-1", "credential"]);
    });

    it("counts a live session alone as in use", async () => {
      // Sign-up signs nobody in while confirmation is required, so a session
      // on an unconfirmed account means someone was in it.
      results = [[], [], [], [], [], [{ id: "s1" }], [], [{ id: "c1" }]];
      expect((await removeWaysIn("auth-1", "verify")).password).toBe(true);
    });

    it("keeps the password of a plain email sign-up nobody is signed in to", async () => {
      // This is every ordinary confirmation: deleting here would cost every
      // new account its password.
      results = [];
      const removed = await removeWaysIn("auth-1", "verify");
      expect(removed.password).toBe(false);
      expect(chains.filter((c) => c[0]?.method === "delete")).toHaveLength(5);
    });

    it("never touches the password on a reset, which has just set the owner's own", async () => {
      results = inUse;
      const removed = await removeWaysIn("auth-1", "reset");
      expect(removed.password).toBe(false);
      expect(chains.filter((c) => c[0]?.method === "delete")).toHaveLength(5);
    });
  });

  it("throws when any statement fails, and stops there", async () => {
    // The caller reads a throw as "the take-back did not happen" and keeps the
    // email unconfirmed; swallowing it here would confirm a half-cleaned
    // account.
    failAt = { index: 1, error: new Error("passkey delete failed") };
    await expect(removeWaysIn("auth-1", "reset")).rejects.toThrow(
      "passkey delete failed",
    );
    expect(chains).toHaveLength(2);
  });
});

describe("endAllSessions", () => {
  it("deletes every session of this user and nothing else", async () => {
    await endAllSessions("auth-1");
    expect(chains).toHaveLength(1);
    expect(tableOf(chains[0])).toBe(getTableName(schema.session));
    expect(rendered(arg(chains[0], "where")).params).toEqual(["auth-1"]);
  });
});

describe("recordAuthSecurityEvent", () => {
  const KIND = SecurityEventLogKind.enum.afrikaburn_connected;
  const LIVE_ROW = {
    id: "user-uuid-1",
    email: "a@example.test",
    sanitizedAt: null,
  };

  function insertedEvent(): unknown {
    const c = chains.find(
      (ch) =>
        ch[0]?.method === "insert" &&
        tableOf(ch) === getTableName(schema.securityEvents),
    );
    return arg(c, "values");
  }

  it("creates the users row if needed, then appends the event in OUR id space", async () => {
    // The callback can be the account's very first moment, before any app has
    // created the `users` row the event hangs off.
    results = [[], [LIVE_ROW], []];
    const headers = new Headers({
      "x-forwarded-for": "203.0.113.7, 10.0.0.1",
      "user-agent": "Firefox",
    });

    await expect(
      recordAuthSecurityEvent(headers, "auth-1", "a@example.test", KIND),
    ).resolves.toBe(true);

    expect(tableOf(chains[0])).toBe(getTableName(schema.users));
    expect(arg(chains[0], "values")).toEqual({
      authUserId: "auth-1",
      email: "a@example.test",
    });
    expect(chains[0]?.some((c) => c.method === "onConflictDoNothing")).toBe(
      true,
    );
    expect(rendered(arg(chains[1], "where")).params).toEqual(["auth-1"]);
    // userId is our uuid, never Better Auth's text id.
    expect(insertedEvent()).toEqual({
      userId: "user-uuid-1",
      kind: KIND,
      ip: "203.0.113.7",
      userAgent: "Firefox",
    });
  });

  it("falls back to x-real-ip, and to nulls with no headers", async () => {
    results = [[], [LIVE_ROW], []];
    await recordAuthSecurityEvent(
      new Headers({ "x-real-ip": "198.51.100.2" }),
      "auth-1",
      null,
      KIND,
    );
    expect(insertedEvent()).toMatchObject({
      ip: "198.51.100.2",
      userAgent: null,
    });

    chains = [];
    await recordAuthSecurityEvent(undefined, "auth-1", null, KIND);
    expect(insertedEvent()).toMatchObject({ ip: null, userAgent: null });
  });

  it("records nothing for a sanitized account, and nothing when no row resolves", async () => {
    // A deleted account must not grow new history.
    results = [[], [{ ...LIVE_ROW, sanitizedAt: new Date() }]];
    await expect(
      recordAuthSecurityEvent(undefined, "auth-1", null, KIND),
    ).resolves.toBe(false);
    expect(insertedEvent()).toBeUndefined();

    chains = [];
    results = [[], []];
    await expect(
      recordAuthSecurityEvent(undefined, "auth-1", null, KIND),
    ).resolves.toBe(false);
    expect(insertedEvent()).toBeUndefined();
  });

  it("never throws: a failed write resolves false and is logged with its kind", async () => {
    const error = vi.spyOn(console, "error").mockImplementation(() => {});
    failAt = { index: 2, error: new Error("insert refused") };
    results = [[], [LIVE_ROW]];

    await expect(
      recordAuthSecurityEvent(undefined, "auth-1", null, KIND),
    ).resolves.toBe(false);
    expect(error.mock.calls.flat().join("\n")).toMatch(
      /afrikaburn_connected not recorded: insert refused/,
    );

    error.mockClear();
    chains = [];
    failAt = { index: 0, error: "plain string failure" };
    await expect(
      recordAuthSecurityEvent(undefined, "auth-1", null, KIND),
    ).resolves.toBe(false);
    expect(error.mock.calls.flat().join("\n")).toMatch(/plain string failure/);
  });
});

// The take-back spends any connect still waiting at AfrikaBurn for this
// user. Better Auth stores that state as JSON naming `link.userId`, so the
// row is found by a LIKE on the stored value. A wildcard in the id must not
// widen the match to another user's pending connect.
describe("pendingLinkPattern", () => {
  it("matches the user id as it appears in Better Auth's stored state", () => {
    const stored = JSON.stringify({
      callbackURL: "/account",
      link: { userId: "abc123", email: "b@example.com" },
    });
    const pattern = pendingLinkPattern("abc123");
    expect(pattern).toBe('%"userId":"abc123"%');
    // Between the two % wildcards, the pattern must occur in the stored text.
    expect(stored.includes(pattern.slice(1, -1))).toBe(true);
    expect(stored.includes(pendingLinkPattern("abc12").slice(1, -1))).toBe(
      false,
    );
  });

  it("escapes LIKE wildcards in the id", () => {
    expect(pendingLinkPattern("a_b%c")).toBe('%"userId":"a\\_b\\%c"%');
  });
});
