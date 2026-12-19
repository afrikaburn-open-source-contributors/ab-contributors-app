import { describe, it, expect, beforeEach, vi } from "vitest";
import { APIError } from "better-auth/api";
import {
  AFRIKABURN_ERROR_PATH,
  AFRIKABURN_STALE_SESSION_CODE,
  AFRIKABURN_TWO_FACTOR_CODE,
  AFRIKABURN_UNCONFIRMED_ACCOUNT_CODE,
  describeAfrikaBurnError,
} from "@quagga/core";

// THE REQUEST HOOKS (Spec 08 §"Close the side doors", §"Fresh session for
// linking", §"Second factor", §"Error page").
//
// The provider entry decides HOW an AfrikaBurn sign-in is checked; these
// hooks decide which ROUTES can start one at all, and what reaches the person
// when one fails. Each is a single `if` on a path string, which is exactly
// the shape that breaks silently: Better Auth reports routes by TEMPLATE
// (`/oauth2/callback/:providerId`), so a hook written against the real URL
// never matches and every guard below becomes a no-op with nothing red.
//
// So every refusal is paired with the same request for a different provider
// (Google) or route, which MUST pass. A guard that refused everything would
// pass the refusal tests alone; a guard that refused nothing would pass the
// pass-through tests alone.
//
// One boundary is stubbed: better-auth/api's `getSessionFromCtx`, which reads
// the session from a real database. `APIError` and `createAuthMiddleware`
// stay real, so the codes asserted are the ones Better Auth would forward.

const { getSessionFromCtx } = vi.hoisted(() => ({
  getSessionFromCtx: vi.fn(),
}));

vi.mock("better-auth/api", async () => {
  const actual =
    await vi.importActual<Record<string, unknown>>("better-auth/api");
  return { ...actual, getSessionFromCtx };
});

const {
  OAUTH2_CALLBACK_PATH,
  STRIPPED_TOKEN_FIELDS,
  afrikaBurnAfterHook,
  afrikaBurnBeforeHook,
  isAfrikaBurnCallback,
  refuseTwoFactorAfrikaBurnSession,
  rememberCallbackEmail,
  rewriteNotLinkedLocation,
  twoFactorRefusal,
} = await import("../afrikaburn");

type HookCtx = Parameters<typeof afrikaBurnBeforeHook>[0];

const DAY = 24 * 60 * 60;

interface FakeCtxInput {
  path: string;
  body?: Record<string, unknown>;
  query?: Record<string, unknown>;
  params?: Record<string, unknown>;
  freshAge?: number;
  returned?: unknown;
  findUserByEmail?: ReturnType<typeof vi.fn>;
  findUserById?: ReturnType<typeof vi.fn>;
  findVerificationValue?: ReturnType<typeof vi.fn>;
  deleteVerificationByIdentifier?: ReturnType<typeof vi.fn>;
}

function ctx(input: FakeCtxInput): HookCtx {
  return {
    path: input.path,
    body: input.body,
    query: input.query,
    params: input.params,
    redirect: (url: string) => ({ redirectedTo: url }),
    context: {
      sessionConfig: { freshAge: input.freshAge ?? DAY },
      returned: input.returned,
      internalAdapter: {
        findUserByEmail: input.findUserByEmail ?? vi.fn(async () => null),
        findUserById: input.findUserById ?? vi.fn(async () => null),
        findVerificationValue:
          input.findVerificationValue ?? vi.fn(async () => null),
        deleteVerificationByIdentifier:
          input.deleteVerificationByIdentifier ?? vi.fn(async () => undefined),
      },
    },
  } as unknown as HookCtx;
}

function sessionCreated(secondsAgo: number, twoFactorEnabled = false) {
  return {
    session: { createdAt: new Date(Date.now() - secondsAgo * 1000) },
    user: { id: "u1", twoFactorEnabled },
  };
}

/** The thrown APIError's code, or "PASSED" when the hook did not throw. */
async function codeFor(c: HookCtx): Promise<string> {
  try {
    await afrikaBurnBeforeHook(c);
    return "PASSED";
  } catch (err) {
    expect(err).toBeInstanceOf(APIError);
    return (err as APIError).body?.code as string;
  }
}

beforeEach(() => {
  vi.clearAllMocks();
});

