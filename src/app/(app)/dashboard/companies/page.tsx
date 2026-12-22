import { Suspense } from "react"
import { PageSkeleton } from "@/components/page-skeleton"
import Link from "next/link"
import { LiveSearchInput } from "@/components/business-development/live-search-input"
import {
  BdCard,
  BdError,
  BdPage,
  BdCursorPager,
  BdSaved,
  buttonClass,
  inputClass,
  str,
  tableClass,
  BdAddAction,
  BdIntentHint,
} from "@/components/business-development/shared"
import { can } from "@/lib/permissions"
import { requireAreaPage } from "@/lib/session"
import { companyPage } from "@/lib/business-development/service"
import { CompanyCreateForm } from "./company-create-form"

type Props = { searchParams: Promise<Record<string, string | string[] | undefined>> }
export const metadata = { title: "Business Development · Companies" }
export default function CompaniesPage({ searchParams }: Props) {
  return (
    <Suspense fallback={<PageSkeleton variant="table" />}>
      <Content searchParams={searchParams} />
    </Suspense>
  )
}

async function Content({ searchParams }: Props) {
  const [user, sp] = await Promise.all([requireAreaPage("bd-companies", "bd:view"), searchParams])
  const result = await companyPage({ search: str(sp.q), cursor: str(sp.cursor) || undefined })
  return (
    <BdPage
      title="Companies"
      subtitle="Business Development company records"
      action={can(user.role, "bd:manage") ? <BdAddAction href="#add-company">Add company</BdAddAction> : undefined}
    >
      {str(sp.intent) === "enquiry" && (
        <BdIntentHint>
          To add an enquiry, open the company it is for and use <strong>Add enquiry</strong>. A new company? Add it first with the form
          below.
        </BdIntentHint>
      )}
      <BdError message={str(sp.error) || undefined} />
      <BdSaved saved={sp.saved} />
      <div className="grid gap-4 xl:grid-cols-[minmax(0,2fr)_minmax(300px,1fr)]">
        <BdCard title="Company directory">
          <form className="mb-4 flex gap-2" method="get">
            <LiveSearchInput
              className={inputClass}
              aria-label="Search companies"
              placeholder="Search name, contact, phone, email, industry"
              defaultValue={str(sp.q)}
            />
            <button className={buttonClass}>Search</button>
          </form>
          {!result.rows.length ? (
            <p className="py-8 text-center text-muted-foreground">{str(sp.q) || str(sp.search) ? "No companies match this search." : "No companies yet. Add your first company, then record its enquiry."}</p>
          ) : (
            <>
              <ul className="divide-y divide-border sm:hidden" aria-label="Companies">
                {result.rows.map(({ company: x, enquiries }) => (
                  <li key={x.id}>
                    <Link href={`/dashboard/companies/${x.id}`} className="flex items-start justify-between gap-3 py-3">
                      <span className="min-w-0">
                        <span className="block truncate font-medium text-primary">{x.name}</span>
                        <span className="block truncate text-sm">{x.contact ?? "—"}</span>
                        <span className="block truncate text-xs text-muted-foreground">
                          {[x.phone ?? x.email, x.industry].filter(Boolean).join(" · ")}
                        </span>
                      </span>
                      <span className="shrink-0 rounded-full bg-muted px-2.5 py-1 text-xs font-medium tabular-nums text-muted-foreground">
                        {enquiries} {enquiries === 1 ? "enquiry" : "enquiries"}
                      </span>
                    </Link>
                  </li>
                ))}
              </ul>
              <div className="hidden overflow-x-auto sm:block">
                <table className={tableClass}>
                  <thead>
                    <tr>
                      <th>Company</th>
                      <th>Contact</th>
                      <th>Industry</th>
                      <th>Enquiries</th>
                    </tr>
                  </thead>
                  <tbody>
                    {result.rows.map(({ company: x, enquiries }) => (
                      <tr key={x.id}>
                        <td>
                          <Link className="font-medium text-primary hover:underline" href={`/dashboard/companies/${x.id}`}>
                            {x.name}
                          </Link>
                        </td>
                        <td>
                          {x.contact ?? "—"}
                          <div className="text-xs text-muted-foreground">{x.phone ?? x.email ?? ""}</div>
                        </td>
                        <td>{x.industry ?? "—"}</td>
                        <td>{enquiries}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </>
          )}
          <BdCursorPager
            total={result.total}
            shown={result.rows.length}
            prevCursor={result.prevCursor}
            nextCursor={result.nextCursor}
            params={sp}
            path="/dashboard/companies"
          />
        </BdCard>
        {can(user.role, "bd:manage") && (
          <div id="add-company" className="scroll-mt-24">
            <BdCard title="Add company">
              <CompanyCreateForm
                initial={{
                  name: str(sp.name),
                  industry: str(sp.industry),
                  contact: str(sp.contact),
                  phone: str(sp.phone),
                  email: str(sp.email),
                  address: str(sp.address),
                  notes: str(sp.notes),
                }}
              />
            </BdCard>
          </div>
        )}
      </div>
    </BdPage>
  )
}
