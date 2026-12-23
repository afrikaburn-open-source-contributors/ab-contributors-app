import { describe, it, expect, beforeEach, afterEach, vi } from "vitest";
import { APIError } from "better-auth/api";

import type { RemovedWaysIn } from "../afrikaburn-reclaim";

// SIGN IN WITH AFRIKABURN, AS WIRED INTO THE SHARED CONFIG (Spec 08
// §"Wiring", §"Tokens at rest", §"Security events", §"Second factor",
// §"Taking the account back").
//
// afrikaburn.ts and afrikaburn-reclaim.ts are tested on their own; this file
// proves config.ts actually CALLS them, with the right arguments, in the
// right place — and only when the provider is configured. That second half
// matters as much as the first: every hook here keys off a provider id or a
// route, so a wiring mistake does not fail loudly, it either applies the
// AfrikaBurn rules to Google (stripping Google's tokens, refusing Google
// links) or silently skips them for AfrikaBurn. Each AfrikaBurn assertion is
// therefore paired with the same call for Google, or with the provider off.
//
// Two module boundaries are stubbed, as in auth-hooks.test.ts: ../email (so
// nothing is sent) and ../afrikaburn-store (so nothing needs Postgres).
// afrikaburn.ts and afrikaburn-reclaim.ts stay REAL: the point is that the
// real decision runs inside the real hook.

const { sendAuthEmail, store } = vi.hoisted(() => ({
  sendAuthEmail: vi.fn(async () => true),
  store: {
    removeWaysIn: vi.fn(),
    endAllSessions: vi.fn(async () => undefined),
    recordAuthSecurityEvent: vi.fn(async () => true),
  },
}));

vi.mock("../email", () => ({ sendAuthEmail }));
vi.mock("../afrikaburn-store", () => store);

const { buildAuthOptions } = await import("../config");
const { OAUTH2_CALLBACK_PATH, STRIPPED_TOKEN_FIELDS } =
  await import("../afrikaburn");

const AB = {
  RESEND_API_KEY: "re_test",
  AFRIKABURN_OIDC_ISSUER: "https://login.example.test/realms/burners",
  AFRIKABURN_OIDC_CLIENT_ID: "contributors",
  AFRIKABURN_OIDC_CLIENT_SECRET: "s3cret",
};
/** The local Keycloak shape: provider on, no email provider. */
const AB_LOCAL = {
  AFRIKABURN_OIDC_ISSUER: "http://localhost:8080/realms/test",
  AFRIKABURN_OIDC_CLIENT_ID: "contributors",
  AFRIKABURN_OIDC_CLIENT_SECRET: "s3cret",
  AFRIKABURN_E2E_WITHOUT_EMAIL: "true",
};

const ATTACHED: RemovedWaysIn = {
  afrikaburnConnections: 1,
  passkeys: 1,
  twoFactor: true,
  sessions: 2,
  password: true,
};
const NOTHING: RemovedWaysIn = {
  afrikaburnConnections: 0,
  passkeys: 0,
  twoFactor: false,
  sessions: 0,
  password: false,
};

const CALLBACK_CTX = {
  path: OAUTH2_CALLBACK_PATH,
  params: { providerId: "afrikaburn" },
  headers: new Headers({ "user-agent": "Firefox" }),
};

const OWNER = {
  id: "auth-1",
  email: "owner@example.test",
  emailVerified: false,
};
const REQUEST = new Request("https://app.example.test/api/auth/verify-email");

/** Narrow away the "provider off" shape so the hooks can be called. */
function configured(
  env: Record<string, string> = AB,
  getSession?: () => Promise<unknown>,
) {
  const options = buildAuthOptions(
    env,
    getSession ? { getSession: getSession as never } : {},
  );
  const account = (options.databaseHooks as { account?: unknown }).account as {
    create: {
      before: (a: Record<string, unknown>) => Promise<unknown>;
      after: (a: Record<string, unknown>, ctx: unknown) => Promise<void>;
    };
    update: {
      before: (d: Record<string, unknown>, ctx: unknown) => Promise<unknown>;
    };
  };
  const session = options.databaseHooks.session.create as {
    before?: (s: { userId: string }, ctx: unknown) => Promise<void>;
  };
  const verify = (
    options.emailVerification as {
      beforeEmailVerification?: (u: typeof OWNER, r?: Request) => Promise<void>;
    }
  ).beforeEmailVerification;
  return { options, account, session, verify };
}

beforeEach(() => {
  vi.clearAllMocks();
  store.removeWaysIn.mockResolvedValue(ATTACHED);
  store.recordAuthSecurityEvent.mockResolvedValue(true);
  sendAuthEmail.mockResolvedValue(true);
});

afterEach(() => {
  vi.restoreAllMocks();
});

// --- What switches on --------------------------------------------------------

