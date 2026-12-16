import { Suspense } from "react"
import { connection } from "next/server"
import { notFound } from "next/navigation"
import { integrationsOffered } from "@/lib/feature-availability"
import { OrganisationIntegrationsClient } from "./integrations-client"

/** Hidden until a provider really uses the stored credentials (src/lib/feature-availability.ts). The screen itself is kept. */
export default function OrganisationIntegrationsPage() {
  return (
    <Suspense fallback={null}>
      <Gate />
    </Suspense>
  )
}

async function Gate() {
  await connection()
  if (!integrationsOffered()) notFound()
  return <OrganisationIntegrationsClient />
}
