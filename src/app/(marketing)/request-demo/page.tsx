import type { Metadata } from "next";
import { DemoScreen } from "@/components/auth/DemoScreen";

export const metadata: Metadata = {
  title: "Request a Demo",
  description: "Request a demo of Meptor MIS. See how our recruitment and business management platform can transform your organisation.",
};

export default function RequestDemoPage() {
  return <DemoScreen initialIntent="demo" />;
}
