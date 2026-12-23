import { describe, it, expect, beforeEach, afterEach, vi } from "vitest";

// The participant app's two upload routes, executed for real with the session
// and the blob provider stubbed. Both write to a PUBLIC blob store, so the
// server-side checks below are the only thing between a stranger and the
// store:
//
//   /api/blob/upload         — mints a client-upload token (registration
//                              layout sketches, questionnaire files). The type
//                              and size policy is baked into the token, so the
//                              policy chosen here IS the limit.
//   /api/registration/upload — takes the file itself (concept images, project
//                              safety documents) and checks it here.
//
// What this pins: no session = no token and no write; an unknown upload kind
// gets the narrowest policy, never a wider one; the size cap and the type list
// are enforced per purpose; the onboarding gate holds; no blob token = a clear
// 501 instead of a crash.

const stubs = vi.hoisted(() => ({
  user: null as { id: string } | null,
  gate: null as string | null,
  // What handleUpload would hand to onBeforeGenerateToken.
  pathname: "registration-layouts/sketch.png",
  clientPayload: null as string | null,
  tokens: [] as Record<string, unknown>[],
  puts: [] as { pathname: string; options: Record<string, unknown> }[],
}));

vi.mock("@/lib/auth", () => ({
  getAuthenticatedUser: async () => stubs.user,
}));

vi.mock("@/lib/session", () => ({
  getCurrentCampUser: async () => stubs.user,
  pendingBlockingRoute: async () => stubs.gate,
}));

vi.mock("@vercel/blob/client", () => ({
  // The real handleUpload verifies the request and then asks the route for the
  // token's limits through onBeforeGenerateToken. That callback is the route's
  // whole authorisation, so the stub calls it exactly as the library would.
  handleUpload: async (options: {
    onBeforeGenerateToken: (
      pathname: string,
      clientPayload: string | null,
    ) => Promise<Record<string, unknown>>;
  }) => {
    const token = await options.onBeforeGenerateToken(
      stubs.pathname,
      stubs.clientPayload,
    );
    stubs.tokens.push(token);
    return { type: "blob.generate-client-token", clientToken: "tok" };
  },
}));

vi.mock("@vercel/blob", () => ({
  put: async (
    pathname: string,
    _body: unknown,
    options: Record<string, unknown>,
  ) => {
    stubs.puts.push({ pathname, options });
    return { url: `https://blob.example/${pathname}` };
  },
}));

const clientUpload = await import("../../app/api/blob/upload/route");
const directUpload = await import("../../app/api/registration/upload/route");

const MB = 1024 * 1024;
const USER = { id: "aaaaaaaa-0000-4000-8000-000000000001" };

function tokenRequest(): Request {
  return new Request("http://localhost/api/blob/upload", {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({
      type: "blob.generate-client-token",
      payload: { pathname: stubs.pathname, clientPayload: stubs.clientPayload },
    }),
  });
}

function fileRequest(file: File | null, purpose?: string): Request {
  const form = new FormData();
  if (file) form.set("file", file);
  if (purpose) form.set("purpose", purpose);
  return new Request("http://localhost/api/registration/upload", {
    method: "POST",
    body: form,
  });
}

function fileOf(type: string, bytes: number, name = "upload.bin"): File {
  return new File([new Uint8Array(bytes)], name, { type });
}

beforeEach(() => {
  stubs.user = USER;
  stubs.gate = null;
  stubs.pathname = "registration-layouts/sketch.png";
  stubs.clientPayload = null;
  stubs.tokens = [];
  stubs.puts = [];
  process.env.BLOB_READ_WRITE_TOKEN = "blob-token";
});

afterEach(() => {
  delete process.env.BLOB_READ_WRITE_TOKEN;
});

