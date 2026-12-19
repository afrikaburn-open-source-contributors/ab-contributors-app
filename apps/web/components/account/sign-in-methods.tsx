"use client";

import { useRouter } from "next/navigation";
import {
  AUTH_CAPABILITIES,
  assessPassword,
  capabilityPendingMessage,
  PASSWORD_MIN_LENGTH,
} from "@quagga/core";
import { AccountSignInMethods } from "@quagga/ui/components/account-sign-in-methods";
import { startAfrikaBurnLink } from "@quagga/ui/components/afrikaburn-sign-in";
import { changePassword, disconnectAfrikaBurn } from "@/lib/account-actions";
import { authClient } from "@/lib/auth-client";

// This app's wiring for the SHARED sign-in-methods list (@quagga/ui, roadmap
// M4-21): the capability wording resolved from @quagga/core, this app's own
// Security path, and its own change-password action.

export interface SignInMethodsProps {
  hasPassword: boolean;
  /** When the password credential was added, ISO — we do not know when it last CHANGED. */
  passwordAddedAt: string | null;
  googleEmail: string | null;
  googleLinked: boolean;
  /** Total linked methods, for the last-method rule. */
  methodCount: number;
  /** Sign in with AfrikaBurn, or null when it is not configured. */
  afrikaBurn: { linked: boolean } | null;
}

export function SignInMethods({ afrikaBurn, ...props }: SignInMethodsProps) {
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
