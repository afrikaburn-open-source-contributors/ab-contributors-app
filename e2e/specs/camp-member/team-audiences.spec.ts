// specs/camp-member/team-audiences.spec.ts
//
// Persona: CAMP MEMBER who LEADS a team (with the camp lead, a teammate and a
// member on no team) — team audiences for meetings and announcements
// (docs/specifications/15-team-audiences.md). Every refusal is the SERVER's (@quagga/core
// `decideTeamAudienceTargets`, `canSendCampAnnouncement`, `canViewMeeting`);
// the picker only mirrors it. Each refusal has a positive control first.
//
//   1. The camp lead makes two teams: Kitchen (Ren leads it) and Sound (no
//      lead). Jabu joins Kitchen; Mia is on no team (until step 6).
//   2. The team page shows "Post to the team" / "Schedule a team meeting" to
//      Ren, and not to Jabu.
//   3. Ren schedules a team meeting from the shortcut: the form opens on his
//      team, with no Whole camp / Chosen roles and the one-line reason. Jabu
//      and the camp lead see the meeting; Mia gets the 404 an unknown meeting
//      gets.
//   4. Ren is never offered Sound, even when the URL asks for it.
//   5. Ren posts to the team from the shortcut, as MUST ACKNOWLEDGE — a team
//      lead may require it of the teams they lead (Ryan, 16 Oct 2026). Jabu
//      is held at the acknowledge gate until he ticks it; Mia, on no team, is
//      not gated and cannot open it.
//   6. Mia joins Sound. The camp lead, who may address any team, opens the
//      picker on the asked-for team and sends to Kitchen AND Sound. Jabu and
//      Mia both get it — and Mia, with that one present, still has no sign
//      of Ren's Kitchen-only announcement.
//   7. The camp lead's meeting form also opens on the asked-for team.
//
// A crafted request (a team lead naming another team or the whole camp) is
// refused server-side; that is pinned by unit tests, not here:
// apps/web/lib/__tests__/{announcement-actions,announcements-store,
// camp-meetings-store}.test.ts.
//
// Selector provenance (verified against source on 2026-10-15):
//   team page ....... apps/web/app/(app)/camps/[slug]/teams/[id]/page.tsx
//   team dialogs .... apps/web/components/teams/{team-dialogs,team-form,
//                     people-picker}.tsx
//   meeting form .... apps/web/components/meetings/meeting-form.tsx
//   composer ........ apps/web/components/announcements/composer.tsx
//   gate ............ apps/web/components/announcements/acknowledge-gate.tsx
//   reach / notice .. apps/web/lib/team-audience-view.ts

import { type Page } from "@playwright/test";
import { test, expect } from "../../fixtures";
import {
  signUpBurner,
  createCamp,
  inviteToCamp,
  joinByInvite,
} from "../../personas/factories";
import { uniqueName, uniqueUsername } from "../../lib/identity";
import { expectServerNotFound } from "./support";

/** As the camp lead, create a team (optionally with a lead) and return the
 * team page's path. */
async function createTeam(
  page: Page,
  slug: string,
  name: string,
  leadUsername?: string,
): Promise<string> {
  await page.goto(`/camps/${slug}/teams`);
  await expect(
    page.getByRole("heading", { name: "Teams", exact: true }),
  ).toBeVisible();
  await page.getByRole("button", { name: "New team" }).first().click();
  await page.getByLabel("Team name").fill(name);
  if (leadUsername) {
    await page.getByLabel("Choose camp members").fill(leadUsername);
    await page.getByRole("checkbox", { name: leadUsername }).check();
  }
  await page.getByRole("button", { name: "Create team" }).click();
  await page.waitForURL(/\/teams\/[0-9a-f-]{36}$/, { timeout: 20_000 });
  await expect(page.getByRole("heading", { name })).toBeVisible();
  return new URL(page.url()).pathname;
}

