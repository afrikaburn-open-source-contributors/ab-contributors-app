// Database side effects for Sign in with AfrikaBurn (Spec 08). Kept apart from
// account.ts because config.ts needs them, and account.ts imports config.ts.

import { and, eq, like } from "drizzle-orm";
import { createHttpDb, schema } from "@quagga/db";
import { isSanitized } from "@quagga/core";
import type { SecurityEventLogKind } from "@quagga/types";
import { AFRIKABURN_PROVIDER_ID } from "./env";
import type { ProofPath, RemovedWaysIn } from "./afrikaburn-reclaim";

/** Better Auth's provider id for the email + password sign-in. */
const CREDENTIAL_PROVIDER_ID = "credential";

/**
 * Remove every way in a pre-claimer could have added, and end every session.
 * Sequential (the neon-http driver has no transactions); any failed statement
 * throws, and the caller treats a throw as "the take-back did not happen".
 *
 * On the `verify` path the password goes too, once anything else was found
 * (see afrikaburn-reclaim.ts §THE PASSWORD). Never on `reset`: Better Auth
 * runs the reset hook AFTER writing the new password, so deleting the
 * credential row there would delete the owner's own new password.
 */
export async function removeWaysIn(
  authUserId: string,
  path: ProofPath,
): Promise<RemovedWaysIn> {
  const db = createHttpDb();
  const connections = await db
    .delete(schema.account)
    .where(
      and(
        eq(schema.account.userId, authUserId),
        eq(schema.account.providerId, AFRIKABURN_PROVIDER_ID),
      ),
    )
    .returning({ id: schema.account.id });
  const passkeys = await db
    .delete(schema.passkey)
    .where(eq(schema.passkey.userId, authUserId))
    .returning({ id: schema.passkey.id });
  const [flag] = await db
    .select({ enabled: schema.user.twoFactorEnabled })
    .from(schema.user)
    .where(eq(schema.user.id, authUserId))
    .limit(1);
  const twoFactorRows = await db
    .delete(schema.twoFactor)
    .where(eq(schema.twoFactor.userId, authUserId))
    .returning({ id: schema.twoFactor.id });
  await db
    .update(schema.user)
    .set({ twoFactorEnabled: false })
    .where(eq(schema.user.id, authUserId));
  const sessions = await db
    .delete(schema.session)
    .where(eq(schema.session.userId, authUserId))
    .returning({ id: schema.session.id });
  // Spend any connect still waiting at AfrikaBurn for this user: Better
  // Auth keeps its OAuth state in `verification`, and a connect's state
  // names the user it would attach to. The callback re-checks the session
  // too (afrikaburn.ts refuseStaleLinkCompletion); this closes the window
  // at the source.
  await db
    .delete(schema.verification)
    .where(like(schema.verification.value, pendingLinkPattern(authUserId)));
  const twoFactor = twoFactorRows.length > 0 || flag?.enabled === true;
  const inUse =
    connections.length > 0 ||
    passkeys.length > 0 ||
    twoFactor ||
    sessions.length > 0;
  let password = false;
  if (path === "verify" && inUse) {
    const credentials = await db
      .delete(schema.account)
      .where(
        and(
          eq(schema.account.userId, authUserId),
          eq(schema.account.providerId, CREDENTIAL_PROVIDER_ID),
        ),
      )
      .returning({ id: schema.account.id });
    password = credentials.length > 0;
  }
  return {
    afrikaburnConnections: connections.length,
    passkeys: passkeys.length,
    twoFactor,
    sessions: sessions.length,
    password,
  };
}

/** A LIKE pattern matching a stored OAuth state whose `link.userId` is this
 * user. Wildcards in the id are escaped, so it can only ever match more
 * narrowly than intended, never another user's row by accident. */
export function pendingLinkPattern(authUserId: string): string {
  const escaped = JSON.stringify(authUserId).replace(/[\\%_]/g, "\\$&");
  return `%"userId":${escaped}%`;
}

/** End every session on the account. Used as the fallback when a password
 * reset's take-back fails, so the reset still signs everyone out. */
export async function endAllSessions(authUserId: string): Promise<void> {
  await createHttpDb()
    .delete(schema.session)
    .where(eq(schema.session.userId, authUserId));
}

function requestContext(headers: Headers | undefined): {
  ip: string | null;
  userAgent: string | null;
} {
  const forwarded = headers?.get("x-forwarded-for")?.split(",")[0]?.trim();
  return {
    ip: forwarded || headers?.get("x-real-ip") || null,
    userAgent: headers?.get("user-agent") || null,
  };
}

/**
 * Append a security event for a Better Auth identity, from inside the auth
 * stack (where no app server action runs). Resolves our `users` row by the
 * Better Auth id, creating it if this is the account's first moment (an
 * AfrikaBurn sign-up creates the identity inside the callback). A sanitized
 * (deleted) account gets nothing. Resolves whether the row was written;
 * never throws.
 */
export async function recordAuthSecurityEvent(
  headers: Headers | undefined,
  authUserId: string,
  email: string | null,
  kind: SecurityEventLogKind,
): Promise<boolean> {
  try {
    const db = createHttpDb();
    await db
      .insert(schema.users)
      .values({ authUserId, email })
      .onConflictDoNothing({ target: schema.users.authUserId });
    const [row] = await db
      .select({
        id: schema.users.id,
        email: schema.users.email,
        sanitizedAt: schema.users.sanitizedAt,
      })
      .from(schema.users)
      .where(eq(schema.users.authUserId, authUserId))
      .limit(1);
    if (!row || isSanitized(row)) return false;
    await db
      .insert(schema.securityEvents)
      .values({ userId: row.id, kind, ...requestContext(headers) });
    return true;
  } catch (err) {
    console.error(
      `[auth:afrikaburn] security event ${kind} not recorded: ${
        err instanceof Error ? err.message : String(err)
      }`,
    );
    return false;
  }
}
