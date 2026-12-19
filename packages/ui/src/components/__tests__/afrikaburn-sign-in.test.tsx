import { describe, it, expect, vi } from "vitest";
import {
  act,
  render,
  screen,
  fireEvent,
  waitFor,
} from "@testing-library/react";
import { AFRIKABURN_FALLBACK_MESSAGE } from "@quagga/core";

import {
  AfrikaBurnErrorPanel,
  AfrikaBurnSignInButton,
  startAfrikaBurnLink,
  type AfrikaBurnLinkClient,
  type AfrikaBurnSignInClient,
} from "../afrikaburn-sign-in";

// Sign in with AfrikaBurn (Spec 08). The button only starts the round trip, so
// what is tested is that it asks for the right provider and landing path, says
// it is on its way, and says so plainly when it could not start. The error
// panel's promise is that a raw library code is never shown.

const START_FAILED =
  "We couldn't start signing in with AfrikaBurn. Try again in a moment.";
const LINK_FAILED =
  "We couldn't start connecting AfrikaBurn. Try again in a moment.";

function signInClient(
  impl: AfrikaBurnSignInClient["signIn"]["oauth2"],
): AfrikaBurnSignInClient {
  return { signIn: { oauth2: vi.fn(impl) } };
}

function button() {
  return screen.getByRole("button") as HTMLButtonElement;
}

describe("AfrikaBurnSignInButton", () => {
  it("asks for the afrikaburn provider and the server-chosen landing path", async () => {
    // Never resolves: on success the browser is already navigating away.
    const client = signInClient(() => new Promise(() => {}));
    const onPendingChange = vi.fn();
    render(
      <AfrikaBurnSignInButton
        client={client}
        callbackURL="/onboarding"
        onPendingChange={onPendingChange}
      />,
    );

    expect(button().textContent).toBe("Continue with AfrikaBurn");
    fireEvent.click(button());

    expect(client.signIn.oauth2).toHaveBeenCalledWith({
      providerId: "afrikaburn",
      callbackURL: "/onboarding",
    });
    expect(await screen.findByText("Redirecting…")).toBeDefined();
    expect(button().disabled).toBe(true);
    expect(onPendingChange).toHaveBeenCalledWith(true);
    expect(onPendingChange).not.toHaveBeenCalledWith(false);
  });

  it("stays pending after a successful start", async () => {
    const client = signInClient(async () => ({ data: {}, error: null }));
    render(<AfrikaBurnSignInButton client={client} callbackURL="/" />);
    fireEvent.click(button());

    await waitFor(() => expect(client.signIn.oauth2).toHaveBeenCalled());
    expect(await screen.findByText("Redirecting…")).toBeDefined();
    expect(screen.queryByRole("alert")).toBeNull();
  });

  it("shows the error and re-enables when the client returns an error", async () => {
    const client = signInClient(async () => ({
      data: null,
      error: { message: "provider_not_found" },
    }));
    const onPendingChange = vi.fn();
    render(
      <AfrikaBurnSignInButton
        client={client}
        callbackURL="/"
        onPendingChange={onPendingChange}
      />,
    );
    fireEvent.click(button());

    expect((await screen.findByRole("alert")).textContent).toBe(START_FAILED);
    // The library's own words never reach the screen.
    expect(screen.queryByText(/provider_not_found/)).toBeNull();
    expect(button().disabled).toBe(false);
    expect(button().textContent).toBe("Continue with AfrikaBurn");
    expect(onPendingChange).toHaveBeenNthCalledWith(1, true);
    expect(onPendingChange).toHaveBeenLastCalledWith(false);
  });

  it("shows the error and re-enables when the client throws", async () => {
    const client = signInClient(async () => {
      throw new Error("network down");
    });
    const onPendingChange = vi.fn();
    render(
      <AfrikaBurnSignInButton
        client={client}
        callbackURL="/"
        onPendingChange={onPendingChange}
      />,
    );
    fireEvent.click(button());

    expect((await screen.findByRole("alert")).textContent).toBe(START_FAILED);
    expect(button().disabled).toBe(false);
    expect(onPendingChange).toHaveBeenLastCalledWith(false);
  });

  it("clears an earlier error when tried again", async () => {
    let calls = 0;
    const client = signInClient(async () => {
      calls += 1;
      if (calls === 1) throw new Error("first try fails");
      return new Promise(() => {});
    });
    render(<AfrikaBurnSignInButton client={client} callbackURL="/" />);

    fireEvent.click(button());
    expect(await screen.findByRole("alert")).toBeDefined();

    fireEvent.click(button());
    expect(await screen.findByText("Redirecting…")).toBeDefined();
    expect(screen.queryByRole("alert")).toBeNull();
  });

  it("respects disabled from the surrounding form, and a custom label", () => {
    const client = signInClient(async () => ({ data: {}, error: null }));
    render(
      <AfrikaBurnSignInButton
        client={client}
        callbackURL="/"
        disabled
        label="Use AfrikaBurn"
      />,
    );
    expect(button().textContent).toBe("Use AfrikaBurn");
    expect(button().disabled).toBe(true);
  });
});

