// specs/new-burner/profile-hero-long-username.spec.ts — a maximum-width
// username must wrap inside the profile hero, not spill out of the card.
//
// Issue #50: at 360px a 20-character handle with no break opportunity (letters,
// digits and underscores only — @quagga/core `username.ts`) ran past the hero
// card's right edge on `/burners/<id>`
// (apps/web/components/profile-public/profile-hero.tsx). The fix lets the
// heading wrap anywhere. Runs on both projects; the mobile-360 one is the
// regression case, desktop is the control (the same name fits there anyway).
//
// The measurement is the heading's own scrollWidth vs clientWidth: with
// `overflow: visible` the box keeps its laid-out width and the text spills,
// so scrollWidth > clientWidth is exactly "the name overflows its box".

import { test, expect } from "../../fixtures";
import {
  completeBio,
  createCamp,
  signUpBurner,
} from "../../personas/factories";
import { uniqueUsername } from "../../lib/identity";
import { readBurnerIdFromRoster } from "./support";

test.describe("new burner · profile hero", () => {
  test("a 20-character username wraps inside the hero card", async ({
    webPage,
  }) => {
    await signUpBurner(webPage);
    // `w` is the widest lowercase glyph; uniqueUsername truncates the stem so
    // the handle lands on the 20-character cap.
    const username = uniqueUsername("wwwwwwwwwwwwwwwwwwww");
    expect(username).toHaveLength(20);
    await completeBio(webPage, { username });

    // The owner reaches their own /burners/<id> through the real roster link.
    const camp = await createCamp(webPage);
    await webPage.goto(`/camps/${camp.slug}`);
    const burnerId = await readBurnerIdFromRoster(webPage, username);
    await webPage.goto(`/burners/${burnerId}`);

    // Assert the heading is PRESENT and painted before measuring it.
    const heading = webPage.getByRole("heading", { level: 1, name: username });
    await expect(heading).toBeVisible();

    const { scrollWidth, clientWidth } = await heading.evaluate((el) => ({
      scrollWidth: el.scrollWidth,
      clientWidth: el.clientWidth,
    }));
    expect(
      scrollWidth,
      `heading text (${scrollWidth}px) overflows its ${clientWidth}px box`,
    ).toBeLessThanOrEqual(clientWidth);

    // And the heading box itself stays inside the viewport.
    const box = await heading.boundingBox();
    const viewport = webPage.viewportSize();
    expect(box).not.toBeNull();
    expect(viewport).not.toBeNull();
    if (box && viewport) {
      expect(box.x + box.width).toBeLessThanOrEqual(viewport.width);
    }
  });
});
