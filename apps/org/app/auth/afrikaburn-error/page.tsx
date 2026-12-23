import { Card, CardContent } from "@quagga/ui/components/card";
import { QuiltBand } from "@quagga/ui/components/quilt-band";
import { AfrikaBurnErrorPanel } from "@quagga/ui/components/afrikaburn-sign-in";
import { ShieldCheck } from "lucide-react";

// /auth/afrikaburn-error (Spec 08 §"Error page"). Every AfrikaBurn sign-in and
// connect that fails lands here: the auth stack forces this route as the
// errorCallbackURL server-side. A STATIC route, so it wins over the
// `[...path]` catch-all. Its path is AFRIKABURN_ERROR_PATH in @quagga/core.
// The `error` value is only ever looked up in a fixed table; it is never
// rendered.

export const dynamic = "force-dynamic";

export default async function AfrikaBurnErrorPage({
  searchParams,
}: {
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  const raw = (await searchParams)?.error;
  const code = Array.isArray(raw) ? raw[0] : raw;

  return (
    <main className="mx-auto flex min-h-svh w-full max-w-sm flex-col justify-center gap-4 px-6 py-12">
      <div className="flex flex-col items-center gap-2 text-center">
        <span className="flex h-11 w-11 items-center justify-center rounded-full bg-accent/15 text-accent">
          <ShieldCheck className="h-5 w-5" aria-hidden />
        </span>
        <p className="font-mono text-xs uppercase tracking-[0.3em] text-accent">
          Organiser Console
        </p>
      </div>
      <QuiltBand opacity={0.55} className="rounded-full" />
      <Card className="overflow-hidden">
        <CardContent className="p-6">
          <AfrikaBurnErrorPanel
            code={code}
            signInHref="/auth/sign-in"
            accountHref="/account"
          />
        </CardContent>
      </Card>
    </main>
  );
}