describe("startAfrikaBurnLink", () => {
  function linkClient(
    impl: AfrikaBurnLinkClient["oauth2"]["link"],
  ): AfrikaBurnLinkClient {
    return { oauth2: { link: vi.fn(impl) } };
  }

  it("resolves null when the browser is on its way", async () => {
    const client = linkClient(async () => ({ data: {}, error: null }));
    await expect(startAfrikaBurnLink(client, "/account")).resolves.toBeNull();
    expect(client.oauth2.link).toHaveBeenCalledWith({
      providerId: "afrikaburn",
      callbackURL: "/account",
    });
  });

  it("passes the server's own message through on an error", async () => {
    const client = linkClient(async () => ({
      data: null,
      error: { message: "Sign in again first." },
    }));
    await expect(startAfrikaBurnLink(client, "/account")).resolves.toBe(
      "Sign in again first.",
    );
  });

  it("falls back to a plain message when the error has none", async () => {
    const client = linkClient(async () => ({ data: null, error: {} }));
    await expect(startAfrikaBurnLink(client, "/account")).resolves.toBe(
      LINK_FAILED,
    );
  });

  it("falls back to a plain message when the client throws", async () => {
    const client = linkClient(async () => {
      throw new Error("network down");
    });
    await expect(startAfrikaBurnLink(client, "/account")).resolves.toBe(
      LINK_FAILED,
    );
  });
});

describe("AfrikaBurnErrorPanel", () => {
  function renderPanel(code: string | null | undefined) {
    render(
      <AfrikaBurnErrorPanel
        code={code}
        signInHref="/signin"
        accountHref="/account"
      />,
    );
  }

  it("shows the message for a named code, and links back to this app", () => {
    renderPanel("account_not_linked");
    expect(screen.getByRole("alert").textContent).toMatch(
      /You already have an account with this email/,
    );
    expect(
      screen
        .getByRole("link", { name: "Back to sign in" })
        .getAttribute("href"),
    ).toBe("/signin");
    expect(
      screen
        .getByRole("link", { name: "Back to sign-in methods" })
        .getAttribute("href"),
    ).toBe("/account");
  });

  it("shows the plain fallback for an unknown code, never the code itself", () => {
    const raw = "unable_to_create_session_xyz";
    renderPanel(raw);
    expect(screen.getByRole("alert").textContent).toBe(
      AFRIKABURN_FALLBACK_MESSAGE,
    );
    expect(document.body.textContent).toContain(AFRIKABURN_FALLBACK_MESSAGE);
    expect(document.body.textContent).not.toContain(raw);
  });

  it("never renders a known code's raw value either", () => {
    renderPanel("state_mismatch");
    expect(screen.getByRole("alert").textContent).toMatch(/expired/);
    expect(document.body.textContent).not.toContain("state_mismatch");
  });

  it("shows the fallback when there is no code", () => {
    renderPanel(undefined);
    expect(screen.getByRole("alert").textContent).toBe(
      AFRIKABURN_FALLBACK_MESSAGE,
    );
  });
});

// Back from AfrikaBurn restores the page from the back/forward cache exactly
// as it was left: "Redirecting…" and, in the sign-in form, every other button
// disabled. A `pageshow` with `persisted` resets both.
describe("AfrikaBurnSignInButton after Back", () => {
  it("resets itself and the surrounding form on a cache restore", async () => {
    const onPendingChange = vi.fn();
    render(
      <AfrikaBurnSignInButton
        client={signInClient(() => new Promise(() => {}))}
        callbackURL="/"
        onPendingChange={onPendingChange}
      />,
    );
    fireEvent.click(button());
    expect(await screen.findByText("Redirecting…")).toBeDefined();
    const restored = new Event("pageshow") as PageTransitionEvent;
    Object.defineProperty(restored, "persisted", { value: true });
    act(() => {
      window.dispatchEvent(restored);
    });
    expect(button().textContent).toBe("Continue with AfrikaBurn");
    expect(button().disabled).toBe(false);
    expect(onPendingChange).toHaveBeenLastCalledWith(false);
  });

  it("ignores an ordinary page show", async () => {
    render(
      <AfrikaBurnSignInButton
        client={signInClient(() => new Promise(() => {}))}
        callbackURL="/"
      />,
    );
    fireEvent.click(button());
    expect(await screen.findByText("Redirecting…")).toBeDefined();
    act(() => {
      window.dispatchEvent(new Event("pageshow"));
    });
    expect(button().textContent).toBe("Redirecting…");
  });
});
