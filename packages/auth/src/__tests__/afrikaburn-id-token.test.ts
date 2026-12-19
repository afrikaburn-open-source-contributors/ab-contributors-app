import { describe, it, expect, beforeAll } from "vitest";
import {
  SignJWT,
  createLocalJWKSet,
  exportJWK,
  generateKeyPair,
  type CryptoKey,
  type JWTVerifyGetKey,
} from "jose";

import {
  AFRIKABURN_MAX_AUTH_AGE_SECONDS,
  AfrikaBurnTokenError,
  verifyAfrikaBurnIdToken,
} from "../afrikaburn";

// THE ID-TOKEN CHECK, WITH REAL CRYPTOGRAPHY (Spec 08 §"Verify the ID token
// ourselves").
//
// Better Auth's generic OAuth plugin only DECODES the ID token. Everything
// that makes an AfrikaBurn sign-in trustworthy is therefore this one function:
// the signature against AfrikaBurn's keys, the issuer, the audience, expiry,
// and `auth_time` — the check that really enforces "password every time",
// because `prompt=login` alone can be skipped through `/sign-in/social`.
//
// No mocked verifier anywhere in this file. Every token is signed with a key
// generated here, and verified against a JWKS built from the public half, so
// a test can only pass if jose genuinely accepted or refused the signature.
// A stubbed verifier would make every refusal below pass for the wrong
// reason: "it threw" proves nothing if anything at all would have thrown.
//
// Every refusal test is paired, implicitly, with the "valid token passes"
// test: the fixture is the same token with exactly ONE thing wrong, so the
// refusal is attributable to that one thing.

const ISSUER = "https://login.example.test/realms/burners";
const CLIENT_ID = "contributors";
const KID = "test-key-1";
/** A fixed clock, so expiry and auth_time are deterministic. */
const NOW = 1_800_000_000;
const now = () => NOW;

let privateKey: CryptoKey;
let otherPrivateKey: CryptoKey;
let getKey: JWTVerifyGetKey;

beforeAll(async () => {
  const pair = await generateKeyPair("RS256");
  privateKey = pair.privateKey;
  const other = await generateKeyPair("RS256");
  otherPrivateKey = other.privateKey;
  const jwk = await exportJWK(pair.publicKey);
  getKey = createLocalJWKSet({
    keys: [{ ...jwk, kid: KID, alg: "RS256", use: "sig" }],
  });
});

interface TokenOptions {
  key?: CryptoKey;
  issuer?: string;
  audience?: string | string[];
  subject?: string;
  iat?: number;
  exp?: number;
  claims?: Record<string, unknown>;
}

/** A token that passes every check, unless an option breaks one thing. */
async function token(opts: TokenOptions = {}): Promise<string> {
  const claims = {
    auth_time: NOW - 10,
    email: "Burner@Example.test",
    ...opts.claims,
  };
  return new SignJWT(claims)
    .setProtectedHeader({ alg: "RS256", kid: KID })
    .setIssuer(opts.issuer ?? ISSUER)
    .setAudience(opts.audience ?? CLIENT_ID)
    .setSubject(opts.subject ?? "sub-123")
    .setIssuedAt(opts.iat ?? NOW - 10)
    .setExpirationTime(opts.exp ?? NOW + 300)
    .sign(opts.key ?? privateKey);
}

function verify(idToken: string | undefined) {
  return verifyAfrikaBurnIdToken(idToken, {
    issuer: ISSUER,
    clientId: CLIENT_ID,
    getKey,
    now,
  });
}

/** The refusal reason, or a sentinel when the token was (wrongly) accepted. */
async function reasonFor(idToken: string | undefined): Promise<string> {
  try {
    await verify(idToken);
    return "ACCEPTED";
  } catch (err) {
    expect(err).toBeInstanceOf(AfrikaBurnTokenError);
    return (err as AfrikaBurnTokenError).reason;
  }
}

describe("verifyAfrikaBurnIdToken accepts", () => {
  it("a correctly signed, current token for us, with a recent auth_time", async () => {
    const claims = await verify(await token());
    expect(claims.sub).toBe("sub-123");
    expect(claims.iss).toBe(ISSUER);
    expect(claims.auth_time).toBe(NOW - 10);
  });

  it("several audiences when azp names us", async () => {
    const claims = await verify(
      await token({
        audience: [CLIENT_ID, "account"],
        claims: { azp: CLIENT_ID },
      }),
    );
    expect(claims.sub).toBe("sub-123");
  });

  it("auth_time exactly at the five-minute limit, and slightly in the future", async () => {
    // The boundary is inclusive: the spec says "no older than", not "younger
    // than". A small forward skew is a clock difference, not an attack.
    expect(AFRIKABURN_MAX_AUTH_AGE_SECONDS).toBe(300);
    await expect(
      verify(await token({ claims: { auth_time: NOW - 300 } })),
    ).resolves.toMatchObject({ sub: "sub-123" });
    await expect(
      verify(await token({ claims: { auth_time: NOW + 30 } })),
    ).resolves.toMatchObject({ sub: "sub-123" });
  });
});

