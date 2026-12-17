import type { Metadata } from "next";
import { AuthShell } from "@/components/auth/AuthShell";
import { DemoScreen } from "@/components/auth/DemoScreen";
import { DemoStartForm, DemoStartSide } from "@/components/auth/DemoStartForm";
import { siteConfig } from "@/config/site";

export const metadata: Metadata = {
  title: "Get Started",
  description: "Start your free trial of Meptor MIS. Set up your organisation, add users, and explore recruitment and business development features.",
};

export default function GetStartedPage() {
  // Lead forms hidden (siteConfig.leadForms): Get Started is the self-serve sign-up. On: the licence-request form, as before.
  if (siteConfig.leadForms) return <DemoScreen initialIntent="buy" />;
  return (
    <AuthShell variant="demo" side={<DemoStartSide />}>
      <DemoStartForm />
    </AuthShell>
  );
}
