import type { Metadata } from "next";
import { DemoScreen } from "@/components/auth/DemoScreen";

export const metadata: Metadata = { title: "Get Started" };

export default function GetStartedPage() {
  return <DemoScreen initialIntent="buy" />;
}
