import {
  describe,
  it,
  expect,
  beforeAll,
  beforeEach,
  afterEach,
  vi,
} from "vitest";
import {
  SignJWT,
  createLocalJWKSet,
  exportJWK,
  generateKeyPair,
  type CryptoKey,
  type JWTVerifyGetKey,
} from "jose";
import type { OAuth2Tokens } from "better-auth/oauth2";

// THE PROVIDER ENTRY AND ITS SEAMS (Spec 08 §"Provider configuration").
//
// The provider entry is a plain object handed to Better Auth's generic OAuth
// plugin, so every security property in it is a single key that a refactor can
// drop without any test of behaviour noticing: lose `pkce` and the flow still
// works; lose `max_age` and `auth_time` quietly stops arriving, so every
// sign-in is refused in production and nobody knows why until it ships. So the
// keys are pinned one by one, with the reason each one exists.
//
// The mapping is pinned harder, because it carries THE ONE RULE: we never take
// AfrikaBurn's word that an email is verified. `emailVerified: false` on its
// own blocks implicit linking, stops a later sign-in from confirming a local
// email, and gives new accounts an unconfirmed email. A test that fed a profile
// with `email_verified: false` would pass even if the mapping copied the claim
// straight through, so every fixture here says `email_verified: true`.
//
// getToken and getUserInfo run with real signed tokens (see
// afrikaburn-id-token.test.ts for why no verifier is mocked). One boundary is
// stubbed: better-auth/oauth2's `validateAuthorizationCode`, so the default
// token exchange can be checked for what it forwards without a network.

const { validateAuthorizationCode } = vi.hoisted(() => ({
  validateAuthorizationCode: vi.fn(async () => ({ accessToken: "at" })),
}));

vi.mock("better-auth/oauth2", async () => {
  const actual =
    await vi.importActual<Record<string, unknown>>("better-auth/oauth2");
  return { ...actual, validateAuthorizationCode };
});

const {
  AFRIKABURN_SCOPES,
  AfrikaBurnTokenError,
  afrikaBurnProvider,
  defaultAfrikaBurnDeps,
  discoveryUrlFor,
  fetchDiscovery,
  mapAfrikaBurnProfile,
  rememberCallbackEmail,
  takeCallbackEmail,
} = await import("../afrikaburn");

const ISSUER = "https://login.example.test/realms/burners";
const OIDC = {
  issuer: ISSUER,
  clientId: "contributors",
  clientSecret: "s3cret",
};
const KID = "k1";
const NOW = 1_800_000_000;
const DISCOVERY = {
  issuer: ISSUER,
  authorization_endpoint: `${ISSUER}/protocol/openid-connect/auth`,
  token_endpoint: `${ISSUER}/protocol/openid-connect/token`,
  jwks_uri: `${ISSUER}/protocol/openid-connect/certs`,
};

let privateKey: CryptoKey;
let localJwks: JWTVerifyGetKey;

beforeAll(async () => {
  const pair = await generateKeyPair("RS256");
  privateKey = pair.privateKey;
  localJwks = createLocalJWKSet({
    keys: [{ ...(await exportJWK(pair.publicKey)), kid: KID, alg: "RS256" }],
  });
});

async function idToken(claims: Record<string, unknown> = {}): Promise<string> {
  return new SignJWT({
    auth_time: NOW - 5,
    email: "Burner@Example.TEST",
    email_verified: true,
    name: "Burner Person",
    ...claims,
  })
    .setProtectedHeader({ alg: "RS256", kid: KID })
    .setIssuer(ISSUER)
    .setAudience(OIDC.clientId)
    .setSubject("sub-123")
    .setIssuedAt(NOW - 5)
    .setExpirationTime(NOW + 300)
    .sign(privateKey);
}

/** Fake dependencies: real local keys, a fixed clock, a canned token response. */
function fakeDeps(tokens: Partial<OAuth2Tokens>, { clock = true } = {}) {
  return {
    discover: vi.fn(async (_issuer: string) => DISCOVERY),
    getKey: vi.fn((_jwksUri: string): JWTVerifyGetKey => localJwks),
    exchangeCode: vi.fn(async (_input: unknown) => tokens as OAuth2Tokens),
    ...(clock ? { now: () => NOW } : {}),
    log: vi.fn((_message: string) => {}),
  };
}

let code = 0;
/** A fresh authorization code per call: the callback-email map is module-wide. */
const nextCode = () => `code-${++code}-${Math.random()}`;

afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

// --- Discovery -------------------------------------------------------------

describe("discoveryUrlFor", () => {
  it("derives the well-known URL from the issuer, tolerating trailing slashes", () => {
    expect(discoveryUrlFor(ISSUER)).toBe(
      `${ISSUER}/.well-known/openid-configuration`,
    );
    expect(discoveryUrlFor(`${ISSUER}//`)).toBe(
      `${ISSUER}/.well-known/openid-configuration`,
    );
  });
});

describe("fetchDiscovery", () => {
  function jsonFetch(body: unknown, ok = true) {
    return vi.fn(async () => ({ ok, json: async () => body }) as Response);
  }

  it("fetches the derived URL without following redirects and returns the document", async () => {
    // A redirect on discovery is how an attacker in the path would swap the
    // jwks_uri; refusing redirects keeps the keys on the issuer's own host.
    const f = jsonFetch(DISCOVERY);
    await expect(fetchDiscovery(ISSUER, f)).resolves.toEqual(DISCOVERY);
    expect(f).toHaveBeenCalledWith(discoveryUrlFor(ISSUER), {
      headers: { accept: "application/json" },
      redirect: "error",
    });
  });

  it("refuses a failed response", async () => {
    await expect(
      fetchDiscovery(ISSUER, jsonFetch(DISCOVERY, false)),
    ).rejects.toMatchObject({ reason: "discovery_failed" });
  });

  it("refuses a document that names another issuer", async () => {
    await expect(
      fetchDiscovery(ISSUER, jsonFetch({ ...DISCOVERY, issuer: `${ISSUER}/` })),
    ).rejects.toMatchObject({ reason: "discovery_issuer_mismatch" });
  });

  it("refuses a document missing any endpoint we use", async () => {
    for (const key of [
      "authorization_endpoint",
      "token_endpoint",
      "jwks_uri",
    ] as const) {
      await expect(
        fetchDiscovery(ISSUER, jsonFetch({ ...DISCOVERY, [key]: undefined })),
      ).rejects.toMatchObject({ reason: "discovery_incomplete" });
    }
  });
});

// --- Profile mapping -------------------------------------------------------

describe("mapAfrikaBurnProfile", () => {
  it("always says the email is unverified, whatever AfrikaBurn claims", () => {
    const mapped = mapAfrikaBurnProfile({
      sub: "sub-123",
      email: "  Burner@Example.TEST ",
      email_verified: true,
      name: " Burner Person ",
    });
    expect(mapped).toEqual({
      id: "sub-123",
      email: "burner@example.test",
      name: "Burner Person",
      emailVerified: false,
      image: undefined,
    });
  });

  it("takes the id from sub, never from an id claim", () => {
    expect(mapAfrikaBurnProfile({ sub: "sub-123", id: "victim" }).id).toBe(
      "sub-123",
    );
    // No usable sub: an empty id, which Better Auth will not match to anyone.
    expect(mapAfrikaBurnProfile({ sub: 42, id: "victim" }).id).toBe("");
  });

  it("builds the name from given and family names when there is no name", () => {
    expect(
      mapAfrikaBurnProfile({
        sub: "s",
        given_name: "Ada",
        family_name: "Lovelace",
      }).name,
    ).toBe("Ada Lovelace");
    expect(
      mapAfrikaBurnProfile({ sub: "s", name: "  ", family_name: "Lovelace" })
        .name,
    ).toBe("Lovelace");
    expect(mapAfrikaBurnProfile({ sub: "s", given_name: "Ada" }).name).toBe(
      "Ada",
    );
    expect(mapAfrikaBurnProfile({ sub: "s" }).name).toBeUndefined();
  });

  it("drops a blank or non-string email instead of storing junk", () => {
    expect(
      mapAfrikaBurnProfile({ sub: "s", email: "   " }).email,
    ).toBeUndefined();
    expect(mapAfrikaBurnProfile({ sub: "s", email: 7 }).email).toBeUndefined();
  });
});

// --- Callback email --------------------------------------------------------