// --- The side doors ----------------------------------------------------------

describe("afrikaBurnBeforeHook closes the side doors", () => {
  it("refuses /sign-in/social and /link-social for afrikaburn", async () => {
    // `/sign-in/social` skips the prompt=login and errorCallbackURL we force
    // on the real route; it is how "password every time" was bypassable.
    for (const path of ["/sign-in/social", "/link-social"]) {
      expect(
        await codeFor(ctx({ path, body: { provider: "afrikaburn" } })),
      ).toBe("afrikaburn_route_refused");
    }
  });

  it("lets Google through both routes untouched", async () => {
    for (const path of ["/sign-in/social", "/link-social"]) {
      await expect(
        afrikaBurnBeforeHook(ctx({ path, body: { provider: "google" } })),
      ).resolves.toBeUndefined();
    }
  });

  it("ignores requests for other providers and other routes", async () => {
    await expect(
      afrikaBurnBeforeHook(
        ctx({ path: "/sign-in/oauth2", body: { providerId: "google" } }),
      ),
    ).resolves.toBeUndefined();
    await expect(
      afrikaBurnBeforeHook(
        ctx({ path: "/sign-in/email", body: { providerId: "afrikaburn" } }),
      ),
    ).resolves.toBeUndefined();
    await expect(
      afrikaBurnBeforeHook(ctx({ path: "/oauth2/link" })),
    ).resolves.toBeUndefined();
    expect(getSessionFromCtx).not.toHaveBeenCalled();
  });
});

describe("afrikaBurnBeforeHook on /sign-in/oauth2", () => {
  it("forces our error route, overriding whatever the browser sent", async () => {
    // An attacker-chosen errorCallbackURL would put raw library codes (or an
    // open redirect) in front of the person instead of our messages.
    const result = await afrikaBurnBeforeHook(
      ctx({
        path: "/sign-in/oauth2",
        body: {
          providerId: "afrikaburn",
          callbackURL: "/dashboard",
          errorCallbackURL: "https://evil.example/phish",
        },
      }),
    );
    expect(result).toEqual({
      context: {
        body: {
          providerId: "afrikaburn",
          callbackURL: "/dashboard",
          errorCallbackURL: AFRIKABURN_ERROR_PATH,
        },
      },
    });
    expect(AFRIKABURN_ERROR_PATH).toBe("/auth/afrikaburn-error");
  });
});

describe("afrikaBurnBeforeHook on /oauth2/link", () => {
  const link = (extra: Partial<FakeCtxInput> = {}) =>
    ctx({
      path: "/oauth2/link",
      body: { providerId: "afrikaburn", errorCallbackURL: "/elsewhere" },
      ...extra,
    });

  it("reads the session from the database, not the cookie cache", async () => {
    // A session revoked a minute ago must not be able to attach a login.
    getSessionFromCtx.mockResolvedValue(sessionCreated(60));
    await afrikaBurnBeforeHook(link());
    expect(getSessionFromCtx).toHaveBeenCalledWith(expect.anything(), {
      disableCookieCache: true,
    });
  });

  it("refuses a request with no session", async () => {
    getSessionFromCtx.mockResolvedValue(null);
    expect(await codeFor(link())).toBe("UNAUTHORIZED");
    getSessionFromCtx.mockResolvedValue({ user: { id: "u1" } });
    expect(await codeFor(link())).toBe("UNAUTHORIZED");
  });

  it("refuses a session older than freshAge", async () => {
    // A stolen long-lived cookie must not be enough to attach the thief's
    // AfrikaBurn login as a permanent way in.
    getSessionFromCtx.mockResolvedValue(sessionCreated(DAY + 60));
    expect(await codeFor(link())).toBe(AFRIKABURN_STALE_SESSION_CODE);
    // The boundary itself is stale (>=), matching /unlink-account.
    getSessionFromCtx.mockResolvedValue(sessionCreated(DAY));
    expect(await codeFor(link())).toBe(AFRIKABURN_STALE_SESSION_CODE);
  });

  it("gives the stale refusal the message the error page shows", async () => {
    getSessionFromCtx.mockResolvedValue(sessionCreated(DAY + 60));
    await expect(afrikaBurnBeforeHook(link())).rejects.toMatchObject({
      body: {
        code: AFRIKABURN_STALE_SESSION_CODE,
        message: describeAfrikaBurnError(AFRIKABURN_STALE_SESSION_CODE),
      },
    });
  });

  it("refuses an account with two-factor sign-in, with its own code", async () => {
    getSessionFromCtx.mockResolvedValue(sessionCreated(60, true));
    expect(await codeFor(link())).toBe(AFRIKABURN_TWO_FACTOR_CODE);
    expect(AFRIKABURN_TWO_FACTOR_CODE).toBe("two_factor_account");
  });

  it("lets a fresh session through, with our error route forced", async () => {
    getSessionFromCtx.mockResolvedValue(sessionCreated(60));
    expect(await afrikaBurnBeforeHook(link())).toEqual({
      context: {
        body: {
          providerId: "afrikaburn",
          errorCallbackURL: AFRIKABURN_ERROR_PATH,
        },
      },
    });
  });

  it("skips the age check when freshAge is 0, as Better Auth does", async () => {
    getSessionFromCtx.mockResolvedValue(sessionCreated(30 * DAY));
    expect(await codeFor(link({ freshAge: 0 }))).toBe("PASSED");
    // ...but never the two-factor refusal.
    getSessionFromCtx.mockResolvedValue(sessionCreated(30 * DAY, true));
    expect(await codeFor(link({ freshAge: 0 }))).toBe(
      AFRIKABURN_TWO_FACTOR_CODE,
    );
  });
});

