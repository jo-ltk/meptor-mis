"use client"

import { CurtainLink } from "@/components/site-ui/CurtainLink"
import { Icon } from "@/components/site-ui/Icon"
import { Wordmark } from "@/components/site-ui/Wordmark"
import { getStartedHref, siteConfig } from "@/config/site"
import { useSignedInState } from "@/lib/use-signed-in"
import { cx } from "@/lib/cx"

const routes = siteConfig.routes

export const sectionNav = [
  { id: "platform", label: "Platform" },
  { id: "modules", label: "Modules" },
  { id: "analytics", label: "Analytics" },
  { id: "ownership", label: "Ownership" },
  { id: "pricing", label: "Pricing" },
] as const

interface NavProps {
  /** true while the page behind the header is dark (or the phone menu is open) */
  dark: boolean
  menuOpen: boolean
  onToggleMenu: () => void
}

/** The floating header: wordmark, section pill, account links and the phone menu button. */
export function Nav({ dark, menuOpen, onToggleMenu }: NavProps) {
  const session = useSignedInState()
  const signedIn = session === "in"
  const signedOut = session === "out"
  return (
    <header className={cx("nav", (dark || menuOpen) && "tone-dark")} data-m="nav">
      <span className="nav-prog" aria-hidden="true" data-m="navprog" />
      <Wordmark href="#top" />
      <nav className="mp-nav" aria-label="Sections" data-m="secnav">
        <span className="mp-nav-pill" aria-hidden="true" data-m="secpill" />
        {sectionNav.map((s, i) => (
          <a href={`#${s.id}`} data-sec={s.id} key={s.id}>
            <span>{String(i + 1).padStart(2, "0")}</span> {s.label}
          </a>
        ))}
      </nav>
      <div className="nav-actions">
        {signedOut && (
          <CurtainLink className="nav-link" href={routes.login}>
            Login
          </CurtainLink>
        )}
        {session === "pending" ? (
          <span className="mp-btn mp-btn--primary" aria-hidden="true" style={{ visibility: "hidden" }} />
        ) : signedIn ? (
          <CurtainLink className="mp-btn mp-btn--primary mag" href={routes.dashboard}>
            Open dashboard
            <span className="mp-disc">
              <Icon name="arrow-up-right" />
            </span>
          </CurtainLink>
        ) : siteConfig.leadForms ? (
          <>
            <CurtainLink className="mp-btn mp-btn--ghost mp-btn--plain nav-start" href={routes.startDemo}>
              Start Free Demo
            </CurtainLink>
            <CurtainLink className="mp-btn mp-btn--ghost mp-btn--plain nav-start" href={routes.getStarted}>
              Get Started
            </CurtainLink>
            <CurtainLink className="mp-btn mp-btn--primary mag" href={routes.requestDemo}>
              Request a Demo
              <span className="mp-disc">
                <Icon name="arrow-up-right" />
              </span>
            </CurtainLink>
          </>
        ) : (
          <CurtainLink className="mp-btn mp-btn--primary mag" href={getStartedHref}>
            Get Started
            <span className="mp-disc">
              <Icon name="arrow-up-right" />
            </span>
          </CurtainLink>
        )}
        <button className="menu-btn" type="button" aria-expanded={menuOpen} onClick={onToggleMenu}>
          <i aria-hidden="true" />
          {menuOpen ? "Close" : "Menu"}
        </button>
      </div>
    </header>
  )
}
