// e2e/lib/keycloak.ts — the LOCAL Keycloak that stands in for AfrikaBurn's TMI
// Identity in `E2E_AFRIKABURN=1 pnpm e2e:local` (Spec 08). Throwaway realm,
// synthetic users, admin/admin. It refuses to talk to anything that is not on
// localhost: we never test against login.afrikaburn.net.

import { createHmac } from "node:crypto";

export const KEYCLOAK_URL =
  process.env.AFRIKABURN_KEYCLOAK_URL ?? "http://localhost:8085";
const REALM = "afrikaburn-test";
export const KEYCLOAK_PASSWORD = "local-test-password-not-a-secret";

/** True when this run drives Sign in with AfrikaBurn against Keycloak. */
export function isAfrikaBurnRun(): boolean {
  return process.env.E2E_AFRIKABURN === "1";
}

function assertLocal(): void {
  const host = new URL(KEYCLOAK_URL).hostname;
  if (host !== "localhost" && host !== "127.0.0.1") {
    throw new Error(`[e2e] refusing a non-local Keycloak: ${KEYCLOAK_URL}`);
  }
}

async function adminToken(): Promise<string> {
  assertLocal();
  const res = await fetch(
    `${KEYCLOAK_URL}/realms/master/protocol/openid-connect/token`,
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

let seq = 0;

/**
 * A fresh synthetic AfrikaBurn person. Keycloak marks the email VERIFIED,
 * which is exactly what the app must not trust.
 */
export async function createKeycloakUser(
  email?: string,
): Promise<{ username: string; email: string }> {
  seq += 1;
  const username = `e2e-${Date.now()}-${process.pid}-${seq}`;
  const address = email ?? `${username}@afrikaburn-test.local`;
  const res = await fetch(`${KEYCLOAK_URL}/admin/realms/${REALM}/users`, {
    method: "POST",
    headers: {
      authorization: `Bearer ${await adminToken()}`,
      "content-type": "application/json",
    },
    body: JSON.stringify({
      username,
      email: address,
      emailVerified: true,
      firstName: "E2E",
      lastName: "Burner",
      enabled: true,
      credentials: [
        { type: "password", value: KEYCLOAK_PASSWORD, temporary: false },
      ],
    }),
  });
  if (res.status !== 201) {
    throw new Error(`[e2e] Keycloak user ${res.status}: ${await res.text()}`);
  }
  return { username, email: address };
}

/**
 * A verification link for `email`, signed with the LOCAL auth secret the way
 * Better Auth signs it (HS256 JWT of `{ email }`). This stands in for the
 * inbox that `e2e:local` does not have; it is test-side only and needs the
 * secret the local stack was started with. Never usable against a real
 * deployment, whose secret the suite does not hold.
 */
export function verificationLink(
  appUrl: string,
  email: string,
  callbackURL = "/",
): string {
  const secret = process.env.BETTER_AUTH_SECRET;
  if (!secret) throw new Error("[e2e] BETTER_AUTH_SECRET is not set");
  const b64 = (v: string | Buffer) => Buffer.from(v).toString("base64url");
  const now = Math.floor(Date.now() / 1000);
  const header = b64(JSON.stringify({ alg: "HS256" }));
  const payload = b64(
    JSON.stringify({ email: email.toLowerCase(), iat: now, exp: now + 3600 }),
  );
  const signature = createHmac("sha256", secret)
    .update(`${header}.${payload}`)
    .digest("base64url");
  const token = `${header}.${payload}.${signature}`;
  return `${appUrl}/api/auth/verify-email?token=${token}&callbackURL=${encodeURIComponent(callbackURL)}`;
}
