"use client";

import { useState } from "react";
import { AuthShell } from "./AuthShell";
import { DemoForm, DemoSide } from "./DemoForm";
import type { Intent } from "./DemoForm";

/** Request a Demo and Get Started are one screen with two starting intents. */
export function DemoScreen({ initialIntent }: { initialIntent: Intent }) {
  const [intent, setIntent] = useState<Intent>(initialIntent);
  return (
    <AuthShell variant="demo" side={<DemoSide intent={intent} />}>
      <DemoForm intent={intent} onIntent={setIntent} />
    </AuthShell>
  );
}
