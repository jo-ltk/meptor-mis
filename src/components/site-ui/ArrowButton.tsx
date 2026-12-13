"use client";

import Link from "next/link";
import type { MouseEventHandler, ReactNode } from "react";
import { cx } from "@/lib/cx";
import { Icon } from "./Icon";

export type ButtonVariant = "primary" | "ghost" | "ink" | "light" | "signal";

interface ArrowButtonProps {
  href: string;
  children: ReactNode;
  variant?: ButtonVariant;
  /** "up-right" opens something, "down" scrolls to the next section, "none" is a plain button */
  arrow?: "up-right" | "down" | "none";
  /** pulls toward the pointer on desktop (wired up by the landing motion) */
  magnetic?: boolean;
  className?: string;
  onClick?: MouseEventHandler<HTMLAnchorElement>;
}

/** The call-to-action button: one rounded-rectangle curve with the arrow in a rounded square. */
export function ArrowButton({ href, children, variant = "primary", arrow = "up-right", magnetic, className, onClick }: ArrowButtonProps) {
  const cls = cx(
    "mp-btn",
    `mp-btn--${variant}`,
    arrow === "none" && "mp-btn--plain",
    arrow === "down" && "mp-btn--down",
    magnetic && "mag",
    className,
  );
  const inner = (
    <>
      {children}
      {arrow !== "none" && (
        <span className="mp-disc">
          <Icon name={arrow === "down" ? "arrow-down" : "arrow-up-right"} />
        </span>
      )}
    </>
  );
  if (href.startsWith("/")) {
    return (
      <Link className={cls} href={href} onClick={onClick}>
        {inner}
      </Link>
    );
  }
  return (
    <a className={cls} href={href} onClick={onClick}>
      {inner}
    </a>
  );
}
