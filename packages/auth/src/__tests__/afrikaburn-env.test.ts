import { describe, it, expect } from "vitest";
import {
  AFRIKABURN_PROVIDER_ID,
  authConfigWarnings,
  hasAfrikaBurnCredentials,
  isAfrikaBurnConfigured,
  isLocalIssuer,
  resolveAfrikaBurnOidc,
  type AuthEnv,
} from "../env";

// THE CONFIGURATION GUARD FOR SIGN IN WITH AFRIKABURN (Spec 08 §Configuration).
//
// Two promises live here, and both are about what happens when the env is
// INCOMPLETE rather than when it is right:
//
//   1. Boot without the three AFRIKABURN_OIDC_* values MUST still work, and
//      the provider (and its button) stays off. A half-configured provider
//      that mounts anyway is a sign-in button that always fails.
//   2. The provider MUST NOT switch on without an email provider. An account
//      from AfrikaBurn starts unconfirmed and only our verification email can
//      confirm it; without a sender that account is a dead end, and the
//      take-back rule (which rides on the verification link) cannot run.
//
// The one escape hatch, AFRIKABURN_E2E_WITHOUT_EMAIL, is for the local
// Keycloak suite. These tests pin that it can never apply to a non-local
// issuer or on Vercel — the cases where it would quietly weaken production.

const ISSUER = "https://login.example.test/realms/burners";
const LOCAL_ISSUER = "http://localhost:8080/realms/test";

const CREDS: AuthEnv = {
  AFRIKABURN_OIDC_ISSUER: ISSUER,
  AFRIKABURN_OIDC_CLIENT_ID: "contributors",
  AFRIKABURN_OIDC_CLIENT_SECRET: "s3cret",
};
const WITH_EMAIL: AuthEnv = { ...CREDS, RESEND_API_KEY: "re_test" };

describe("AFRIKABURN_PROVIDER_ID", () => {
  it("is the exact provider id the account rows and routes use", () => {
    // It is the `account.provider_id` of every connection and the path
    // segment of the callback. Renaming it orphans every existing link.
    expect(AFRIKABURN_PROVIDER_ID).toBe("afrikaburn");
  });
});

describe("isLocalIssuer", () => {
  it("is true only for localhost and 127.0.0.1", () => {
    expect(isLocalIssuer(LOCAL_ISSUER)).toBe(true);
    expect(isLocalIssuer("https://127.0.0.1:8443/realms/x")).toBe(true);
    expect(isLocalIssuer(ISSUER)).toBe(false);
    expect(isLocalIssuer("https://login.afrikaburn.net/realms/x")).toBe(false);
  });

  it("is not fooled by a host that merely CONTAINS localhost", () => {
    // A suffix or prefix match would let a real issuer named like this use
    // the email-less test switch.
    expect(isLocalIssuer("https://localhost.evil.example/realms/x")).toBe(
      false,
    );
    expect(isLocalIssuer("https://evil.example/localhost")).toBe(false);
  });

  it("is false for nothing, and for an unparseable value, rather than throwing", () => {
    expect(isLocalIssuer(undefined)).toBe(false);
    expect(isLocalIssuer("")).toBe(false);
    expect(isLocalIssuer("not a url")).toBe(false);
  });
});

describe("hasAfrikaBurnCredentials", () => {
  it("needs all three values", () => {
    expect(hasAfrikaBurnCredentials(CREDS)).toBe(true);
    expect(hasAfrikaBurnCredentials({})).toBe(false);
    for (const key of [
      "AFRIKABURN_OIDC_ISSUER",
      "AFRIKABURN_OIDC_CLIENT_ID",
      "AFRIKABURN_OIDC_CLIENT_SECRET",
    ] as const) {
      expect(hasAfrikaBurnCredentials({ ...CREDS, [key]: undefined })).toBe(
        false,
      );
    }
  });

  it("treats a whitespace-only value as missing", () => {
    // A blank Vercel variable is the usual way a "set" secret is really unset.
    expect(
      hasAfrikaBurnCredentials({
        ...CREDS,
        AFRIKABURN_OIDC_CLIENT_SECRET: "  ",
      }),
    ).toBe(false);
  });
});

