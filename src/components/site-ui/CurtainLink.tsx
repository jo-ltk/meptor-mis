"use client";

import Link from "next/link";
import type { ComponentProps } from "react";
import { useCurtainLink } from "@/lib/motion/curtain";

type Props = Omit<ComponentProps<typeof Link>, "onClick"> & { onNavigate?: () => void };

/** An internal link that plays the page-transition curtain before navigating. */
export function CurtainLink({ onNavigate, ...props }: Props) {
  const leave = useCurtainLink();
  return (
    <Link
      {...props}
      onClick={(e) => {
        onNavigate?.();
        leave(e);
      }}
    />
  );
}
