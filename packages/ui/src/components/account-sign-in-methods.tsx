"use client";

import * as React from "react";
import { Fingerprint, KeyRound, Tent } from "lucide-react";
import { AFRIKABURN_CONNECT_NOTE } from "@quagga/core";
import { useResetOnBackForward } from "@quagga/ui/components/afrikaburn-sign-in";
import { Badge } from "@quagga/ui/components/badge";
import { Button } from "@quagga/ui/components/button";
import {
  AccountChangePassword,
  type ChangePasswordResult,
  type PasswordAssessment,
} from "@quagga/ui/components/account-change-password";

// Sign-in methods list (canvas SjInE §"Sign-in methods"), shared by all three
// apps: password, AfrikaBurn (when configured, Spec 08), Google, passkeys.
//
// What is REAL here and what is not, per the capability probe:
//  • Password change — SUPPORTED. The inline form genuinely changes it.
//  • Setting a FIRST password — not offered. The only password endpoint we have
//    is `change-password`, which requires the current one; a Google-only account
//    has none. Rather than a form that would always fail, the row says so.
//  • Unlink — exposed on the browser client but absent from the server surface
//    and unverifiable server-side. The button is disabled and carries the
//    capability's own message, passed in by the app.
//  • Passkeys — REAL (self-hosted @better-auth/passkey, migration 0015). They
//    are managed on the Security page, so this row links there.
//
// The last-method rule is shown as a note AND enforced server-side in
// @quagga/core (`canUnlinkSignInMethod`, `assessDeletionEligibility`) — this
// list is not the security boundary.

/**
 * Sign in with AfrikaBurn's row (Spec 08). Present only when the provider is
 * configured; the app leaves it undefined otherwise and no row renders.
 */
export interface AfrikaBurnMethodProps {
  linked: boolean;
  /** Start the connect round trip. Resolves an error to show, or null when
   * the browser is on its way to AfrikaBurn. */
  onConnect: () => Promise<string | null>;
  /** Disconnect. Resolves a message and whether it worked. */
  onDisconnect: () => Promise<{ ok: boolean; message: string }>;
}

export interface SignInMethodsProps {
  hasPassword: boolean;
  /** When the password credential was added, ISO — we do not know when it last CHANGED. */
  passwordAddedAt: string | null;
  googleEmail: string | null;
  googleLinked: boolean;
  /** Total linked methods, for the last-method rule. */
  methodCount: number;
  /** Where this app's Security page lives (apps mount the suite at their own paths). */
  securityHref: string;
  /**
   * The unlink capability's own words, resolved from @quagga/core by the app.
   * Shown on the disabled button and in the closing note.
   */
  unlinkNotice: string;
  /** Password policy, injected — see AccountChangePassword. */
  passwordMinLength: number;
  assessPassword: (password: string) => PasswordAssessment;
  onChangePassword: (input: {
    currentPassword: string;
    newPassword: string;
    revokeOtherSessions: boolean;
  }) => Promise<ChangePasswordResult>;
  onChanged?: () => void;
  /** Sign in with AfrikaBurn, when configured. */
  afrikaBurn?: AfrikaBurnMethodProps;
}

function AfrikaBurnRow({
  linked,
  onConnect,
  onDisconnect,
  isLastMethod,
  onChanged,
}: AfrikaBurnMethodProps & {
  isLastMethod: boolean;
  onChanged?: (() => void) | undefined;
}) {
  const [pending, setPending] = React.useState(false);
  const [message, setMessage] = React.useState<{
    ok: boolean;
    text: string;
  } | null>(null);

  useResetOnBackForward(() => setPending(false));

  async function connect() {
    setMessage(null);
    setPending(true);
    let error: string | null;
    try {
      error = await onConnect();
    } catch {
      error = "We couldn't start connecting AfrikaBurn. Try again in a moment.";
    }
    if (error) {
      setMessage({ ok: false, text: error });
      setPending(false);
    }
  }

  async function disconnect() {
    setMessage(null);
    setPending(true);
    try {
      const result = await onDisconnect();
      setMessage({ ok: result.ok, text: result.message });
      if (result.ok) onChanged?.();
    } catch {
      setMessage({
        ok: false,
        text: "We couldn't disconnect AfrikaBurn. Try again in a moment.",
      });
    } finally {
      setPending(false);
    }
  }

  return (
    <MethodRow
      icon={<Tent className="h-4 w-4" />}
      title="AfrikaBurn"
      badge={
        linked ? (
          <Badge variant="success">Connected</Badge>
        ) : (
          <Badge variant="outline">Not connected</Badge>
        )
      }
      detail={
        linked ? (
          <>
            You can sign in with your AfrikaBurn account. Disconnecting it also
            signs you out on your other devices.
            {isLastMethod ? (
              <>
                {" "}
                It&rsquo;s your only way to sign in, so add another method
                before disconnecting it.
              </>
            ) : null}
          </>
        ) : (
          <>{AFRIKABURN_CONNECT_NOTE}</>
        )
      }
      action={
        linked ? (
          <Button
            variant="ghost"
            size="sm"
            onClick={disconnect}
            disabled={pending || isLastMethod}
            title={
              isLastMethod
                ? "This is your only way to sign in. Add another method first."
                : undefined
            }
          >
            {pending ? "Disconnecting…" : "Disconnect"}
          </Button>
        ) : (
          <Button
            variant="outline"
            size="sm"
            onClick={connect}
            disabled={pending}
          >
            {pending ? "Redirecting…" : "Connect"}
          </Button>
        )
      }
    >
      {message ? (
        <p
          role={message.ok ? "status" : "alert"}
          className={
            message.ok
              ? "text-xs font-medium text-primary"
              : "text-xs font-medium text-destructive"
          }
        >
          {message.text}
        </p>
      ) : null}
    </MethodRow>
  );
}