// --- The callback ------------------------------------------------------------

describe("isAfrikaBurnCallback", () => {
  it("matches the route TEMPLATE with the afrikaburn param", () => {
    expect(OAUTH2_CALLBACK_PATH).toBe("/oauth2/callback/:providerId");
    expect(
      isAfrikaBurnCallback({
        path: OAUTH2_CALLBACK_PATH,
        params: { providerId: "afrikaburn" },
      }),
    ).toBe(true);
  });

  it("does not match the literal URL, another provider, or nothing", () => {
    // Better Auth never reports the literal URL; matching it would make every
    // callback guard a silent no-op.
    expect(
      isAfrikaBurnCallback({
        path: "/oauth2/callback/afrikaburn",
        params: { providerId: "afrikaburn" },
      }),
    ).toBe(false);
    expect(
      isAfrikaBurnCallback({
        path: OAUTH2_CALLBACK_PATH,
        params: { providerId: "google" },
      }),
    ).toBe(false);
    expect(isAfrikaBurnCallback({ path: OAUTH2_CALLBACK_PATH })).toBe(false);
    expect(isAfrikaBurnCallback(null)).toBe(false);
    expect(isAfrikaBurnCallback(undefined)).toBe(false);
  });
});

describe("rewriteNotLinkedLocation", () => {
  const relative = `${AFRIKABURN_ERROR_PATH}?error=account_not_linked&error_description=x`;

  it("rewrites account_not_linked to account_unconfirmed for an unconfirmed account", () => {
    expect(rewriteNotLinkedLocation(relative, false)).toBe(
      `${AFRIKABURN_ERROR_PATH}?error=${AFRIKABURN_UNCONFIRMED_ACCOUNT_CODE}`,
    );
  });

  it("keeps an absolute location absolute", () => {
    expect(
      rewriteNotLinkedLocation(`https://app.example.test${relative}`, false),
    ).toBe(
      `https://app.example.test${AFRIKABURN_ERROR_PATH}?error=${AFRIKABURN_UNCONFIRMED_ACCOUNT_CODE}`,
    );
  });

  it("leaves a confirmed account, an unknown account and other errors alone", () => {
    // A confirmed account gets the "sign in the usual way" message; telling
    // that person to check their inbox would be wrong.
    expect(rewriteNotLinkedLocation(relative, true)).toBeNull();
    expect(rewriteNotLinkedLocation(relative, null)).toBeNull();
    expect(
      rewriteNotLinkedLocation(
        `${AFRIKABURN_ERROR_PATH}?error=state_mismatch`,
        false,
      ),
    ).toBeNull();
  });
});