describe("resolveAfrikaBurnOidc", () => {
  it("is null without credentials, so env-less boot keeps the provider off", () => {
    expect(resolveAfrikaBurnOidc({})).toBeNull();
    expect(resolveAfrikaBurnOidc({ RESEND_API_KEY: "re_test" })).toBeNull();
  });

  it("is null with credentials but no email provider", () => {
    expect(resolveAfrikaBurnOidc(CREDS)).toBeNull();
  });

  it("returns trimmed values with credentials AND an email provider", () => {
    expect(
      resolveAfrikaBurnOidc({
        RESEND_API_KEY: "re_test",
        AFRIKABURN_OIDC_ISSUER: `  ${ISSUER} `,
        AFRIKABURN_OIDC_CLIENT_ID: " contributors ",
        AFRIKABURN_OIDC_CLIENT_SECRET: " s3cret\n",
      }),
    ).toEqual({
      issuer: ISSUER,
      clientId: "contributors",
      clientSecret: "s3cret",
    });
  });

  it("keeps a trailing slash on the issuer, because iss is compared byte for byte", () => {
    // Normalising here would make every real token fail the iss check (or,
    // worse, make a differently-spelled issuer pass it).
    expect(
      resolveAfrikaBurnOidc({
        ...WITH_EMAIL,
        AFRIKABURN_OIDC_ISSUER: `${ISSUER}/`,
      })?.issuer,
    ).toBe(`${ISSUER}/`);
  });

  it("allows the email-less test switch only for a local issuer outside Vercel", () => {
    const local: AuthEnv = {
      ...CREDS,
      AFRIKABURN_OIDC_ISSUER: LOCAL_ISSUER,
      AFRIKABURN_E2E_WITHOUT_EMAIL: "true",
    };
    expect(resolveAfrikaBurnOidc(local)?.issuer).toBe(LOCAL_ISSUER);

    // Without the switch, a local issuer still needs a sender.
    expect(
      resolveAfrikaBurnOidc({
        ...local,
        AFRIKABURN_E2E_WITHOUT_EMAIL: undefined,
      }),
    ).toBeNull();
    // A falsey or garbage switch value is not "on".
    expect(
      resolveAfrikaBurnOidc({
        ...local,
        AFRIKABURN_E2E_WITHOUT_EMAIL: "false",
      }),
    ).toBeNull();
    expect(
      resolveAfrikaBurnOidc({
        ...local,
        AFRIKABURN_E2E_WITHOUT_EMAIL: "maybe",
      }),
    ).toBeNull();
    // A real issuer can never use it.
    expect(
      resolveAfrikaBurnOidc({ ...local, AFRIKABURN_OIDC_ISSUER: ISSUER }),
    ).toBeNull();
    // Nor can any Vercel deployment, preview included.
    expect(
      resolveAfrikaBurnOidc({ ...local, VERCEL_ENV: "preview" }),
    ).toBeNull();
  });
});

describe("isAfrikaBurnConfigured", () => {
  it("mirrors resolveAfrikaBurnOidc as a yes/no", () => {
    expect(isAfrikaBurnConfigured({})).toBe(false);
    expect(isAfrikaBurnConfigured(CREDS)).toBe(false);
    expect(isAfrikaBurnConfigured(WITH_EMAIL)).toBe(true);
  });
});

describe("authConfigWarnings for AfrikaBurn", () => {
  const AFRIKABURN_WARNING = /AFRIKABURN_OIDC_\* is set but no email provider/;

  it("warns when credentials are set but the provider stays off for want of email", () => {
    // Silent refusal would leave someone hunting for why the button never
    // appears after they set all three variables.
    expect(authConfigWarnings(CREDS).join("\n")).toMatch(AFRIKABURN_WARNING);
  });

  it("says nothing about AfrikaBurn when it is on, or when nothing is set", () => {
    expect(authConfigWarnings(WITH_EMAIL).join("\n")).not.toMatch(
      AFRIKABURN_WARNING,
    );
    expect(authConfigWarnings({}).join("\n")).not.toMatch(AFRIKABURN_WARNING);
  });

  it("says nothing when the local test switch turned it on", () => {
    expect(
      authConfigWarnings({
        ...CREDS,
        AFRIKABURN_OIDC_ISSUER: LOCAL_ISSUER,
        AFRIKABURN_E2E_WITHOUT_EMAIL: "1",
      }).join("\n"),
    ).not.toMatch(AFRIKABURN_WARNING);
  });
});
