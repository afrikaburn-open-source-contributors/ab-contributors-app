import { describe, it, expect } from "vitest";
import { SecurityEventLogKind } from "@quagga/types";

import {
  AFRIKABURN_CONNECT_NOTE,
  AFRIKABURN_ERROR_PATH,
  AFRIKABURN_FALLBACK_MESSAGE,
  AFRIKABURN_STALE_SESSION_CODE,
  AFRIKABURN_STALE_DISCONNECT_CODE,
  AFRIKABURN_LINK_SESSION_ENDED_CODE,
  AFRIKABURN_TWO_FACTOR_CODE,
  AFRIKABURN_UNCONFIRMED_ACCOUNT_CODE,
  describeAfrikaBurnError,
} from "../afrikaburn-sign-in";
import { describeSecurityEvent } from "../security-events";

// WHAT A PERSON IS TOLD WHEN SIGN IN WITH AFRIKABURN FAILS (Spec 08 §"Error
// page").
//
// Every AfrikaBurn sign-in and link failure lands on one route, which renders
// `describeAfrikaBurnError(code)`. The code comes from the URL, so it is
// attacker-controlled: anyone can craft `?error=<anything>`. Two properties
// follow, and both are pinned here:
//
//   1. A raw library code is NEVER shown. Anything not mapped — including
//      Better Auth's own `unable_to_create_session` and
//      `unable_to_create_user` — gets the one plain fallback.
//   2. The lookup cannot be steered onto Object.prototype. With a plain
//      `MESSAGES[code]`, `?error=toString` renders a function's source and
//      `?error=__proto__` renders "[object Object]". The fallback must win.
//
// The distinct messages matter too: Spec 08 gives an existing CONFIRMED
// account and an existing UNCONFIRMED one different instructions, and the
// two-factor refusal its own message (not the fallback), so a person with
// TOTP is told to use their password rather than to "try again" forever.

describe("describeAfrikaBurnError", () => {
  it("gives every code the spec names its own message, never the fallback", () => {
    const named = [
      "account_not_linked",
      AFRIKABURN_UNCONFIRMED_ACCOUNT_CODE,
      "email_doesn't_match",
      "account_already_linked_to_different_user",
      "state_mismatch",
      "name_is_missing",
      AFRIKABURN_TWO_FACTOR_CODE,
      AFRIKABURN_STALE_SESSION_CODE,
      AFRIKABURN_STALE_DISCONNECT_CODE,
      AFRIKABURN_LINK_SESSION_ENDED_CODE,
      "access_denied",
    ];
    const messages = named.map(describeAfrikaBurnError);
    for (const [i, message] of messages.entries()) {
      expect(message, named[i]).not.toBe(AFRIKABURN_FALLBACK_MESSAGE);
      expect(message.length).toBeGreaterThan(0);
      // No raw code leaks into the copy.
      expect(message).not.toContain(named[i]);
    }
    // Each instruction is distinct: two codes sharing a message would tell
    // one of the two people the wrong thing to do.
    expect(new Set(messages).size).toBe(named.length);
  });

  it("tells a confirmed and an unconfirmed existing account different things", () => {
    expect(describeAfrikaBurnError("account_not_linked")).toMatch(
      /Sign in the way you usually do/,
    );
    expect(
      describeAfrikaBurnError(AFRIKABURN_UNCONFIRMED_ACCOUNT_CODE),
    ).toMatch(/unconfirmed account/);
  });

  it("tells a two-factor account to use its password and code", () => {
    expect(describeAfrikaBurnError("two_factor_account")).toMatch(
      /password and code/,
    );
  });

  it("falls back for Better Auth's own codes, unknown codes and no code", () => {
    for (const code of [
      "unable_to_create_session",
      "unable_to_create_user",
      "user_info_is_missing",
      "oauth_code_verification_failed",
      "something_new_in_a_future_release",
      "",
      null,
      undefined,
    ]) {
      expect(describeAfrikaBurnError(code)).toBe(AFRIKABURN_FALLBACK_MESSAGE);
    }
    expect(AFRIKABURN_FALLBACK_MESSAGE).toBe(
      "We couldn't sign you in with AfrikaBurn. Try again, or sign in another way.",
    );
  });

  it("cannot be steered onto Object.prototype by a crafted code", () => {
    for (const code of [
      "__proto__",
      "toString",
      "constructor",
      "hasOwnProperty",
      "valueOf",
    ]) {
      expect(describeAfrikaBurnError(code)).toBe(AFRIKABURN_FALLBACK_MESSAGE);
    }
  });
});

describe("the AfrikaBurn constants", () => {
  it("name the error route and the codes the auth stack emits", () => {
    // The auth stack forces this route server-side; the app must serve the
    // same path, or every failure lands on a 404.
    expect(AFRIKABURN_ERROR_PATH).toBe("/auth/afrikaburn-error");
    expect(AFRIKABURN_TWO_FACTOR_CODE).toBe("two_factor_account");
    expect(AFRIKABURN_UNCONFIRMED_ACCOUNT_CODE).toBe("account_unconfirmed");
    expect(AFRIKABURN_STALE_SESSION_CODE).toBe("session_not_fresh");
  });

  it("warn on the connect screen that the emails must match", () => {
    expect(AFRIKABURN_CONNECT_NOTE).toMatch(/must match/);
  });
});

describe("the AfrikaBurn security events", () => {
  it("are real event kinds, each with its own title", () => {
    // Seeded from the enum, so a renamed kind fails here rather than recording
    // an event the security page cannot title.
    const kinds = [
      SecurityEventLogKind.enum.afrikaburn_connected,
      SecurityEventLogKind.enum.afrikaburn_disconnected,
      SecurityEventLogKind.enum.account_reclaimed,
    ];
    const titles = kinds.map(describeSecurityEvent);
    expect(titles).toEqual([
      "AfrikaBurn sign-in connected",
      "AfrikaBurn sign-in disconnected",
      expect.stringMatching(
        /^Email proved from outside the account \(confirmation link or password reset\)/,
      ),
    ]);
  });

  it("tells the owner what a take-back removed", () => {
    const title = describeSecurityEvent(
      SecurityEventLogKind.enum.account_reclaimed,
    );
    for (const removed of [
      /AfrikaBurn/,
      /passkeys/,
      /two-factor/,
      /signed out/,
    ]) {
      expect(title).toMatch(removed);
    }
  });
});
