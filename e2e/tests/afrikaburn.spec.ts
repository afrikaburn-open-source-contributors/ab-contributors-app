// tests/afrikaburn.spec.ts — Sign in with AfrikaBurn (Spec 08), in a real
// browser against the LOCAL Keycloak stand-in:
//
//   E2E_AFRIKABURN=1 ./scripts/e2e-local.sh tests/afrikaburn.spec.ts
//
// Without E2E_AFRIKABURN the provider is not configured, and the only thing
// asserted is that the button is absent. The provider round trip itself
// (iss, auth_time, PKCE, account tables, two-factor refusal) is also proven
// headlessly by `pnpm --filter @quagga/auth test:keycloak`; this file covers
// what only a browser shows: the button, Keycloak's form, where the person
// lands, and taking a pre-claimed account back.

import type { Page } from "@playwright/test";
import { test, expect } from "../fixtures";
import { APP_URLS, godCredentials } from "../lib/env";
import {
  KEYCLOAK_PASSWORD,
  createKeycloakUser,
  isAfrikaBurnRun,
  verificationLink,
} from "../lib/keycloak";

const BUTTON = { name: "Continue with AfrikaBurn" } as const;

/** Click the button, sign in on Keycloak's own page, come back. */
async function viaKeycloak(page: Page, username: string): Promise<void> {
  await page.getByRole("button", BUTTON).click();
  await page.waitForURL(/\/realms\/afrikaburn-test\//);
  // prompt=login: Keycloak shows its form, never a silent pass-through.
  await page.locator("#username").fill(username);
  await page.locator("#password").fill(KEYCLOAK_PASSWORD);
  await page.locator("#kc-login").click();
  await page.waitForURL((url) => url.origin === new URL(APP_URLS.web).origin);
}

test.describe("Sign in with AfrikaBurn", () => {
  test("the button is shown only when the provider is configured", async ({
    webPage,
  }) => {
    await webPage.goto("/auth/sign-in");
    // Something PRESENT first, so the absence below is not an empty page.
    await expect(
      webPage.getByRole("button", { name: "Continue with Google" }),
    ).toBeVisible();
    await expect(webPage.getByRole("button", BUTTON)).toHaveCount(
      isAfrikaBurnRun() ? 1 : 0,
    );
  });
});

test.describe("Sign in with AfrikaBurn — local Keycloak", () => {
  test.skip(!isAfrikaBurnRun(), "needs E2E_AFRIKABURN=1 (local Keycloak)");

  test("a new person signs up and lands signed in", async ({ webPage }) => {
    const person = await createKeycloakUser();
    await webPage.goto("/auth/sign-up");
    await viaKeycloak(webPage, person.username);
    // Signed in: the blocking Burner Bio gate, not the sign-in page.
    await expect(webPage).not.toHaveURL(/\/auth\/sign-in/);
    await webPage.goto("/account");
    await expect(
      webPage.getByRole("heading", { name: "Sign-in methods" }),
    ).toBeVisible();
    await expect(
      webPage.getByText("AfrikaBurn", { exact: true }),
    ).toBeVisible();
    await expect(webPage.getByText("Connected").first()).toBeVisible();
  });

  test("an existing confirmed account is never joined by email", async ({
    webPage,
  }) => {
    const god = godCredentials();
    test.skip(!god, "needs the pre-provisioned, verified god account");
    const person = await createKeycloakUser(god?.email);
    await webPage.goto("/auth/sign-in");
    await viaKeycloak(webPage, person.username);
    await expect(webPage).toHaveURL(
      /\/auth\/afrikaburn-error\?error=account_not_linked/,
    );
    await expect(
      webPage.getByText("You already have an account with this email."),
    ).toBeVisible();
    // And no session came with it.
    await webPage.goto("/account");
    await expect(webPage).toHaveURL(/\/auth\/sign-in/);
  });

  test("the real owner takes a pre-claimed account back from outside it", async ({
    webPage,
    makeAppPage,
  }) => {
    // A creates an account with AfrikaBurn, using B's email.
    const person = await createKeycloakUser();
    await webPage.goto("/auth/sign-in");
    await viaKeycloak(webPage, person.username);
    await webPage.goto("/account");
    await expect(webPage.getByText("Connected").first()).toBeVisible();

    // B confirms the email in a browser with no session.
    const owner = await makeAppPage("web");
    await owner.goto(verificationLink(APP_URLS.web, person.email));
    await owner.goto("/account/security");
    await expect(
      owner.getByText(/Email confirmed from outside the account/),
    ).toBeVisible();
    await owner.goto("/account");
    await expect(owner.getByText("Not connected").first()).toBeVisible();

    // A's session is gone, and A's next AfrikaBurn sign-in reaches nothing.
    await webPage.goto("/account");
    await expect(webPage).toHaveURL(/\/auth\/sign-in/);
    await viaKeycloak(webPage, person.username);
    await expect(webPage).toHaveURL(
      /\/auth\/afrikaburn-error\?error=account_not_linked/,
    );
  });

  test("confirming from inside the account keeps AfrikaBurn connected", async ({
    webPage,
  }) => {
    const person = await createKeycloakUser();
    await webPage.goto("/auth/sign-in");
    await viaKeycloak(webPage, person.username);
    await webPage.goto(
      verificationLink(APP_URLS.web, person.email, "/account"),
    );
    await webPage.goto("/account");
    await expect(
      webPage.getByText("AfrikaBurn", { exact: true }),
    ).toBeVisible();
    await expect(webPage.getByText("Connected").first()).toBeVisible();
    await expect(webPage.getByText("Not connected")).toHaveCount(1); // Google
  });

  test("an unknown error code shows the plain fallback, never the code", async ({
    webPage,
  }) => {
    await webPage.goto("/auth/afrikaburn-error?error=unable_to_create_session");
    await expect(
      webPage.getByText("We couldn't sign you in with AfrikaBurn."),
    ).toBeVisible();
    await expect(webPage.getByText("unable_to_create_session")).toHaveCount(0);
  });
});