describe("client-upload token route (/api/blob/upload)", () => {
  it("mints no token for a caller without a session", async () => {
    stubs.user = null;
    const res = await clientUpload.POST(tokenRequest());
    expect(res.status).toBe(400);
    expect(await res.json()).toEqual({ error: "Sign in to upload." });
    expect(stubs.tokens).toEqual([]);
  });

  it("bakes the purpose's type list and size cap into the token", async () => {
    stubs.clientPayload = JSON.stringify({ kind: "questionnaire-files" });
    const res = await clientUpload.POST(tokenRequest());
    expect(res.status).toBe(200);
    const [token] = stubs.tokens;
    expect(token).toMatchObject({
      maximumSizeInBytes: 25 * MB,
      addRandomSuffix: true,
      tokenPayload: JSON.stringify({ userId: USER.id }),
    });
    expect(token!.allowedContentTypes).toContain("application/pdf");
  });

  it("gives an unknown, missing or malformed kind the narrow image policy", async () => {
    for (const payload of [
      JSON.stringify({ kind: "anything-at-all" }),
      JSON.stringify({}),
      "not json",
      null,
    ]) {
      stubs.clientPayload = payload;
      stubs.tokens = [];
      expect((await clientUpload.POST(tokenRequest())).status).toBe(200);
      const [token] = stubs.tokens;
      expect(token!.maximumSizeInBytes).toBe(8 * MB);
      expect(token!.allowedContentTypes).toEqual([
        "image/png",
        "image/jpeg",
        "image/webp",
        "image/gif",
      ]);
    }
  });

  it("answers 501 without a blob token and 400 for a body that is not JSON", async () => {
    delete process.env.BLOB_READ_WRITE_TOKEN;
    expect((await clientUpload.POST(tokenRequest())).status).toBe(501);

    process.env.BLOB_READ_WRITE_TOKEN = "blob-token";
    const garbage = new Request("http://localhost/api/blob/upload", {
      method: "POST",
      body: "{",
    });
    expect((await clientUpload.POST(garbage)).status).toBe(400);
    expect(stubs.tokens).toEqual([]);
  });
});

describe("direct upload route (/api/registration/upload)", () => {
  it("writes nothing for a caller without a session", async () => {
    stubs.user = null;
    const res = await directUpload.POST(fileRequest(fileOf("image/png", 10)));
    expect(res.status).toBe(401);
    expect(stubs.puts).toEqual([]);
  });

  it("writes nothing for a burner the onboarding gate is still holding", async () => {
    stubs.gate = "/onboarding";
    const res = await directUpload.POST(fileRequest(fileOf("image/png", 10)));
    expect(res.status).toBe(403);
    expect(stubs.puts).toEqual([]);
  });

  it("stores an image under its prefix with a random suffix", async () => {
    const res = await directUpload.POST(
      fileRequest(fileOf("image/png", 10, "my camp plan!.png")),
    );
    expect(res.status).toBe(200);
    const [put] = stubs.puts;
    expect(put!.pathname).toMatch(
      /^registration-layouts\/\d+-my-camp-plan-\.png$/,
    );
    expect(put!.options).toMatchObject({ addRandomSuffix: true });
  });

  it("takes a PDF only as a safety document, and caps each purpose's size", async () => {
    const pdf = fileOf("application/pdf", 10, "cert.pdf");
    expect((await directUpload.POST(fileRequest(pdf))).status).toBe(415);
    expect(
      (await directUpload.POST(fileRequest(pdf, "safety-document"))).status,
    ).toBe(200);
    expect(stubs.puts[0]!.pathname).toMatch(/^project-safety-documents\//);

    // 8 MB for an image, 15 MB for a safety document: one byte over is refused.
    const bigImage = fileOf("image/png", 8 * MB + 1);
    expect((await directUpload.POST(fileRequest(bigImage))).status).toBe(413);
    const bigDoc = fileOf("application/pdf", 15 * MB + 1);
    expect(
      (await directUpload.POST(fileRequest(bigDoc, "safety-document"))).status,
    ).toBe(413);
    expect(stubs.puts).toHaveLength(1);
  });

  it("an unknown purpose gets the image policy, never the wider one", async () => {
    const pdf = fileOf("application/pdf", 10, "cert.pdf");
    const res = await directUpload.POST(fileRequest(pdf, "safety-documents"));
    expect(res.status).toBe(415);
    expect(stubs.puts).toEqual([]);
  });

  it("refuses an SVG or HTML file in every purpose", async () => {
    for (const type of ["image/svg+xml", "text/html"]) {
      for (const purpose of [undefined, "safety-document"]) {
        const res = await directUpload.POST(
          fileRequest(fileOf(type, 10, "x.svg"), purpose),
        );
        expect(res.status).toBe(415);
      }
    }
    expect(stubs.puts).toEqual([]);
  });

  it("answers 501 without a blob token and 400 with no file", async () => {
    delete process.env.BLOB_READ_WRITE_TOKEN;
    expect(
      (await directUpload.POST(fileRequest(fileOf("image/png", 10)))).status,
    ).toBe(501);
    process.env.BLOB_READ_WRITE_TOKEN = "blob-token";
    expect((await directUpload.POST(fileRequest(null))).status).toBe(400);
    expect(stubs.puts).toEqual([]);
  });
});