describe("rememberCallbackEmail / takeCallbackEmail", () => {
  it("hands an email back once, by its authorization code", () => {
    const c = nextCode();
    rememberCallbackEmail(c, "a@example.test");
    expect(takeCallbackEmail(c)).toBe("a@example.test");
    // Removed on read: a replayed callback cannot read it again.
    expect(takeCallbackEmail(c)).toBeNull();
  });

  it("returns null for no code and for a code never seen", () => {
    expect(takeCallbackEmail(undefined)).toBeNull();
    expect(takeCallbackEmail("")).toBeNull();
    expect(takeCallbackEmail(nextCode())).toBeNull();
  });

  it("forgets an entry after a minute", () => {
    vi.useFakeTimers();
    const c = nextCode();
    rememberCallbackEmail(c, "a@example.test");
    vi.advanceTimersByTime(61_000);
    expect(takeCallbackEmail(c)).toBeNull();
  });

  it("sweeps expired entries and caps the map, evicting the oldest", () => {
    // Unbounded growth here is a memory leak any anonymous visitor can drive
    // by starting sign-ins they never finish.
    vi.useFakeTimers();
    vi.advanceTimersByTime(120_000); // everything earlier is now expired
    const codes = Array.from({ length: 501 }, () => nextCode());
    for (const c of codes) rememberCallbackEmail(c, `${c}@example.test`);
    expect(takeCallbackEmail(codes[0])).toBeNull();
    expect(takeCallbackEmail(codes[1])).toBe(`${codes[1]}@example.test`);
    expect(takeCallbackEmail(codes[500])).toBe(`${codes[500]}@example.test`);
    // Clean up so the module-level map does not carry 498 entries onward.
    for (const c of codes) takeCallbackEmail(c);
  });

  it("sweeps an expired entry before writing, so a re-used code starts a fresh entry", () => {
    // Observable only through eviction order: without the sweep, re-writing
    // an expired code updates it IN PLACE (still the oldest, evicted first);
    // with it, the stale entry is deleted and the new one goes to the back.
    vi.useFakeTimers();
    vi.advanceTimersByTime(120_000); // flush anything earlier tests left
    const a = nextCode();
    const b = nextCode();
    rememberCallbackEmail(a, "first@example.test");
    vi.advanceTimersByTime(30_000);
    rememberCallbackEmail(b, "b@example.test");
    vi.advanceTimersByTime(35_000); // a has expired, b has not
    rememberCallbackEmail(a, "again@example.test");
    const fill = Array.from({ length: 499 }, () => nextCode());
    for (const c of fill) rememberCallbackEmail(c, "fill@example.test");

    // The last fill write reached the cap and evicted the oldest entry: b,
    // not the re-written a.
    expect(takeCallbackEmail(b)).toBeNull();
    expect(takeCallbackEmail(a)).toBe("again@example.test");
    for (const c of fill) takeCallbackEmail(c);
  });
});

// --- The provider entry ----------------------------------------------------

describe("afrikaBurnProvider configuration", () => {
  const provider = afrikaBurnProvider(OIDC, fakeDeps({}));

  it("is keyed by the issuer, with discovery derived and issuer validation on", () => {
    expect(provider.providerId).toBe("afrikaburn");
    expect(provider.issuer).toBe(ISSUER);
    expect(provider.discoveryUrl).toBe(discoveryUrlFor(ISSUER));
    // RFC 9207: the callback must carry a matching `iss`, which closes the
    // mix-up attack between identity providers.
    expect(provider.requireIssuerValidation).toBe(true);
    expect(provider.clientId).toBe("contributors");
    expect(provider.clientSecret).toBe("s3cret");
  });

  it("asks for a password every time, and for auth_time to prove it", () => {
    expect(provider.prompt).toBe("login");
    // max_age=0 is what makes OIDC put auth_time in the ID token at all.
    expect(provider.authorizationUrlParams).toEqual({ max_age: "0" });
  });

  it("uses PKCE, which the library leaves off by default", () => {
    expect(provider.pkce).toBe(true);
  });

  it("requests exactly openid, email and profile (SEC-013)", () => {
    expect(provider.scopes).toEqual(["openid", "email", "profile"]);
    // A copy, not the shared constant: the plugin must not be able to mutate it.
    expect(provider.scopes).not.toBe(AFRIKABURN_SCOPES);
  });

  it("sets no redirectURI (it breaks linking) and never overrides the local profile", () => {
    expect("redirectURI" in provider).toBe(false);
    expect(provider.overrideUserInfo).toBe(false);
  });

  it("builds with the production dependencies when none are given", () => {
    expect(afrikaBurnProvider(OIDC).providerId).toBe("afrikaburn");
  });
});

