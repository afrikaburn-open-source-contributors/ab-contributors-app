// THE single shared Better Auth configuration, mounted independently by all
// three apps (docs/technical-spec/01-auth-and-identity.md: one betterAuth() config, drizzleAdapter
// pointed at the same Neon DB, each app runs its own in-process copy — not a
// proxy, not a central auth server). Keeping this identical across apps is what
// makes a session minted by one valid in the others.
//
// Env-less boot (AGENTS.md rule 4): constructed with a placeholder secret and the
// build-placeholder DB URL, so `import`ing this never throws and all three apps
// boot to a graceful "not configured" state. Real requests only work once the
// real env is present. Warnings are emitted loudly at construction.

import { betterAuth, type BetterAuthOptions } from "better-auth";
import { drizzleAdapter } from "better-auth/adapters/drizzle";
import { twoFactor } from "better-auth/plugins/two-factor";
import { genericOAuth } from "better-auth/plugins/generic-oauth";
import { createAuthMiddleware } from "better-auth/api";
import { passkey } from "@better-auth/passkey";
import { cancelPendingDeletion, createHttpDb, schema } from "@quagga/db";
import { PASSWORD_MAX_LENGTH, PASSWORD_MIN_LENGTH } from "@quagga/core";
import { sendAuthEmail } from "./email";
import { isReauth } from "./reauth";
import {
  afrikaBurnAfterHook,
  afrikaBurnBeforeHook,
  afrikaBurnProvider,
  isAfrikaBurnCallback,
  refuseTwoFactorAfrikaBurnSession,
  STRIPPED_TOKEN_FIELDS,
} from "./afrikaburn";
import { reclaimIfOutside, type ReclaimDeps } from "./afrikaburn-reclaim";
import {
  endAllSessions,
  recordAuthSecurityEvent,
  removeWaysIn,
} from "./afrikaburn-store";
import {
  AFRIKABURN_PROVIDER_ID,
  AUTH_RP_NAME,
  AUTH_SESSION,
  authConfigWarnings,
  isGoogleConfigured,
  resolveBaseURL,
  resolveCookieDomain,
  resolvePasskeyOrigins,
  resolvePasskeyRpID,
  resolveRequireEmailVerification,
  resolveTrustedOrigins,
  resolveRateLimit,
  resolveUseSecureCookies,
  isEmailProviderConfigured,
  resolveAfrikaBurnOidc,
  type AuthEnv,
} from "./env";

/**
 * What the options need from the running instance. Only the AfrikaBurn
 * take-back uses it (to tell "inside the account" from "outside"), and
 * `createAuth` fills it in once the instance exists. Without it, every
 * request counts as outside, which is the safe side.
 */
export interface AuthRuntime {
  getSession?: (
    headers: Headers,
  ) => Promise<{ user: { id: string } } | null | undefined>;
}

function requestHeaders(ctx: unknown): Headers | undefined {
  const c = ctx as { headers?: Headers; request?: Request } | null | undefined;
  return c?.headers ?? c?.request?.headers;
}

/**
 * Build-time placeholder secret (≥32 chars). Lets `next build`'s page-data
 * collection and env-less local boot construct the instance without a real
 * BETTER_AUTH_SECRET; any signed cookie produced with it is intentionally
 * worthless, and authConfigWarnings() shouts about it.
 */
const PLACEHOLDER_SECRET =
  "quagga-build-placeholder-better-auth-secret-0000000000";

/**
 * Assemble the betterAuth() options from an env bag. Pure aside from binding the
 * Drizzle adapter to a fresh HTTP DB client (no connection is opened until a
 * query runs). Exported so tests and tooling can inspect the resolved options.
 */
