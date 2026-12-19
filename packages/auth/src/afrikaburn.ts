// Sign in with AfrikaBurn (TMI Identity) — Spec 08, ENG-015.
//
// Better Auth stays the session layer. AfrikaBurn is a generic OAuth provider
// (`providerId: "afrikaburn"`), configured from the issuer's OIDC discovery
// document. Everything here was checked against the pinned better-auth 1.6.25
// source; re-check it if the pin moves.
//
// THE ONE RULE: we never take AfrikaBurn's word that an email belongs to the
// person signing in. `mapAfrikaBurnProfile` always returns
// `emailVerified: false`, which on its own:
//   - blocks implicit linking (Better Auth only links on a verified provider
//     email),
//   - stops a later sign-in from marking a local email verified,
//   - gives new accounts an unconfirmed email,
//   - and, by returning `id: sub`, stops an `id` claim overriding `sub`.
//
// What this module adds on top of the plugin:
//   - the ID token is VERIFIED (signature against the JWKS, iss, aud, exp,
//     auth_time), not just decoded, and the check fails closed;
//   - the side doors (`/sign-in/social`, `/link-social`) are refused;
//   - linking needs a fresh session and no two-factor;
//   - an account with two-factor cannot sign in through AfrikaBurn;
//   - every failure lands on our own error route;
//   - no AfrikaBurn token is ever stored.

import {
  createRemoteJWKSet,
  jwtVerify,
  type JWTPayload,
  type JWTVerifyGetKey,
} from "jose";
import {
  validateAuthorizationCode,
  type OAuth2Tokens,
} from "better-auth/oauth2";
import { APIError, getSessionFromCtx, isAPIError } from "better-auth/api";
import type { createAuthMiddleware } from "better-auth/api";
import type { GenericOAuthConfig } from "better-auth/plugins/generic-oauth";
import {
  AFRIKABURN_ERROR_PATH,
  AFRIKABURN_LINK_SESSION_ENDED_CODE,
  AFRIKABURN_STALE_SESSION_CODE,
  AFRIKABURN_TWO_FACTOR_CODE,
  AFRIKABURN_UNCONFIRMED_ACCOUNT_CODE,
  describeAfrikaBurnError,
} from "@quagga/core";
import { AFRIKABURN_PROVIDER_ID, type AfrikaBurnOidcConfig } from "./env";

/** How old AfrikaBurn's own sign-in may be when it reaches us. Spec 08:
 * "no older than a few minutes (proposed: 5)". This, not `prompt=login`, is
 * what really enforces "password every time": `prompt` can be skipped. */
export const AFRIKABURN_MAX_AUTH_AGE_SECONDS = 300;

/** Clock skew we tolerate on `auth_time` being slightly in the future. */
const CLOCK_SKEW_SECONDS = 60;

/** Scopes requested. Spec 08: these three only (SEC-013). */
export const AFRIKABURN_SCOPES = ["openid", "email", "profile"] as const;

/** Signature algorithms we accept. Asymmetric only: an HMAC-signed token
 * would be signed with our own client secret, which proves nothing about
 * AfrikaBurn. */
const ACCEPTED_ALGORITHMS = [
  "RS256",
  "RS384",
  "RS512",
  "PS256",
  "PS384",
  "PS512",
  "ES256",
  "ES384",
  "ES512",
  "EdDSA",
];

/** Better Auth reports the callback route by its template, not the URL. */
export const OAUTH2_CALLBACK_PATH = "/oauth2/callback/:providerId";

// --- Discovery -----------------------------------------------------------

/** The parts of the OIDC discovery document we use. */
export interface AfrikaBurnDiscovery {
  issuer: string;
  authorization_endpoint: string;
  token_endpoint: string;
  jwks_uri: string;
}

/** The discovery URL for an issuer (Spec 08: derived, never hard-coded). */
export function discoveryUrlFor(issuer: string): string {
  return `${issuer.replace(/\/+$/, "")}/.well-known/openid-configuration`;
}

/** Fetch and check the discovery document. Throws if it names a different
 * issuer or is missing an endpoint we need. */
