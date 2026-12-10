import { gsap } from "gsap";

export type Burst = (x: number, y: number, big?: boolean) => void;

/**
 * Click and tap burst: a spray of pearl dots in the module colours that falls away like rain.
 * `layer` is the fixed `.fx` element rendered by <BurstLayer />; it holds a small pool of `.fx-b` groups.
 */
export function createBurst(layer: HTMLElement | null): Burst {
  const groups = layer ? Array.from(layer.querySelectorAll<HTMLElement>(".fx-b")) : [];
  let next = 0;
  return (x, y, big = false) => {
    const group = groups[next++ % (groups.length || 1)];
    if (!group) return;
    const dots = Array.from(group.querySelectorAll<HTMLElement>(".fx-p"));
    gsap.killTweensOf(dots);
    gsap.set(group, { x, y });
    const k = big ? 1.9 : 1;
    dots.forEach((dot, i) => {
      const angle = (i / dots.length) * Math.PI * 2 + Math.random() * 0.5;
      const dist = (26 + Math.random() * 40) * k;
      gsap
        .timeline()
        .fromTo(
          dot,
          { x: 0, y: 0, scale: 0.4, opacity: 1 },
          { x: Math.cos(angle) * dist, y: Math.sin(angle) * dist - 12 * k, scale: 1, duration: 0.45, ease: "expo.out" },
        )
        .to(dot, { y: "+=" + Math.round((34 + Math.random() * 40) * k), scale: 0.6, opacity: 0, duration: 0.7, ease: "power2.in" }, 0.26);
    });
  };
}

/**
 * Fires the burst on mouse press (instantly) and on taps (on click, so a scroll gesture never triggers it).
 * Returns a cleanup function.
 */
export function bindBurst(root: HTMLElement, burst: Burst): () => void {
  let lastType = "mouse";
  const onDown = (e: PointerEvent) => {
    lastType = e.pointerType || "mouse";
    if (lastType === "mouse" && e.button === 0) burst(e.clientX, e.clientY);
  };
  const onClick = (e: MouseEvent) => {
    if (lastType !== "mouse" && (e.clientX || e.clientY)) burst(e.clientX, e.clientY);
  };
  root.addEventListener("pointerdown", onDown);
  root.addEventListener("click", onClick);
  return () => {
    root.removeEventListener("pointerdown", onDown);
    root.removeEventListener("click", onClick);
  };
}

export const prefersReducedMotion = () =>
  typeof window !== "undefined" && window.matchMedia("(prefers-reduced-motion: reduce)").matches;
