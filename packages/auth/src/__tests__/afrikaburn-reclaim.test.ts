import { describe, it, expect, vi } from "vitest";

import {
  ReclaimError,
  reclaimIfOutside,
  removedAnything,
  type ReclaimDeps,
  type RemovedWaysIn,
} from "../afrikaburn-reclaim";

// TAKING A PRE-CLAIMED ACCOUNT BACK (Spec 08 §"Pre-claimed accounts").
//
// Someone can sign up with AfrikaBurn using another person's email. When the
// real owner later proves the email (verification link or password reset)
// from OUTSIDE that account, everything the pre-claimer could have attached
// must go BEFORE the email is confirmed — otherwise confirming hands the
// pre-claimer a confirmed account, and with it a GOD_EMAILS grant or a
// supplier claim.
//
// The decision is two-sided and both sides are dangerous:
//   - treat an outside request as inside, and the pre-claimer keeps the
//     account the moment the owner confirms it;
//   - treat an inside request as outside, and every person who signs up and
//     clicks the link in the same browser loses their AfrikaBurn connection.
// So each test below runs the SAME user through both answers of
// `isInsideAccount`, and asserts that the removal happened in exactly one.
//
// Failure must leave the email unconfirmed: every failed step throws, and the
// caller (config.ts) lets the throw propagate.

const UNCONFIRMED = {
  id: "auth-1",
  email: "owner@example.test",
  emailVerified: false,
};
const NOTHING: RemovedWaysIn = {
  afrikaburnConnections: 0,
  passkeys: 0,
  twoFactor: false,
  sessions: 3,
  password: false,
};
const ATTACHED: RemovedWaysIn = {
  afrikaburnConnections: 1,
  passkeys: 2,
  twoFactor: true,
  sessions: 4,
  password: true,
};

function deps(overrides: Partial<ReclaimDeps> = {}) {
  return {
    isInsideAccount: vi.fn(async () => false),
    removeWaysIn: vi.fn(async () => ATTACHED),
    record: vi.fn(async () => true),
    notify: vi.fn(async () => true),
    ...overrides,
  };
}

const REQUEST = new Request("https://app.example.test/api/auth/verify-email");

describe("removedAnything", () => {
  it("counts connections, passkeys and two-factor, but not sessions alone", () => {
    // Ending sessions is not news on an account nobody else had; mailing every
    // ordinary sign-up a "we secured your account" notice would teach people
    // to ignore the one that matters.
    expect(removedAnything(NOTHING)).toBe(false);
    expect(removedAnything({ ...NOTHING, afrikaburnConnections: 1 })).toBe(
      true,
    );
    expect(removedAnything({ ...NOTHING, passkeys: 1 })).toBe(true);
    expect(removedAnything({ ...NOTHING, twoFactor: true })).toBe(true);
    expect(removedAnything({ ...NOTHING, password: true })).toBe(true);
  });
});

describe("reclaimIfOutside", () => {
  it("passes how the email was proved to the removal", async () => {
    // The store keeps the password on a reset (it was just replaced) and may
    // remove it on a verification link; the path is what tells them apart.
    const d = deps();
    await reclaimIfOutside(UNCONFIRMED, REQUEST, "reset", d);
    expect(d.removeWaysIn).toHaveBeenCalledWith("auth-1", "reset");
  });

  it("does nothing at all for an already-confirmed account", async () => {
    // The rule protects UNCONFIRMED emails only; a confirmed owner resetting a
    // password must keep their passkeys and AfrikaBurn connection.
    const d = deps();
    await expect(
      reclaimIfOutside(
        { ...UNCONFIRMED, emailVerified: true },
        REQUEST,
        "verify",
        d,
      ),
    ).resolves.toBe("already-confirmed");
    expect(d.isInsideAccount).not.toHaveBeenCalled();
    expect(d.removeWaysIn).not.toHaveBeenCalled();
  });

  it("keeps everything when proved from inside the same account", async () => {
    const d = deps({ isInsideAccount: vi.fn(async () => true) });
    await expect(
      reclaimIfOutside(UNCONFIRMED, REQUEST, "verify", d),
    ).resolves.toBe("inside");
    expect(d.isInsideAccount).toHaveBeenCalledWith(REQUEST, "auth-1");
    expect(d.removeWaysIn).not.toHaveBeenCalled();
    expect(d.record).not.toHaveBeenCalled();
    expect(d.notify).not.toHaveBeenCalled();
  });

  it("removes, records and notifies when proved from outside", async () => {
    const d = deps();
    await expect(
      reclaimIfOutside(UNCONFIRMED, REQUEST, "verify", d),
    ).resolves.toBe("reclaimed");
    expect(d.removeWaysIn).toHaveBeenCalledWith("auth-1", "verify");
    expect(d.record).toHaveBeenCalledWith(
      REQUEST,
      "auth-1",
      "owner@example.test",
    );
    expect(d.notify).toHaveBeenCalledWith("owner@example.test", ATTACHED);
  });

  it("still asks whether a request with NO session is inside, and removes when told no", async () => {
    // No request at all (a link opened with no cookies) is the purest outside.
    const d = deps();
    await expect(
      reclaimIfOutside(UNCONFIRMED, undefined, "verify", d),
    ).resolves.toBe("reclaimed");
    expect(d.isInsideAccount).toHaveBeenCalledWith(undefined, "auth-1");
    expect(d.removeWaysIn).toHaveBeenCalled();
  });

  it("ends sessions quietly when nothing else was attached", async () => {
    const d = deps({ removeWaysIn: vi.fn(async () => NOTHING) });
    await expect(
      reclaimIfOutside(UNCONFIRMED, REQUEST, "verify", d),
    ).resolves.toBe("nothing-attached");
    expect(d.removeWaysIn).toHaveBeenCalled();
    expect(d.record).not.toHaveBeenCalled();
    expect(d.notify).not.toHaveBeenCalled();
  });

  it("throws when the removal throws, so the email stays unconfirmed", async () => {
    const d = deps({
      removeWaysIn: vi.fn(async () => Promise.reject(new Error("db down"))),
    });
    await expect(
      reclaimIfOutside(UNCONFIRMED, REQUEST, "verify", d),
    ).rejects.toThrow("db down");
    expect(d.record).not.toHaveBeenCalled();
  });

  it("throws ReclaimError('record') when the security event cannot be written", async () => {
    // An unrecorded take-back is invisible on the security page; the owner
    // would have no trace of what happened to the account.
    const d = deps({ record: vi.fn(async () => false) });
    const err = await reclaimIfOutside(UNCONFIRMED, REQUEST, "verify", d).catch(
      (e: unknown) => e,
    );
    expect(err).toBeInstanceOf(ReclaimError);
    expect((err as ReclaimError).step).toBe("record");
    expect((err as ReclaimError).name).toBe("ReclaimError");
    expect(d.notify).not.toHaveBeenCalled();
  });

  it("throws ReclaimError('notify') when the owner cannot be told", async () => {
    const d = deps({ notify: vi.fn(async () => false) });
    await expect(
      reclaimIfOutside(UNCONFIRMED, REQUEST, "verify", d),
    ).rejects.toMatchObject({
      step: "notify",
      message: "Account take-back failed at: notify",
    });
  });
});
