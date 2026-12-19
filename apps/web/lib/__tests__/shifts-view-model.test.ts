// Regression for #83 part 1: the NEXT badge compares shift dates (camp-local
// calendar days) with "today". todayIso() used the UTC date, so between 00:00
// and 02:00 South African time it still returned yesterday.

import { afterEach, describe, expect, it, vi } from "vitest";
import { todayIso } from "@/components/shifts/view-model";

describe("todayIso", () => {
  afterEach(() => {
    vi.useRealTimers();
  });

  it("returns the South African date at 00:30 SAST (22:30 UTC the day before)", () => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date("2026-04-29T22:30:00Z"));
    expect(todayIso()).toBe("2026-04-30");
  });

  it("agrees with UTC once both are on the same day", () => {
    expect(todayIso(new Date("2026-04-30T10:00:00Z"))).toBe("2026-04-30");
  });

  it("rolls over at midnight SAST, not midnight UTC", () => {
    expect(todayIso(new Date("2026-04-30T21:59:59Z"))).toBe("2026-04-30");
    expect(todayIso(new Date("2026-04-30T22:00:00Z"))).toBe("2026-05-01");
  });
});