describe("afrikaBurnProvider mapProfileToUser", () => {
  const map = afrikaBurnProvider(OIDC, fakeDeps({})).mapProfileToUser!;

  it("returns id = sub and emailVerified false, even against an id claim and email_verified true", async () => {
    expect(
      await map({
        sub: "sub-123",
        id: "someone-else",
        email: "Burner@Example.TEST",
        email_verified: true,
        name: "Burner Person",
      }),
    ).toEqual({
      id: "sub-123",
      emailVerified: false,
      email: "burner@example.test",
      name: "Burner Person",
    });
  });

  it("omits email and name rather than writing empty values over the local ones", async () => {
    expect(await map({ sub: "sub-123", email_verified: true })).toEqual({
      id: "sub-123",
      emailVerified: false,
    });
  });
});

describe("afrikaBurnProvider getToken", () => {
  it("exchanges the code at the discovered endpoint and remembers the verified email", async () => {
    const tokens = { accessToken: "at", idToken: await idToken() };
    const deps = fakeDeps(tokens);
    const c = nextCode();

    const got = await afrikaBurnProvider(OIDC, deps).getToken!({
      code: c,
      codeVerifier: "verifier",
      redirectURI:
        "https://app.example.test/api/auth/oauth2/callback/afrikaburn",
    });

    expect(got).toBe(tokens);
    expect(deps.exchangeCode).toHaveBeenCalledWith({
      code: c,
      codeVerifier: "verifier",
      redirectURI:
        "https://app.example.test/api/auth/oauth2/callback/afrikaburn",
      tokenEndpoint: DISCOVERY.token_endpoint,
      clientId: "contributors",
      clientSecret: "s3cret",
    });
    expect(deps.getKey).toHaveBeenCalledWith(DISCOVERY.jwks_uri);
    expect(takeCallbackEmail(c)).toBe("burner@example.test");
  });

  it("throws on a bad token, logs why, and remembers nothing", async () => {
    // A throw here is redirected by the callback before any account is
    // touched; returning the tokens would let an unverified token through.
    const deps = fakeDeps({
      accessToken: "at",
      idToken: await idToken({ auth_time: NOW - 3600 }),
    });
    const c = nextCode();

    await expect(
      afrikaBurnProvider(OIDC, deps).getToken!({ code: c, redirectURI: "r" }),
    ).rejects.toBeInstanceOf(AfrikaBurnTokenError);
    expect(deps.log).toHaveBeenCalledWith(
      expect.stringContaining("auth_time_too_old"),
    );
    expect(takeCallbackEmail(c)).toBeNull();
  });

  it("throws when the token response has no id token at all", async () => {
    const deps = fakeDeps({ accessToken: "at" });
    await expect(
      afrikaBurnProvider(OIDC, deps).getToken!({
        code: nextCode(),
        redirectURI: "r",
      }),
    ).rejects.toMatchObject({ reason: "no_id_token" });
  });

  it("remembers nothing when the verified token carries no email", async () => {
    const deps = fakeDeps({ idToken: await idToken({ email: undefined }) });
    const c = nextCode();
    await afrikaBurnProvider(OIDC, deps).getToken!({
      code: c,
      redirectURI: "r",
    });
    expect(takeCallbackEmail(c)).toBeNull();
  });

  it("logs a non-Error failure as text and still throws", async () => {
    const deps = fakeDeps({ idToken: await idToken() });
    deps.getKey.mockImplementation(() => {
      throw "jwks down";
    });
    await expect(
      afrikaBurnProvider(OIDC, deps).getToken!({
        code: nextCode(),
        redirectURI: "r",
      }),
    ).rejects.toBe("jwks down");
    expect(deps.log).toHaveBeenCalledWith("jwks down");
  });
});

