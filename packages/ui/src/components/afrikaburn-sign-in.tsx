"use client";

import * as React from "react";
import { AFRIKABURN_PROVIDER_ID, describeAfrikaBurnError } from "@quagga/core";
import { Button } from "@quagga/ui/components/button";
import type { ClientResult } from "./account-auth-client";

// Sign in with AfrikaBurn (Spec 08), shared by all three apps.
//
// Each app passes its own Better Auth client (built with genericOAuthClient()),
// which structurally satisfies the interfaces below, so @quagga/ui takes no
// runtime dependency on better-auth.
//
// The server decides everything that matters: whether the provider exists at
// all (the app renders this only when `isAfrikaBurnConfigured`), where a
// failure lands (the auth stack forces our error route), and whether a link
// is allowed (fresh session, no two-factor). This button only starts the
// round trip and says so if it could not.

/** The subset of the Better Auth client the sign-in button calls. */
export interface AfrikaBurnSignInClient {
  signIn: {
    oauth2(input: {
      providerId: string;
      callbackURL: string;
    }): Promise<ClientResult<unknown>>;
  };
}

/** The subset of the Better Auth client the connect control calls. */
export interface AfrikaBurnLinkClient {
  oauth2: {
    link(input: {
      providerId: string;
      callbackURL: string;
    }): Promise<ClientResult<unknown>>;
  };
}

/**
 * Reset a "Redirecting…" state when the page comes back from the
 * back/forward cache: the person pressed Back at AfrikaBurn, the page is
 * restored exactly as it was left, and without this the button (and, for
 * the sign-in form, the whole form) stays disabled.
 */
export function useResetOnBackForward(reset: () => void): void {
  const latest = React.useRef(reset);
  latest.current = reset;
  React.useEffect(() => {
    const onPageShow = (event: PageTransitionEvent) => {
      if (event.persisted) latest.current();
    };
    window.addEventListener("pageshow", onPageShow);
    return () => window.removeEventListener("pageshow", onPageShow);
  }, []);
}

const START_FAILED =
  "We couldn't start signing in with AfrikaBurn. Try again in a moment.";

/**
 * "Continue with AfrikaBurn". Sends the person to AfrikaBurn's own sign-in
 * page (never asks for their AfrikaBurn password here) and back to
 * `callbackURL`, an internal path the server chose. Like Google, the invite
 * value stays in Better Auth's server-side state and never reaches
 * AfrikaBurn.
 */
export function AfrikaBurnSignInButton({
  client,
  callbackURL,
  disabled,
  onPendingChange,
  label = "Continue with AfrikaBurn",
}: {
  client: AfrikaBurnSignInClient;
  callbackURL: string;
  disabled?: boolean;
  /** Lets the surrounding form disable its other buttons meanwhile. */
  onPendingChange?: (pending: boolean) => void;
  label?: string;
}) {
  const [pending, setPending] = React.useState(false);
  const [error, setError] = React.useState<string | null>(null);

  useResetOnBackForward(() => {
    setPending(false);
    onPendingChange?.(false);
  });

  async function start() {
    setError(null);
    setPending(true);
    onPendingChange?.(true);
    let failed: boolean;
    try {
      const result = await client.signIn.oauth2({
        providerId: AFRIKABURN_PROVIDER_ID,
        callbackURL,
      });
      failed = Boolean(result?.error);
    } catch {
      failed = true;
    }
    // On success the client is already navigating away; stay "pending".
    if (failed) {
      setError(START_FAILED);
      setPending(false);
      onPendingChange?.(false);
    }
  }

  return (
    <div className="flex flex-col gap-2">
      <Button
        type="button"
        variant="outline"
        size="lg"
        onClick={start}
        disabled={disabled || pending}
      >
        {pending ? "Redirecting…" : label}
      </Button>
      {error ? (
        <p role="alert" className="text-sm font-medium text-destructive">
          {error}
        </p>
      ) : null}
    </div>
  );
}

/** Start connecting AfrikaBurn from the Sign-in methods page. Resolves to an
 * error message to show, or null when the browser is on its way. */
export async function startAfrikaBurnLink(
  client: AfrikaBurnLinkClient,
  callbackURL: string,
): Promise<string | null> {
  try {
    const result = await client.oauth2.link({
      providerId: AFRIKABURN_PROVIDER_ID,
      callbackURL,
    });
    if (result?.error) {
      return (
        result.error.message ||
        "We couldn't start connecting AfrikaBurn. Try again in a moment."
      );
    }
    return null;
  } catch {
    return "We couldn't start connecting AfrikaBurn. Try again in a moment.";
  }
}

/**
 * The body of the AfrikaBurn error route (Spec 08 §"Error page"). Shows the
 * message for the code AfrikaBurn's round trip ended with, never the raw
 * code; anything unknown gets the plain fallback.
 */
export function AfrikaBurnErrorPanel({
  code,
  signInHref,
  accountHref,
}: {
  code: string | null | undefined;
  /** This app's sign-in page. */
  signInHref: string;
  /** This app's Sign-in methods page, for a failed connect. */
  accountHref: string;
}) {
  return (
    <div className="flex flex-col gap-4">
      <div className="flex flex-col gap-1">
        <h1 className="text-2xl">AfrikaBurn sign-in didn&rsquo;t work</h1>
        <p role="alert" className="text-sm text-muted-foreground">
          {describeAfrikaBurnError(code)}
        </p>
      </div>
      <Button asChild size="lg">
        <a href={signInHref}>Back to sign in</a>
      </Button>
      <p className="text-center text-sm text-muted-foreground">
        Were you connecting AfrikaBurn to your account?{" "}
        <a
          href={accountHref}
          className="font-medium text-primary hover:underline"
        >
          Back to sign-in methods
        </a>
      </p>
    </div>
  );
}
