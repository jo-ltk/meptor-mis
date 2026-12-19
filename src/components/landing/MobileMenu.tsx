"use client"

import { CurtainLink } from "@/components/site-ui/CurtainLink"
import { Icon } from "@/components/site-ui/Icon"
import { getStartedHref, siteConfig } from "@/config/site"
import { useSignedInState } from "@/lib/use-signed-in"
import { sectionNav } from "./Nav"

const routes = siteConfig.routes

/** The full-screen phone menu. */
export function MobileMenu({ onClose }: { onClose: () => void }) {
  const session = useSignedInState()
  const signedIn = session === "in"
  const signedOut = session === "out"
  return (
    <div className="menu on-dark" role="dialog" aria-label="Menu">
      <nav className="menu-links" aria-label="Sections">
        {sectionNav.map((s, i) => (
          <a href={`#${s.id}`} onClick={onClose} key={s.id}>
            <span>{String(i + 1).padStart(2, "0")}</span> {s.label}
          </a>
        ))}
      </nav>
      <div className="menu-actions">
        {session === "pending" ? (
          <span className="mp-btn mp-btn--primary" aria-hidden="true" style={{ visibility: "hidden" }} />
        ) : signedIn ? (
          <CurtainLink className="mp-btn mp-btn--signal" href={routes.dashboard} onNavigate={onClose}>
            Open dashboard
            <span className="mp-disc">
              <Icon name="arrow-up-right" />
            </span>
          </CurtainLink>
        ) : siteConfig.leadForms ? (
          <>
            <CurtainLink className="mp-btn mp-btn--signal" href={routes.requestDemo} onNavigate={onClose}>
              Request a Demo
              <span className="mp-disc">
                <Icon name="arrow-up-right" />
              </span>
            </CurtainLink>
            <CurtainLink className="mp-btn mp-btn--light mp-btn--plain" href={routes.startDemo} onNavigate={onClose}>
              Start Free Demo
            </CurtainLink>
            <CurtainLink className="mp-btn mp-btn--light mp-btn--plain" href={routes.getStarted} onNavigate={onClose}>
              Get Started
            </CurtainLink>
          </>
        ) : (
          <CurtainLink className="mp-btn mp-btn--signal" href={getStartedHref} onNavigate={onClose}>
            Get Started
            <span className="mp-disc">
              <Icon name="arrow-up-right" />
            </span>
          </CurtainLink>
        )}
        {signedOut && (
          <CurtainLink className="mp-btn mp-btn--ghost mp-btn--plain" href={routes.login} onNavigate={onClose}>
            Login
          </CurtainLink>
        )}
      </div>
      <p className="menu-note">Business management, hosted for your company. One-time licence.</p>
    </div>
  )
}
