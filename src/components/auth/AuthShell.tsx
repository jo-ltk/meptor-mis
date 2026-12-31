"use client"

import { useLayoutEffect, useRef } from "react"
import type { ReactNode } from "react"
import { gsap } from "gsap"
import { Curtain } from "@/components/site-ui/Layers"
import { Icon } from "@/components/site-ui/Icon"
import { KpiPanel } from "@/components/site-ui/KpiPanel"
import { Wordmark } from "@/components/site-ui/Wordmark"
import { siteConfig } from "@/config/site"
import { prefersReducedMotion } from "@/lib/motion/burst"
import { showCurtain, useCurtainLink } from "@/lib/motion/curtain"
import { cx } from "@/lib/cx"

interface AuthShellProps {
  variant: "login" | "demo"
  /** content of the dark side panel for the demo variant (title + what-to-expect list) */
  side?: ReactNode
  children: ReactNode
}

/** Shared frame of the Login / Request a Demo / Get Started screens: curtain, side panel, form column. */
export function AuthShell({ variant, side, children }: AuthShellProps) {
  const rootRef = useRef<HTMLDivElement>(null)
  const leave = useCurtainLink()
  const home = siteConfig.routes.home
  const login = variant === "login"

  useLayoutEffect(() => {
    const root = rootRef.current
    if (!root || prefersReducedMotion()) return
    const qa = (s: string) => Array.from(root.querySelectorAll<HTMLElement>(s))
    const q = (s: string) => root.querySelector<HTMLElement>(s)
    const offs: Array<() => void> = []
    const ctx = gsap.context(() => {
      const bands = qa('[data-m="curtain"] i')
      const tl = gsap.timeline({ defaults: { ease: "expo.out" } })
      if (siteConfig.pageCurtain) {
        gsap.set(bands, { scaleY: 1, transformOrigin: "50% 0%" })
        showCurtain(bands, true)
        tl.to(bands, { scaleY: 0, duration: 1.1, ease: "power3.inOut", stagger: 0.09, onComplete: () => showCurtain(bands, false) }, 0.15)
      }
      if (login) {
        const sps = qa(".sp")
        tl.from(q(".side-word"), { yPercent: 30, opacity: 0, duration: 1.6 }, 0.5)
          .fromTo(
            sps,
            { z: (_i: number, el: HTMLElement) => +(el.dataset.z || 0) - 500, opacity: 0 },
            { z: (_i: number, el: HTMLElement) => +(el.dataset.z || 0), opacity: 1, duration: 1.6, stagger: 0.1 },
            0.55,
          )
          .from(qa(".side-foot > *"), { y: 24, opacity: 0, duration: 1.1, stagger: 0.08 }, 0.7)
        // The login form's own fields are animated by LoginForm. It sits in <Suspense> and hydrates after this shell, so
        // styling its server HTML from here made React report a hydration mismatch on every field.
        sps.forEach((sp, i) => {
          if (sp.firstElementChild)
            gsap.to(sp.firstElementChild, {
              y: i % 2 ? -10 : 10,
              duration: 3 + i * 0.4,
              ease: "sine.inOut",
              yoyo: true,
              repeat: -1,
              delay: 1.8,
            })
        })
      } else {
        tl.from(qa(".side [data-in]"), { y: 30, opacity: 0, duration: 1.2, stagger: 0.08 }, 0.6).from(
          qa('[data-m="form"] [data-in]'),
          { y: 26, opacity: 0, duration: 1.1, stagger: 0.05 },
          0.65,
        )
      }
    }, root)
    offs.push(() => ctx.revert())

    const world = q('[data-m="sworld"]')
    const side = q(".side")
    if (login && world && side && window.matchMedia("(hover: hover) and (pointer: fine)").matches) {
      const rx = gsap.quickTo(world, "rotationX", { duration: 1, ease: "power3" })
      const ry = gsap.quickTo(world, "rotationY", { duration: 1, ease: "power3" })
      const mv = (e: PointerEvent) => {
        const r = side.getBoundingClientRect()
        ry(((e.clientX - r.left) / r.width - 0.5) * 14)
        rx(((e.clientY - r.top) / r.height - 0.5) * -10)
      }
      const lv = () => {
        rx(0)
        ry(0)
      }
      side.addEventListener("pointermove", mv)
      side.addEventListener("pointerleave", lv)
      offs.push(() => {
        side.removeEventListener("pointermove", mv)
        side.removeEventListener("pointerleave", lv)
      })
    }
    return () => offs.forEach((f) => f())
  }, [login])

  return (
    <div className="app-shell" data-mroot={variant} ref={rootRef}>
      <Curtain />
      <aside className={cx("side", !login && "forest", "grain grain--light")} aria-label={login ? "About Meptor MIS" : "What happens next"}>
        <div className="side-top">
          <Wordmark href={home} onClick={leave} style={{ color: login ? "var(--on-cobalt)" : "var(--on-forest)" }} />
          <a
            className="back"
            href={home}
            onClick={leave}
            style={login ? undefined : { boxShadow: "inset 0 0 0 1px color-mix(in srgb, var(--on-forest) 35%, transparent)" }}
          >
            <Icon name="chevron-left" size={16} />
            Back to site
          </a>
        </div>
        {login ? (
          <>
            <div className="side-scene" data-m="scene">
              <div className="side-word" aria-hidden="true">
                Meptor
              </div>
              <div className="side-world" data-m="sworld">
                <div className="sp sp1" data-z="-160">
                  <KpiPanel night label="Open services" period="Today" value="7" delta="Sample · 2 due this week" />
                </div>
                <div className="sp sp2" data-z="120">
                  <KpiPanel night label="Placements" period="Dec" value="26" delta="Sample · +4 vs Nov" />
                </div>
                <div className="sp sp3" data-z="-40">
                  <KpiPanel night label="Collected (sample)" period="Q3" value="₹38.2L" bars />
                </div>
              </div>
            </div>
            <div className="side-foot">
              <h2>
                One platform. <span className="lt">Complete business control.</span>
              </h2>
              <p>Your company&apos;s private Meptor workspace, hosted for your team. Figures shown are samples.</p>
            </div>
          </>
        ) : (
          side
        )}
      </aside>
      <main className="main-col">{children}</main>
    </div>
  )
}
