import { Suspense } from "react"
import { PageSkeleton } from "@/components/page-skeleton"
import { HoverLink as Link } from "@/components/hover-link"
import { notFound } from "next/navigation"
import { PencilIcon } from "lucide-react"
import { BdList, BdStatus } from "@/components/business-development/bd-list"
import { CompanyForm } from "@/components/business-development/company-form"
import { PopupButton } from "@/components/business-development/popup"
import { BdPage } from "@/components/business-development/bd-page"
import {
  BdArchivedNotice,
  BdArchiveSection,
  BdCard,
  BdChanges,
  BdCursorPager,
  BdFacts,
  BdLink,
  BdSaved,
  str,
} from "@/components/business-development/shared"
import { NewEnquiryButton, StepButton } from "@/components/business-development/steps"
import { Disclosure } from "@/components/sdk/disclosure"
import { SectionHeading } from "@/components/sdk/surface"
import { bdAccess } from "@/lib/business-development/access"
import { enquiryStep } from "@/lib/business-development/next-step"
import { companyDetailPageData } from "@/lib/business-development/service"
import { formatDate } from "@/lib/dates"
import { can } from "@/lib/permissions"
import { requireAreaPage } from "@/lib/session"
import { Skeleton } from "@/components/ui/skeleton"
import { ClientMoney, ClientOverview } from "./client-overview"

type Props = { params: Promise<{ id: string }>; searchParams: Promise<Record<string, string | string[] | undefined>> }
export const metadata = { title: "Business Development · Company" }
export default function CompanyPage({ params, searchParams }: Props) {
  return (
    <Suspense fallback={<PageSkeleton variant="detail" />}>
      <Content params={params} searchParams={searchParams} />
    </Suspense>
  )
}

async function Content({ params, searchParams }: Props) {
  const [{ id }, sp, user] = await Promise.all([params, searchParams, requireAreaPage("bd-companies", "bd:view")])
  if (!/^[0-9a-f-]{36}$/i.test(id)) notFound()
  const [access, pageData] = await Promise.all([bdAccess(user), companyDetailPageData(id, str(sp.hcursor) || undefined)])
  if (!pageData) notFound()
  const { detail, services, employees, history } = pageData
  const c = detail.company,
    active = !detail.archive.archivedAt,
    manage = active && can(user.role, "bd:manage")
  const newEnquiry = manage && access.tabs.some((t) => t.href === "/dashboard/enquiries")
  return (
    <BdPage
      title={c.name}
      subtitle={`${c.industry ?? "Company"} · created ${formatDate(c.createdAt)}`}
      access={access}
      section="/dashboard/companies"
      payFrom={active ? { id, name: c.name } : null}
      action={newEnquiry ? <NewEnquiryButton company={c} /> : undefined}
    >
      <BdSaved saved={sp.saved} />
      <BdArchivedNotice archivedAt={detail.archive.archivedAt} label="company" />
      {str(sp.duplicateOf) && (
        <div className="rounded-lg border border-warning/40 bg-warning-soft p-3 text-sm">
          Possible duplicate based on name or contact information.{" "}
          <Link className="underline" href={`/dashboard/companies/${str(sp.duplicateOf)}`}>
            Review matching record
          </Link>
        </div>
      )}
      <div className="grid items-start gap-4 xl:grid-cols-[minmax(0,2fr)_minmax(320px,1fr)]">
        <div className="grid min-w-0 gap-4">
          <section aria-labelledby="client-enquiries" className="grid min-w-0 gap-3">
            <SectionHeading id="client-enquiries" title="Enquiries" />
            <BdList
              label="Enquiries"
              rows={detail.enquiries.map((e) => {
                const step = active ? enquiryStep({ id: e.id, status: e.status, company: c.name }, access.can) : null
                return {
                  id: e.id,
                  href: `/dashboard/enquiries/${e.id}`,
                  title: e.description || services.find((x) => x.id === e.serviceTypeId)?.name || "Enquiry",
                  facts: [
                    formatDate(e.enquiryDate),
                    e.description && services.find((x) => x.id === e.serviceTypeId)?.name,
                    employees.find((x) => x.id === e.assigneeId)?.name ?? (e.assigneeId ? "Inactive user" : "Unassigned"),
                  ],
                  status: <BdStatus status={e.status} />,
                  action: step && <StepButton step={step} size="sm" variant="secondary" />,
                }
              })}
              empty={{ title: "No enquiries yet", description: newEnquiry ? "Press New enquiry when they ask for something." : undefined }}
            />
          </section>
          {active && (
            <Suspense fallback={<Skeleton className="h-36 rounded-xl" />}>
              <ClientMoney companyId={id} access={access} />
            </Suspense>
          )}
        </div>
        <BdCard
          title="Details"
          action={
            manage && (
              <PopupButton label="Edit" icon={<PencilIcon />} buttonSize="sm" title="Edit company" description={c.name}>
                <CompanyForm company={c} />
              </PopupButton>
            )
          }
        >
          <BdFacts
            items={[
              ["Contact", c.contact],
              ["Phone", c.phone],
              ["Email", c.email, true],
              ["Industry", c.industry],
              ["Address", c.address, true],
              ["Notes", c.notes, true],
            ]}
          />
          {/* Otherwise the link is on the money card below. */}
          {(!active || access.employee) && (
            <div className="mt-4 border-t border-border pt-3">
              <BdLink href={`/dashboard/companies/${id}/balance`}>What they owe and paid</BdLink>
            </div>
          )}
        </BdCard>
      </div>
      {active && (
        <Suspense fallback={<Skeleton className="h-64 rounded-xl" />}>
          <ClientOverview company={{ id, name: c.name }} access={access} />
        </Suspense>
      )}
      <Disclosure title="Change history" summary="Who changed what, and when" defaultOpen={!!str(sp.hcursor)}>
        <BdChanges rows={history.rows} created={history.nextCursor ? null : { at: c.createdAt, by: c.createdByName }} />
        <BdCursorPager
          total={history.total + 1}
          shown={history.rows.length + (history.nextCursor ? 0 : 1)}
          prevCursor={history.prevCursor}
          nextCursor={history.nextCursor}
          params={sp}
          path={`/dashboard/companies/${id}`}
          cursorParam="hcursor"
        />
      </Disclosure>
      <BdArchiveSection
        allowed={access.archive}
        archive={detail.archive}
        kind="company"
        id={id}
        title={`Archive ${c.name}?`}
        description="This archives the company AND everything under it: all its enquiries, quotations, work orders, invoices and payments. They leave every list, total and report. Nothing is deleted — history and the audit trail are kept."
      />
    </BdPage>
  )
}