describe("verifyAfrikaBurnIdToken refuses, failing closed", () => {
  it("a missing id token", async () => {
    // The plugin would otherwise carry on with whatever userinfo it got.
    expect(await reasonFor(undefined)).toBe("no_id_token");
    expect(await reasonFor("")).toBe("no_id_token");
  });

  it("a token from another issuer", async () => {
    expect(
      await reasonFor(
        await token({ issuer: "https://login.evil.test/realms/burners" }),
      ),
    ).toMatch(/^id_token_invalid/);
    // Byte for byte: a trailing slash is a different issuer.
    expect(await reasonFor(await token({ issuer: `${ISSUER}/` }))).toMatch(
      /^id_token_invalid/,
    );
  });

  it("a token minted for another client", async () => {
    expect(await reasonFor(await token({ audience: "another-app" }))).toMatch(
      /^id_token_invalid/,
    );
  });

  it("a token signed by a key AfrikaBurn did not publish", async () => {
    // Same kid, same alg, same claims: only the signature is wrong.
    expect(await reasonFor(await token({ key: otherPrivateKey }))).toMatch(
      /^id_token_invalid/,
    );
  });

  it("an expired token", async () => {
    expect(
      await reasonFor(await token({ iat: NOW - 600, exp: NOW - 60 })),
    ).toMatch(/^id_token_invalid/);
  });

  it("a token with no auth_time", async () => {
    // OIDC only promises auth_time because we send max_age=0. Without it
    // "password every time" cannot be checked, so it must not pass.
    expect(
      await reasonFor(await token({ claims: { auth_time: undefined } })),
    ).toBe("auth_time_missing");
    expect(
      await reasonFor(await token({ claims: { auth_time: String(NOW) } })),
    ).toBe("auth_time_missing");
  });

  it("an auth_time older than five minutes", async () => {
    // AfrikaBurn's own session was reused rather than a password typed now.
    expect(
      await reasonFor(await token({ claims: { auth_time: NOW - 301 } })),
    ).toBe("auth_time_too_old");
  });

  it("an auth_time far in the future", async () => {
    // A future auth_time would otherwise pass the age check forever.
    expect(
      await reasonFor(await token({ claims: { auth_time: NOW + 3600 } })),
    ).toBe("auth_time_in_future");
  });

  it("an HS256 token signed with a shared secret, even when the key would verify it", async () => {
    // The HMAC key here is the client secret: a token signed with it proves
    // nothing about AfrikaBurn. The getKey below WOULD verify the signature,
    // so the only thing refusing it is the asymmetric-only allowlist.
    const secret = new TextEncoder().encode(
      "the-client-secret-is-not-a-signing-key",
    );
    const hs = await new SignJWT({ auth_time: NOW - 10 })
      .setProtectedHeader({ alg: "HS256" })
      .setIssuer(ISSUER)
      .setAudience(CLIENT_ID)
      .setSubject("sub-123")
      .setIssuedAt(NOW - 10)
      .setExpirationTime(NOW + 300)
      .sign(secret);

    await expect(
      verifyAfrikaBurnIdToken(hs, {
        issuer: ISSUER,
        clientId: CLIENT_ID,
        getKey: async () => secret,
        now,
      }),
    ).rejects.toMatchObject({
      reason: expect.stringMatching(/^id_token_invalid/),
    });
  });

  it("several audiences without an azp that names us", async () => {
    expect(
      await reasonFor(await token({ audience: [CLIENT_ID, "account"] })),
    ).toBe("azp_mismatch");
    expect(
      await reasonFor(
        await token({
          audience: [CLIENT_ID, "account"],
          claims: { azp: "account" },
        }),
      ),
    ).toBe("azp_mismatch");
  });

  it("a single audience whose azp names another party", async () => {
    expect(
      await reasonFor(await token({ claims: { azp: "someone-else" } })),
    ).toBe("azp_mismatch");
  });

  it("an empty sub", async () => {
    // jose only checks the claim is present; an empty identifier would make
    // every such token the same account.
    expect(await reasonFor(await token({ subject: "" }))).toBe("sub_missing");
  });

  it("uses the real clock when none is injected", async () => {
    // Signed for a fixed 2027 instant, so against today's real clock this
    // must NOT be judged by NOW. Either way it must not be accepted.
    const real = Math.floor(Date.now() / 1000);
    const fresh = await new SignJWT({ auth_time: real - 5 })
      .setProtectedHeader({ alg: "RS256", kid: KID })
      .setIssuer(ISSUER)
      .setAudience(CLIENT_ID)
      .setSubject("sub-real")
      .setIssuedAt(real - 5)
      .setExpirationTime(real + 300)
      .sign(privateKey);
    await expect(
      verifyAfrikaBurnIdToken(fresh, {
        issuer: ISSUER,
        clientId: CLIENT_ID,
        getKey,
      }),
    ).resolves.toMatchObject({ sub: "sub-real" });

    const fixed = await token();
    await expect(
      verifyAfrikaBurnIdToken(fixed, {
        issuer: ISSUER,
        clientId: CLIENT_ID,
        getKey,
      }),
    ).rejects.toBeInstanceOf(AfrikaBurnTokenError);
  });

  it("reports a non-Error throw from the key lookup as a refusal, not a crash", async () => {
    await expect(
      verifyAfrikaBurnIdToken(await token(), {
        issuer: ISSUER,
        clientId: CLIENT_ID,
        getKey: () => {
          throw "jwks unreachable";
        },
        now,
      }),
    ).rejects.toMatchObject({ reason: "id_token_invalid: jwks unreachable" });
  });
});