function MethodRow({
  icon,
  title,
  detail,
  badge,
  action,
  children,
}: {
  icon: React.ReactNode;
  title: string;
  detail: React.ReactNode;
  badge?: React.ReactNode;
  action?: React.ReactNode;
  children?: React.ReactNode;
}) {
  return (
    <div className="flex flex-col gap-3 border-b border-border py-4 last:border-b-0 last:pb-0">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div className="flex min-w-0 items-start gap-3">
          <span className="mt-0.5 text-muted-foreground" aria-hidden>
            {icon}
          </span>
          <div className="min-w-0">
            <div className="flex flex-wrap items-center gap-2">
              <p className="text-sm font-medium">{title}</p>
              {badge}
            </div>
            <div className="mt-0.5 text-xs text-muted-foreground">{detail}</div>
          </div>
        </div>
        {action ? <div className="shrink-0">{action}</div> : null}
      </div>
      {children}
    </div>
  );
}

export function AccountSignInMethods({
  hasPassword,
  passwordAddedAt,
  googleEmail,
  googleLinked,
  methodCount,
  securityHref,
  unlinkNotice,
  passwordMinLength,
  assessPassword,
  onChangePassword,
  onChanged,
  afrikaBurn,
}: SignInMethodsProps) {
  const [changing, setChanging] = React.useState(false);
  const isLastMethod = methodCount <= 1;

  return (
    <div className="flex flex-col">
      <MethodRow
        icon={<KeyRound className="h-4 w-4" />}
        title="Password"
        badge={
          hasPassword ? (
            <Badge variant="success">Active</Badge>
          ) : (
            <Badge variant="outline">Not set</Badge>
          )
        }
        detail={
          hasPassword ? (
            passwordAddedAt ? (
              <>
                Added{" "}
                {new Date(passwordAddedAt).toLocaleDateString("en-ZA", {
                  day: "numeric",
                  month: "short",
                  year: "numeric",
                })}
                . We don&rsquo;t record when it last changed.
              </>
            ) : (
              <>You sign in with your email address and a password.</>
            )
          ) : (
            <>
              You sign in with Google. Adding a password isn&rsquo;t available
              yet — our sign-in provider only exposes a &ldquo;change
              password&rdquo; step, which needs a password to start from.
            </>
          )
        }
        action={
          hasPassword ? (
            <Button
              variant="outline"
              size="sm"
              onClick={() => setChanging((v) => !v)}
            >
              {changing ? "Close" : "Change"}
            </Button>
          ) : null
        }
      >
        {hasPassword && changing ? (
          <div className="rounded-lg border border-border bg-muted/20 p-4">
            <AccountChangePassword
              minLength={passwordMinLength}
              assess={assessPassword}
              onSubmit={onChangePassword}
              onDone={() => setChanging(false)}
              onChanged={onChanged}
            />
          </div>
        ) : null}
      </MethodRow>

      {afrikaBurn ? (
        <AfrikaBurnRow
          {...afrikaBurn}
          isLastMethod={isLastMethod}
          onChanged={onChanged}
        />
      ) : null}

      <MethodRow
        icon={
          <span className="flex h-4 w-4 items-center justify-center text-xs font-bold">
            G
          </span>
        }
        title="Google"
        badge={
          googleLinked ? (
            <Badge variant="success">Connected</Badge>
          ) : (
            <Badge variant="outline">Not connected</Badge>
          )
        }
        detail={
          googleLinked ? (
            <>Connected{googleEmail ? ` · ${googleEmail}` : ""}.</>
          ) : (
            <>
              Not connected. Signing in with Google links it to this account
              automatically.
            </>
          )
        }
        action={
          googleLinked ? (
            <Button variant="ghost" size="sm" disabled title={unlinkNotice}>
              Unlink
            </Button>
          ) : null
        }
      />

      <MethodRow
        icon={<Fingerprint className="h-4 w-4" />}
        title="Passkeys"
        detail={
          <>
            Sign in with your fingerprint, face or device PIN. Set them up and
            manage them on the Security page.
          </>
        }
        action={
          <Button variant="outline" size="sm" asChild>
            <a href={securityHref}>Manage</a>
          </Button>
        }
      />

      <div className="mt-4 rounded-lg border border-dashed border-border bg-muted/20 p-3 text-xs text-muted-foreground">
        {isLastMethod
          ? "This is your only way to sign in — it can't be removed. Add another method first."
          : "At least one sign-in method must stay active on your account."}{" "}
        {unlinkNotice}
      </div>
    </div>
  );
}
