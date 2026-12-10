"use client";

import { useEffect, useRef, useState } from "react";
import type { ReactNode } from "react";
import { BurstLayer, Curtain } from "@/components/site-ui/Layers";
import { initLandingMotion } from "@/lib/motion/landing-motion";
import type { LandingMotion, Tone } from "@/lib/motion/landing-motion";
import { useCurtainArrival } from "@/lib/motion/curtain";
import { MobileMenu } from "./MobileMenu";
import { Nav } from "./Nav";

/**
 * Client shell for the landing page. The sections are server-rendered and passed in as children; this component
 * owns the header colour, the phone menu and the GSAP/Lenis choreography that animates the sections.
 */
export function LandingPage({ children }: { children: ReactNode }) {
  const rootRef = useRef<HTMLDivElement>(null);
  const motionRef = useRef<LandingMotion | null>(null);
  const [tone, setTone] = useState<Tone>("light");
  const [menuOpen, setMenuOpen] = useState(false);

  useCurtainArrival(rootRef);

  useEffect(() => {
    const root = rootRef.current;
    if (!root) return;
    const motion = initLandingMotion(root, { onTone: setTone });
    motionRef.current = motion;
    return () => {
      motion.destroy();
      motionRef.current = null;
    };
  }, []);

  useEffect(() => {
    motionRef.current?.setScrollLocked(menuOpen);
    document.body.style.overflow = menuOpen ? "hidden" : "";
    return () => {
      document.body.style.overflow = "";
    };
  }, [menuOpen]);

  useEffect(() => {
    if (!menuOpen) return;
    const onKey = (e: KeyboardEvent) => e.key === "Escape" && setMenuOpen(false);
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [menuOpen]);

  return (
    <div className="mp-page" data-mroot="main" ref={rootRef}>
      <Curtain />
      <BurstLayer />
      <Nav dark={tone === "dark"} menuOpen={menuOpen} onToggleMenu={() => setMenuOpen((o) => !o)} />
      {children}
      {menuOpen && <MobileMenu onClose={() => setMenuOpen(false)} />}
    </div>
  );
}