describe("afrikaBurnAfterHook", () => {
  const notLinked = (
    location = `${AFRIKABURN_ERROR_PATH}?error=account_not_linked`,
  ) => new APIError("FOUND", undefined, { location });

  function callback(
    code: string | undefined,
    returned: unknown,
    findUserByEmail: ReturnType<typeof vi.fn> = vi.fn(async () => null),
    path = OAUTH2_CALLBACK_PATH,
  ) {
    return {
      c: ctx({
        path,
        params: { providerId: "afrikaburn" },
        query: code === undefined ? {} : { code },
        returned,
        findUserByEmail,
      }),
      findUserByEmail,
    };
  }

  it("redirects an unconfirmed account to the account_unconfirmed message", async () => {
    rememberCallbackEmail("code-unconfirmed", "owner@example.test");
    const { c, findUserByEmail } = callback(
      "code-unconfirmed",
      notLinked(),
      vi.fn(async () => ({ user: { emailVerified: false } })),
    );
    await expect(afrikaBurnAfterHook(c)).rejects.toEqual({
      redirectedTo: `${AFRIKABURN_ERROR_PATH}?error=${AFRIKABURN_UNCONFIRMED_ACCOUNT_CODE}`,
    });
    expect(findUserByEmail).toHaveBeenCalledWith("owner@example.test");
  });

  it("passes a confirmed account's redirect through untouched", async () => {
    rememberCallbackEmail("code-confirmed", "owner@example.test");
    const { c } = callback(
      "code-confirmed",
      notLinked(),
      vi.fn(async () => ({ user: { emailVerified: true } })),
    );
    await expect(afrikaBurnAfterHook(c)).resolves.toBeUndefined();
  });

  it("passes through when no account matches the email", async () => {
    rememberCallbackEmail("code-nobody", "nobody@example.test");
    const { c, findUserByEmail } = callback("code-nobody", notLinked());
    await expect(afrikaBurnAfterHook(c)).resolves.toBeUndefined();
    expect(findUserByEmail).toHaveBeenCalled();
  });

  it("does nothing on other routes, or without a remembered email", async () => {
    rememberCallbackEmail("code-other-route", "owner@example.test");
    const other = callback(
      "code-other-route",
      notLinked(),
      undefined,
      "/sign-in/oauth2",
    );
    await expect(afrikaBurnAfterHook(other.c)).resolves.toBeUndefined();
    expect(other.findUserByEmail).not.toHaveBeenCalled();

    for (const code of [undefined, "never-remembered"]) {
      const none = callback(code, notLinked());
      await expect(afrikaBurnAfterHook(none.c)).resolves.toBeUndefined();
      expect(none.findUserByEmail).not.toHaveBeenCalled();
    }
    const numeric = ctx({
      path: OAUTH2_CALLBACK_PATH,
      params: { providerId: "afrikaburn" },
      query: { code: 42 },
      returned: notLinked(),
    });
    await expect(afrikaBurnAfterHook(numeric)).resolves.toBeUndefined();
  });

  it("does nothing when the callback did not end in an account_not_linked redirect", async () => {
    const cases: unknown[] = [
      { ok: true }, // a successful sign-in returns no APIError
      new APIError("FOUND", undefined, {}), // a redirect with no location
      notLinked(`${AFRIKABURN_ERROR_PATH}?error=state_mismatch`),
    ];
    for (const [i, returned] of cases.entries()) {
      rememberCallbackEmail(`code-case-${i}`, "owner@example.test");
      const { c, findUserByEmail } = callback(`code-case-${i}`, returned);
      await expect(afrikaBurnAfterHook(c)).resolves.toBeUndefined();
      expect(findUserByEmail).not.toHaveBeenCalled();
    }
  });
});

// --- The session hook --------------------------------------------------------