export async function fetchDiscovery(
  issuer: string,
  fetchImpl: typeof fetch = fetch,
): Promise<AfrikaBurnDiscovery> {
  const res = await fetchImpl(discoveryUrlFor(issuer), {
    headers: { accept: "application/json" },
    redirect: "error",
  });
  if (!res.ok) {
    throw new AfrikaBurnTokenError("discovery_failed");
  }
  const doc = (await res.json()) as Partial<AfrikaBurnDiscovery>;
  if (doc.issuer !== issuer) {
    throw new AfrikaBurnTokenError("discovery_issuer_mismatch");
  }
  if (!doc.authorization_endpoint || !doc.token_endpoint || !doc.jwks_uri) {
    throw new AfrikaBurnTokenError("discovery_incomplete");
  }
  return doc as AfrikaBurnDiscovery;
}

// --- ID token -----------------------------------------------------------

/** Why an AfrikaBurn ID token (or the token response) was refused. Logged,
 * never shown: the person sees the plain fallback message. */
export class AfrikaBurnTokenError extends Error {
  constructor(public readonly reason: string) {
    super(`AfrikaBurn sign-in refused: ${reason}`);
    this.name = "AfrikaBurnTokenError";
  }
}

/** The claims we rely on, after verification. */
export interface AfrikaBurnClaims extends JWTPayload {
  sub: string;
  auth_time: number;
  email?: string;
  name?: string;
  given_name?: string;
  family_name?: string;
  preferred_username?: string;
}

export interface VerifyIdTokenOptions {
  issuer: string;
  clientId: string;
  getKey: JWTVerifyGetKey;
  /** Seconds since the epoch. Injected for tests. */
  now?: () => number;
  maxAuthAgeSeconds?: number;
}

/**
 * Verify an AfrikaBurn ID token. Fails CLOSED: any doubt throws.
 *
 * Checks the signature against AfrikaBurn's published keys, `iss` (exactly the
 * configured issuer), `aud` (our client ID, with `azp` when there are several
 * audiences), `exp`, and `auth_time` no older than five minutes. A token with
 * no `auth_time` is refused: OIDC only promises it because we send
 * `max_age=0`, and without it "password every time" cannot be checked.
 */
export async function verifyAfrikaBurnIdToken(
  idToken: string | undefined,
  options: VerifyIdTokenOptions,
): Promise<AfrikaBurnClaims> {
  if (!idToken) throw new AfrikaBurnTokenError("no_id_token");
  const nowSeconds = options.now?.() ?? Math.floor(Date.now() / 1000);
  let payload: JWTPayload;
  try {
    ({ payload } = await jwtVerify(idToken, options.getKey, {
      issuer: options.issuer,
      audience: options.clientId,
      algorithms: ACCEPTED_ALGORITHMS,
      requiredClaims: ["exp", "iat", "sub"],
      currentDate: new Date(nowSeconds * 1000),
    }));
  } catch (err) {
    throw new AfrikaBurnTokenError(
      `id_token_invalid: ${err instanceof Error ? err.message : String(err)}`,
    );
  }

  const aud = payload.aud;
  if (
    Array.isArray(aud) &&
    aud.length > 1 &&
    payload.azp !== options.clientId
  ) {
    throw new AfrikaBurnTokenError("azp_mismatch");
  }
  if (payload.azp !== undefined && payload.azp !== options.clientId) {
    throw new AfrikaBurnTokenError("azp_mismatch");
  }
  if (typeof payload.sub !== "string" || payload.sub === "") {
    throw new AfrikaBurnTokenError("sub_missing");
  }

  const authTime = payload.auth_time;
  if (typeof authTime !== "number" || !Number.isFinite(authTime)) {
    throw new AfrikaBurnTokenError("auth_time_missing");
  }
  const maxAge = options.maxAuthAgeSeconds ?? AFRIKABURN_MAX_AUTH_AGE_SECONDS;
  if (nowSeconds - authTime > maxAge) {
    throw new AfrikaBurnTokenError("auth_time_too_old");
  }
  if (authTime - nowSeconds > CLOCK_SKEW_SECONDS) {
    throw new AfrikaBurnTokenError("auth_time_in_future");
  }

  return payload as AfrikaBurnClaims;
}

// --- Profile mapping ----------------------------------------------------

/** The display name from AfrikaBurn's claims, or undefined. */
function displayName(profile: Record<string, unknown>): string | undefined {
  const pick = (v: unknown) =>
    typeof v === "string" && v.trim() ? v.trim() : undefined;
  const given = pick(profile.given_name);
  const family = pick(profile.family_name);
  return (
    pick(profile.name) ??
    (given || family ? [given, family].filter(Boolean).join(" ") : undefined)
  );
}

