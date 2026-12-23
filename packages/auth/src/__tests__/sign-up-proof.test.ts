import { beforeEach, describe, expect, it, vi } from "vitest";
import { betterAuth } from "better-auth";
import { memoryAdapter } from "better-auth/adapters/memory";

// Who may keep the password when an email is confirmed. Runs the real Better
// Auth sign-up, verification and sign-in over in-memory tables. The SQL deletes
// are the one part replaced here, with the same effect on those tables.

type Row = Record<string, unknown>;
type Mail = { to: string; kind: string; url?: string };

const { tables, mails, state } = vi.hoisted(() => ({
  tables: {} as Record<string, Row[]>,
  mails: [] as Mail[],
  state: { failRemoval: false },
}));

vi.mock("../email", () => ({
  sendAuthEmail: async (_env: unknown, mail: Mail) => {
    mails.push(mail);
    return true;
  },
}));

vi.mock("@quagga/db", async () => {
  const actual = await vi.importActual<Record<string, unknown>>("@quagga/db");
  return {
    ...actual,
    cancelPendingDeletion: async () => ({ cancelled: false, email: null }),
  };
});

vi.mock("../sign-up-proof", async () => {
  const actual =
    await vi.importActual<Record<string, unknown>>("../sign-up-proof");
  return {
    ...actual,
    removeUnprovenWaysIn: async (userId: string) => {
      if (state.failRemoval) throw new Error("database down");
      const hadPassword = tables.account!.some(
        (r) => r.userId === userId && r.providerId === "credential",
      );
      for (const name of ["account", "session", "passkey", "twoFactor"]) {
        tables[name] = tables[name]!.filter((r) => r.userId !== userId);
      }
      return { hadPassword };
    },
  };
});

const { buildAuthOptions } = await import("../config");

const BASE = "http://localhost:3000";
const EMAIL = "alice@example.com";
const PASSWORD = "a-long-enough-password";

function makeAuth() {
  const options = buildAuthOptions({
    BETTER_AUTH_SECRET: "test-secret-0123456789-0123456789-abc",
    BETTER_AUTH_URL: BASE,
    RESEND_API_KEY: "re_test",
  });
  return betterAuth({
    ...options,
    database: memoryAdapter(tables),
    rateLimit: { enabled: false },
  });
}

let auth: ReturnType<typeof makeAuth>;

function post(path: string, body: Row): Promise<Response> {
  return auth.handler(
    new Request(`${BASE}/api/auth${path}`, {
      method: "POST",
      headers: { "content-type": "application/json", origin: BASE },
      body: JSON.stringify(body),
    }),
  );
}

/** Sign up; returns the cookies that browser now holds. */
async function signUp(email = EMAIL): Promise<string> {
  const res = await post("/sign-up/email", {
    email,
    password: PASSWORD,
    name: "Alice",
  });
  expect(res.status).toBe(200);
  return res.headers
    .getSetCookie()
    .map((c) => c.split(";")[0])
    .join("; ");
}

function openLink(cookie?: string): Promise<Response> {
  const url = mails.find((m) => m.kind === "verify")?.url;
  if (!url) throw new Error("no verification email was sent");
  return auth.handler(
    new Request(url, cookie ? { headers: { cookie } } : undefined),
  );
}

const passwordSignIn = async () =>
  (await post("/sign-in/email", { email: EMAIL, password: PASSWORD })).status;
const confirmed = () => tables.user![0]!.emailVerified;
const kinds = () => mails.map((m) => m.kind);

beforeEach(() => {
  for (const name of [
    "user",
    "account",
    "session",
    "verification",
    "passkey",
    "twoFactor",
    "rateLimit",
  ]) {
    tables[name] = [];
  }
  mails.length = 0;
  state.failRemoval = false;
  auth = makeAuth();
});

describe("confirming an email", () => {
  it("keeps the password in the browser that signed up", async () => {
    const cookie = await signUp();
    expect(await passwordSignIn()).toBe(403); // not confirmed yet

    await openLink(cookie);

    expect(confirmed()).toBe(true);
    expect(await passwordSignIn()).toBe(200);
    expect(kinds()).not.toContain("password-removed");
  });

  it("removes the password when the link is opened anywhere else", async () => {
    await signUp();

    const res = await openLink();

    expect(confirmed()).toBe(true);
    // The person who opened the link is signed in...
    expect(res.headers.getSetCookie().join()).toContain("session_token");
    // ...and the password chosen before is dead.
    expect(await passwordSignIn()).toBe(401);
    expect(mails.at(-1)).toEqual({ to: EMAIL, kind: "password-removed" });
  });

  it("does not accept another account's cookie, or a forged one", async () => {
    await signUp();
    const other = await signUp("ren@example.com");
    const name = other.split("=")[0];

    await openLink(other);
    expect(await passwordSignIn()).toBe(401);

    tables.user![0]!.emailVerified = false;
    mails.splice(1);
    tables.account!.push({
      userId: tables.user![0]!.id,
      providerId: "credential",
    });
    await openLink(`${name}=${tables.user![0]!.id}`);
    expect(kinds()).toContain("password-removed");
  });

  it("leaves the email unconfirmed when the removal fails", async () => {
    await signUp();
    state.failRemoval = true;

    await openLink().catch(() => undefined);

    expect(confirmed()).toBe(false);
    expect(await passwordSignIn()).toBe(403);
  });

  it("lets the owner choose a new password afterwards", async () => {
    await signUp();
    await openLink();
    await post("/request-password-reset", { email: EMAIL, redirectTo: "/" });
    const url = mails.find((m) => m.kind === "reset")!.url!;
    const token = new URL(url).pathname.split("/").at(-1);

    const newPassword = "the-owners-own-password";
    expect((await post("/reset-password", { newPassword, token })).status).toBe(
      200,
    );

    const res = await post("/sign-in/email", {
      email: EMAIL,
      password: newPassword,
    });
    expect(res.status).toBe(200);
    expect(await passwordSignIn()).toBe(401);
  });

  it("sets the same cookie for a known and an unknown address", async () => {
    const first = await signUp();
    const second = await signUp();
    expect(second.split("=")[0]).toBe(first.split("=")[0]);
    expect(second.length).toBe(first.length);
    expect(tables.user).toHaveLength(1);
  });
});
