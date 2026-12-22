// Proof that the browser confirming an email is the one that signed up.
//
// Clicking a verification link proves control of the INBOX. It does not prove
// that the same person chose the account's password. So the browser that signs
// up gets a signed, httpOnly cookie naming the new user. When the link is
// opened with that cookie, everything is kept. Without it, every way in that
// was set up before the email was proved is removed first (see config.ts
// `beforeEmailVerification`), and the owner chooses a new password.
//
// The cookie grants nothing on its own: it is only read during verification,
// next to a valid verification token.

import { createHmac, timingSafeEqual } from "node:crypto";
import { createAuthMiddleware } from "better-auth/api";
import { parseCookies } from "better-auth/cookies";
import { createHttpDb, schema } from "@quagga/db";
import { eq } from "drizzle-orm";

const COOKIE = "sign_up_proof";
/** Longer than a link lives (1 hour), so a re-sent link still matches. */
const MAX_AGE_SECONDS = 7 * 24 * 60 * 60;

function sign(userId: string, secret: string): string {
  return createHmac("sha256", secret)
    .update(`sign-up-proof:${userId}`)
    .digest("base64url");
}

/**
 * After hook: remember the sign-up in this browser. It also runs for an
 * address that already has an account, where Better Auth answers with a
 * made-up user id. That keeps the two responses alike, so the cookie does not
 * reveal whether an account exists, and the made-up id matches nobody.
 */
export const signUpProofAfterHook = createAuthMiddleware(async (ctx) => {
  if (ctx.path !== "/sign-up/email") return;
  const returned = ctx.context.returned as { user?: { id?: unknown } } | null;
  const userId = returned?.user?.id;
  if (typeof userId !== "string") return;
  const cookie = ctx.context.createAuthCookie(COOKIE, {
    maxAge: MAX_AGE_SECONDS,
  });
  ctx.setCookie(
    cookie.name,
    sign(userId, ctx.context.secret),
    cookie.attributes,
  );
});

/** True when `request` comes from the browser that signed `userId` up. */
export function hasSignUpProof(
  request: Request | undefined,
  userId: string,
  secret: string,
  cookiePrefix: string,
): boolean {
  const header = request?.headers.get("cookie");
  if (!header) return false;
  const cookies = parseCookies(header);
  const name = `${cookiePrefix}.${COOKIE}`;
  const value = cookies.get(`__Secure-${name}`) ?? cookies.get(name);
  if (!value) return false;
  const given = Buffer.from(value);
  const expected = Buffer.from(sign(userId, secret));
  return given.length === expected.length && timingSafeEqual(given, expected);
}

/**
 * Remove every way in that was set up before the email was proved: linked
 * accounts (the password is one), passkeys, two-factor and sessions. Throws if
 * any part fails, which leaves the email unconfirmed; the link can be used
 * again. Returns whether there was a password.
 */
export async function removeUnprovenWaysIn(
  authUserId: string,
): Promise<{ hadPassword: boolean }> {
  const db = createHttpDb();
  const accounts = await db
    .delete(schema.account)
    .where(eq(schema.account.userId, authUserId))
    .returning({ providerId: schema.account.providerId });
  await db.delete(schema.passkey).where(eq(schema.passkey.userId, authUserId));
  await db
    .delete(schema.twoFactor)
    .where(eq(schema.twoFactor.userId, authUserId));
  await db
    .update(schema.user)
    .set({ twoFactorEnabled: false })
    .where(eq(schema.user.id, authUserId));
  await db.delete(schema.session).where(eq(schema.session.userId, authUserId));
  return { hadPassword: accounts.some((a) => a.providerId === "credential") };
}