/**
 * Map AfrikaBurn's profile to the fields Better Auth stores. Minimum fields
 * only (SEC-013): the identifier, email and display name. `emailVerified` is
 * ALWAYS false, whatever AfrikaBurn says (see the header).
 */
export function mapAfrikaBurnProfile(profile: Record<string, unknown>): {
  id: string;
  email: string | undefined;
  name: string | undefined;
  emailVerified: false;
  image: undefined;
} {
  const sub = typeof profile.sub === "string" ? profile.sub : "";
  const email =
    typeof profile.email === "string" && profile.email.trim()
      ? profile.email.trim().toLowerCase()
      : undefined;
  return {
    id: sub,
    email,
    name: displayName(profile),
    emailVerified: false,
    image: undefined,
  };
}

// --- Callback email, for the "unconfirmed account" message ---------------

/**
 * Better Auth reports both "existing confirmed account" and "existing
 * unconfirmed account" as `account_not_linked`, and Spec 08 gives them
 * different instructions. The verified email is known only inside the token
 * exchange, keyed by the one-time authorization code; the callback's after
 * hook reads it back by the same code (same request, same process) to tell
 * the two apart. Entries live a minute and are removed on read.
 */
const CALLBACK_EMAIL_TTL_MS = 60_000;
const CALLBACK_EMAIL_MAX = 500;
const callbackEmails = new Map<string, { email: string; expires: number }>();

export function rememberCallbackEmail(code: string, email: string): void {
  const now = Date.now();
  for (const [k, v] of callbackEmails) {
    if (v.expires < now) callbackEmails.delete(k);
  }
  if (callbackEmails.size >= CALLBACK_EMAIL_MAX) {
    const oldest = callbackEmails.keys().next().value;
    if (oldest !== undefined) callbackEmails.delete(oldest);
  }
  callbackEmails.set(code, { email, expires: now + CALLBACK_EMAIL_TTL_MS });
}

export function takeCallbackEmail(code: string | undefined): string | null {
  if (!code) return null;
  const hit = callbackEmails.get(code);
  callbackEmails.delete(code);
  if (!hit || hit.expires < Date.now()) return null;
  return hit.email;
}

// --- Provider -----------------------------------------------------------

export interface AfrikaBurnProviderDeps {
  discover: (issuer: string) => Promise<AfrikaBurnDiscovery>;
  getKey: (jwksUri: string) => JWTVerifyGetKey;
  exchangeCode: (input: {
    code: string;
    codeVerifier: string | undefined;
    redirectURI: string;
    tokenEndpoint: string;
    clientId: string;
    clientSecret: string;
  }) => Promise<OAuth2Tokens>;
  now?: () => number;
  log?: (message: string) => void;
}

const discoveryCache = new Map<string, Promise<AfrikaBurnDiscovery>>();
const jwksCache = new Map<string, JWTVerifyGetKey>();

/** Production dependencies: discovery cached per process (dropped on
 * failure so the next attempt retries), jose's remote JWKS (it caches and
 * refreshes keys itself), and Better Auth's own token exchange. */
export const defaultAfrikaBurnDeps: AfrikaBurnProviderDeps = {
  discover: (issuer) => {
    let hit = discoveryCache.get(issuer);
    if (!hit) {
      hit = fetchDiscovery(issuer).catch((err: unknown) => {
        discoveryCache.delete(issuer);
        throw err;
      });
      discoveryCache.set(issuer, hit);
    }
    return hit;
  },
  getKey: (jwksUri) => {
    let hit = jwksCache.get(jwksUri);
    if (!hit) {
      hit = createRemoteJWKSet(new URL(jwksUri));
      jwksCache.set(jwksUri, hit);
    }
    return hit;
  },
  exchangeCode: ({
    code,
    codeVerifier,
    redirectURI,
    tokenEndpoint,
    clientId,
    clientSecret,
  }) =>
    validateAuthorizationCode({
      code,
      codeVerifier,
      redirectURI,
      tokenEndpoint,
      options: { clientId, clientSecret, redirectURI },
    }),
  log: (message) => console.warn(`[auth:afrikaburn] ${message}`),
};

