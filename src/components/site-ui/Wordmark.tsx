import Link from "next/link";
import type { CSSProperties, MouseEventHandler } from "react";
import { siteConfig } from "@/config/site";
import { cx } from "@/lib/cx";

/** The logo slot: your logo from siteConfig.logoSrc, or the dashed placeholder from the design. */
export function LogoSlot({ className }: { className?: string }) {
  if (siteConfig.logoSrc) {
    // eslint-disable-next-line @next/next/no-img-element
    return <img className={cx("logo-slot logo-slot--img", className)} src={siteConfig.logoSrc} alt="" aria-hidden="true" />;
  }
  return <span className={cx("logo-slot", className)} aria-hidden="true" />;
}

interface WordmarkProps {
  href: string;
  label?: string;
  style?: CSSProperties;
  onClick?: MouseEventHandler<HTMLAnchorElement>;
}

export function Wordmark({ href, label, style, onClick }: WordmarkProps) {
  const content = (
    <>
      <LogoSlot />
      <span>Meptor</span>
      <span className="lt">MIS</span>
    </>
  );
  if (href.startsWith("/")) {
    return (
      <Link className="wordmark" href={href} aria-label={label} style={style} onClick={onClick}>
        {content}
      </Link>
    );
  }
  return (
    <a className="wordmark" href={href} aria-label={label} style={style} onClick={onClick}>
      {content}
    </a>
  );
}
