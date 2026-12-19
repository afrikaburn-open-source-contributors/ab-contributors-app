// Sign in with AfrikaBurn (Spec 08) — the pure, UI-facing half.
//
// PURITY CONTRACT (as with the rest of @quagga/core): no I/O, no env, no DB.
// The auth stack (@quagga/auth) owns the provider and its hooks; this module
// owns what a person is TOLD when an AfrikaBurn sign-in or connection fails,
// so all three apps say the same thing.
//
// Every AfrikaBurn sign-in and link is sent to AFRIKABURN_ERROR_PATH on
// failure (the auth stack forces it server-side, whatever the browser asks
// for). That page reads the `error` query value and renders
// `describeAfrikaBurnError`. Any code not listed below, including Better
// Auth's `unable_to_create_session` and `unable_to_create_user`, falls back to
// one plain message: a raw library code is never shown.

/** Better Auth provider id for Sign in with AfrikaBurn, and the
 * `account.provider_id` of every AfrikaBurn connection. */
export const AFRIKABURN_PROVIDER_ID = "afrikaburn";

/** The app route every AfrikaBurn sign-in and link failure lands on. */
export const AFRIKABURN_ERROR_PATH = "/auth/afrikaburn-error";

/** Our own error code for an existing account whose email is unconfirmed.
 * Better Auth reports both cases as `account_not_linked`; the auth stack
 * rewrites this one so the person gets the right instruction. */
export const AFRIKABURN_UNCONFIRMED_ACCOUNT_CODE = "account_unconfirmed";

/** Our own error code for an account with two-factor sign-in turned on. */
export const AFRIKABURN_TWO_FACTOR_CODE = "two_factor_account";

/** Our own error code for a connect attempt from a session that is too old. */
export const AFRIKABURN_STALE_SESSION_CODE = "session_not_fresh";

/** Our own code for a disconnect from a session that is too old. */
export const AFRIKABURN_STALE_DISCONNECT_CODE = "session_not_fresh_disconnect";

/** Our own error code for a connect whose session ended (or changed hands)
 * between starting at AfrikaBurn and coming back. */
export const AFRIKABURN_LINK_SESSION_ENDED_CODE = "link_session_ended";

export const AFRIKABURN_FALLBACK_MESSAGE =
  "We couldn't sign you in with AfrikaBurn. Try again, or sign in another way.";

const MESSAGES: Readonly<Record<string, string>> = {
  account_not_linked:
    "You already have an account with this email. Sign in the way you usually do, then connect AfrikaBurn from Account → Sign-in methods.",
  [AFRIKABURN_UNCONFIRMED_ACCOUNT_CODE]:
    "There is an unconfirmed account with this email. Check your inbox for our confirmation email, or reset your password.",
  "email_doesn't_match":
    "Your AfrikaBurn email is different from this account's email, so they can't be connected. Signing in with AfrikaBurn would create a separate account.",
  account_already_linked_to_different_user:
    "That AfrikaBurn account is already connected to a different account here.",
  state_mismatch:
    "That sign-in attempt expired or was started in another browser. Start again from the sign-in page.",
  name_is_missing:
    "Your AfrikaBurn account didn't give us a name, so we couldn't create an account. Try again, or sign in another way.",
  [AFRIKABURN_TWO_FACTOR_CODE]:
    "Your account uses two-factor sign-in. Sign in with your password and code.",
  [AFRIKABURN_STALE_DISCONNECT_CODE]:
    "For your security, sign out and sign in again, then disconnect AfrikaBurn within 24 hours.",
  [AFRIKABURN_LINK_SESSION_ENDED_CODE]:
    "You were signed out before AfrikaBurn was connected, so nothing was connected. Sign in again, then connect AfrikaBurn.",
  access_denied:
    "You cancelled signing in with AfrikaBurn. Try again, or sign in another way.",
  [AFRIKABURN_STALE_SESSION_CODE]:
    "For your security, sign out and sign in again, then connect AfrikaBurn within 24 hours.",
};

/** The message for an AfrikaBurn sign-in or connection error code. Unknown
 * or missing codes get the fallback, never the raw code. */
export function describeAfrikaBurnError(
  code: string | null | undefined,
): string {
  if (!code) return AFRIKABURN_FALLBACK_MESSAGE;
  return Object.prototype.hasOwnProperty.call(MESSAGES, code)
    ? (MESSAGES[code] as string)
    : AFRIKABURN_FALLBACK_MESSAGE;
}

/** The connect note the Sign-in methods page must show (Spec 08). */
export const AFRIKABURN_CONNECT_NOTE =
  "Your AfrikaBurn email must match this account's email. If they differ, you can't connect, and signing in with AfrikaBurn would create a separate account.";
