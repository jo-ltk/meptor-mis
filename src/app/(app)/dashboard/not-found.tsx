import { HoverLink as Link } from "@/components/hover-link"
import { Button } from "@/components/ui/button"
import { Mascot } from "@/components/fun/mascot"
import { ReloadButton } from "@/components/reload-button"

export default function AppNotFound() {
  return (
    <main className="mx-auto flex min-h-[50vh] max-w-md flex-col items-center justify-center gap-4 p-6 text-center">
      <Mascot name="curious-ghost" size={140} />
      <h1 className="text-2xl font-semibold tracking-tight">Boo! This page doesn&apos;t exist.</h1>
      <p className="text-sm text-muted-foreground">404 · We looked everywhere. If you just saved this record, try again.</p>
      <div className="flex gap-2">
        <Button nativeButton={false} render={<Link href="/dashboard" />}>
          Back to dashboard
        </Button>
        <ReloadButton />
      </div>
    </main>
  )
}