/**
 * The generic OAuth provider entry for AfrikaBurn.
 *
 * - `issuer` + `requireIssuerValidation`: the callback MUST carry `iss`
 *   (RFC 9207) and it must match. Depends on IT question 10.
 * - `pkce: true` (the library default is off).
 * - `prompt: "login"` and `max_age=0`: AfrikaBurn asks for the password every
 *   time, and `auth_time` is then required in the ID token. The library sends
 *   both on the sign-in AND the link route.
 * - No `redirectURI` override (it breaks linking). The callback is
 *   `/api/auth/oauth2/callback/afrikaburn` on each app.
 * - `overrideUserInfo` off: the local email and name change only through our
 *   own flows.
 * - `getToken` does the exchange and verifies the ID token: a throw there is
 *   caught by the callback and redirected (`oauth_code_verification_failed`),
 *   so a bad token can never reach account creation. `getUserInfo` verifies
 *   again, because it is the one place the plugin reads claims from.
 */
export function afrikaBurnProvider(
  oidc: AfrikaBurnOidcConfig,
  deps: AfrikaBurnProviderDeps = defaultAfrikaBurnDeps,
): GenericOAuthConfig {
  const verify = async (idToken: string | undefined) => {
    const discovery = await deps.discover(oidc.issuer);
    return verifyAfrikaBurnIdToken(idToken, {
      issuer: oidc.issuer,
      clientId: oidc.clientId,
      getKey: deps.getKey(discovery.jwks_uri),
      ...(deps.now ? { now: deps.now } : {}),
    });
  };

  return {
    providerId: AFRIKABURN_PROVIDER_ID,
    issuer: oidc.issuer,
    discoveryUrl: discoveryUrlFor(oidc.issuer),
    requireIssuerValidation: true,
    clientId: oidc.clientId,
    clientSecret: oidc.clientSecret,
    scopes: [...AFRIKABURN_SCOPES],
    pkce: true,
    prompt: "login",
    authorizationUrlParams: { max_age: "0" },
    overrideUserInfo: false,

    getToken: async ({ code, codeVerifier, redirectURI }) => {
      const discovery = await deps.discover(oidc.issuer);
      const tokens = await deps.exchangeCode({
        code,
        codeVerifier,
        redirectURI,
        tokenEndpoint: discovery.token_endpoint,
        clientId: oidc.clientId,
        clientSecret: oidc.clientSecret,
      });
      try {
        const claims = await verify(tokens.idToken);
        const email = mapAfrikaBurnProfile(claims).email;
        if (email) rememberCallbackEmail(code, email);
      } catch (err) {
        deps.log?.(err instanceof Error ? err.message : String(err));
        throw err;
      }
      return tokens;
    },

    getUserInfo: async (tokens) => {
      try {
        const claims = await verify(tokens.idToken);
        const mapped = mapAfrikaBurnProfile(claims);
        return {
          id: mapped.id,
          email: mapped.email ?? "",
          name: mapped.name ?? "",
          emailVerified: false,
          sub: claims.sub,
        };
      } catch (err) {
        // null → the callback redirects with `user_info_is_missing`, which
        // shows the fallback. Fail closed.
        deps.log?.(err instanceof Error ? err.message : String(err));
        return null;
      }
    },

    mapProfileToUser: (profile) => {
      const mapped = mapAfrikaBurnProfile(profile);
      return {
        id: mapped.id,
        emailVerified: false,
        ...(mapped.email ? { email: mapped.email } : {}),
        ...(mapped.name ? { name: mapped.name } : {}),
      };
    },
  };
}

// --- Request hooks ------------------------------------------------------

type HookCtx = Parameters<Parameters<typeof createAuthMiddleware>[0]>[0];

function bodyField(ctx: HookCtx, key: string): unknown {
  const body = ctx.body as Record<string, unknown> | undefined;
  return body?.[key];
}

/** Two-factor refusal, with its own code so the error page can say why. */
export function twoFactorRefusal(): APIError {
  return new APIError("FORBIDDEN", {
    code: AFRIKABURN_TWO_FACTOR_CODE,
    message: describeAfrikaBurnError(AFRIKABURN_TWO_FACTOR_CODE),
  });
}

/**
 * `hooks.before` for AfrikaBurn. Returns undefined for every other request.
 *
 * - `/sign-in/social` and `/link-social` with `afrikaburn` are refused: the
 *   plugin registers the provider there too, and those routes skip parts of
 *   the flow. Sign-in and linking each have exactly one route.
 * - `/sign-in/oauth2` and `/oauth2/link` always get our error route as
 *   `errorCallbackURL`, whatever the browser asked for.
 * - A callback that comes back from AfrikaBurn with an error, or with no
 *   code, goes to our error route (the library would send it to its own).
 * - `/oauth2/link` needs a FRESH session (created within `freshAge`, 24 hours
 *   by Better Auth's default, the same window `/unlink-account` uses), read
 *   from the database rather than the cookie cache, and refuses accounts with
 *   two-factor sign-in.
 */