export function buildAuthOptions(
  env: AuthEnv = process.env,
  runtime: AuthRuntime = {},
) {
  const baseURL = resolveBaseURL(env);
  const cookieDomain = resolveCookieDomain(env);
  const emailProvider = isEmailProviderConfigured(env);
  const passkeyRpID = resolvePasskeyRpID(env);
  const passkeyOrigins = resolvePasskeyOrigins(env);
  const useSecureCookies = resolveUseSecureCookies(env);
  // Sign in with AfrikaBurn (Spec 08, ENG-015). Null keeps every part of it
  // off: no provider, no hooks, no take-back, no button.
  const afrikaburn = resolveAfrikaBurnOidc(env);
  // The take-back stays wired whenever an email provider exists, not only
  // while AfrikaBurn is configured: switching the provider off (the rollback)
  // must not let a pre-claimed account be confirmed with the pre-claimer's
  // passkeys and two-factor still attached. On an ordinary unconfirmed
  // account there is nothing attached, so it only ends stale sessions.
  const takeBack = Boolean(afrikaburn) || emailProvider;

  const reclaimDeps: ReclaimDeps = {
    isInsideAccount: async (request, authUserId) => {
      if (!request || !runtime.getSession) return false;
      try {
        const current = await runtime.getSession(request.headers);
        return current?.user.id === authUserId;
      } catch {
        return false;
      }
    },
    removeWaysIn,
    record: (request, authUserId, email) =>
      recordAuthSecurityEvent(
        request?.headers,
        authUserId,
        email,
        "account_reclaimed",
      ),
    notify: async (email, removed) => {
      const sent = await sendAuthEmail(env, {
        to: email,
        kind: "account-reclaimed",
        passwordRemoved: removed.password,
      });
      // Without a provider the notice is console-logged, which only happens
      // on a local Keycloak run (resolveAfrikaBurnOidc refuses otherwise).
      return sent || !emailProvider;
    },
  };

  return {
    appName: "AfrikaBurn Contributors",
    secret: env.BETTER_AUTH_SECRET ?? PLACEHOLDER_SECRET,
    ...(baseURL ? { baseURL } : {}),
    // Absolute origins only — never a wildcard (the trustedOrigins ATO class).
    trustedOrigins: resolveTrustedOrigins(env),
    // No outbound telemetry from a POPIA-holding auth stack.
    telemetry: { enabled: false },

    // Auth tables live in OUR Neon DB (owned by @quagga/db). transaction is left
    // at its default (false): the neon-http driver has no transaction support, so
    // operations run sequentially — the documented serverless-safe path.
    database: drizzleAdapter(createHttpDb(), {
      provider: "pg",
      schema: {
        user: schema.user,
        session: schema.session,
        account: schema.account,
        verification: schema.verification,
        rateLimit: schema.rateLimit,
        // Plugin-owned tables (migration 0015). The adapter maps each Better
        // Auth model name to the drizzle table by these keys.
        twoFactor: schema.twoFactor,
        passkey: schema.passkey,
      },
    }),

    emailAndPassword: {
      enabled: true,
      // NIST length policy from @quagga/core — length is the only rule.
      minPasswordLength: PASSWORD_MIN_LENGTH,
      maxPasswordLength: PASSWORD_MAX_LENGTH,
      // DERIVED: required only when a provider exists (see env.ts). "OFF for now"
      // is the honest consequence of RESEND_API_KEY being deliberately unset.
      requireEmailVerification: resolveRequireEmailVerification(env),
      // The spec requires every session killed on reset; Better Auth defaults
      // this to FALSE, so set it explicitly.
      revokeSessionsOnPasswordReset: true,
      sendResetPassword: async ({ user, url }) => {
        await sendAuthEmail(env, { to: user.email, kind: "reset", url });
      },
      onPasswordReset: async ({ user }, request?: Request) => {
        // Spec 08 take-back: a reset from outside an unconfirmed account
        // removes whatever a pre-claimer attached. A reset does not confirm
        // the email in 1.6.25, so a failure must not block the reset itself;
        // it must still sign every device out (revokeSessionsOnPasswordReset
        // runs only if this hook returns).
        if (takeBack) {
          try {
            await reclaimIfOutside(
              {
                id: user.id,
                email: user.email,
                emailVerified: Boolean(user.emailVerified),
              },
              request,
              "reset",
              reclaimDeps,
            );
          } catch (err) {
            console.error(
              `[auth:afrikaburn] take-back on password reset failed: ${
                err instanceof Error ? err.message : String(err)
              }`,
            );
            await endAllSessions(user.id).catch(() => undefined);
          }
        }
        await sendAuthEmail(env, {
          to: user.email,
          kind: "password-reset-completed",
        });
      },
    },

    emailVerification: {
      // Only auto-send on sign-up when there is a provider to send with.
      sendOnSignUp: emailProvider,
      autoSignInAfterVerification: true,
      sendVerificationEmail: async ({ user, url }) => {
        await sendAuthEmail(env, { to: user.email, kind: "verify", url });
      },
      // Spec 08 take-back: runs BEFORE the email is marked confirmed and
      // before autoSignInAfterVerification signs the clicker in. A throw
      // leaves the email unconfirmed.
      ...(takeBack
        ? {
            beforeEmailVerification: async (
              user: { id: string; email: string; emailVerified: boolean },
              request?: Request,
            ) => {
              await reclaimIfOutside(user, request, "verify", reclaimDeps);
            },
          }
        : {}),
    },

    // CHANGE-EMAIL IS OFF AT THE PROVIDER, deliberately.
    //
    // Self-hosting unlocks it, and the 48h revocation window + POPIA state
    // machine for it already exist in @quagga/core / `email_change_requests`.
    // But the flow was never finished: nothing in any app calls
    // `auth.api.changeEmail`, and the account UI ships the control disabled
    // with an honest "not finished yet" notice (AUTH_CAPABILITIES.emailChange
    // is marked `pending`).
    //
    // `enabled: true` nonetheless MOUNTED /api/auth/change-email in all three
    // apps. A disabled button does not close an HTTP endpoint. Better Auth's
    // handler is session-protected (`sensitiveSessionMiddleware`), so this was
    // never reachable while signed out — but it turned a STOLEN SESSION into a
    // permanent account takeover: post a new address, receive the confirmation
    // at that attacker-controlled address (Better Auth sends this hop to the
    // NEW email), click it, and the account's identity has moved. The real
    // owner is never emailed, and a password reset to the new address then
    // locks them out for good.
    //
    // So: no endpoint until the flow that notifies the CURRENT address and
    // honours the revocation window is actually wired. Turning this back on
    // means implementing that first — see docs/technical-spec/02-accounts-and-account-security.md §"Security principles".
    user: {
      changeEmail: { enabled: false },
    },

    // Database sessions (default) + a short-lived signed cookie cache: fast reads
    // without giving up server-side revocation. The numbers live in env.ts's
    // AUTH_SESSION so the console's System panel reports the REAL lifetime
    // rather than a second copy of it.
    session: {
      expiresIn: AUTH_SESSION.expiresInSeconds,
      updateAge: AUTH_SESSION.updateAgeSeconds,
      cookieCache: {
        enabled: true,
        maxAge: AUTH_SESSION.cookieCacheMaxAgeSeconds,
      },
    },

    account: {
      accountLinking: { enabled: true, trustedProviders: ["google"] },
    },

    // THE SIGN-IN PROMISE, KEPT. Every deletion surface tells the burner they
    // have 14 days to change their mind and that signing in cancels it. This is
    // the only thing that makes that true, and it hangs off session creation
    // rather than any one app's sign-in page because the promise does not say
    // WHERE to sign in — a session minted by any of the three apps counts.
    //
    // Fail-open by construction: cancelPendingDeletion never throws, so a DB
    // hiccup here can never lock someone out of their account. The cost of that
    // choice is that a failed rescue is silent to the user, so it logs loudly.
    databaseHooks: {
      ...(afrikaburn
        ? {
            account: {
              create: {
                // SEC-014: no AfrikaBurn token is ever stored.
                before: async (account: { providerId: string }) =>
                  account.providerId === AFRIKABURN_PROVIDER_ID
                    ? { data: { ...account, ...STRIPPED_TOKEN_FIELDS } }
                    : undefined,
                // SEC-016: the connection is made inside Better Auth's
                // callback, where no app server action runs.
                after: async (
                  account: { providerId: string; userId: string },
                  ctx: unknown,
                ) => {
                  if (account.providerId !== AFRIKABURN_PROVIDER_ID) return;
                  await recordAuthSecurityEvent(
                    requestHeaders(ctx),
                    account.userId,
                    null,
                    "afrikaburn_connected",
                  );
                },
              },
              update: {
                // A later sign-in or re-link refreshes the row's tokens;
                // the update carries no provider id, so key off the route.
                before: async (data: Record<string, unknown>, ctx: unknown) =>
                  isAfrikaBurnCallback(
                    ctx as { path?: string; params?: Record<string, unknown> },
                  )
                    ? { data: { ...data, ...STRIPPED_TOKEN_FIELDS } }
                    : undefined,
              },
            },
          }
        : {}),
      session: {
        create: {
          // SEC-015: two-factor accounts cannot get a session through
          // AfrikaBurn (the library asks for TOTP only on password sign-in).
          ...(afrikaburn
            ? {
                before: async (session: { userId: string }, ctx: unknown) => {
                  await refuseTwoFactorAfrikaBurnSession(session, ctx);
                },
              }
            : {}),
          after: async (session: { userId: string }) => {
            // A password check on the way to REQUESTING deletion is not the
            // burner coming back. See ./reauth.
            if (isReauth()) return;
            // `session.userId` is BETTER AUTH's text `user.id`, NOT our uuid
            // `users.id` — passing it as `userId` made every lookup a uuid/text
            // comparison that Postgres refused, silently.
            const { cancelled, email } = await cancelPendingDeletion({
              authUserId: session.userId,
              via: "sign_in",
            });
            if (cancelled && email) {
              await sendAuthEmail(env, {
                to: email,
                kind: "deletion-cancelled",
              });
            }
          },
        },
      },
    },

    // Google social sign-in (existing behaviour), wired only when credentials
    // exist so env-less boot still works. Callback is derived from baseURL.
    ...(isGoogleConfigured(env)
      ? {
          socialProviders: {
            google: {
              clientId: env.GOOGLE_CLIENT_ID as string,
              clientSecret: env.GOOGLE_CLIENT_SECRET as string,
            },
          },
        }
      : {}),

    // Sign in with AfrikaBurn's request hooks: side doors refused, our own
    // error route forced, fresh session + no 2FA to link, and the two
    // "already have an account" cases told apart. See ./afrikaburn.
    ...(afrikaburn
      ? {
          hooks: {
            before: createAuthMiddleware(afrikaBurnBeforeHook),
            after: createAuthMiddleware(afrikaBurnAfterHook),
          },
        }
      : {}),

    // THE most dangerous config to get wrong: DB-backed rate-limit storage so
    // counters are shared across serverless lambdas. Default in-memory storage is
    // per-lambda and effectively no rate limiting at all. Rate limiting is on in
    // production and off in dev by Better Auth's own default.
    rateLimit: {
      storage: "database",
      modelName: "rateLimit",
      // Window/max only when explicitly configured; otherwise Better Auth's
      // secure defaults stand. See resolveRateLimit — this exists so a test
      // deployment can raise the ceiling instead of disabling the limiter.
      ...resolveRateLimit(env),
    },

    // Optional second factors / passwordless accelerators (docs/technical-spec/01-auth-and-identity.md).
    // Both are self-host-only Better Auth plugins — the whole reason we moved off
    // managed Neon. Neither is ever the ONLY way in: password (or Google) stays
    // the primary credential, so a lost passkey or authenticator is never a dead
    // end (recovery: password + 2FA backup codes).
    plugins: [
      twoFactor({
        // Names the account in authenticator apps ("AfrikaBurn Contributors").
        issuer: AUTH_RP_NAME,
        // FOOTGUN GUARD (docs/technical-spec/01-auth-and-identity.md): the raw backup-code option
        // defaults to plaintext storage. Store them ENCRYPTED — plaintext
        // recovery codes in our Neon DB would be a POPIA + security failure.
        backupCodeOptions: { storeBackupCodes: "encrypted" },
        // Let Google-only / passkey-only accounts still enrol a second factor
        // (a password is still required to enrol when a credential account
        // exists). The built-in account lockout (10 fails → 15 min) on the
        // /two-factor/verify endpoints stays at its default.
        allowPasswordless: true,
      }),
      passkey({
        // rpID scoped to the apex so ONE passkey works across all three
        // subdomains; undefined off-apex (localhost/preview) so the browser
        // accepts a request-host rpID. See resolvePasskeyRpID.
        ...(passkeyRpID ? { rpID: passkeyRpID } : {}),
        rpName: AUTH_RP_NAME,
        // Array of expected origins (1.6.25 supports it) — all three prod
        // origins under the apex; undefined off-apex to derive from the request.
        ...(passkeyOrigins ? { origin: passkeyOrigins } : {}),
        // Discoverable (resident) credentials + user verification for a
        // one-tap, username-less sign-in on the non-technical volunteer base.
        authenticatorSelection: {
          residentKey: "preferred",
          userVerification: "preferred",
        },
      }),
      // Sign in with AfrikaBurn (Spec 08): a generic OAuth provider on top of
      // our own sessions (ENG-015). Wired only when resolveAfrikaBurnOidc
      // says so — all three AFRIKABURN_OIDC_* values AND an email provider.
      ...(afrikaburn
        ? [genericOAuth({ config: [afrikaBurnProvider(afrikaburn)] })]
        : []),
    ],

    advanced: {
      cookiePrefix: "quagga",
      // Keyed off the ORIGIN, not NODE_ENV — a production build served over
      // http (how E2E runs locally) must not emit __Secure- cookies the browser
      // will drop. Only an explicit http:// base URL turns this off.
      ...(useSecureCookies === undefined ? {} : { useSecureCookies }),
      // Cross-subdomain SSO — enabled only when actually served under the apex,
      // so localhost / *.vercel.app previews (which cannot share the cookie) still
      // boot and work host-only.
      ...(cookieDomain
        ? { crossSubDomainCookies: { enabled: true, domain: cookieDomain } }
        : {}),
    },
  } satisfies BetterAuthOptions;
}

/** Construct a Better Auth instance for a given env, shouting any warnings. */
export function createAuth(env: AuthEnv = process.env) {
  for (const warning of authConfigWarnings(env)) {
    console.warn(`[auth] ${warning}`);
  }
  // The take-back needs to read the requester's session from the instance
  // these options build, so it is handed a late-bound reader. The cookie
  // cache is skipped: a session revoked a minute ago must not count as
  // "inside the account".
  const late: {
    instance?: ReturnType<
      typeof betterAuth<ReturnType<typeof buildAuthOptions>>
    >;
  } = {};
  const options = buildAuthOptions(env, {
    getSession: async (headers) =>
      late.instance
        ? await late.instance.api.getSession({
            headers,
            query: { disableCookieCache: true },
          })
        : null,
  });
  late.instance = betterAuth(options);
  return late.instance;
}

/**
 * The shared singleton the apps mount:
 *   - `app/api/auth/[...all]/route.ts`: `export const { GET, POST } = toNextJsHandler(auth)`
 *   - server components / actions: `await auth.api.getSession({ headers })`
 */
export const auth = createAuth();

/** The concrete Better Auth instance type, for typing app-side helpers. */
export type Auth = ReturnType<typeof createAuth>;