describe("the AfrikaBurn wiring switches on only when configured", () => {
  const pluginIds = (env: Record<string, string>) =>
    buildAuthOptions(env).plugins.map((p) => p.id);

  it("adds the generic OAuth plugin only with all three values AND an email provider", () => {
    expect(pluginIds({})).not.toContain("generic-oauth");
    expect(pluginIds({ ...AB, RESEND_API_KEY: "" })).not.toContain(
      "generic-oauth",
    );
    expect(pluginIds(AB)).toContain("generic-oauth");
    // The existing plugins are untouched either way.
    expect(pluginIds(AB)).toEqual(
      expect.arrayContaining(["two-factor", "passkey"]),
    );
  });

  it("hands the plugin the AfrikaBurn provider entry", () => {
    const plugin = buildAuthOptions(AB).plugins.find(
      (p) => p.id === "generic-oauth",
    ) as {
      options: {
        config: { providerId: string; issuer: string; clientId: string }[];
      };
    };
    expect(plugin.options.config).toHaveLength(1);
    expect(plugin.options.config[0]).toMatchObject({
      providerId: "afrikaburn",
      issuer: AB.AFRIKABURN_OIDC_ISSUER,
      clientId: "contributors",
    });
  });

  it("installs request hooks only when configured", () => {
    // With no provider, a before-hook on every request is pure overhead and
    // one more thing that can break sign-in for everyone.
    expect(buildAuthOptions({}).hooks).toBeUndefined();
    const hooks = buildAuthOptions(AB).hooks;
    expect(hooks?.before).toBeTypeOf("function");
    expect(hooks?.after).toBeTypeOf("function");
  });

  it("installs no account hooks and no session before-hook when off", () => {
    const off = buildAuthOptions({ RESEND_API_KEY: "re_test" });
    expect("account" in off.databaseHooks).toBe(false);
    expect("before" in off.databaseHooks.session.create).toBe(false);
    // The deletion-rescue hook is never gated on AfrikaBurn.
    expect(off.databaseHooks.session.create.after).toBeTypeOf("function");
    expect(configured().options.databaseHooks.session.create.after).toBeTypeOf(
      "function",
    );
  });

  it("never adds afrikaburn to the trusted providers (implicit linking stays off)", () => {
    expect(
      configured().options.account.accountLinking.trustedProviders,
    ).toEqual(["google"]);
  });
});

// --- Tokens at rest ----------------------------------------------------------

describe("account.create.before strips AfrikaBurn tokens (SEC-014)", () => {
  const row = (providerId: string) => ({
    providerId,
    accountId: "sub-123",
    userId: "auth-1",
    accessToken: "at",
    refreshToken: "rt",
    idToken: "it",
    accessTokenExpiresAt: new Date(),
    refreshTokenExpiresAt: new Date(),
  });

  it("drops every token for afrikaburn and keeps the rest of the row", async () => {
    expect(await configured().account.create.before(row("afrikaburn"))).toEqual(
      {
        data: {
          providerId: "afrikaburn",
          accountId: "sub-123",
          userId: "auth-1",
          ...STRIPPED_TOKEN_FIELDS,
        },
      },
    );
  });

  it("leaves a Google row untouched", async () => {
    // Google's refresh token is used; stripping it would break Google links.
    expect(
      await configured().account.create.before(row("google")),
    ).toBeUndefined();
  });
});

describe("account.update.before strips tokens only on the AfrikaBurn callback", () => {
  const update = { accessToken: "at", idToken: "it", scope: "openid" };

  it("strips on the afrikaburn callback route", async () => {
    expect(
      await configured().account.update.before(update, CALLBACK_CTX),
    ).toEqual({
      data: { scope: "openid", ...STRIPPED_TOKEN_FIELDS },
    });
  });

  it("leaves other routes and the Google callback alone", async () => {
    const { account } = configured();
    expect(
      await account.update.before(update, {
        path: OAUTH2_CALLBACK_PATH,
        params: { providerId: "google" },
      }),
    ).toBeUndefined();
    expect(
      await account.update.before(update, {
        path: "/callback/:id",
        params: { id: "google" },
      }),
    ).toBeUndefined();
    expect(await account.update.before(update, undefined)).toBeUndefined();
  });
});

// --- Security events ---------------------------------------------------------