export async function afrikaBurnBeforeHook(ctx: HookCtx) {
  const path = ctx.path;

  // AfrikaBurn sent the person back with an error (for example
  // `access_denied` when they cancelled), or with no code. Better Auth 1.6.25
  // redirects those BEFORE it reads the state, so they would land on the
  // library's own /error page instead of ours. Catch them here first.
  if (
    isAfrikaBurnCallback(
      ctx as { path?: string; params?: Record<string, unknown> },
    )
  ) {
    const query = ctx.query as Record<string, unknown> | undefined;
    const providerError =
      typeof query?.error === "string" ? query.error : undefined;
    const code = typeof query?.code === "string" ? query.code : "";
    if (providerError !== undefined || code === "") {
      const shown =
        providerError === "access_denied" ? "access_denied" : "provider_error";
      throw ctx.redirect(`${AFRIKABURN_ERROR_PATH}?error=${shown}`);
    }
    await refuseStaleLinkCompletion(ctx, query?.state);
    return;
  }

  if (
    (path === "/sign-in/social" || path === "/link-social") &&
    bodyField(ctx, "provider") === AFRIKABURN_PROVIDER_ID
  ) {
    throw new APIError("BAD_REQUEST", {
      code: "afrikaburn_route_refused",
      message: "AfrikaBurn sign-in uses its own route.",
    });
  }

  if (bodyField(ctx, "providerId") !== AFRIKABURN_PROVIDER_ID) return;

  if (path === "/sign-in/oauth2") {
    return {
      context: {
        body: {
          ...(ctx.body as Record<string, unknown>),
          errorCallbackURL: AFRIKABURN_ERROR_PATH,
        },
      },
    };
  }

  if (path === "/oauth2/link") {
    const session = await getSessionFromCtx(ctx, { disableCookieCache: true });
    if (!session?.session) {
      throw new APIError("UNAUTHORIZED", {
        code: "UNAUTHORIZED",
        message: "Sign in first.",
      });
    }
    const freshAge = ctx.context.sessionConfig.freshAge;
    if (freshAge !== 0) {
      const createdAt = new Date(session.session.createdAt).getTime();
      if (Date.now() - createdAt >= freshAge * 1000) {
        throw new APIError("FORBIDDEN", {
          code: AFRIKABURN_STALE_SESSION_CODE,
          message: describeAfrikaBurnError(AFRIKABURN_STALE_SESSION_CODE),
        });
      }
    }
    const user = session.user as { twoFactorEnabled?: boolean | null };
    if (user.twoFactorEnabled) throw twoFactorRefusal();
    return {
      context: {
        body: {
          ...(ctx.body as Record<string, unknown>),
          errorCallbackURL: AFRIKABURN_ERROR_PATH,
        },
      },
    };
  }
  return;
}

/**
 * A CONNECT is checked when it starts (`/oauth2/link`: fresh session, no
 * two-factor), but Better Auth 1.6.25 finishes it from the stored state
 * alone: the callback links the AfrikaBurn identity to `link.userId` without
 * asking whether that person is still signed in. A pre-claimer could start a
 * connect, take-back could remove their sessions and connection, and the
 * held callback would then reattach their AfrikaBurn login to the owner's
 * newly confirmed account (Spec 08 §"Pre-claimed accounts").
 *
 * So on the callback, when the stored state carries a link, the same checks
 * run again against the request's live session, read from the database: the
 * session must still exist, belong to `link.userId`, be fresh, and the user
 * must not have two-factor on. Otherwise the state is spent and the person
 * lands on our error route. The state row is only READ here; the library
 * consumes it as usual when the checks pass.
 */
