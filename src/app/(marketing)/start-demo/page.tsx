import type { Metadata } from "next";
import { AuthShell } from "@/components/auth/AuthShell";
import { DemoStartForm, DemoStartSide } from "@/components/auth/DemoStartForm";

export const metadata: Metadata = {
  title: "Get Started",
  description: "Start your free trial of Meptor MIS. Set up your organisation, add users, and explore recruitment and business development features.",
};

export default function StartDemoPage() {
  return (
    <AuthShell variant="demo" side={<DemoStartSide />}>
      <DemoStartForm />
    </AuthShell>
  );
}