test.describe("camp member — team audiences", () => {
  test("a team lead schedules and posts to their own team only", async ({
    makeAppPage,
  }) => {
    test.setTimeout(360_000);
    const alicePage = await makeAppPage("web");
    const renPage = await makeAppPage("web");
    const jabuPage = await makeAppPage("web");
    const miaPage = await makeAppPage("web");

    const ren = uniqueUsername("ren_notfound");
    const jabu = uniqueUsername("jabu");
    const mia = uniqueUsername("mia_fourie");

    // ── 1. The camp, its people and two teams ────────────────────────────
    await signUpBurner(alicePage, { onboard: true });
    const camp = await createCamp(alicePage, {
      name: uniqueName("Mad Hatters"),
    });
    for (const [page, username] of [
      [renPage, ren],
      [jabuPage, jabu],
      [miaPage, mia],
    ] as const) {
      const invite = await inviteToCamp(alicePage, camp.slug, "member");
      await signUpBurner(page, { onboard: true, username });
      await joinByInvite(page, invite.url);
    }

    const kitchen = uniqueName("Kitchen").slice(0, 40);
    const sound = uniqueName("Sound").slice(0, 40);
    const kitchenPath = await createTeam(alicePage, camp.slug, kitchen, ren);
    const soundPath = await createTeam(alicePage, camp.slug, sound);
    const soundId = soundPath.split("/").pop()!;

    await jabuPage.goto(`/camps/${camp.slug}/teams`);
    await jabuPage.getByRole("button", { name: `Join ${kitchen}` }).click();
    await expect(
      jabuPage.getByRole("button", { name: `Join ${kitchen}` }),
    ).toHaveCount(0, { timeout: 15_000 });

    // ── 2. The shortcuts: the team's lead, not its members ───────────────
    await jabuPage.goto(kitchenPath);
    await expect(
      jabuPage.getByRole("heading", { name: kitchen }),
    ).toBeVisible();
    await expect(jabuPage.getByText(ren).first()).toBeVisible();
    await expect(
      jabuPage.getByRole("link", { name: "Post to the team" }),
    ).toHaveCount(0);
    await expect(
      jabuPage.getByRole("link", { name: "Schedule a team meeting" }),
    ).toHaveCount(0);

    await renPage.goto(kitchenPath);
    await expect(renPage.getByRole("heading", { name: kitchen })).toBeVisible();
    await expect(
      renPage.getByRole("link", { name: "Post to the team" }),
    ).toBeVisible();

    // ── 3. A team meeting, from the shortcut ─────────────────────────────
    await renPage
      .getByRole("link", { name: "Schedule a team meeting" })
      .click();
    await expect(
      renPage.getByRole("heading", { name: "Schedule a meeting" }),
    ).toBeVisible();
    await expect(
      renPage.getByText(`You lead ${kitchen}, so you can schedule for it.`),
    ).toBeVisible();
    await expect(
      renPage.getByRole("button", { name: "Whole camp" }),
    ).toHaveCount(0);
    await expect(
      renPage.getByRole("button", { name: "Chosen roles" }),
    ).toHaveCount(0);
    await expect(
      renPage.getByRole("button", { name: kitchen }),
    ).toHaveAttribute("aria-pressed", "true");
    // Ren and Jabu on the team, plus Alice, the camp's lead. Not Mia.
    await expect(renPage.getByText(/shows to\s*3 members/i)).toBeVisible();

    const meetingTitle = uniqueName("Kitchen menu and shopping");
    await renPage.getByLabel("Title").fill(meetingTitle);
    await renPage.getByLabel("Date").fill("2027-04-07");
    await renPage.getByLabel("Start time").fill("18:30");
    await renPage.getByRole("button", { name: "Schedule meeting" }).click();
    await expect(
      renPage.getByRole("heading", { level: 1, name: meetingTitle }),
    ).toBeVisible();
    const meetingPath = new URL(renPage.url()).pathname;

    await jabuPage.goto(`/camps/${camp.slug}/meetings`);
    await expect(
      jabuPage.getByRole("heading", { level: 1, name: "Meetings" }),
    ).toBeVisible();
    const row = jabuPage
      .getByRole("listitem")
      .filter({ hasText: meetingTitle });
    await expect(row).toContainText(`${kitchen} team`, { ignoreCase: true });

    // The camp's lead sees a team meeting they are not on.
    await alicePage.goto(`/camps/${camp.slug}/meetings`);
    await expect(
      alicePage.getByRole("heading", { level: 1, name: "Meetings" }),
    ).toBeVisible();
    await expect(
      alicePage.getByRole("listitem").filter({ hasText: meetingTitle }),
    ).toContainText(`${kitchen} team`, { ignoreCase: true });
    await alicePage.goto(meetingPath);
    await expect(
      alicePage.getByRole("heading", { level: 1, name: meetingTitle }),
    ).toBeVisible();

    // Mia, on no team: the page proves itself rendered (the 404 copy), then
    // the title is absent — and absent from her own list too.
    await expectServerNotFound(miaPage, meetingPath, [meetingTitle]);
    await miaPage.goto(`/camps/${camp.slug}/meetings`);
    await expect(
      miaPage.getByRole("heading", { level: 1, name: "Meetings" }),
    ).toBeVisible();
    await expect(miaPage.getByText(meetingTitle)).toHaveCount(0);

    // ── 4. Never another team, even when the URL asks for it ─────────────
    await renPage.goto(`/camps/${camp.slug}/announcements/new?team=${soundId}`);
    await expect(
      renPage.getByRole("heading", { name: /new announcement/i }),
    ).toBeVisible();
    await expect(
      renPage.getByRole("button", { name: kitchen }),
    ).toHaveAttribute("aria-pressed", "false");
    await expect(renPage.getByRole("button", { name: sound })).toHaveCount(0);

    // ── 5. An announcement to the team, from the shortcut ────────────────
    await renPage.goto(kitchenPath);
    await renPage.getByRole("link", { name: "Post to the team" }).click();
    await expect(
      renPage.getByRole("heading", { name: /new announcement/i }),
    ).toBeVisible();
    await expect(
      renPage.getByText(`You lead ${kitchen}, so you can send to it.`),
    ).toBeVisible();
    await expect(
      renPage.getByRole("button", { name: /^everyone in this camp$/i }),
    ).toHaveCount(0);
    await expect(
      renPage.getByRole("button", { name: kitchen }),
    ).toHaveAttribute("aria-pressed", "true");
    // A team lead may make the team they lead acknowledge it, with no
    // announcement privilege at all (Ryan, 16 Oct 2026).
    const mustAck = renPage.getByRole("button", { name: /^must acknowledge/i });
    await expect(mustAck).toBeEnabled();
    await mustAck.click();
    await expect(mustAck).toHaveAttribute("aria-pressed", "true");

    const title = uniqueName("Monday prep starts at 10");
    const marker = `Bring an apron ${Date.now().toString(36)}`;
    await renPage.getByLabel(/^title/i).fill(title);
    await renPage
      .getByRole("textbox", { name: /announcement message/i })
      .click();
    await renPage.keyboard.type(marker);
    await renPage
      .getByRole("button", { name: /publish announcement/i })
      .click();
    await renPage.waitForURL(/\/announcements\/[0-9a-f-]{36}$/i);
    await expect(renPage.getByRole("heading", { name: title })).toBeVisible();
    const renAnnouncementId = new URL(renPage.url()).pathname.split("/").pop()!;
    const acknowledgedStat = renPage
      .getByText("Acknowledged", { exact: true })
      .locator("..");
    await expect(acknowledgedStat).toContainText("0 of 1");

    // Jabu, on the team, is held at the gate wherever he goes.
    const gateUrl = new RegExp(`/bulletins/${renAnnouncementId}$`);
    await jabuPage.goto(`/camps/${camp.slug}`);
    await expect(jabuPage).toHaveURL(gateUrl);
    await expect(jabuPage.getByRole("heading", { name: title })).toBeVisible();
    await expect(jabuPage.getByText(marker)).toBeVisible();
    const acknowledge = jabuPage.getByRole("button", {
      name: /^acknowledge$/i,
    });
    await expect(acknowledge).toBeDisabled();
    await jabuPage
      .getByRole("checkbox", { name: /read and understood/i })
      .check();
    await acknowledge.click();
    await jabuPage.waitForURL(/\/directory\/?$/);

    // Mia, on no team, is not gated: her camp page paints (present first),
    // and nothing of Ren's announcement is on it.
    await miaPage.goto(`/camps/${camp.slug}`);
    await expect(
      miaPage.getByRole("heading", { name: camp.name }),
    ).toBeVisible();
    await expect(miaPage).not.toHaveURL(gateUrl);
    await expect(miaPage.getByText(title)).toHaveCount(0);

    await renPage.reload();
    await expect(renPage.getByRole("heading", { name: title })).toBeVisible();
    await expect(acknowledgedStat).toContainText("1 of 1");

    await jabuPage.goto("/notifications");
    await expect(
      jabuPage.getByRole("heading", { name: /^notifications$/i }),
    ).toBeVisible();
    await expect(jabuPage.getByText(title)).toBeVisible();
    await jabuPage.goto(`/bulletins/${renAnnouncementId}`);
    await expect(jabuPage.getByRole("heading", { name: title })).toBeVisible();
    await expect(jabuPage.getByText(marker)).toBeVisible();
    // The chip names the team it came through, not a generic "Your team".
    await expect(
      jabuPage.getByText(`${kitchen} team`, { exact: true }),
    ).toBeVisible();

    // Mia cannot open it: the 404 copy is present, the title absent.
    await expectServerNotFound(miaPage, `/bulletins/${renAnnouncementId}`, [
      title,
      marker,
    ]);

    // ── 6. The camp lead may address any team — here, two ───────────────
    await miaPage.goto(`/camps/${camp.slug}/teams`);
    await miaPage.getByRole("button", { name: `Join ${sound}` }).click();
    await expect(
      miaPage.getByRole("button", { name: `Join ${sound}` }),
    ).toHaveCount(0, { timeout: 15_000 });

    await alicePage.goto(
      `/camps/${camp.slug}/announcements/new?team=${soundId}`,
    );
    await expect(
      alicePage.getByRole("heading", { name: /new announcement/i }),
    ).toBeVisible();
    await expect(
      alicePage.getByRole("button", { name: /^by team$/i }),
    ).toHaveAttribute("aria-pressed", "true");
    await expect(
      alicePage.getByRole("button", { name: sound }),
    ).toHaveAttribute("aria-pressed", "true");
    await expect(
      alicePage.getByRole("button", { name: kitchen }),
    ).toHaveAttribute("aria-pressed", "false");
    // Mia alone on Sound so far.
    await expect(
      alicePage.getByText(/reaches about\s*1 member\b/i),
    ).toBeVisible();
    await alicePage.getByRole("button", { name: kitchen }).click();
    await expect(
      alicePage.getByRole("button", { name: kitchen }),
    ).toHaveAttribute("aria-pressed", "true");
    // Ren and Jabu on Kitchen, Mia on Sound.
    await expect(
      alicePage.getByText(/reaches about\s*3 members/i),
    ).toBeVisible();

    const bothTitle = uniqueName("Strike roster is up");
    const bothMarker = `Check the roster ${Date.now().toString(36)}`;
    await alicePage.getByLabel(/^title/i).fill(bothTitle);
    await alicePage
      .getByRole("textbox", { name: /announcement message/i })
      .click();
    await alicePage.keyboard.type(bothMarker);
    await alicePage
      .getByRole("button", { name: /publish announcement/i })
      .click();
    await alicePage.waitForURL(/\/announcements\/[0-9a-f-]{36}$/i);
    await expect(
      alicePage.getByRole("heading", { name: bothTitle }),
    ).toBeVisible();

    // The sender's list names both teams on the new one, and still lists
    // Ren's team announcement.
    await alicePage.goto(`/camps/${camp.slug}/announcements`);
    await expect(alicePage.getByText(title)).toBeVisible();
    const bothRow = alicePage.getByRole("link").filter({ hasText: bothTitle });
    await expect(bothRow).toContainText(kitchen);
    await expect(bothRow).toContainText(sound);

    // Jabu (Kitchen) and Mia (Sound) both get it.
    for (const page of [jabuPage, miaPage]) {
      await page.goto("/notifications");
      await expect(
        page.getByRole("heading", { name: /^notifications$/i }),
      ).toBeVisible();
      await expect(page.getByText(bothTitle)).toBeVisible();
    }
    // Present first (above), then absent: Mia was never sent Ren's
    // Kitchen-only announcement, joining Sound did not change that.
    await expect(miaPage.getByText(title)).toHaveCount(0);

    // ── 7. The camp lead's meeting form opens on the asked-for team ──────
    await alicePage.goto(`/camps/${camp.slug}/meetings/new?team=${soundId}`);
    await expect(
      alicePage.getByRole("button", { name: "Teams", exact: true }),
    ).toHaveAttribute("aria-pressed", "true");
    await alicePage.getByRole("button", { name: kitchen }).click();
  });
});
