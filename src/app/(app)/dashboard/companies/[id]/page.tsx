import { Suspense } from "react"
import { PageSkeleton } from "@/components/page-skeleton"
import Link from "next/link"
import { notFound } from "next/navigation"
import {
  BdCard,
  BdCursorPager,
  BdError,
  BdLink,
  BdPage,
  BdSaved,
  ChangeList,
  str,
  tableClass,
} from "@/components/business-development/shared"
import { BdArchiveAction } from "@/components/business-development/archive-action"
import { can } from "@/lib/permissions"
import { requireAreaPage } from "@/lib/session"
import { assignableEmployees, bdLookups, companyDetail, companyHistory } from "@/lib/business-development/service"
import { today } from "@/lib/dates"
import { CompanyForms } from "./company-forms"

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
  const detail = await companyDetail(id)
  if (!detail) notFound()
  const [{ services, sources }, employees, history] = await Promise.all([
    bdLookups(),
    assignableEmployees(),
    companyHistory(id, str(sp.hcursor) || undefined),
  ])
  const manageable = can(user.role, "bd:manage"),
    c = detail.company
  return (
    <BdPage title={c.name} subtitle={`${c.industry ?? "Company"} · created ${c.createdAt.toISOString().slice(0, 10)}`}>
      <BdError message={str(sp.error) || undefined} />
      <BdSaved saved={sp.saved} />
      {str(sp.duplicateOf) && (
        <div className="rounded-lg border border-warning/40 bg-warning-soft p-3 text-sm">
          Possible duplicate based on name or contact information.{" "}
          <Link className="underline" href={`/dashboard/companies/${str(sp.duplicateOf)}`}>
            Review matching record
          </Link>
        </div>
      )}
      <div className="flex flex-wrap gap-3">
        <BdLink href="/dashboard/companies">← Companies</BdLink>
        <BdLink href={`/dashboard/companies/${id}/balance`}>Company balance</BdLink>
        {can(user.role, "bd:finance") && <BdLink href={`/dashboard/payments/new?company=${id}`}>Record payment</BdLink>}
      </div>
      <div className="grid gap-4 xl:grid-cols-[minmax(0,2fr)_minmax(320px,1fr)]">
        <div className="grid content-start gap-4">
          <BdCard title="Company details">
            <dl className="grid gap-3 text-sm sm:grid-cols-2">
              {(
                [
                  ["Contact", c.contact],
                  ["Phone", c.phone],
                  ["Email", c.email],
                  ["Industry", c.industry],
                  ["Address", c.address],
                  ["Notes", c.notes],
                ] as const
              ).map(([k, v]) => (
                <div key={k}>
                  <dt className="text-muted-foreground">{k}</dt>
                  <dd className="whitespace-pre-wrap">{v ?? "—"}</dd>
                </div>
              ))}
            </dl>
          </BdCard>
          <BdCard title="Enquiries">
            <div className="overflow-x-auto">
              <table className={tableClass}>
                <thead>
                  <tr>
                    <th>Date</th>
                    <th>Service</th>
                    <th>Status</th>
                    <th>Assignee</th>
                  </tr>
                </thead>
                <tbody>
                  {detail.enquiries.map((e) => (
                    <tr key={e.id}>
                      <td>
                        <Link className="text-primary hover:underline" href={`/dashboard/enquiries/${e.id}`}>
                          {e.enquiryDate}
                        </Link>
                      </td>
                      <td>{services.find((x) => x.id === e.serviceTypeId)?.name ?? "—"}</td>
                      <td>{e.status}</td>
                      <td>{employees.find((x) => x.id === e.assigneeId)?.name ?? (e.assigneeId ? "Inactive user" : "Unassigned")}</td>
                    </tr>
                  ))}
                  {!detail.enquiries.length && (
                    <tr>
                      <td colSpan={4} className="py-6 text-center text-muted-foreground">
                        No enquiries yet.
                      </td>
                    </tr>
                  )}
                </tbody>
              </table>
            </div>
          </BdCard>
          <BdCard title="Change history">
            <div className="overflow-x-auto">
              <table className={tableClass}>
                <thead>
                  <tr>
                    <th>When</th>
                    <th>By</th>
                    <th>Changes</th>
                  </tr>
                </thead>
                <tbody>
                  {history.rows.map(({ h, actor }) => (
                    <tr key={h.id}>
                      <td className="whitespace-nowrap">{h.changedAt.toISOString().replace("T", " ").slice(0, 16)} UTC</td>
                      <td>{actor ?? "—"}</td>
                      <td>
                        <ChangeList changes={h.changes} />
                      </td>
                    </tr>
                  ))}
                  {!history.rows.length && (
                    <tr>
                      <td colSpan={3} className="py-5 text-center text-muted-foreground">
                        No edits since creation.
                      </td>
                    </tr>
                  )}
                </tbody>
              </table>
            </div>
            <BdCursorPager
              shown={history.rows.length}
              prevCursor={history.prevCursor}
              nextCursor={history.nextCursor}
              params={sp}
              path={`/dashboard/companies/${id}`}
              cursorParam="hcursor"
            />
          </BdCard>
        </div>
        <div className="grid content-start gap-4">
          {manageable && (
            <BdCard title="Create enquiry">
              <CompanyForms company={c} services={services} sources={sources} employees={employees} today={today("Asia/Kolkata")} />
            </BdCard>
          )}
        </div>
      </div>
      {(can(user.role, "records:archive") || detail.archive.archivedAt) && (
        <BdCard title="Archive">
          <BdArchiveAction
            kind="company"
            id={id}
            title={`Archive ${c.name}?`}
            description="This archives the company AND everything under it: all its enquiries, quotations, work orders, invoices and payments. They leave every list, total and report. Nothing is deleted — history and the audit trail are kept."
            schemaReady={detail.archive.schemaReady}
            archivedAt={detail.archive.archivedAt}
            archiveReason={detail.archive.archiveReason}
          />
        </BdCard>
      )}
    </BdPage>
  )
}
