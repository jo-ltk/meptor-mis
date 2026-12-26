import { ShieldAlert } from "lucide-react"
import { Card, CardDescription, CardHeader, CardTitle } from "@/components/ui/card"

/** Shown on a platform page to somebody who is not a platform administrator. */
export function PlatformDenied({ what = "controls" }: { what?: string }) {
  return (
    <div className="mx-auto max-w-lg p-6">
      <Card>
        <CardHeader>
          <div className="flex items-center gap-2 text-destructive">
            <ShieldAlert className="h-5 w-5" />
            <CardTitle>Platform administrator access required</CardTitle>
          </div>
          <CardDescription>Organisation owners and regular users cannot access platform-level {what}.</CardDescription>
        </CardHeader>
      </Card>
    </div>
  )
}
