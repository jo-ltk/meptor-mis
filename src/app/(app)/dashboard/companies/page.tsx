import { Suspense } from "react"
import { PageSkeleton } from "@/components/page-skeleton"
import { BdList } from "@/components/business-development/bd-list"
import { BdPage } from "@/components/business-development/bd-page"
import { BdCursorPager, BdSaved, str } from "@/components/business-development/shared"
import { BdMoreActions, NewEnquiryButton, OpenOnArrival } from "@/components/business-development/steps"
import { bdAccess } from "@/lib/business-development/access"
import { companyPage } from "@/lib/business-development/service"
import { foundIn } from "@/lib/search-match"
import { can } from "@/lib/permissions"
import { requireAreaPage } from "@/lib/session"

type Props = { searchParams: Promise<Record<string, string | string[] | undefined>> }
export const metadata = { title: "Business Development · Companies" }
export default function CompaniesPage({ searchParams }: Props) {
  return (
    <Suspense fallback={<PageSkeleton variant="table" />}>
      <Content searchParams={searchParams} />
    </Suspense>
  )
}

const PATH = "/dashboard/companies"

async function Content({ searchParams }: Props) {
  const [user, sp] = await Promise.all([requireAreaPage("bd-companies", "bd:view"), searchParams])
  const [access, result] = await Promise.all([bdAccess(user), companyPage({ search: str(sp.q), cursor: str(sp.cursor) || undefined })])
  const manage = can(user.role, "bd:manage")
  const enquiries = manage && access.tabs.some((t) => t.href === "/dashboard/enquiries")
  const intent = str(sp.intent)
  return (
    <BdPage
      title="Companies"
      subtitle="Everyone you do business with"
      access={access}
      section={PATH}
      action={
        manage ? (
          <>
            <BdMoreActions add="company" />
            {enquiries && <NewEnquiryButton />}
          </>
        ) : undefined
      }
    >
      {manage && (intent === "company" || (enquiries && intent === "enquiry")) && <OpenOnArrival what={intent === "company" ? { company: true } : { enquiry: true }} />}
      <BdSaved saved={sp.saved} />
      <BdList
        label="Companies"
        search={{ label: "Search companies", placeholder: "Search name, contact, phone, email, industry", value: str(sp.q) }}
        rows={result.rows.map(({ company: c, enquiries: count }) => ({
          id: c.id,
          href: `${PATH}/${c.id}`,
          title: c.name,
          sub: c.contact,
          facts: [c.phone ?? c.email, c.industry, c.phone && foundIn(str(sp.q), [["Email", c.email]])],
          status: (
            <span className="text-body-sm text-muted-foreground tabular-nums">
              {count} {count === 1 ? "enquiry" : "enquiries"}
            </span>
          ),
          action: enquiries && <NewEnquiryButton company={c} size="sm" variant="secondary" />,
        }))}
        clear={str(sp.q) ? PATH : undefined}
        narrowed={!!str(sp.cursor)}
        empty={{
          title: "No companies yet",
          description: "Add an enquiry, and its company is added for you.",
          action: enquiries && <NewEnquiryButton />,
        }}
      >
        <BdCursorPager
          total={result.total}
          shown={result.rows.length}
          prevCursor={result.prevCursor}
          nextCursor={result.nextCursor}
          params={sp}
          path={PATH}
        />
      </BdList>
    </BdPage>
  )
}