describe("refuseTwoFactorAfrikaBurnSession", () => {
  const callbackCtx = (findUserById: ReturnType<typeof vi.fn>) =>
    ctx({
      path: OAUTH2_CALLBACK_PATH,
      params: { providerId: "afrikaburn" },
      findUserById,
    });

  it("throws the two_factor_account APIError for a 2FA user on the AfrikaBurn callback", async () => {
    // Returning false would surface as unable_to_create_session, the same
    // code a database failure produces, so the person could not be told why.
    const findUserById = vi.fn(async () => ({ twoFactorEnabled: true }));
    await expect(
      refuseTwoFactorAfrikaBurnSession(
        { userId: "u1" },
        callbackCtx(findUserById),
      ),
    ).rejects.toMatchObject({
      body: { code: AFRIKABURN_TWO_FACTOR_CODE },
    });
    expect(findUserById).toHaveBeenCalledWith("u1");
  });

  it("allows a user without two-factor, or one that cannot be found", async () => {
    for (const user of [
      { twoFactorEnabled: false },
      { twoFactorEnabled: null },
      null,
    ]) {
      await expect(
        refuseTwoFactorAfrikaBurnSession(
          { userId: "u1" },
          callbackCtx(vi.fn(async () => user)),
        ),
      ).resolves.toBeUndefined();
    }
  });

  it("never looks outside the AfrikaBurn callback", async () => {
    // A 2FA user signing in with a password must still get their session.
    const findUserById = vi.fn(async () => ({ twoFactorEnabled: true }));
    await expect(
      refuseTwoFactorAfrikaBurnSession(
        { userId: "u1" },
        ctx({ path: "/sign-in/email", findUserById }),
      ),
    ).resolves.toBeUndefined();
    await expect(
      refuseTwoFactorAfrikaBurnSession(
        { userId: "u1" },
        ctx({
          path: OAUTH2_CALLBACK_PATH,
          params: { providerId: "google" },
          findUserById,
        }),
      ),
    ).resolves.toBeUndefined();
    await expect(
      refuseTwoFactorAfrikaBurnSession({ userId: "u1" }, null),
    ).resolves.toBeUndefined();
    expect(findUserById).not.toHaveBeenCalled();
  });
});

describe("twoFactorRefusal", () => {
  it("is a FORBIDDEN APIError carrying the code and the person-facing message", () => {
    const err = twoFactorRefusal();
    expect(err).toBeInstanceOf(APIError);
    expect(err.status).toBe("FORBIDDEN");
    expect(err.body).toMatchObject({
      code: AFRIKABURN_TWO_FACTOR_CODE,
      message: describeAfrikaBurnError(AFRIKABURN_TWO_FACTOR_CODE),
    });
  });
});

describe("STRIPPED_TOKEN_FIELDS", () => {
  it("nulls every token and token expiry (SEC-014)", () => {
    // ID tokens especially: encryptOAuthTokens would not cover them.
    expect(STRIPPED_TOKEN_FIELDS).toEqual({
      accessToken: null,
      refreshToken: null,
      idToken: null,
      accessTokenExpiresAt: null,
      refreshTokenExpiresAt: null,
    });
  });
});

// AfrikaBurn sends the person back with an error (a cancel is
// `access_denied`), or with no code at all. Better Auth 1.6.25 redirects
// those before it reads the state, so without this hook they would land on
// the library's own /error page instead of ours.
describe("afrikaBurnBeforeHook — provider errors on the callback", () => {
  const callback = (
    query: Record<string, unknown>,
    providerId = "afrikaburn",
  ) => ctx({ path: OAUTH2_CALLBACK_PATH, params: { providerId }, query });

  it("sends a cancel (access_denied) to our error route with its own code", async () => {
    await expect(
      afrikaBurnBeforeHook(callback({ error: "access_denied", state: "s" })),
    ).rejects.toEqual({
      redirectedTo: `${AFRIKABURN_ERROR_PATH}?error=access_denied`,
    });
  });

  it("never reflects any other provider error code; it becomes provider_error", async () => {
    await expect(
      afrikaBurnBeforeHook(
        callback({ error: "<script>", error_description: "x", state: "s" }),
      ),
    ).rejects.toEqual({
      redirectedTo: `${AFRIKABURN_ERROR_PATH}?error=provider_error`,
    });
  });

  it("treats a callback with no code as an error", async () => {
    await expect(
      afrikaBurnBeforeHook(callback({ state: "s" })),
    ).rejects.toEqual({
      redirectedTo: `${AFRIKABURN_ERROR_PATH}?error=provider_error`,
    });
  });

  it("lets a normal callback (code, no error) through to the library", async () => {
    await expect(
      afrikaBurnBeforeHook(callback({ code: "abc", state: "s" })),
    ).resolves.toBeUndefined();
  });

  it("leaves another provider's callback errors to the library", async () => {
    await expect(
      afrikaBurnBeforeHook(callback({ error: "access_denied" }, "google")),
    ).resolves.toBeUndefined();
  });

  it("has a message of its own for a cancel", () => {
    expect(describeAfrikaBurnError("access_denied")).not.toBe(
      describeAfrikaBurnError("provider_error"),
    );
  });
});

