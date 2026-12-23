// Taking a pre-claimed account back (Spec 08 §"Pre-claimed accounts").
//
// Someone could create an AfrikaBurn-linked account with another person's
// email before that person ever joins us. The real owner then proves the
// email is theirs (our verification link, or a password reset) while the
// account is still connected to someone else's AfrikaBurn login. Confirming
// the email on its own would hand that other person a CONFIRMED account, and
// with it the GOD_EMAILS grant or a supplier claim.
//
// So while the account's email is UNCONFIRMED, proving it from OUTSIDE a
// signed-in session of that same account counts as the owner taking the
// account back. Before the email is marked confirmed, every way in the other
// person could have added is removed: every AfrikaBurn connection, every
// passkey and two-factor sign-in (which they could have turned on to lock the
// owner out of password sign-in). Every session ends, the owner is emailed,
// and the removal is a security event. If the removal fails, the caller
// throws, so the email stays unconfirmed.
//
// THE PASSWORD. On the verification-link path the password is removed too
// when the account shows it was in use before the email was confirmed (any
// of the above was attached, or anyone was signed in). Whoever set that
// password is exactly who we cannot vouch for. A password reset needs no
// such step, because it has just replaced the password with the owner's.
// A password-only account with nobody signed in keeps its password: that is
// what every ordinary email sign-up looks like when its link is clicked,
// because sign-up does not sign anyone in while confirmation is required.
//
// Proving it from INSIDE (a valid session whose user is this same user — the
// usual "signed up with AfrikaBurn, clicked the link in the same browser")
// keeps everything: only the person signed in to that account could do that.
//
// FRAMEWORK-FREE: every side effect is injected, so the decision is unit
// tested without a database or an auth instance.

export interface ReclaimUser {
  id: string;
  email: string;
  emailVerified: boolean;
}

/** What was removed. */
export interface RemovedWaysIn {
  afrikaburnConnections: number;
  passkeys: number;
  twoFactor: boolean;
  sessions: number;
  /** The account's password (its `credential` row) was removed. */
  password: boolean;
}

/** How the owner proved the email. Decides whether the password can stay:
 * a reset has just replaced it, a verification link has not. */
export type ProofPath = "verify" | "reset";

export interface ReclaimDeps {
  /** True when `request` carries a valid (database-checked) session whose
   * user is `authUserId`. No request, or another user's session, is OUTSIDE. */
  isInsideAccount: (
    request: Request | undefined,
    authUserId: string,
  ) => Promise<boolean>;
  /** Remove every AfrikaBurn connection, passkey and two-factor row, and end
   * every session. On the `verify` path, also remove the password when any
   * of that was there. MUST throw if any part fails. */
  removeWaysIn: (authUserId: string, path: ProofPath) => Promise<RemovedWaysIn>;
  /** Record `account_reclaimed`. Resolves false if it could not be written. */
  record: (
    request: Request | undefined,
    authUserId: string,
    email: string,
  ) => Promise<boolean>;
  /** Tell the owner. Resolves false if the notice could not be sent. */
  notify: (email: string, removed: RemovedWaysIn) => Promise<boolean>;
}

export type ReclaimOutcome =
  /** The email was already confirmed: nothing to do. */
  | "already-confirmed"
  /** Proven from inside the account: everything kept. */
  | "inside"
  /** Proven from outside: removed, and something was there to remove. */
  | "reclaimed"
  /** Proven from outside: sessions ended, nothing else was attached. */
  | "nothing-attached";

/** True when an outside removal took away something the owner must be told
 * about. Ending sessions alone is not news on an account nobody else had. */
export function removedAnything(removed: RemovedWaysIn): boolean {
  return (
    removed.afrikaburnConnections > 0 ||
    removed.passkeys > 0 ||
    removed.twoFactor ||
    removed.password
  );
}

/** Thrown when any part of a take-back fails, so the email stays
 * unconfirmed (Spec 08: "If any of this fails, the email MUST NOT be
 * confirmed"). The owner can use the link again. */
export class ReclaimError extends Error {
  constructor(public readonly step: "record" | "notify") {
    super(`Account take-back failed at: ${step}`);
    this.name = "ReclaimError";
  }
}

/**
 * Apply the take-back rule. Throws when the removal, the security event or
 * the notice fails; the caller lets it propagate so the email stays
 * unconfirmed. Whatever was already removed stays removed, which is the safe
 * side: the owner can sign in by password reset and use the link again.
 *
 * Applied to EVERY unconfirmed account proved from outside, not only those
 * with an AfrikaBurn connection today: whoever made the account could have
 * added a passkey or two-factor while it was connected, then disconnected.
 * On an ordinary unconfirmed account there is nothing attached, so the only
 * effect is that stale sessions end, and no notice is sent.
 */
export async function reclaimIfOutside(
  user: ReclaimUser,
  request: Request | undefined,
  path: ProofPath,
  deps: ReclaimDeps,
): Promise<ReclaimOutcome> {
  if (user.emailVerified) return "already-confirmed";
  if (await deps.isInsideAccount(request, user.id)) return "inside";

  const removed = await deps.removeWaysIn(user.id, path);
  if (!removedAnything(removed)) return "nothing-attached";

  if (!(await deps.record(request, user.id, user.email))) {
    throw new ReclaimError("record");
  }
  if (!(await deps.notify(user.email, removed))) {
    throw new ReclaimError("notify");
  }
  return "reclaimed";
}
