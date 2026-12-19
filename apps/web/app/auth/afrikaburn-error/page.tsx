import { Card, CardContent } from "@quagga/ui/components/card";
import { QuiltBand } from "@quagga/ui/components/quilt-band";
import { AfrikaBurnErrorPanel } from "@quagga/ui/components/afrikaburn-sign-in";
import { getEditionLabel } from "@/lib/edition";

// /auth/afrikaburn-error (Spec 08 §"Error page"). Every AfrikaBurn sign-in and
// connect that fails lands here: the auth stack forces this route as the
// errorCallbackURL server-side. A STATIC route, so it wins over the
// `[...path]` catch-all. Its path is AFRIKABURN_ERROR_PATH in @quagga/core.
// The `error` value is only ever looked up in a fixed
// table; it is never rendered.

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
    <div className="flex min-h-svh flex-col">
      <QuiltBand />
      <main className="mx-auto flex w-full max-w-sm flex-1 flex-col justify-center gap-4 px-6 py-12">
        <Card className="overflow-hidden">
          <CardContent className="p-6">
            <AfrikaBurnErrorPanel
              code={code}
              signInHref="/auth/sign-in"
              accountHref="/account"
            />
          </CardContent>
        </Card>
        <p className="text-center font-mono text-[11px] uppercase tracking-[0.2em] text-muted-foreground">
          {editionLabel}
        </p>
      </main>
    </div>
  );
}
