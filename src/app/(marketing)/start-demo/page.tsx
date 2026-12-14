import type { Metadata } from "next";
import { AuthShell } from "@/components/auth/AuthShell";
import { DemoStartForm, DemoStartSide } from "@/components/auth/DemoStartForm";

export const metadata: Metadata = { title: "Get Started" };

export default function StartDemoPage() {
  return (
    <AuthShell variant="demo" side={<DemoStartSide />}>
      <DemoStartForm />
    </AuthShell>
  );
}
