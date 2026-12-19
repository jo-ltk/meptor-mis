import Link from "next/link"
import { Button } from "@/components/ui/button"
import { PageContainer } from "@/components/page-header"
import { PageHero } from "@/components/page-hero"
import { getDb } from "@/db"
import { today } from "@/lib/dates"
import { getConfig } from "@/lib/settings"
import { requireModulePage, requirePage, requirePartPage } from "@/lib/session"
import { withActiveOrganisationContext } from "@/lib/organisation-context"
import { RecruitmentLeadForm } from "./recruitment-lead-form"

export const metadata = { title: "Add recruitment record" }
export const instant = false

export default async function NewLeadPage({ searchParams }: { searchParams: Promise<{ type?: string }> }) {
  const query = await searchParams
  const type = query.type === "employer" ? "employer" : "hr_service"
  const [user] = await Promise.all([
    requirePage("imports:manage"),
    requireModulePage(type === "employer" ? "recruitment" : "hr-services"),
    ...(type === "employer" ? [requirePartPage("employers" as const)] : []),
  ])
  const config = await withActiveOrganisationContext(user.id, user.activeOrganisationId, () => getConfig(getDb()))
  const stages = config.stageRows.filter((x) => x.leadType === type && x.isActive).map((x) => ({ value: String(x.id), label: x.label }))
  const sources = config.sourceRows.filter((x) => x.isActive).map((x) => ({ value: String(x.id), label: x.name }))
  const title = type === "employer" ? "Add an employer" : "Add an HR service enquiry"
  return (
    <PageContainer>
      <PageHero
        eyebrow="Recruitment"
        title={title}
        action={
          <Button
            nativeButton={false}
            variant="outline"
            render={<Link href={type === "employer" ? "/dashboard/employers" : "/dashboard/hr-services"} />}
          >
            Back to list
          </Button>
        }
      />
      <RecruitmentLeadForm type={type} stages={stages} sources={sources} today={today("Asia/Kolkata")} />
    </PageContainer>
  )
}
