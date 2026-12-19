import { describe, it, expect, beforeAll, beforeEach } from "vitest";
import { betterAuth } from "better-auth";
import { memoryAdapter } from "better-auth/adapters/memory";

import { buildAuthOptions } from "../src/config";

// SIGN IN WITH AFRIKABURN, END TO END AGAINST A REAL KEYCLOAK (Spec 08).
//
// The unit suites prove each piece with hand-made tokens. This one proves the
// pieces meet a real OpenID provider of the same kind as TMI Identity: the
// authorization request it receives, the `iss` it sends back (RFC 9207), the
// `auth_time` it puts in the ID token for `max_age=0`, PKCE, the token
// exchange, our ID-token verification against its live JWKS, and what lands
// in the account tables.
//
// It runs the REAL `buildAuthOptions` — every hook, the plugin, the take-back
// wiring — and swaps only the database for Better Auth's in-memory adapter,
// because the app's Neon drivers need proxies this check does not.
//
// The "browser" is fetch with two cookie jars: ours and Keycloak's. Keycloak
// is the local one from docker-compose.local.yml (profile `afrikaburn`):
// throwaway realm, synthetic users. NEVER login.afrikaburn.net.

const KEYCLOAK = process.env.AFRIKABURN_KEYCLOAK_URL ?? "http://localhost:8085";
const REALM = "afrikaburn-test";
const ISSUER = `${KEYCLOAK}/realms/${REALM}`;
const CLIENT_ID = "contributors-local";
const CLIENT_SECRET = "local-test-secret-not-a-secret";
const APP = "http://localhost:3000";
const PASSWORD = "local-test-password-not-a-secret";

const reachable = await fetch(`${ISSUER}/.well-known/openid-configuration`)
  .then((r) => r.ok)
  .catch(() => false);
if (!reachable) {
  console.warn(
    `[keycloak] ${ISSUER} is not reachable — start it with ` +
      "`docker compose -f docker-compose.local.yml --profile afrikaburn up -d keycloak`. " +
      "Skipping the real-provider round trip.",
  );
}

// --- A tiny browser ------------------------------------------------------

class Jar {
  private readonly cookies = new Map<string, string>();
  take(res: Response): void {
    for (const line of res.headers.getSetCookie()) {
      const [pair] = line.split(";");
      const eq = pair?.indexOf("=") ?? -1;
      if (!pair || eq <= 0) continue;
      const name = pair.slice(0, eq).trim();
      const value = pair.slice(eq + 1).trim();
      if (/max-age=0|expires=thu, 01 jan 1970/i.test(line) || value === "") {
        this.cookies.delete(name);
      } else {
        this.cookies.set(name, value);
      }
    }
  }
  header(): string {
    return [...this.cookies].map(([k, v]) => `${k}=${v}`).join("; ");
  }
  has(prefix: string): boolean {
    return [...this.cookies.keys()].some((k) => k.includes(prefix));
  }
}

// --- Keycloak admin, to make a fresh synthetic person per test ------------

async function adminToken(): Promise<string> {
  const res = await fetch(
    `${KEYCLOAK}/realms/master/protocol/openid-connect/token`,
    {
      method: "POST",
      headers: { "content-type": "application/x-www-form-urlencoded" },
      body: new URLSearchParams({
        grant_type: "password",
        client_id: "admin-cli",
        username: "admin",
        password: "admin",
      }),
    },
  );
  const body = (await res.json()) as { access_token: string };
  return body.access_token;
}

let n = 0;
/** A new Keycloak user whose email Keycloak marks VERIFIED — the case we must
 * not trust. */
async function keycloakUser(email?: string): Promise<{
  username: string;
  email: string;
}> {
  n += 1;
  const username = `burner-${Date.now()}-${n}`;
  const address = email ?? `${username}@afrikaburn-test.local`;
  const res = await fetch(`${KEYCLOAK}/admin/realms/${REALM}/users`, {
    method: "POST",
    headers: {
      authorization: `Bearer ${await adminToken()}`,
      "content-type": "application/json",
    },
    body: JSON.stringify({
      username,
      email: address,
      emailVerified: true,
      firstName: "Test",
      lastName: "Burner",
      enabled: true,
      credentials: [{ type: "password", value: PASSWORD, temporary: false }],
    }),
  });
  if (res.status !== 201) {
    throw new Error(`keycloak user create ${res.status}: ${await res.text()}`);
  }
  return { username, email: address };
}

// --- Our auth stack, real options, in-memory tables ----------------------