async function refuseStaleLinkCompletion(
  ctx: HookCtx,
  state: unknown,
): Promise<void> {
  if (typeof state !== "string" || state === "") return;
  const row = await ctx.context.internalAdapter.findVerificationValue(state);
  if (!row) return; // the library reports the missing state itself
  let link: { userId?: unknown } | undefined;
  try {
    link = (JSON.parse(row.value) as { link?: { userId?: unknown } }).link;
  } catch {
    return; // not ours to judge; the library rejects unparseable state
  }
  if (!link) return; // a sign-in, not a connect

  const refuse = async (code: string): Promise<never> => {
    await ctx.context.internalAdapter
      .deleteVerificationByIdentifier(state)
      .catch(() => undefined);
    throw ctx.redirect(`${AFRIKABURN_ERROR_PATH}?error=${code}`);
  };

  const session = await getSessionFromCtx(ctx, { disableCookieCache: true });
  if (!session?.session || session.user.id !== String(link.userId)) {
    return refuse(AFRIKABURN_LINK_SESSION_ENDED_CODE);
  }
  const freshAge = ctx.context.sessionConfig.freshAge;
  if (
    freshAge !== 0 &&
    Date.now() - new Date(session.session.createdAt).getTime() >=
      freshAge * 1000
  ) {
    return refuse(AFRIKABURN_STALE_SESSION_CODE);
  }
  if (
    (session.user as { twoFactorEnabled?: boolean | null }).twoFactorEnabled
  ) {
    return refuse(AFRIKABURN_TWO_FACTOR_CODE);
  }
}

/** True when the request is the AfrikaBurn OAuth callback. */
export function isAfrikaBurnCallback(
  ctx: { path?: string; params?: Record<string, unknown> } | null | undefined,
): boolean {
  return (
    ctx?.path === OAUTH2_CALLBACK_PATH &&
    ctx.params?.providerId === AFRIKABURN_PROVIDER_ID
  );
}

/**
 * Rewrite an `account_not_linked` redirect to `account_unconfirmed` when
 * the matching account's email is not confirmed. Pure, for tests.
 */
export function rewriteNotLinkedLocation(
  location: string,
  existingEmailVerified: boolean | null,
): string | null {
  if (existingEmailVerified !== false) return null;
  const isAbsolute = /^[a-z][a-z0-9+.-]*:/i.test(location);
  const url = new URL(location, "http://relative.invalid");
  if (url.searchParams.get("error") !== "account_not_linked") return null;
  url.searchParams.set("error", AFRIKABURN_UNCONFIRMED_ACCOUNT_CODE);
  url.searchParams.delete("error_description");
  return isAbsolute ? url.toString() : `${url.pathname}${url.search}`;
}

/** `hooks.after` for AfrikaBurn: tells the two `account_not_linked` cases
 * apart (see `rememberCallbackEmail`). Anything else passes through. */
export async function afrikaBurnAfterHook(ctx: HookCtx) {
  if (!isAfrikaBurnCallback(ctx)) return;
  const code = (ctx.query as Record<string, unknown> | undefined)?.code;
  const email = takeCallbackEmail(typeof code === "string" ? code : undefined);
  const returned = ctx.context.returned;
  if (!email || !isAPIError(returned)) return;
  const location = new Headers(
    returned.headers as ConstructorParameters<typeof Headers>[0],
  ).get("location");
  if (!location || !location.includes("account_not_linked")) return;
  const found = await ctx.context.internalAdapter.findUserByEmail(email);
  const rewritten = rewriteNotLinkedLocation(
    location,
    found ? Boolean(found.user.emailVerified) : null,
  );
  if (rewritten) throw ctx.redirect(rewritten);
}

/** Session hook: an account with two-factor sign-in cannot get a session
 * through AfrikaBurn (Spec 08 SEC-015). Throwing an APIError, not returning
 * false: the callback forwards `e.body.code` to our error page, where
 * `false` would surface as the generic `unable_to_create_session`. */
export async function refuseTwoFactorAfrikaBurnSession(
  session: { userId: string },
  ctx: unknown,
): Promise<void> {
  const c = ctx as
    (HookCtx & { params?: Record<string, unknown> }) | null | undefined;
  if (!c || !isAfrikaBurnCallback(c)) return;
  const user = (await c.context.internalAdapter.findUserById(
    session.userId,
  )) as { twoFactorEnabled?: boolean | null } | null;
  if (user?.twoFactorEnabled) throw twoFactorRefusal();
}

/** Token fields dropped from every AfrikaBurn account row (SEC-014: we need
 * none after sign-in, and `encryptOAuthTokens` would not cover ID tokens). */
export const STRIPPED_TOKEN_FIELDS = {
  accessToken: null,
  refreshToken: null,
  idToken: null,
  accessTokenExpiresAt: null,
  refreshTokenExpiresAt: null,
} as const;
