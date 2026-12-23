import { beforeEach, describe, expect, it, vi } from "vitest";
import { drizzle } from "drizzle-orm/pg-proxy";

// The SQL that removes what was set up before an email was proved. Every
// statement must name one user: a delete without that filter would sign
// everybody out. Real drizzle builds the SQL; only the connection is replaced.

const statements: { sql: string; params: unknown[] }[] = [];
let accountRows: string[][] = [];

vi.mock("@quagga/db", async () => {
  const actual = await vi.importActual<Record<string, unknown>>("@quagga/db");
  return {
    ...actual,
    createHttpDb: () =>
      drizzle(async (sql, params) => {
        statements.push({ sql, params });
        return { rows: sql.includes('from "account"') ? accountRows : [] };
      }),
  };
});

const { hasSignUpProof, removeUnprovenWaysIn } =
  await import("../sign-up-proof");

beforeEach(() => {
  statements.length = 0;
  accountRows = [];
});

describe("removeUnprovenWaysIn", () => {
  it("clears every way in, for that one user only", async () => {
    await removeUnprovenWaysIn("user-1");

    const targets = statements.map(
      ({ sql }) => /^(?:delete from|update) "(\w+)"/.exec(sql)?.[1],
    );
    expect(targets.sort()).toEqual(
      ["account", "passkey", "session", "two_factor", "user"].sort(),
    );
    for (const { sql, params } of statements) {
      expect(sql).toMatch(/ where "\w+"\."(user_id|id)" = \$\d/);
      expect(params).toContain("user-1");
    }
  });

  it("reports a password only when there was one", async () => {
    accountRows = [["google"]];
    expect(await removeUnprovenWaysIn("user-1")).toEqual({
      hadPassword: false,
    });
    accountRows = [["google"], ["credential"]];
    expect(await removeUnprovenWaysIn("user-1")).toEqual({ hadPassword: true });
  });
});

describe("hasSignUpProof", () => {
  it("is false without a request, a cookie, or the right cookie", () => {
    const check = (request?: Request) =>
      hasSignUpProof(request, "user-1", "secret", "quagga");
    const url = "https://app.test/";
    expect(check()).toBe(false);
    expect(check(new Request(url))).toBe(false);
    expect(check(new Request(url, { headers: { cookie: "a=b" } }))).toBe(false);
  });
});