describe("afrikaBurnProvider getUserInfo", () => {
  it("returns the verified claims, mapped, with emailVerified false", async () => {
    const deps = fakeDeps({});
    const info = await afrikaBurnProvider(OIDC, deps).getUserInfo!({
      idToken: await idToken({ id: "someone-else" }),
    } as OAuth2Tokens);
    expect(info).toEqual({
      id: "sub-123",
      email: "burner@example.test",
      name: "Burner Person",
      emailVerified: false,
      sub: "sub-123",
    });
  });

  it("degrades a missing email and name to empty strings", async () => {
    const info = await afrikaBurnProvider(OIDC, fakeDeps({})).getUserInfo!({
      idToken: await idToken({ email: undefined, name: undefined }),
    } as OAuth2Tokens);
    expect(info).toMatchObject({ id: "sub-123", email: "", name: "" });
  });

  it("returns null, never claims, for an unverifiable token", async () => {
    // null makes the callback redirect with user_info_is_missing: fail closed.
    const deps = fakeDeps({});
    const info = await afrikaBurnProvider(OIDC, deps).getUserInfo!({
      idToken: await idToken({ auth_time: undefined }),
    } as OAuth2Tokens);
    expect(info).toBeNull();
    expect(deps.log).toHaveBeenCalledWith(
      expect.stringContaining("auth_time_missing"),
    );
  });

  it("returns null for a token response with no id token", async () => {
    const deps = fakeDeps({});
    expect(
      await afrikaBurnProvider(OIDC, deps).getUserInfo!({} as OAuth2Tokens),
    ).toBeNull();
  });

  it("logs a non-Error failure as text", async () => {
    const deps = fakeDeps({});
    deps.discover.mockRejectedValue("discovery down");
    expect(
      await afrikaBurnProvider(OIDC, deps).getUserInfo!({
        idToken: await idToken(),
      } as OAuth2Tokens),
    ).toBeNull();
    expect(deps.log).toHaveBeenCalledWith("discovery down");
  });

  it("uses the real clock when the deps inject none", async () => {
    // Without `now`, the fixed-2027 fixture must be judged by today's clock
    // and therefore NOT pass as if it were fresh.
    const deps = fakeDeps({}, { clock: false });
    expect(
      await afrikaBurnProvider(OIDC, deps).getUserInfo!({
        idToken: await idToken(),
      } as OAuth2Tokens),
    ).toBeNull();
  });
});

// --- Production dependencies -----------------------------------------------

describe("defaultAfrikaBurnDeps", () => {
  beforeEach(() => {
    validateAuthorizationCode.mockClear();
  });

  it("discovers once per issuer and reuses the answer", async () => {
    const issuer = `https://cache-${Math.random()}.example.test`;
    const f = vi.fn(async () => ({
      ok: true,
      json: async () => ({ ...DISCOVERY, issuer }),
    }));
    vi.stubGlobal("fetch", f);

    await defaultAfrikaBurnDeps.discover(issuer);
    await defaultAfrikaBurnDeps.discover(issuer);
    expect(f).toHaveBeenCalledTimes(1);
  });

  it("drops a failed discovery so the next attempt retries", async () => {
    // Caching the rejection would leave sign-in broken until a redeploy.
    const issuer = `https://retry-${Math.random()}.example.test`;
    const f = vi
      .fn()
      .mockResolvedValueOnce({ ok: false, json: async () => ({}) })
      .mockResolvedValueOnce({
        ok: true,
        json: async () => ({ ...DISCOVERY, issuer }),
      });
    vi.stubGlobal("fetch", f);

    await expect(defaultAfrikaBurnDeps.discover(issuer)).rejects.toMatchObject({
      reason: "discovery_failed",
    });
    await expect(defaultAfrikaBurnDeps.discover(issuer)).resolves.toMatchObject(
      {
        issuer,
      },
    );
    expect(f).toHaveBeenCalledTimes(2);
  });

  it("keeps one remote key set per JWKS URL", () => {
    const a = defaultAfrikaBurnDeps.getKey("https://keys.example.test/a");
    expect(defaultAfrikaBurnDeps.getKey("https://keys.example.test/a")).toBe(a);
    expect(
      defaultAfrikaBurnDeps.getKey("https://keys.example.test/b"),
    ).not.toBe(a);
  });

  it("exchanges the code with Better Auth's own client, forwarding the PKCE verifier", async () => {
    await defaultAfrikaBurnDeps.exchangeCode({
      code: "the-code",
      codeVerifier: "the-verifier",
      redirectURI: "https://app.example.test/cb",
      tokenEndpoint: DISCOVERY.token_endpoint,
      clientId: "contributors",
      clientSecret: "s3cret",
    });
    expect(validateAuthorizationCode).toHaveBeenCalledWith({
      code: "the-code",
      codeVerifier: "the-verifier",
      redirectURI: "https://app.example.test/cb",
      tokenEndpoint: DISCOVERY.token_endpoint,
      options: {
        clientId: "contributors",
        clientSecret: "s3cret",
        redirectURI: "https://app.example.test/cb",
      },
    });
  });

  it("logs with a recognisable prefix", () => {
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
    defaultAfrikaBurnDeps.log?.("refused");
    expect(warn).toHaveBeenCalledWith("[auth:afrikaburn] refused");
  });
});
