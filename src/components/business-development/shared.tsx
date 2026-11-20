import Link from "next/link"
import { PageContainer } from "@/components/page-header"
import { PageHero } from "@/components/page-hero"
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card"
import { Alert, AlertDescription } from "@/components/ui/alert"

export function BdPage({ title, subtitle, children }: { title: string; subtitle?: string; children: React.ReactNode }) {
  return <PageContainer><PageHero eyebrow="Business Development" title={title} subtitle={subtitle} />{children}</PageContainer>
}

export function BdError({ message }: { message?: string }) {
  return message ? <Alert variant="destructive"><AlertDescription>{message}</AlertDescription></Alert> : null
}

export function BdCard({ title, children }: { title: string; children: React.ReactNode }) {
  return <Card><CardHeader><CardTitle>{title}</CardTitle></CardHeader><CardContent>{children}</CardContent></Card>
}

export function BdLink({ href, children }: { href: string; children: React.ReactNode }) {
  return <Link className="text-primary underline-offset-4 hover:underline" href={href}>{children}</Link>
}

export const inputClass="h-10 w-full rounded-md border border-input bg-background px-3 text-sm outline-none focus-visible:ring-2 focus-visible:ring-ring"
export const buttonClass="inline-flex min-h-10 items-center justify-center rounded-md bg-primary px-4 py-2 text-sm font-medium text-primary-foreground hover:opacity-90 disabled:opacity-50"
export const secondaryButtonClass="inline-flex min-h-10 items-center justify-center rounded-md border border-input bg-background px-4 py-2 text-sm font-medium hover:bg-muted"
export const labelClass="grid gap-1.5 text-sm font-medium"
export const tableClass="w-full text-left text-sm [&_td]:border-t [&_td]:px-3 [&_td]:py-2 [&_th]:px-3 [&_th]:py-2 [&_th]:text-muted-foreground"
