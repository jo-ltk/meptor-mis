import type { Metadata } from "next";
import { DemoScreen } from "@/components/auth/DemoScreen";

export const metadata: Metadata = { title: "Request a Demo" };

export default function RequestDemoPage() {
  return <DemoScreen initialIntent="demo" />;
}
