import { redirect } from "next/navigation"
import { PageContainer } from "@/components/page-header"
import { PageHero } from "@/components/page-hero"
import { getCurrentUser } from "@/lib/session"
import { AccountSecurity } from "./security-client"
export const metadata={title:"Account security"}
export const instant = false
export default async function AccountSecurityPage(){const user=await getCurrentUser();if(!user)redirect("/login");return <PageContainer><PageHero eyebrow="Account" title="Security" subtitle="Manage authenticator-based multi-factor authentication and recovery codes."/><AccountSecurity enabled={user.twoFactorEnabled}/></PageContainer>}
