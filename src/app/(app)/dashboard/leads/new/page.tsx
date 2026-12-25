import Link from "next/link"
import { ArrowLeftIcon } from "lucide-react"
import { Button } from "@/components/ui/button"
import { PageContainer } from "@/components/page-header"
import { PageHero } from "@/components/page-hero"
import { getDb } from "@/db"
import { requireCurrentOrgId } from "@/db/rls"
import { featureSchemaStatus } from "@/db/schema-requirements"
import { today } from "@/lib/dates"
import { organisationPageData } from "@/lib/organisation-context"
import { orgRenderContext } from "@/lib/org-render-context"
import { employerSuggestions } from "@/lib/recruitment/employer-list"
import { hrServiceSuggestions } from "@/lib/recruitment/hr-service-list"
import { LEAD_WORDS } from "@/lib/recruitment/lead-view"
import { leadPermission } from "@/lib/permissions"
import { requireModulePage, requirePage, requirePartPage } from "@/lib/session"
import { getConfig } from "@/lib/settings"
import { LeadForm } from "../lead-form"

export const metadata = { title: "Add recruitment record" }
export const instant = false

const TEXT = {
  employer: {
    eyebrow: "Employers",
    title: "Add an employer",
    subtitle: "Start with the company and who to call. Everything else can wait.",
  },
  hr_service: {
    eyebrow: "Other HR services",
    title: "Add an enquiry",
    subtitle: "Paste what the company sent you and check it, or type the details.",
  },
}

export default async function NewLeadPage({ searchParams }: { searchParams: Promise<{ type?: string; platform?: string }> }) {
  const query = await searchParams
  const type = query.type === "employer" ? "employer" : "hr_service"
  // Sequential gates (see candidates/new): parallel page queries crash under session-pool burst.
  const user = await requirePage(leadPermission(type, "edit"))
  await requireModulePage(type === "employer" ? "recruitment" : "hr-services")
  if (type === "employer") await requirePartPage("employers")
  const { config, own } = await organisationPageData("lead-form", user, [type], async (tx) => {
    const config = await getConfig(getDb())
    const organisationId = requireCurrentOrgId()
    const { settings } = await orgRenderContext(user.id, organisationId)
    const scope = { organisationId, isDemo: settings.dataMode === "demo" }
    const mine = (x: { owners: string[] }) => [...new Set([...x.owners, user.name])]
    if (type === "hr_service") {
      const used = await hrServiceSuggestions(tx, scope)
      return { config, own: { type, suggestions: { services: used.services, owners: mine(used) } } as const }
    }
    const used = await employerSuggestions(tx, scope)
    const withVacancies = (await featureSchemaStatus(tx)).vacancies === "ready"
    return { config, own: { type, suggestions: { industries: used.industries, owners: mine(used) }, withVacancies } as const }
  })
  const sources = config.sourceRows.filter((x) => x.isActive)
  return (
    <PageContainer>
      <PageHero
        {...TEXT[type]}
        action={
          <Button nativeButton={false} variant="outline" render={<Link href={LEAD_WORDS[type].path} />}>
            <ArrowLeftIcon />
            Back to {LEAD_WORDS[type].many}
          </Button>
        }
      />
      <LeadForm
        {...own}
        stages={config.stageRows.filter((x) => x.leadType === type && x.isActive).map((x) => ({ value: String(x.id), label: x.label }))}
        sources={sources.map((x) => ({ value: String(x.id), label: x.name }))}
        today={today("Asia/Kolkata")}
        defaultOwner={user.name}
        // Opened from an Ads page: the source is already known.
        defaultSource={query.platform && String(sources.find((x) => x.platform === query.platform)?.id ?? "")}
      />
    </PageContainer>
  )
}
