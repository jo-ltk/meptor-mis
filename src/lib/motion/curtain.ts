"use client"

import { useCallback, useLayoutEffect, useRef } from "react"
import type { MouseEvent, RefObject } from "react"
import { useRouter } from "next/navigation"
import { gsap } from "gsap"
import { siteConfig } from "@/config/site"
import { prefersReducedMotion } from "./burst"

/*
 * Page transition: leaving for Login, Request a Demo or Get Started closes three module-colour bands
 * from the bottom; the next screen lifts them from the top. A visitor who lands on a screen directly
 * never sees the curtain.
 */

const ARRIVAL_KEY = "meptor:curtain"

const bandsIn = (scope: ParentNode = document) => Array.from(scope.querySelectorAll<HTMLElement>('[data-m="curtain"] i'))

/* The curtain layer stays hidden while idle: iOS Safari tints its toolbars from fixed layers at the top */
export const showCurtain = (bands: HTMLElement[], on: boolean) => bands[0]?.parentElement?.classList.toggle("is-on", on)

/** onClick handler for internal links: plays the curtain, then navigates with the App Router. */
export function useCurtainLink() {
  const router = useRouter()
  const busy = useRef(false)
  return useCallback(
    (e: MouseEvent<HTMLAnchorElement>) => {
      const a = e.currentTarget
      const href = a.getAttribute("href")
      if (!href || !href.startsWith("/") || href.startsWith("//")) return
      if (e.defaultPrevented || e.button !== 0 || e.metaKey || e.ctrlKey || e.shiftKey || e.altKey || a.target === "_blank") return
      if (!siteConfig.pageCurtain || prefersReducedMotion() || busy.current) return
      const bands = bandsIn()
      if (!bands.length) return
      e.preventDefault()
      busy.current = true
      try {
        sessionStorage.setItem(ARRIVAL_KEY, "1")
      } catch {
        /* storage can be unavailable (private mode); the next screen then simply skips the lift */
      }
      router.prefetch(href)
      gsap.killTweensOf(bands)
      gsap.set(bands, { scaleY: 0, transformOrigin: "50% 100%" })
      showCurtain(bands, true)
      gsap.to(bands, {
        scaleY: 1,
        duration: 0.5,
        ease: "power3.inOut",
        stagger: 0.05,
        onComplete: () => {
          router.push(href)
          // If navigation is slow or fails, never leave the screen covered.
          window.setTimeout(() => {
            busy.current = false
            if (bands[0]?.isConnected)
              gsap.to(bands, {
                scaleY: 0,
                transformOrigin: "50% 0%",
                duration: 0.5,
                ease: "power3.inOut",
                stagger: 0.05,
                onComplete: () => showCurtain(bands, false),
              })
          }, 2500)
        },
      })
    },
    [router],
  )
}

/** On a screen reached through the curtain: start covered, then lift the bands from the top. */
export function useCurtainArrival(rootRef: RefObject<HTMLElement | null>, onLifted?: () => void) {
  useLayoutEffect(() => {
    const root = rootRef.current
    if (!root) return
    let arrived = false
    try {
      arrived = sessionStorage.getItem(ARRIVAL_KEY) === "1"
      sessionStorage.removeItem(ARRIVAL_KEY)
    } catch {
      arrived = false
    }
    const bands = bandsIn(root)
    if (!siteConfig.pageCurtain || !arrived || !bands.length || prefersReducedMotion()) {
      onLifted?.()
      return
    }
    gsap.set(bands, { scaleY: 1, transformOrigin: "50% 0%" })
    showCurtain(bands, true)
    const tween = gsap.to(bands, {
      scaleY: 0,
      duration: 1,
      ease: "power3.inOut",
      stagger: 0.08,
      delay: 0.1,
      onStart: () => onLifted?.(),
      onComplete: () => showCurtain(bands, false),
    })
    return () => {
      tween.kill()
      showCurtain(bands, false)
    }
    // run once per mount
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [])
}
