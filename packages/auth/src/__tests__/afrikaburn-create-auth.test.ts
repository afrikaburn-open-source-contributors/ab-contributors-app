import { describe, it, expect, beforeEach, vi } from "vitest";

// createAuth HANDS THE TAKE-BACK A REAL SESSION READER.
//
// The take-back decides "inside or outside the account" by reading the
// requester's session from the very instance the options build. buildAuthOptions
// cannot do that itself (the instance does not exist yet), so createAuth passes
// a late-bound reader. If that wiring were lost, buildAuthOptions would fall
// back to "everything is outside" — the safe side, and therefore SILENT: every
// person who signs up with AfrikaBurn and confirms in the same browser would
// lose their connection, and no security test would go red.
//
// The reader must also skip the cookie cache: a session revoked a minute ago
// is still in a signed cookie for up to five minutes, and it must not count
// as "inside the account".
//
// `betterAuth` itself is stubbed here (only here), so the options createAuth
// built can be captured and the instance's getSession observed. ../email and
// ../afrikaburn-store are stubbed as in afrikaburn-config.test.ts.

const { betterAuth, getSession, store } = vi.hoisted(() => {
  const getSession = vi.fn();
  return {
    getSession,
    betterAuth: vi.fn((options: unknown) => ({ options, api: { getSession } })),
    store: {
      removeWaysIn: vi.fn(async () => ({
        afrikaburnConnections: 1,
        passkeys: 0,
        twoFactor: false,
        sessions: 1,
      })),
      endAllSessions: vi.fn(async () => undefined),
      recordAuthSecurityEvent: vi.fn(async () => true),
    },
  };
});

vi.mock("better-auth", async () => {
  const actual = await vi.importActual<Record<string, unknown>>("better-auth");
  return { ...actual, betterAuth };
});
vi.mock("../email", () => ({ sendAuthEmail: vi.fn(async () => true) }));
vi.mock("../afrikaburn-store", () => store);

const { createAuth } = await import("../config");

const AB = {
  RESEND_API_KEY: "re_test",
  AFRIKABURN_OIDC_ISSUER: "https://login.example.test/realms/burners",
  AFRIKABURN_OIDC_CLIENT_ID: "contributors",
  AFRIKABURN_OIDC_CLIENT_SECRET: "s3cret",
};
const OWNER = {
  id: "auth-1",
  email: "owner@example.test",
  emailVerified: false,
};
const REQUEST = new Request("https://app.example.test/api/auth/verify-email", {
  headers: { cookie: "quagga.session_token=abc" },
});

function verifyHook(instance: unknown) {
  return (
    instance as {
      options: {
        emailVerification: {
          beforeEmailVerification: (
            u: typeof OWNER,
            r?: Request,
          ) => Promise<void>;
        };
      };
    }
  ).options.emailVerification.beforeEmailVerification;
}

beforeEach(() => {
  vi.clearAllMocks();
  vi.spyOn(console, "warn").mockImplementation(() => {});
});

describe("createAuth", () => {
  it("reads the requester's session from its own instance, bypassing the cookie cache", async () => {
    getSession.mockResolvedValue({ user: { id: "auth-1" } });
    const instance = createAuth(AB);

    await verifyHook(instance)(OWNER, REQUEST);

    expect(getSession).toHaveBeenCalledWith({
      headers: REQUEST.headers,
      query: { disableCookieCache: true },
    });
    // Same account: inside, so nothing is removed.
    expect(store.removeWaysIn).not.toHaveBeenCalled();
  });

  it("treats another account's session as outside", async () => {
    getSession.mockResolvedValue({ user: { id: "pre-claimer" } });
    await verifyHook(createAuth(AB))(OWNER, REQUEST);
    expect(store.removeWaysIn).toHaveBeenCalledWith("auth-1", "verify");
  });
});
