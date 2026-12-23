import { describe, it, expect, beforeEach, afterEach, vi } from "vitest";

// The org console's client-upload token route (/api/blob/upload), executed for
// real with the session and the blob library stubbed.
//
// THE BUG THIS PINS. Every upload used to be authorised against
// `supplier_documents`, whatever it was: a questionnaire author whose
// department owns questionnaires but not supplier documents was refused an
// image in the builder, while a supplier-documents role was handed a token for
// a questionnaire image. Each upload kind now carries its own domain, and an
// unknown kind is refused before anyone's session is consulted.
//
// What this pins: each kind asks `requireOrgSession` for `create` in ITS OWN
// domain; a role in the other department gets no token; an unknown, missing or
// malformed kind gets no token and no session check; the token carries the
// kind's type list and size cap; no blob token = a clear 501.

const stubs = vi.hoisted(() => ({
  // The domains the signed-in console user may create in; null = no session.
  grants: null as string[] | null,
  checks: [] as { capability: string; domain: string }[],
  clientPayload: null as string | null,
  tokens: [] as Record<string, unknown>[],
}));

vi.mock("@/lib/session", () => ({
  requireOrgSession: async (options: { capability: string; domain: string }) => {
    stubs.checks.push(options);
    if (stubs.grants === null) {
      throw new Error("Not authorised for the organiser console.");
    }
    if (!stubs.grants.includes(options.domain)) {
      throw new Error("Your role can't do that here.");
    }
    return { user: { id: "org-user-1" }, actor: {} };
  },
}));

vi.mock("@vercel/blob/client", () => ({
  // The real handleUpload asks the route for the token's limits through
  // onBeforeGenerateToken; that callback is the route's whole authorisation.
  handleUpload: async (options: {
    onBeforeGenerateToken: (
      pathname: string,
      clientPayload: string | null,
    ) => Promise<Record<string, unknown>>;
  }) => {
    const token = await options.onBeforeGenerateToken(
      "supplier-documents/file.pdf",
      stubs.clientPayload,
    );
    stubs.tokens.push(token);
    return { type: "blob.generate-client-token", clientToken: "tok" };
  },
}));

const route = await import("../../app/api/blob/upload/route");

const MB = 1024 * 1024;

function tokenRequest(kind?: unknown): Request {
  stubs.clientPayload =
    kind === undefined
      ? null
      : typeof kind === "string" && kind.startsWith("raw:")
        ? kind.slice(4)
        : JSON.stringify({ kind });
  return new Request("http://localhost/api/blob/upload", {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({
      type: "blob.generate-client-token",
      payload: { pathname: "x", clientPayload: stubs.clientPayload },
    }),
  });
}

beforeEach(() => {
  stubs.grants = ["supplier_documents", "questionnaires"];
  stubs.checks = [];
  stubs.clientPayload = null;
  stubs.tokens = [];
  process.env.BLOB_READ_WRITE_TOKEN = "blob-token";
});

afterEach(() => {
  delete process.env.BLOB_READ_WRITE_TOKEN;
});

describe("org client-upload token route", () => {
  it("checks a supplier document against supplier documents, with its 25 MB document policy", async () => {
    const res = await route.POST(tokenRequest("supplier-documents"));
    expect(res.status).toBe(200);
    expect(stubs.checks).toEqual([
      { capability: "create", domain: "supplier_documents" },
    ]);
    const [token] = stubs.tokens;
    expect(token).toMatchObject({
      maximumSizeInBytes: 25 * MB,
      addRandomSuffix: true,
      tokenPayload: JSON.stringify({ userId: "org-user-1" }),
    });
    expect(token!.allowedContentTypes).toContain("application/pdf");
  });

  it("checks a questionnaire image against questionnaires, images only, 8 MB", async () => {
    const res = await route.POST(tokenRequest("questionnaire-images"));
    expect(res.status).toBe(200);
    expect(stubs.checks).toEqual([
      { capability: "create", domain: "questionnaires" },
    ]);
    const [token] = stubs.tokens;
    expect(token!.maximumSizeInBytes).toBe(8 * MB);
    expect(token!.allowedContentTypes).not.toContain("application/pdf");
  });

  it("a role in one department gets no token for the other department's upload", async () => {
    stubs.grants = ["supplier_documents"];
    const refused = await route.POST(tokenRequest("questionnaire-images"));
    expect(refused.status).toBe(400);
    expect(stubs.tokens).toEqual([]);

    stubs.grants = ["questionnaires"];
    const alsoRefused = await route.POST(tokenRequest("supplier-documents"));
    expect(alsoRefused.status).toBe(400);
    expect(stubs.tokens).toEqual([]);
  });

  it("someone with no console session gets no token", async () => {
    stubs.grants = null;
    const res = await route.POST(tokenRequest("supplier-documents"));
    expect(res.status).toBe(400);
    expect(await res.json()).toEqual({
      error: "Not authorised for the organiser console.",
    });
    expect(stubs.tokens).toEqual([]);
  });

  it("an unknown, missing or malformed kind is refused before any session check", async () => {
    for (const kind of [
      "registration-layouts", // a participant-app kind
      "",
      42,
      undefined,
      "raw:not json",
      "raw:{}",
    ]) {
      const res = await route.POST(tokenRequest(kind));
      expect(res.status).toBe(400);
    }
    expect(stubs.checks).toEqual([]);
    expect(stubs.tokens).toEqual([]);
  });

  it("answers 501 without a blob token and 400 for a body that is not JSON", async () => {
    delete process.env.BLOB_READ_WRITE_TOKEN;
    expect((await route.POST(tokenRequest("supplier-documents"))).status).toBe(
      501,
    );
    process.env.BLOB_READ_WRITE_TOKEN = "blob-token";
    const garbage = new Request("http://localhost/api/blob/upload", {
      method: "POST",
      body: "{",
    });
    expect((await route.POST(garbage)).status).toBe(400);
    expect(stubs.checks).toEqual([]);
  });
});