// A connect is checked when it STARTS, but Better Auth 1.6.25 finishes it
// from the stored state alone. Proven against Keycloak: a pre-claimer who
// held AfrikaBurn's redirect back until after the owner took the account
// back got their AfrikaBurn login reattached to the now-confirmed account.
// The callback therefore re-checks a connect against the live session.
describe("afrikaBurnBeforeHook — a held connect is re-checked on the callback", () => {
  const LINK_STATE = JSON.stringify({
    callbackURL: "/account",
    link: { userId: "u1", email: "b@example.com" },
  });

  function heldCallback(value: string | null) {
    const findVerificationValue = vi.fn(async () =>
      value === null ? null : { value },
    );
    const deleteVerificationByIdentifier = vi.fn(async () => undefined);
    return {
      c: ctx({
        path: OAUTH2_CALLBACK_PATH,
        params: { providerId: "afrikaburn" },
        query: { code: "abc", state: "st-1" },
        findVerificationValue,
        deleteVerificationByIdentifier,
      }),
      findVerificationValue,
      deleteVerificationByIdentifier,
    };
  }

  it("refuses a connect whose session has ended, and spends the state", async () => {
    getSessionFromCtx.mockResolvedValueOnce(null);
    const h = heldCallback(LINK_STATE);
    await expect(afrikaBurnBeforeHook(h.c)).rejects.toEqual({
      redirectedTo: `${AFRIKABURN_ERROR_PATH}?error=link_session_ended`,
    });
    expect(h.findVerificationValue).toHaveBeenCalledWith("st-1");
    expect(h.deleteVerificationByIdentifier).toHaveBeenCalledWith("st-1");
    expect(getSessionFromCtx).toHaveBeenCalledWith(expect.anything(), {
      disableCookieCache: true,
    });
  });

  it("refuses a connect finished from another person's session", async () => {
    getSessionFromCtx.mockResolvedValueOnce({
      ...sessionCreated(60),
      user: { id: "someone-else", twoFactorEnabled: false },
    });
    await expect(
      afrikaBurnBeforeHook(heldCallback(LINK_STATE).c),
    ).rejects.toEqual({
      redirectedTo: `${AFRIKABURN_ERROR_PATH}?error=link_session_ended`,
    });
  });

  it("refuses a connect finished from a session that is no longer fresh", async () => {
    getSessionFromCtx.mockResolvedValueOnce(sessionCreated(DAY + 1));
    await expect(
      afrikaBurnBeforeHook(heldCallback(LINK_STATE).c),
    ).rejects.toEqual({
      redirectedTo: `${AFRIKABURN_ERROR_PATH}?error=${AFRIKABURN_STALE_SESSION_CODE}`,
    });
  });

  it("refuses a connect once two-factor sign-in was turned on meanwhile", async () => {
    getSessionFromCtx.mockResolvedValueOnce(sessionCreated(60, true));
    await expect(
      afrikaBurnBeforeHook(heldCallback(LINK_STATE).c),
    ).rejects.toEqual({
      redirectedTo: `${AFRIKABURN_ERROR_PATH}?error=${AFRIKABURN_TWO_FACTOR_CODE}`,
    });
  });

  it("lets the same person finish their own connect", async () => {
    getSessionFromCtx.mockResolvedValueOnce(sessionCreated(60));
    const h = heldCallback(LINK_STATE);
    await expect(afrikaBurnBeforeHook(h.c)).resolves.toBeUndefined();
    expect(h.deleteVerificationByIdentifier).not.toHaveBeenCalled();
  });

  it("leaves a plain sign-in, a missing state and an unreadable state to the library", async () => {
    getSessionFromCtx.mockClear();
    for (const value of [
      JSON.stringify({ callbackURL: "/" }),
      null,
      "not json",
    ]) {
      await expect(
        afrikaBurnBeforeHook(heldCallback(value).c),
      ).resolves.toBeUndefined();
    }
    expect(getSessionFromCtx).not.toHaveBeenCalled();
  });
});
