import { AfrikaBurnErrorPanel } from "@quagga/ui/components/afrikaburn-sign-in";
import { getEditionLabel } from "@/lib/edition";
import { AuthShell } from "@/components/auth/auth-shell";

// /auth/afrikaburn-error (Spec 08 §"Error page"). Every AfrikaBurn sign-in and
// connect that fails lands here: the auth stack forces this route as the
// errorCallbackURL server-side. A STATIC route, so it wins over the
// `/auth/[...path]` catch-all (which would otherwise redirect to /signin and
// lose the message). Its path is AFRIKABURN_ERROR_PATH in @quagga/core. The
// `error` value is only ever looked up in a fixed table; it is never rendered.

export const dynamic = "force-dynamic";

export default async function AfrikaBurnErrorPage({
  searchParams,
}: {
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  const raw = (await searchParams)?.error;
  const code = Array.isArray(raw) ? raw[0] : raw;
  const editionLabel = await getEditionLabel();

  return (
    <AuthShell editionLabel={editionLabel}>
      <AfrikaBurnErrorPanel
        code={code}
        signInHref="/signin"
        accountHref="/account"
      />
    </AuthShell>
  );
}