type Row = Record<string, unknown>;
interface Tables {
  user: Row[];
  session: Row[];
  account: Row[];
  verification: Row[];
  rateLimit: Row[];
  twoFactor: Row[];
  passkey: Row[];
}

let tables: Tables;
let auth: ReturnType<typeof betterAuth>;

function makeAuth() {
  tables = {
    user: [],
    session: [],
    account: [],
    verification: [],
    rateLimit: [],
    twoFactor: [],
    passkey: [],
  };
  const options = buildAuthOptions({
    BETTER_AUTH_SECRET: "keycloak-integration-secret-0123456789abcdef",
    BETTER_AUTH_URL: APP,
    AFRIKABURN_OIDC_ISSUER: ISSUER,
    AFRIKABURN_OIDC_CLIENT_ID: CLIENT_ID,
    AFRIKABURN_OIDC_CLIENT_SECRET: CLIENT_SECRET,
    AFRIKABURN_E2E_WITHOUT_EMAIL: "1",
  });
  auth = betterAuth({
    ...options,
    database: memoryAdapter(tables as unknown as Record<string, Row[]>),
    rateLimit: { enabled: false },
  }) as unknown as ReturnType<typeof betterAuth>;
}

async function app(
  path: string,
  init: { method?: string; body?: unknown; jar: Jar },
): Promise<Response> {
  const res = await auth.handler(
    new Request(`${APP}/api/auth${path}`, {
      method: init.method ?? "GET",
      headers: {
        origin: APP,
        cookie: init.jar.header(),
        ...(init.body ? { "content-type": "application/json" } : {}),
      },
      ...(init.body ? { body: JSON.stringify(init.body) } : {}),
    }),
  );
  init.jar.take(res);
  return res;
}

/** Start an AfrikaBurn sign-in (or link) and return Keycloak's URL. */
async function start(
  jar: Jar,
  route: "/sign-in/oauth2" | "/oauth2/link" = "/sign-in/oauth2",
): Promise<URL> {
  const res = await app(route, {
    method: "POST",
    jar,
    body: { providerId: "afrikaburn", callbackURL: "/welcome" },
  });
  const body = (await res.json()) as { url?: string; code?: string };
  if (!body.url) throw new Error(`no url: ${JSON.stringify(body)}`);
  return new URL(body.url);
}

/** Keycloak's login form: fill it, return where Keycloak sends us. */
async function keycloakLogin(
  authorizeUrl: URL,
  username: string,
  kcJar: Jar,
): Promise<URL> {
  const page = await fetch(authorizeUrl, {
    redirect: "manual",
    headers: { cookie: kcJar.header() },
  });
  kcJar.take(page);
  const html = await page.text();
  const action = /<form[^>]*id="kc-form-login"[^>]*action="([^"]+)"/.exec(
    html,
  )?.[1];
  if (!action) {
    throw new Error(
      `Keycloak did not show its login form (status ${page.status})`,
    );
  }
  const res = await fetch(action.replace(/&amp;/g, "&"), {
    method: "POST",
    redirect: "manual",
    headers: {
      cookie: kcJar.header(),
      "content-type": "application/x-www-form-urlencoded",
    },
    body: new URLSearchParams({
      username,
      password: PASSWORD,
      credentialId: "",
    }),
  });
  kcJar.take(res);
  const location = res.headers.get("location");
  if (!location) throw new Error(`Keycloak login gave ${res.status}`);
  return new URL(location);
}

/** Finish: hand Keycloak's redirect to our callback. Returns where WE send
 * the browser. */
async function callback(redirect: URL, jar: Jar): Promise<string> {
  const res = await app(
    `${redirect.pathname.replace("/api/auth", "")}${redirect.search}`,
    {
      jar,
    },
  );
  return res.headers.get("location") ?? `(status ${res.status})`;
}

async function signInWithAfrikaBurn(
  username: string,
  jar = new Jar(),
  kcJar = new Jar(),
): Promise<{ location: string; jar: Jar; kcJar: Jar; authorize: URL }> {
  const authorize = await start(jar);
  const redirect = await keycloakLogin(authorize, username, kcJar);
  return { location: await callback(redirect, jar), jar, kcJar, authorize };
}

async function signUpWithPassword(email: string): Promise<Jar> {
  const jar = new Jar();
  const res = await app("/sign-up/email", {
    method: "POST",
    jar,
    body: { email, password: "correct-horse-battery-staple", name: "Owner" },
  });
  expect(res.status).toBe(200);
  return jar;
}

