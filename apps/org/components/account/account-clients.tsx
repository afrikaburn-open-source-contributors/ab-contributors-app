"use client";

import { useRouter } from "next/navigation";
import {
  AUTH_CAPABILITIES,
  assessPassword,
  capabilityPendingMessage,
  PASSWORD_MIN_LENGTH,
} from "@quagga/core";
import { AccountTwoFactor } from "@quagga/ui/components/account-two-factor";
import {
  AccountPasskeys,
  type PasskeyRow,
} from "@quagga/ui/components/account-passkeys";
import {
  AccountSessions,
  type SessionView,
} from "@quagga/ui/components/account-sessions";
import { AccountSignInMethods } from "@quagga/ui/components/account-sign-in-methods";
import { startAfrikaBurnLink } from "@quagga/ui/components/afrikaburn-sign-in";
import { authClient } from "@/lib/auth-client";
import {
  changePassword,
  disconnectAfrikaBurn,
  revokeOtherSessions,
  revokeSession,
} from "@/lib/actions/account";

// The console's wiring for the SHARED account components (@quagga/ui, roadmap
// M4-21). Every visual decision lives in the package so all three apps render
// the same flows; what is supplied here is this app's own same-origin
// `authClient`, its own server actions, and its own paths.
//
// Grouped in one file because each is three lines of glue and splitting them
// into four would make the wiring harder to read than the thing being wired.

export type { SessionView };

export function TwoFactorCard({
  enabled,
  requiresPassword,
}: {
  enabled: boolean;
  requiresPassword: boolean;
}) {
  const router = useRouter();
  return (
    <AccountTwoFactor
      client={authClient}
      enabled={enabled}
      requiresPassword={requiresPassword}
      onChanged={() => router.refresh()}
    />
  );
}

export function PasskeysCard({ passkeys }: { passkeys: PasskeyRow[] }) {
  const router = useRouter();
  return (
    <AccountPasskeys
      client={authClient}
      passkeys={passkeys}
      onChanged={() => router.refresh()}
    />
  );
}

export function SessionList({ sessions }: { sessions: SessionView[] }) {
  const router = useRouter();
  return (
    <AccountSessions
      sessions={sessions}
      onRevoke={(token) => revokeSession({ token })}
      onRevokeOthers={revokeOtherSessions}
      onChanged={() => router.refresh()}
    />
  );
}

export function SignInMethods({
  afrikaBurn,
  ...props
}: {
  hasPassword: boolean;
  passwordAddedAt: string | null;
  googleEmail: string | null;
  googleLinked: boolean;
  methodCount: number;
  /** Sign in with AfrikaBurn (Spec 08), or null when it is not configured. */
  afrikaBurn: { linked: boolean } | null;
}) {
  const router = useRouter();
  const unlinkCap = AUTH_CAPABILITIES.unlinkAccount;
  return (
    <AccountSignInMethods
      {...props}
      securityHref="/account/security"
      unlinkNotice={
        capabilityPendingMessage(unlinkCap) || unlinkCap.userMessage || ""
      }
      passwordMinLength={PASSWORD_MIN_LENGTH}
      assessPassword={assessPassword}
      onChangePassword={changePassword}
      onChanged={() => router.refresh()}
      afrikaBurn={
        afrikaBurn
          ? {
              linked: afrikaBurn.linked,
              onConnect: () => startAfrikaBurnLink(authClient, "/account"),
              onDisconnect: async () => {
                const result = await disconnectAfrikaBurn();
                return result.ok
                  ? { ok: true, message: result.message ?? "Disconnected." }
                  : { ok: false, message: result.error };
              },
            }
          : undefined
      }
    />
  );
}
