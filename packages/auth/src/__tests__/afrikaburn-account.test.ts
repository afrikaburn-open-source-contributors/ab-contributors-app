import { describe, it, expect, beforeEach, afterEach, vi } from "vitest";
import {
  AFRIKABURN_STALE_SESSION_CODE,
  canUnlinkSignInMethod,
  describeAfrikaBurnError,
} from "@quagga/core";

// DISCONNECTING AFRIKABURN (Spec 08 §"Disconnecting").
//
// Disconnect is the one AfrikaBurn action that runs in an app's own server
// action rather than inside Better Auth's callback, and it has three ways to
// go wrong that each leave the account worse than it looks:
//   - removing the LAST way in locks the person out for good;
//   - removing the connection but not signing other devices out leaves any
//     session the wrong (or hijacked) connection produced still alive, while
//     the page says the account is clean;
//   - showing a raw library code on a stale session tells the person nothing.
// Each is a branch below, and the contract the header of account.ts states
// for every function here holds for this one too: it never throws.
//
// One module boundary is stubbed, as in account-reads.test.ts: ../config, so
// no real betterAuth() instance is built. Everything from @quagga/core stays
// real, so the guard and the messages are the ones the apps render.

const { api } = vi.hoisted(() => ({
  api: {
    listUserAccounts: vi.fn(),
    unlinkAccount: vi.fn(),
    revokeOtherSessions: vi.fn(),
  },
}));

vi.mock("../config", () => ({ auth: { api } }));

const { disconnectAfrikaBurn } = await import("../account");

const HEADERS = new Headers({ cookie: "quagga.session_token=abc" });
const BOTH = [
  { id: "a1", providerId: "credential" },
  { id: "a2", providerId: "afrikaburn" },
];

beforeEach(() => {
  process.env.BETTER_AUTH_SECRET = "x".repeat(40);
  vi.clearAllMocks();
  api.listUserAccounts.mockResolvedValue(BOTH);
  api.unlinkAccount.mockResolvedValue({ status: true });
  api.revokeOtherSessions.mockResolvedValue({
    headers: new Headers({ "set-cookie": "quagga.session_data=; Max-Age=0" }),
    response: { status: true },
  });
});

afterEach(() => {
  delete process.env.BETTER_AUTH_SECRET;
});

describe("disconnectAfrikaBurn", () => {
  it("unlinks afrikaburn, then signs every other device out", async () => {
    const result = await disconnectAfrikaBurn(HEADERS);

    expect(api.unlinkAccount).toHaveBeenCalledWith({
      headers: HEADERS,
      body: { providerId: "afrikaburn" },
    });
    expect(api.revokeOtherSessions).toHaveBeenCalledWith({
      headers: HEADERS,
      returnHeaders: true,
    });
    expect(result.ok).toBe(true);
    // The cookies must reach the app, or the caller's own cookie cache keeps
    // describing a session list that no longer exists.
    expect(result.ok && result.headers?.get("set-cookie")).toMatch(
      /quagga\.session_data/,
    );
  });

  it("returns null headers when the library hands none back", async () => {
    api.revokeOtherSessions.mockResolvedValue({ response: { status: true } });
    expect(await disconnectAfrikaBurn(HEADERS)).toEqual({
      ok: true,
      headers: null,
    });
  });

  it("refuses before touching anything when auth is unconfigured", async () => {
    delete process.env.BETTER_AUTH_SECRET;
    expect(await disconnectAfrikaBurn(HEADERS)).toEqual({
      ok: false,
      reason: "Sign-in isn't configured yet.",
    });
    expect(api.unlinkAccount).not.toHaveBeenCalled();
  });

  it("refuses when AfrikaBurn is not connected", async () => {
    api.listUserAccounts.mockResolvedValue([
      { id: "a1", providerId: "credential" },
      { id: "a3", providerId: "google" },
    ]);
    expect(await disconnectAfrikaBurn(HEADERS)).toEqual({
      ok: false,
      reason: "AfrikaBurn isn't connected to this account.",
    });
    expect(api.unlinkAccount).not.toHaveBeenCalled();
  });

  it("refuses to remove the last way in", async () => {
    // The opposite case (two methods, above) moves the number: same account
    // shape with the credential row gone is refused.
    api.listUserAccounts.mockResolvedValue([
      { id: "a2", providerId: "afrikaburn" },
    ]);
    const guard = canUnlinkSignInMethod(1);
    expect(guard.ok).toBe(false);
    expect(await disconnectAfrikaBurn(HEADERS)).toEqual({
      ok: false,
      reason: guard.ok ? "" : guard.reason,
    });
    expect(api.unlinkAccount).not.toHaveBeenCalled();
  });

  it("turns a stale session into the plain 'sign in again' message, worded for disconnecting", async () => {
    api.unlinkAccount.mockRejectedValue({
      body: { code: "SESSION_NOT_FRESH" },
    });
    const result = await disconnectAfrikaBurn(HEADERS);
    expect(result).toEqual({
      ok: false,
      reason: describeAfrikaBurnError(AFRIKABURN_STALE_SESSION_CODE).replace(
        "connect",
        "disconnect",
      ),
    });
    expect(result.ok === false && result.reason).toMatch(
      /disconnect AfrikaBurn/,
    );
    expect(api.revokeOtherSessions).not.toHaveBeenCalled();
  });

  it("gives a generic retry message for any other failure, never a raw code", async () => {
    for (const failure of [
      { body: { code: "FAILED_TO_UNLINK_LAST_ACCOUNT" } },
      { body: undefined },
      new Error("network"),
      "plain string",
      null,
    ]) {
      api.unlinkAccount.mockRejectedValueOnce(failure);
      expect(await disconnectAfrikaBurn(HEADERS)).toEqual({
        ok: false,
        reason: "We couldn't disconnect AfrikaBurn. Try again in a moment.",
      });
    }
    expect(api.revokeOtherSessions).not.toHaveBeenCalled();
  });

  it("reports the disconnect with a warning when other devices could not be signed out", async () => {
    // The connection IS gone, so the caller must still record the event and
    // refresh the row; the unfinished half travels as a warning, so nobody
    // is told the account is clean while another session is still live.
    api.revokeOtherSessions.mockRejectedValue(new Error("db down"));
    const result = await disconnectAfrikaBurn(HEADERS);
    expect(result.ok).toBe(true);
    expect(result.ok === true && result.warning).toMatch(
      /couldn't sign your other devices out/,
    );
    expect(result.ok === true && result.headers).toBeNull();
    expect(api.unlinkAccount).toHaveBeenCalled();
  });
});