describe("account.create.after records the connection", () => {
  it("records afrikaburn_connected with the request headers", async () => {
    await configured().account.create.after(
      { providerId: "afrikaburn", userId: "auth-1" },
      CALLBACK_CTX,
    );
    expect(store.recordAuthSecurityEvent).toHaveBeenCalledWith(
      CALLBACK_CTX.headers,
      "auth-1",
      null,
      "afrikaburn_connected",
    );
  });

  it("falls back to the request's headers, then to none", async () => {
    const { account } = configured();
    const request = new Request("https://app.example.test/cb", {
      headers: { "user-agent": "Safari" },
    });
    await account.create.after(
      { providerId: "afrikaburn", userId: "auth-1" },
      { request },
    );
    expect(store.recordAuthSecurityEvent).toHaveBeenLastCalledWith(
      request.headers,
      "auth-1",
      null,
      "afrikaburn_connected",
    );
    await account.create.after(
      { providerId: "afrikaburn", userId: "auth-1" },
      null,
    );
    expect(store.recordAuthSecurityEvent).toHaveBeenLastCalledWith(
      undefined,
      "auth-1",
      null,
      "afrikaburn_connected",
    );
  });

  it("records nothing for a Google or password account", async () => {
    const { account } = configured();
    await account.create.after(
      { providerId: "google", userId: "auth-1" },
      CALLBACK_CTX,
    );
    await account.create.after(
      { providerId: "credential", userId: "auth-1" },
      CALLBACK_CTX,
    );
    expect(store.recordAuthSecurityEvent).not.toHaveBeenCalled();
  });
});

// --- Second factor -----------------------------------------------------------

describe("session.create.before refuses two-factor accounts on the AfrikaBurn callback", () => {
  const withUser = (
    twoFactorEnabled: boolean,
    path = OAUTH2_CALLBACK_PATH,
  ) => ({
    ...CALLBACK_CTX,
    path,
    context: {
      internalAdapter: {
        findUserById: vi.fn(async () => ({ twoFactorEnabled })),
      },
    },
  });

  it("throws the two_factor_account APIError for a 2FA user", async () => {
    const before = configured().session.before!;
    const err = await before({ userId: "auth-1" }, withUser(true)).catch(
      (e: unknown) => e,
    );
    expect(err).toBeInstanceOf(APIError);
    expect((err as APIError).body?.code).toBe("two_factor_account");
  });

  it("lets a user without 2FA, and a 2FA user on another route, through", async () => {
    const before = configured().session.before!;
    await expect(
      before({ userId: "auth-1" }, withUser(false)),
    ).resolves.toBeUndefined();
    await expect(
      before({ userId: "auth-1" }, withUser(true, "/sign-in/email")),
    ).resolves.toBeUndefined();
  });
});

// --- Taking the account back: the verification link ---------------------------

describe("emailVerification.beforeEmailVerification runs the take-back", () => {
  it("removes, records and notifies when the link is opened with no session", async () => {
    await configured().verify!(OWNER, REQUEST);
    expect(store.removeWaysIn).toHaveBeenCalledWith("auth-1", "verify");
    expect(store.recordAuthSecurityEvent).toHaveBeenCalledWith(
      REQUEST.headers,
      "auth-1",
      "owner@example.test",
      "account_reclaimed",
    );
    expect(sendAuthEmail).toHaveBeenCalledWith(expect.anything(), {
      to: "owner@example.test",
      kind: "account-reclaimed",
      passwordRemoved: true,
    });
  });

  it("treats a missing request as outside", async () => {
    const getSession = vi.fn(async () => ({ user: { id: "auth-1" } }));
    await configured(AB, getSession).verify!(OWNER, undefined);
    expect(getSession).not.toHaveBeenCalled();
    expect(store.removeWaysIn).toHaveBeenCalled();
  });

  it("keeps everything when the requester's session is this same account", async () => {
    const getSession = vi.fn(async () => ({ user: { id: "auth-1" } }));
    await configured(AB, getSession).verify!(OWNER, REQUEST);
    expect(getSession).toHaveBeenCalledWith(REQUEST.headers);
    expect(store.removeWaysIn).not.toHaveBeenCalled();
    expect(sendAuthEmail).not.toHaveBeenCalled();
  });

  it("counts another user's session, no session, or a failing lookup as outside", async () => {
    // Another account's session is the pre-claimer's own browser: it must not
    // count as the owner.
    for (const getSession of [
      vi.fn(async () => ({ user: { id: "someone-else" } })),
      vi.fn(async () => null),
      vi.fn(async () => Promise.reject(new Error("db down"))),
    ]) {
      store.removeWaysIn.mockClear();
      await configured(AB, getSession).verify!(OWNER, REQUEST);
      expect(store.removeWaysIn).toHaveBeenCalledWith("auth-1", "verify");
    }
  });

  it("throws when the removal fails, so the email stays unconfirmed", async () => {
    store.removeWaysIn.mockRejectedValue(new Error("db down"));
    await expect(configured().verify!(OWNER, REQUEST)).rejects.toThrow(
      "db down",
    );
  });

  it("throws when the event cannot be recorded or the notice cannot be sent", async () => {
    store.recordAuthSecurityEvent.mockResolvedValueOnce(false);
    await expect(configured().verify!(OWNER, REQUEST)).rejects.toMatchObject({
      step: "record",
    });
    sendAuthEmail.mockResolvedValueOnce(false);
    await expect(configured().verify!(OWNER, REQUEST)).rejects.toMatchObject({
      step: "notify",
    });
  });

  it("accepts a console-logged notice only when there is no email provider (local Keycloak)", async () => {
    sendAuthEmail.mockResolvedValue(false);
    await expect(
      configured(AB_LOCAL).verify!(OWNER, REQUEST),
    ).resolves.toBeUndefined();
    expect(store.removeWaysIn).toHaveBeenCalled();
  });

  it("does nothing for an already-confirmed email", async () => {
    await configured().verify!({ ...OWNER, emailVerified: true }, REQUEST);
    expect(store.removeWaysIn).not.toHaveBeenCalled();
  });
});

