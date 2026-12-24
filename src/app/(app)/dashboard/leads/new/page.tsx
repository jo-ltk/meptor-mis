import Link from "next/link"
import { ArrowLeftIcon } from "lucide-react"
import { Button } from "@/components/ui/button"
import { PageContainer } from "@/components/page-header"
import { PageHero } from "@/components/page-hero"
import { getDb } from "@/db"
import { requireCurrentOrgId } from "@/db/rls"
import { featureSchemaStatus } from "@/db/schema-requirements"
import { today } from "@/lib/dates"
import { orgRenderContext } from "@/lib/org-render-context"
import { getConfig } from "@/lib/settings"
import { requireModulePage, requirePage, requirePartPage } from "@/lib/session"
import { organisationPageData } from "@/lib/organisation-context"
import { employerSuggestions } from "@/lib/recruitment/employer-list"
import { EmployerForm } from "../../employers/employer-form"
import { RecruitmentLeadForm } from "./recruitment-lead-form"

export const metadata = { title: "Add recruitment record" }
export const instant = false

export default async function NewLeadPage({ searchParams }: { searchParams: Promise<{ type?: string }> }) {
  const query = await searchParams
  const type = query.type === "employer" ? "employer" : "hr_service"
  // Sequential gates (see candidates/new): parallel page queries crash under session-pool burst.
  const user = await requirePage("imports:manage")
  await requireModulePage(type === "employer" ? "recruitment" : "hr-services")
  if (type === "employer") await requirePartPage("employers")
  const { config, employer } = await organisationPageData("lead-form", user, [type], async (tx) => {
    const config = await getConfig(getDb())
    if (type !== "employer") return { config, employer: null }
    const { settings } = await orgRenderContext(user.id, requireCurrentOrgId())
    const used = await employerSuggestions(tx, { organisationId: requireCurrentOrgId(), isDemo: settings.dataMode === "demo" })
    return { config, employer: { used, withVacancies: (await featureSchemaStatus(tx)).vacancies === "ready" } }
  })
  const stages = config.stageRows.filter((x) => x.leadType === type && x.isActive).map((x) => ({ value: String(x.id), label: x.label }))
  const sources = config.sourceRows.filter((x) => x.isActive).map((x) => ({ value: String(x.id), label: x.name }))
  const title = type === "employer" ? "Add an employer" : "Add an HR service enquiry"
  return (
    <PageContainer>
      <PageHero
        eyebrow={type === "employer" ? "Employers" : "Recruitment"}
        title={title}
        subtitle={type === "employer" ? "Start with the company and who to call. Everything else can wait." : undefined}
        action={
          <Button
            nativeButton={false}
            variant="outline"
            render={<Link href={type === "employer" ? "/dashboard/employers" : "/dashboard/hr-services"} />}
          >
            <ArrowLeftIcon />
            {type === "employer" ? "Back to employers" : "Back to list"}
          </Button>
        }
      />
      {type === "employer" && employer ? (
        <EmployerForm
          stages={stages}
          sources={sources}
          today={today("Asia/Kolkata")}
          suggestions={{ industries: employer.used.industries, owners: [...new Set([...employer.used.owners, user.name])] }}
          defaultOwner={user.name}
          withVacancies={employer.withVacancies}
        />
      ) : (
        <RecruitmentLeadForm type="hr_service" stages={stages} sources={sources} today={today("Asia/Kolkata")} />
      )}
    </PageContainer>
  )
}