// --- The checks ----------------------------------------------------------

describe.skipIf(!reachable)(
  "Sign in with AfrikaBurn against a real Keycloak",
  () => {
    beforeAll(() => {
      expect(ISSUER).toMatch(/^http:\/\/(localhost|127\.0\.0\.1)/);
    });
    beforeEach(() => makeAuth());

    it("asks Keycloak for the password every time, with PKCE and only three scopes", async () => {
      const url = await start(new Jar());
      expect(url.origin + url.pathname).toBe(
        `${ISSUER}/protocol/openid-connect/auth`,
      );
      expect(url.searchParams.get("prompt")).toBe("login");
      expect(url.searchParams.get("max_age")).toBe("0");
      expect(url.searchParams.get("code_challenge_method")).toBe("S256");
      expect(url.searchParams.get("code_challenge")).toBeTruthy();
      expect(url.searchParams.get("scope")?.split(" ").sort()).toEqual([
        "email",
        "openid",
        "profile",
      ]);
      expect(url.searchParams.get("redirect_uri")).toBe(
        `${APP}/api/auth/oauth2/callback/afrikaburn`,
      );
    });

    it("signs a new person up with an UNCONFIRMED email and stores no AfrikaBurn token", async () => {
      const person = await keycloakUser();
      const { location, jar } = await signInWithAfrikaBurn(person.username);

      expect(location).toBe("/welcome");
      expect(jar.has("session_token")).toBe(true);
      const user = tables.user.find((u) => u.email === person.email);
      expect(user).toBeDefined();
      // Keycloak said email_verified: true. We do not take its word.
      expect(user?.emailVerified).toBe(false);
      const account = tables.account.find((a) => a.providerId === "afrikaburn");
      expect(account?.userId).toBe(user?.id);
      expect(account?.accountId).toMatch(/[0-9a-f-]{36}/); // Keycloak's sub
      expect(account?.accessToken ?? null).toBeNull();
      expect(account?.refreshToken ?? null).toBeNull();
      expect(account?.idToken ?? null).toBeNull();
    });

    it("asks for the password again even while Keycloak still has a session", async () => {
      const person = await keycloakUser();
      const first = await signInWithAfrikaBurn(person.username);
      expect(first.location).toBe("/welcome");

      // Same Keycloak cookies (still signed in there). prompt=login must put
      // the login form in front of the next person anyway.
      const again = await start(new Jar());
      const page = await fetch(again, {
        redirect: "manual",
        headers: { cookie: first.kcJar.header() },
      });
      expect(page.status).toBe(200);
      expect(await page.text()).toContain('id="kc-form-login"');
    });

    it("lands a returning person in the same account, found by sub", async () => {
      const person = await keycloakUser();
      await signInWithAfrikaBurn(person.username);
      const usersAfterFirst = tables.user.length;
      const second = await signInWithAfrikaBurn(person.username);
      expect(second.location).toBe("/welcome");
      expect(tables.user.length).toBe(usersAfterFirst);
    });

    it("never joins an existing CONFIRMED account by email", async () => {
      const person = await keycloakUser();
      await signUpWithPassword(person.email);
      const owner = tables.user.find((u) => u.email === person.email);
      if (owner) owner.emailVerified = true;

      const { location, jar } = await signInWithAfrikaBurn(person.username);
      expect(location).toBe("/auth/afrikaburn-error?error=account_not_linked");
      expect(jar.has("session_token")).toBe(false);
      expect(tables.account.some((a) => a.providerId === "afrikaburn")).toBe(
        false,
      );
    });

    it("tells an existing UNCONFIRMED account apart, and joins nothing", async () => {
      const person = await keycloakUser();
      await signUpWithPassword(person.email);

      const { location } = await signInWithAfrikaBurn(person.username);
      expect(location).toBe("/auth/afrikaburn-error?error=account_unconfirmed");
      expect(tables.account.some((a) => a.providerId === "afrikaburn")).toBe(
        false,
      );
    });

    it("refuses an account with two-factor sign-in, with its own code", async () => {
      const person = await keycloakUser();
      await signInWithAfrikaBurn(person.username);
      const user = tables.user.find((u) => u.email === person.email);
      if (user) user.twoFactorEnabled = true;

      const { location, jar } = await signInWithAfrikaBurn(person.username);
      // The library also forwards the message as error_description; the page
      // reads only `error`.
      const landed = new URL(location, APP);
      expect(landed.pathname).toBe("/auth/afrikaburn-error");
      expect(landed.searchParams.get("error")).toBe("two_factor_account");
      expect(jar.has("session_token")).toBe(false);
    });

    it("refuses the side doors", async () => {
      const jar = new Jar();
      const social = await app("/sign-in/social", {
        method: "POST",
        jar,
        body: { provider: "afrikaburn", callbackURL: "/" },
      });
      expect(social.status).toBe(400);
    });

    it("connects AfrikaBurn to a signed-in account with a matching email, then signs in with it", async () => {
      const person = await keycloakUser();
      const jar = await signUpWithPassword(person.email);

      const authorize = await start(jar, "/oauth2/link");
      expect(authorize.searchParams.get("max_age")).toBe("0");
      expect(authorize.searchParams.get("prompt")).toBe("login");
      const redirect = await keycloakLogin(
        authorize,
        person.username,
        new Jar(),
      );
      expect(await callback(redirect, jar)).toBe("/welcome");

      const owner = tables.user.find((u) => u.email === person.email);
      const link = tables.account.find((a) => a.providerId === "afrikaburn");
      expect(link?.userId).toBe(owner?.id);
      expect(link?.idToken ?? null).toBeNull();
      // Linking never confirms the email.
      expect(owner?.emailVerified).toBe(false);

      const later = await signInWithAfrikaBurn(person.username);
      expect(later.location).toBe("/welcome");
      const sessions = tables.session.filter((s) => s.userId === owner?.id);
      expect(sessions.length).toBeGreaterThanOrEqual(2);
    });

    it("refuses to connect an AfrikaBurn account whose email differs", async () => {
      const person = await keycloakUser();
      const jar = await signUpWithPassword(`other-${person.email}`);
      const authorize = await start(jar, "/oauth2/link");
      const redirect = await keycloakLogin(
        authorize,
        person.username,
        new Jar(),
      );
      expect(await callback(redirect, jar)).toBe(
        "/auth/afrikaburn-error?error=email_doesn%27t_match",
      );
      expect(tables.account.some((a) => a.providerId === "afrikaburn")).toBe(
        false,
      );
    });

    it("sends a cancelled sign-in to our error page, not the library's", async () => {
      const jar = new Jar();
      const authorize = await start(jar);
      const state = authorize.searchParams.get("state") ?? "";
      const location = await callback(
        new URL(
          `${APP}/api/auth/oauth2/callback/afrikaburn?error=access_denied&state=${state}&iss=${encodeURIComponent(ISSUER)}`,
        ),
        jar,
      );
      expect(location).toBe("/auth/afrikaburn-error?error=access_denied");
    });

    it("refuses a callback whose iss is not the configured issuer", async () => {
      const person = await keycloakUser();
      const jar = new Jar();
      const authorize = await start(jar);
      const redirect = await keycloakLogin(
        authorize,
        person.username,
        new Jar(),
      );
      redirect.searchParams.set("iss", "http://localhost:8085/realms/evil");
      expect(await callback(redirect, jar)).toBe(
        "/auth/afrikaburn-error?error=issuer_mismatch",
      );
      expect(tables.user.some((u) => u.email === person.email)).toBe(false);
    });

    it("refuses to finish a link that was started before the owner took the account back", async () => {
      // A pre-claims an account with B's email through AfrikaBurn...
      const person = await keycloakUser();
      const { jar } = await signInWithAfrikaBurn(person.username);
      const user = tables.user.find((u) => u.email === person.email);

      // ...starts connecting AfrikaBurn again (fresh session, allowed) and
      // gets as far as AfrikaBurn's redirect back, then waits.
      const authorize = await start(jar, "/oauth2/link");
      const held = await keycloakLogin(authorize, person.username, new Jar());

      // B takes the account back: what the take-back does to these tables.
      tables.account = tables.account.filter(
        (a) => !(a.userId === user?.id && a.providerId === "afrikaburn"),
      );
      tables.session = tables.session.filter((s) => s.userId !== user?.id);
      if (user) user.emailVerified = true;

      // A finishes the held link. It must not reattach to B's confirmed account.
      const landed = new URL(await callback(held, jar), APP);
      expect(landed.pathname).toBe("/auth/afrikaburn-error");
      expect(landed.searchParams.get("error")).toBe("link_session_ended");
      expect(
        tables.account.some(
          (a) => a.userId === user?.id && a.providerId === "afrikaburn",
        ),
      ).toBe(false);
    });
  },
);