// --- Taking the account back: password reset ---------------------------------

describe("emailAndPassword.onPasswordReset runs the take-back", () => {
  const reset = (
    env: Record<string, string>,
    user = OWNER,
    request?: Request,
  ) =>
    buildAuthOptions(env).emailAndPassword.onPasswordReset(
      { user } as never,
      request,
    );

  it("removes what a pre-claimer attached, then sends the reset notice", async () => {
    await reset(AB, OWNER, REQUEST);
    expect(store.removeWaysIn).toHaveBeenCalledWith("auth-1", "reset");
    expect(sendAuthEmail).toHaveBeenCalledWith(expect.anything(), {
      to: "owner@example.test",
      kind: "account-reclaimed",
      passwordRemoved: true,
    });
    expect(sendAuthEmail).toHaveBeenLastCalledWith(expect.anything(), {
      to: "owner@example.test",
      kind: "password-reset-completed",
    });
  });

  it("passes a missing emailVerified as unconfirmed", async () => {
    await reset(AB, { id: "auth-1", email: "owner@example.test" } as never);
    expect(store.removeWaysIn).toHaveBeenCalled();
  });

  it("on failure still ends every session and still sends the notice", async () => {
    // A reset does not confirm the email, so a failed take-back must not
    // block the reset itself; but it must still sign every device out.
    const error = vi.spyOn(console, "error").mockImplementation(() => {});
    store.removeWaysIn.mockRejectedValue(new Error("db down"));

    await expect(reset(AB, OWNER, REQUEST)).resolves.toBeUndefined();

    expect(store.endAllSessions).toHaveBeenCalledWith("auth-1");
    expect(error.mock.calls.flat().join("\n")).toMatch(
      /password reset failed: db down/,
    );
    expect(sendAuthEmail).toHaveBeenLastCalledWith(expect.anything(), {
      to: "owner@example.test",
      kind: "password-reset-completed",
    });
  });

  it("swallows a failing fallback and a non-Error throw", async () => {
    const error = vi.spyOn(console, "error").mockImplementation(() => {});
    store.removeWaysIn.mockRejectedValue("plain failure");
    store.endAllSessions.mockRejectedValueOnce(new Error("also down"));

    await expect(reset(AB, OWNER, REQUEST)).resolves.toBeUndefined();
    expect(error.mock.calls.flat().join("\n")).toMatch(/plain failure/);
    expect(sendAuthEmail).toHaveBeenLastCalledWith(expect.anything(), {
      to: "owner@example.test",
      kind: "password-reset-completed",
    });
  });

  it("removes nothing when ending sessions was all there was to do", async () => {
    store.removeWaysIn.mockResolvedValue(NOTHING);
    await reset(AB, OWNER, REQUEST);
    expect(store.recordAuthSecurityEvent).not.toHaveBeenCalled();
    expect(sendAuthEmail).toHaveBeenCalledTimes(1);
  });

  // Switching AfrikaBurn off is the documented rollback. It must not let a
  // pre-claimed account be confirmed with the pre-claimer's passkeys and
  // two-factor still attached, so the take-back stays on wherever email is.
  it("still runs the take-back when AfrikaBurn is off but email is on", async () => {
    await reset({ RESEND_API_KEY: "re_test" }, OWNER, REQUEST);
    expect(store.removeWaysIn).toHaveBeenCalledWith(OWNER.id, "reset");
  });

  it("runs no take-back with neither AfrikaBurn nor an email provider", async () => {
    await reset({}, OWNER, REQUEST);
    expect(store.removeWaysIn).not.toHaveBeenCalled();
    expect(sendAuthEmail).toHaveBeenCalledTimes(1);
  });

  it("keeps the verification take-back wired when AfrikaBurn is off but email is on", () => {
    expect(
      buildAuthOptions({ RESEND_API_KEY: "re_test" }).emailVerification,
    ).toHaveProperty("beforeEmailVerification");
    expect(buildAuthOptions({}).emailVerification).not.toHaveProperty(
      "beforeEmailVerification",
    );
  });
});
