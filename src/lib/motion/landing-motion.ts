import { gsap } from "gsap";
import { ScrollTrigger } from "gsap/ScrollTrigger";
import Lenis from "lenis";
import { bindBurst, createBurst, prefersReducedMotion } from "./burst";

/*
 * Landing page choreography (GSAP 3 + ScrollTrigger, Lenis on desktop with a fine pointer).
 * Everything is built inside gsap.matchMedia(), so desktop (>= 1024px), phone/tablet and reduced-motion
 * contexts each set themselves up and clean themselves up on resize. Markup hooks are `data-m` attributes
 * and plain class names rendered by the components in src/components/landing.
 */

export type Tone = "light" | "dark";
export type SectionKey = "platform" | "modules" | "analytics" | "ownership" | "pricing";

export interface LandingMotionOptions {
  /** Header colour: dark scenes switch the floating header to its dark tone. */
  onTone?: (tone: Tone) => void;
}

export interface LandingMotion {
  /** Pause smooth scrolling while the phone menu is open. */
  setScrollLocked(locked: boolean): void;
  destroy(): void;
}

type El = HTMLElement;
type FnVal = (i: number, el: El) => number;
type Self = ScrollTrigger;

const GROUPS: Record<SectionKey, string[]> = {
  platform: ["platform", "problems"],
  modules: ["modules", "recruitment", "hr", "bizdev"],
  analytics: ["analytics"],
  ownership: ["ownership"],
  pricing: ["pricing", "cta"],
};

export function initLandingMotion(root: HTMLElement, options: LandingMotionOptions = {}): LandingMotion {
  let lenis: Lenis | null = null;
  const noop: LandingMotion = { setScrollLocked: () => {}, destroy: () => {} };
  if (prefersReducedMotion()) {
    document.documentElement.classList.remove("live");
    return noop;
  }

  gsap.registerPlugin(ScrollTrigger);
  document.documentElement.classList.add("live");
  ScrollTrigger.config({ ignoreMobileResize: true });

  const q = <T extends Element = El>(s: string, r: ParentNode = root) => r.querySelector<T>(s);
  const qa = <T extends Element = El>(s: string, r: ParentNode = root) => Array.from(r.querySelectorAll<T>(s));
  const VW = () => window.innerWidth;
  const VH = () => window.innerHeight;
  const setText = (el: Element | null, t: string) => {
    if (!el) return;
    const n = el.firstChild;
    if (n && n.nodeType === 3 && el.childNodes.length === 1) n.nodeValue = t;
    else el.textContent = t;
  };
  const inr = (n: number) => Math.round(n).toLocaleString("en-IN");
  const rel = (el: El, anc: El) => {
    let x = 0;
    let y = 0;
    let e: El | null = el;
    while (e && e !== anc) {
      x += e.offsetLeft;
      y += e.offsetTop;
      e = e.offsetParent as El | null;
    }
    return { x, y };
  };
  const scene = (name: string, fn: () => void) => {
    try {
      fn();
    } catch (err) {
      console.warn("[meptor] " + name, err);
    }
  };

  /* Header: tone and the section pill */
  const nav = q('[data-m="nav"]');
  const pill = q('[data-m="secpill"]');
  const links = nav ? qa<HTMLAnchorElement>("[data-sec]", nav) : [];
  let tone: Tone = "light";
  const setTone = (t: Tone) => {
    if (t === tone) return;
    tone = t;
    options.onTone?.(t);
  };
  const setPill = (key: string) => {
    const a = links.find((l) => l.dataset.sec === key);
    if (!a || !pill) return;
    pill.style.left = a.offsetLeft + "px";
    pill.style.width = a.offsetWidth + "px";
    pill.style.opacity = "1";
    links.forEach((l) => l.setAttribute("aria-current", l === a ? "true" : "false"));
  };

  /* Click and tap burst (all devices) */
  const burst = createBurst(q('[data-m="fx"]'));
  const unbindBurst = bindBurst(root, burst);
  const burstAt = (el: Element | null, big = false) => {
    if (!el) return;
    const r = el.getBoundingClientRect();
    if (r.bottom < 0 || r.top > VH()) return;
    burst(r.left + r.width / 2, r.top + r.height / 2, big);
  };

  const mm = gsap.matchMedia();

  mm.add(
    { desk: "(min-width: 1024px)", mob: "(max-width: 1023.98px)", fine: "(hover: hover) and (pointer: fine)" },
    (ctx) => {
      const desk = !!ctx.conditions?.desk;
      const fine = !!ctx.conditions?.fine;
      const offs: Array<() => void> = [];
      const on = <K extends keyof HTMLElementEventMap>(el: El | Window | null, ev: K, fn: (e: HTMLElementEventMap[K]) => void) => {
        if (!el) return;
        el.addEventListener(ev, fn as EventListener);
        offs.push(() => el.removeEventListener(ev, fn as EventListener));
      };

      const smooth = desk && fine;
      const SCRUB = smooth ? 0.35 : 0.5;
      if (smooth) {
        lenis = new Lenis({ lerp: 0.13, wheelMultiplier: 1.15, smoothWheel: true, anchors: { offset: -88 } });
        lenis.on("scroll", ScrollTrigger.update);
        const raf = (t: number) => lenis?.raf(t * 1000);
        gsap.ticker.add(raf);
        gsap.ticker.lagSmoothing(0);
        offs.push(() => {
          gsap.ticker.remove(raf);
          lenis?.destroy();
          lenis = null;
        });
      }

      /* Shared helpers */
      const reveal = (scope: El | null) => {
        if (!scope) return;
        qa("[data-lines]", scope).forEach((h) =>
          gsap.from(qa(".line-mask > span", h), { yPercent: 112, duration: 0.85, ease: "expo.out", stagger: 0.07, scrollTrigger: { trigger: h, start: "top 90%" } }),
        );
        qa("[data-rise]", scope).forEach((el) =>
          gsap.from(el, { y: 24, opacity: 0, duration: 0.8, ease: "expo.out", scrollTrigger: { trigger: el, start: "top 92%" } }),
        );
      };
      /* Rain: small items drop in from above with a short bounce, in a quick random order */
      const rain = (els: El[], trig?: Element | null, o: gsap.TweenVars = {}) => {
        if (!els.length) return;
        gsap.from(els, {
          y: -44,
          opacity: 0,
          rotation: (i: number) => ((i * 47) % 11) - 5,
          duration: 0.55,
          ease: "back.out(2)",
          stagger: { each: 0.035, from: "random" },
          scrollTrigger: { trigger: trig || els[0], start: "top 88%" },
          ...o,
        });
      };
      const openCard = (sec: El | null) => {
        if (!sec) return;
        gsap.fromTo(
          sec,
          { clipPath: desk ? "inset(0% 4% 0% 4% round 40px)" : "inset(0% 3% 0% 3% round 24px)" },
          {
            clipPath: "inset(0% 0% 0% 0% round 0px)",
            ease: "none",
            scrollTrigger: { trigger: sec, start: "top bottom", end: "top 25%", scrub: true, onLeave: () => { sec.style.clipPath = "none"; } },
          },
        );
      };
      /* Section labels decode from random characters as they arrive */
      const GLYPHS = "ABCDEFGHIJKLMNOPQRSTUVWXYZ0123456789";
      const scramble = (el: El) => {
        const txt = el.dataset.text || (el.dataset.text = el.textContent || "");
        const o = { p: 0 };
        gsap.to(o, {
          p: 1,
          duration: 0.65,
          ease: "none",
          onUpdate: () => {
            const n = Math.floor(o.p * txt.length);
            let s = txt.slice(0, n);
            for (let i = n; i < txt.length; i += 1) s += /[\s()·]/.test(txt[i]) ? txt[i] : GLYPHS[(Math.random() * GLYPHS.length) | 0];
            setText(el, s);
          },
          onComplete: () => setText(el, txt),
        });
      };

      /* Scene 1 · Hero */
      scene("hero", () => {
        const heroStage = q('[data-m="hero"]')!;
        const h3d = q('[data-m="h3d"]')!;
        const tilt = q('[data-m="tilt"]');
        const chars = qa(".ch", h3d);
        const cws = qa(".cw", h3d);
        const hsub = q('[data-m="hsub"]');
        const ins = qa("[data-in]", heroStage);
        const photo = q('[data-m="photo"]');
        const frame = q('[data-m="frame"]')!;
        const pic = q('[data-m="pic"]')!;
        const hks = qa(".hk", heroStage);
        const blob = q('[data-m="blob"]');
        const blobM = q('[data-m="blobm"]');
        const hlabel = q(".hero-top .label", heroStage);
        let ready = false;

        const intro = gsap.timeline({ defaults: { ease: "expo.out" }, delay: 0.1, onComplete: () => { ready = true; } });
        intro
          .from(chars, { rotationX: -88, yPercent: 35, z: -240, scale: 0.001, transformOrigin: "50% 100%", duration: 1.2, stagger: 0.035 }, 0)
          .from(hsub, { yPercent: 115, duration: 0.95 }, 0.35)
          .from(ins, { y: 22, opacity: 0, duration: 0.8, stagger: 0.045 }, 0.4)
          /* Phones pin the photo panel, so the intro moves the frame inside it (a pin keeps the inline transform it starts with) */
          .from(desk ? photo : frame, { y: desk ? 140 : 60, opacity: 0, duration: 1.3 }, 0.25)
          .from(hks.map((h) => h.firstElementChild), { scale: 0.6, opacity: 0, duration: 1, stagger: 0.1 }, 0.65)
          .add(() => { if (hlabel) scramble(hlabel); }, 0.45);
        hks.forEach((hk, i) => {
          if (hk.firstElementChild) gsap.to(hk.firstElementChild, { y: i % 2 ? -9 : 9, duration: 2.6 + i * 0.4, ease: "sine.inOut", yoyo: true, repeat: -1, delay: 1.6 });
        });

        /* Tap or click a letter: it spins on its own axis */
        const spin = (cw: El | null) => {
          if (!cw || cw.dataset.spin === "1" || !ready) return;
          cw.dataset.spin = "1";
          const ch = q(".ch", cw);
          gsap
            .timeline({ onComplete: () => { gsap.set(cw, { rotationY: 0 }); cw.dataset.spin = ""; } })
            .to(cw, { rotationY: "+=360", duration: 0.95, ease: "power3.inOut" }, 0)
            .fromTo(ch, { scale: 1 }, { scale: 1.16, duration: 0.3, ease: "power2.out", yoyo: true, repeat: 1 }, 0.1);
        };
        on(h3d, "click", (e) => spin((e.target as El).closest<El>(".cw")));

        if (!desk) {
          /* Phones: letters peel away into depth as the hero scrolls off */
          gsap.to(cws, {
            y: (i: number) => -36 - (i % 3) * 22,
            z: (i: number) => 140 + (i % 4) * 50,
            rotationX: (i: number) => (i % 2 ? 55 : -45),
            rotationY: (i: number) => ((i % 3) - 1) * 30,
            opacity: 0,
            ease: "none",
            stagger: { each: 0.03, from: "center" },
            scrollTrigger: { trigger: h3d, start: "top 22%", end: "bottom -15%", scrub: 0.4 },
          });
          /* Touch screens have no pointer to tilt with, so the word sways on its own to show its depth */
          if (!fine && tilt) gsap.fromTo(tilt, { rotationY: -10, rotationX: 5 }, { rotationY: 10, rotationX: -4, duration: 3.2, ease: "sine.inOut", yoyo: true, repeat: -1, delay: 1.2 });
          if (!photo || !blobM) return;

          /* Phones and tablets get the desktop hand-over on the photo panel: it pins as a full screen, the photo grows
             to fill it, the cards fly off and the circle closes over it, straight into the problem scene (the panel
             and the seam are sized by .hero-seam in foundation.css, so the class goes on before anything is measured) */
          root.classList.add("hero-seam");
          offs.push(() => {
            root.classList.remove("hero-seam");
            photo.style.visibility = "";
          });
          const mGeo = () => {
            const r = rel(frame, photo);
            return { pw: photo.clientWidth, ph: photo.clientHeight, fx: r.x, fy: r.y, fw: frame.offsetWidth, fh: frame.offsetHeight };
          };
          gsap.set(pic, { top: 0, left: 0, right: "auto", bottom: "auto", width: mGeo().fw, height: mGeo().fh });
          gsap
            .timeline({
              scrollTrigger: {
                /* pinSpacing must be explicit: the stage is a flex column, where ScrollTrigger turns it off by default */
                trigger: photo, start: "top top", end: "+=130%", pin: true, pinSpacing: true, scrub: SCRUB, invalidateOnRefresh: true,
                onUpdate: (s: Self) => setTone(s.progress > 0.84 ? "dark" : "light"),
                onLeave: () => { photo.style.visibility = "hidden"; },
                onEnterBack: () => { photo.style.visibility = ""; },
              },
            })
            .fromTo(
              pic,
              { top: 0, left: 0, width: () => mGeo().fw, height: () => mGeo().fh, borderRadius: 32 },
              { top: () => -mGeo().fy, left: () => -mGeo().fx, width: () => mGeo().pw, height: () => mGeo().ph, borderRadius: 0, duration: 0.5, ease: "power2.inOut" },
              0.04,
            )
            .to(hks, { x: (i: number) => [-180, 180][i % 2], y: (i: number) => [160, -180][i % 2], rotation: (i: number) => [-12, 12][i % 2], duration: 0.45, ease: "power2.in" }, 0.06)
            /* The cards fade early and fast, so no white sliver is left at the screen edges while the photo grows */
            .to(hks, { opacity: 0, duration: 0.14, ease: "power1.out" }, 0.06)
            .to(blobM, { scale: 1.08, rotation: 36, duration: 0.34, ease: "power2.in" }, 0.66);
          return;
        }

        /* The circle hands straight over to the problem scene: the next section is pulled up under the last screen
           of the pinned hero (see .hero-seam in foundation.css) and the hero hides the moment its pin ends */
        root.classList.add("hero-seam");
        offs.push(() => {
          root.classList.remove("hero-seam");
          heroStage.style.visibility = "";
        });

        /* The photo starts fitted to the rounded frame (whole picture visible), then its box grows to fill the stage */
        const geo = () => {
          const r = rel(frame, heroStage);
          return { sw: heroStage.clientWidth, sh: heroStage.clientHeight, fx: r.x, fy: r.y, fw: frame.offsetWidth, fh: frame.offsetHeight };
        };
        const inFrame = () => {
          const f = geo();
          return { top: 0, left: 0, right: "auto", bottom: "auto", width: f.fw, height: f.fh, borderRadius: 32 };
        };
        const fullStage = () => {
          const f = geo();
          return { top: -f.fy, left: -f.fx, width: f.sw, height: f.sh, borderRadius: 0 };
        };
        gsap.set(pic, inFrame());
        const cxs = cws.map((c) => {
          const r = c.getBoundingClientRect();
          return (r.left + r.width / 2) / VW() - 0.5;
        });
        const tl = gsap.timeline({
          scrollTrigger: {
            trigger: heroStage, start: "top top", end: "+=150%", pin: true, scrub: SCRUB, invalidateOnRefresh: true,
            onUpdate: (s: Self) => setTone(s.progress > 0.84 ? "dark" : "light"),
            onLeave: () => { heroStage.style.visibility = "hidden"; },
            onEnterBack: () => { heroStage.style.visibility = ""; },
          },
        });
        tl.to(cws, {
          z: (i: number) => 480 + ((i * 47) % 260),
          x: (i: number) => cxs[i] * VW() * 1.2,
          y: (i: number) => (((i * 53) % 9) - 4) * 28,
          rotationY: (i: number) => cxs[i] * -60,
          rotationX: (i: number) => (((i * 29) % 7) - 3) * 9,
          duration: 0.5,
          ease: "power2.in",
          stagger: { each: 0.01, from: "center" },
        }, 0)
          .set(h3d, { visibility: "hidden" }, 0.56)
          .to(qa(".hero-top, .h-sub, .hero-foot", heroStage), { y: -70, opacity: 0, duration: 0.22, ease: "power1.in" }, 0)
          .fromTo(
            pic,
            { top: 0, left: 0, width: () => geo().fw, height: () => geo().fh, borderRadius: 32 },
            { top: () => fullStage().top, left: () => fullStage().left, width: () => fullStage().width, height: () => fullStage().height, borderRadius: 0, duration: 0.5, ease: "power2.inOut" },
            0.06,
          )
          .to(hks, {
            x: (i: number) => [-320, 360][i % 2],
            y: (i: number) => [220, -240][i % 2],
            z: ((i: number, el: El) => +(el.dataset.depth || 300)) as FnVal,
            transformPerspective: 900,
            opacity: 0,
            duration: 0.5,
            ease: "power2.in",
          }, 0.08)
          .to(blob, { scale: 1.08, rotation: 36, duration: 0.34, ease: "power2.in" }, 0.66);

        if (fine && tilt) {
          const rx = gsap.quickTo(tilt, "rotationX", { duration: 0.9, ease: "power3" });
          const ry = gsap.quickTo(tilt, "rotationY", { duration: 0.9, ease: "power3" });
          /* Each letter leans toward the pointer and lifts off the page, strongest closest to it */
          const lean = chars.map((ch) => ({
            rx: gsap.quickTo(ch, "rotationX", { duration: 0.55, ease: "power3" }),
            ry: gsap.quickTo(ch, "rotationY", { duration: 0.55, ease: "power3" }),
            z: gsap.quickTo(ch, "z", { duration: 0.55, ease: "power3" }),
          }));
          on(heroStage, "pointermove", (e) => {
            const r = heroStage.getBoundingClientRect();
            ry(((e.clientX - r.left) / r.width - 0.5) * 12);
            rx(((e.clientY - r.top) / r.height - 0.5) * -8);
            if (!ready) return;
            chars.forEach((ch, i) => {
              const b = ch.getBoundingClientRect();
              const dx = e.clientX - (b.left + b.width / 2);
              const dy = e.clientY - (b.top + b.height / 2);
              const d = Math.hypot(dx, dy) || 1;
              const f = Math.max(0, 1 - d / 340);
              lean[i].ry((dx / d) * 30 * f);
              lean[i].rx((-dy / d) * 24 * f);
              lean[i].z(110 * f * f);
            });
          });
          on(heroStage, "pointerleave", () => {
            rx(0);
            ry(0);
            lean.forEach((l) => { l.rx(0); l.ry(0); l.z(0); });
          });
        }
      });

      /* Scene 2 · Problems: chaos, then order */
      scene("problems", () => {
        const prStage = q('[data-m="prstage"]')!;
        const wraps = qa(".chip-w", prStage);
        const movers = wraps.map((w) => q(".chip-m", w)!);
        const chips = wraps.map((w) => q(".chip", w)!);
        const icons = chips.map((c) => q("svg", c));
        const badges = qa(".chip-n", prStage);
        const cloud = q(".pr-cloud", prStage)!;
        const web = q('[data-m="prweb"]', prStage);
        const paths = web ? qa<SVGPathElement>("path", web) : [];
        const hud = q('[data-m="prhud"]', prStage);
        const cnt = q('[data-m="prcount"]', prStage);
        const l1 = q(".l1", prStage)!;
        const l2 = q(".l2", prStage)!;
        const l3 = q(".l3", prStage)!;
        const pws = qa(".pw", l2);
        const mid = (el: El) => {
          const p = rel(el, prStage);
          return { x: p.x + el.offsetWidth / 2, y: p.y + el.offsetHeight / 2 };
        };
        const fromCloud = (el: El, w: El) => {
          const c = mid(el);
          const o = rel(cloud, prStage);
          return { x: c.x - o.x - (w.offsetLeft + w.offsetWidth / 2), y: c.y - o.y - (w.offsetTop + w.offsetHeight / 2) };
        };
        let shown = -1;
        const setCount = (n: number) => {
          if (n === shown) return;
          shown = n;
          setText(cnt, String(n));
          hud?.classList.toggle("is-one", n === 1);
        };
        if (desk) gsap.set(wraps, { z: ((i: number, el: El) => +(el.dataset.z || 0)) as FnVal });

        /* Desktop: this scene sits right under the hero's circle, so it starts the moment the hero lets go */
        const seam = root.classList.contains("hero-seam");
        let active = false;
        let convP = 0;
        let ringing = false;
        const tally = { n: 0 };

        /* 1 · Arrival: the headline slams in, the tools burst out of it, the counter races up, "processes" lands
           out of line, every tool lights a notification and a tangled web draws between them */
        const boom = gsap.timeline({ paused: true, onComplete: () => ringState() });
        boom
          .fromTo(l1, { yPercent: 70, scale: 1.25, opacity: 0 }, { yPercent: 0, scale: 1, opacity: 1, duration: 0.42, ease: "expo.out" }, 0)
          .fromTo(l1, { x: -16 }, { x: 0, duration: 0.7, ease: "elastic.out(1.1, 0.22)" }, 0.16)
          .fromTo(chips, {
            x: (i: number) => fromCloud(l1, wraps[i]).x,
            y: (i: number) => fromCloud(l1, wraps[i]).y,
            scale: 0.15,
            opacity: 0,
            rotation: (i: number) => (i % 2 ? 1 : -1) * (50 + ((i * 23) % 70)),
          }, {
            x: 0,
            y: 0,
            scale: 1,
            opacity: 1,
            rotation: ((i: number, el: El) => +(el.dataset.r || 0)) as FnVal,
            duration: 0.8,
            ease: "expo.out",
            stagger: { each: 0.02, from: "random" },
          }, 0.1)
          .fromTo(hud, { opacity: 0, y: 12 }, { opacity: 1, y: 0, duration: 0.4, ease: "expo.out" }, 0.1)
          .fromTo(tally, { n: 0 }, { n: wraps.length, duration: 0.75, ease: "power2.out", onUpdate: () => setCount(Math.round(tally.n)) }, 0.1)
          .fromTo(l2, { yPercent: -120, opacity: 0 }, { yPercent: 0, opacity: 1, duration: 0.5, ease: "back.out(1.8)" }, 0.26)
          .fromTo(pws, { rotation: 0, yPercent: 0 }, { rotation: (i: number) => [-6, 5, -3][i % 3], yPercent: (i: number) => [-16, 20, -8][i % 3], duration: 0.5, ease: "back.out(3)", stagger: 0.05 }, 0.6)
          .fromTo(badges, { scale: 0 }, { scale: 1, duration: 0.4, ease: "back.out(3)", stagger: { each: 0.035, from: "random" } }, 0.55)
          .fromTo(paths, { strokeDashoffset: 1 }, { strokeDashoffset: 0, duration: 0.7, ease: "power2.out", stagger: 0.03 }, 0.45);
        ScrollTrigger.create({
          trigger: seam ? prStage : l1,
          start: seam ? "top top" : desk ? "top 92%" : "top 88%",
          onEnter: () => { boom.invalidate(); boom.timeScale(1).play(0); },
          onEnterBack: () => { if (boom.progress() < 1 || boom.reversed()) boom.timeScale(1).play(); },
          onLeaveBack: () => { boom.timeScale(2).reverse(); ringState(); },
        });

        /* Ringing: each tool's icon shakes now and then, like a phone that will not stop */
        const rings = icons.map((ic, i) =>
          gsap
            .timeline({ repeat: -1, repeatDelay: 1.3 + (i % 4) * 0.45, delay: (i * 0.37) % 1.8, paused: true })
            .to(ic, { rotation: 16, duration: 0.05, ease: "none" })
            .to(ic, { rotation: -16, duration: 0.1, ease: "none", repeat: 4, yoyo: true })
            .to(ic, { rotation: 0, duration: 0.05, ease: "none" }),
        );
        const ringState = () => {
          const want = active && convP < 0.03 && boom.progress() === 1 && !boom.reversed();
          if (want === ringing) return;
          ringing = want;
          rings.forEach((t) => (want ? t.play() : t.pause(0)));
        };

        /* The web: twelve curved threads between tools, redrawn every frame from where the tools really are;
           they straighten as the tools converge and vanish into the pill */
        const pairs = [[0, 5], [1, 7], [2, 9], [3, 6], [4, 1], [5, 8], [6, 2], [7, 4], [8, 3], [9, 0], [2, 7], [6, 9]];
        const bends = pairs.map((_, i) => (i % 2 ? 1 : -1) * (60 + ((i * 37) % 90)));
        const drawWeb = () => {
          if (!paths.length) return;
          const sr = prStage.getBoundingClientRect();
          const c = chips.map((ch) => {
            const r = ch.getBoundingClientRect();
            return [r.left + r.width / 2 - sr.left, r.top + r.height / 2 - sr.top];
          });
          const tangle = Math.max(0, 1 - convP / 0.5);
          paths.forEach((p, i) => {
            const a = c[pairs[i][0]];
            const b = c[pairs[i][1]];
            if (!a || !b) return;
            const dx = b[0] - a[0];
            const dy = b[1] - a[1];
            const len = Math.hypot(dx, dy) || 1;
            const k = bends[i] * tangle;
            const mx = (a[0] + b[0]) / 2 - (dy / len) * k;
            const my = (a[1] + b[1]) / 2 + (dx / len) * k;
            p.setAttribute("d", `M${a[0].toFixed(1)} ${a[1].toFixed(1)}Q${mx.toFixed(1)} ${my.toFixed(1)} ${b[0].toFixed(1)} ${b[1].toFixed(1)}`);
          });
        };

        /* Desktop: the tools dodge the pointer while they are still in chaos */
        let pxy: [number, number] | null = null;
        const dodge = desk && fine
          ? movers.map((m) => ({ x: gsap.quickTo(m, "x", { duration: 0.5, ease: "power3" }), y: gsap.quickTo(m, "y", { duration: 0.5, ease: "power3" }), ox: 0, oy: 0 }))
          : [];
        if (dodge.length) {
          on(prStage, "pointermove", (e) => { pxy = [e.clientX, e.clientY]; });
          on(prStage, "pointerleave", () => { pxy = null; });
        }
        const dodgeTick = () => {
          const calm = !pxy || convP > 0.01 || boom.progress() < 1 || boom.reversed();
          dodge.forEach((d, i) => {
            let tx = 0;
            let ty = 0;
            if (!calm && pxy) {
              const r = chips[i].getBoundingClientRect();
              const dx = r.left + r.width / 2 - d.ox - pxy[0];
              const dy = r.top + r.height / 2 - d.oy - pxy[1];
              const dist = Math.hypot(dx, dy) || 1;
              if (dist < 230) {
                const f = (230 - dist) / 230;
                tx = (dx / dist) * 80 * f;
                ty = (dy / dist) * 80 * f;
              }
            }
            if (Math.abs(tx - d.ox) > 0.5 || Math.abs(ty - d.oy) > 0.5) {
              d.ox = tx;
              d.oy = ty;
              d.x(tx);
              d.y(ty);
            }
          });
        };
        /* Touch and click: a tool jumps when you poke it */
        movers.forEach((m) => on(m, "click", () => gsap.fromTo(m, { scale: 1 }, { scale: 1.18, duration: 0.14, yoyo: true, repeat: 1, ease: "power2.out" })));

        const tick = () => {
          drawWeb();
          if (dodge.length) dodgeTick();
        };
        ScrollTrigger.create({
          trigger: prStage,
          start: "top bottom",
          end: "bottom top",
          onToggle: (s: Self) => {
            active = s.isActive;
            if (active) gsap.ticker.add(tick);
            else gsap.ticker.remove(tick);
            ringState();
          },
        });
        offs.push(() => {
          gsap.ticker.remove(tick);
          rings.forEach((t) => t.kill());
        });

        /* 2 · Order: pinned, the badges clear, "processes" snaps into line, the web straightens and every tool is
           pulled into one point that becomes "One better way."; the counter falls from 10 to 1 */
        let lastP = 0;
        const onConv = (s: Self) => {
          convP = s.progress;
          setCount(Math.max(1, Math.round(wraps.length - (wraps.length - 1) * Math.min(1, Math.max(0, (convP - 0.05) / 0.58)))));
          if (convP >= 0.74 && lastP < 0.74 && s.direction > 0) burstAt(q(".mp-hl", l3), true);
          lastP = convP;
          ringState();
        };
        const fits = desk || seam || prStage.offsetHeight <= VH() - 8;
        /* With the seam the arrival plays inside the pin, so the first stretch of scroll is left for it */
        const lead = seam ? 0.2 : 0;
        const conv = gsap.timeline({
          scrollTrigger: fits
            ? { trigger: prStage, start: "top top", end: seam ? "+=145%" : desk ? "+=120%" : "+=90%", pin: true, scrub: SCRUB, invalidateOnRefresh: true, onUpdate: onConv }
            : { trigger: cloud, start: "top 62%", end: "bottom 18%", scrub: 0.5, invalidateOnRefresh: true, onUpdate: onConv },
        });
        if (lead) conv.to({}, { duration: lead }, 0);
        conv
          .to(badges, { scale: 0, duration: 0.08, stagger: 0.006, ease: "power2.in" }, lead)
          .to(pws, { rotation: 0, yPercent: 0, duration: 0.2, ease: "back.out(2)", stagger: 0.02 }, lead + 0.16)
          .to(wraps, {
            x: ((i: number, el: El) => fromCloud(l3, el).x) as FnVal,
            y: ((i: number, el: El) => fromCloud(l3, el).y) as FnVal,
            z: 0,
            scale: 0.5,
            duration: 0.5,
            ease: "power3.inOut",
            stagger: 0.012,
          }, lead + 0.04)
          .to([l1, l2], { opacity: 0.28, duration: 0.25 }, lead + 0.3)
          .to(web, { opacity: 0, duration: 0.08 }, lead + 0.56)
          .to(wraps, { scale: 0, opacity: 0, duration: 0.08, stagger: 0.005 }, lead + 0.6)
          .fromTo(l3, { scale: 0.3, opacity: 0 }, { scale: 1, opacity: 1, duration: 0.2, ease: "back.out(2.2)" }, lead + 0.64);
        /* Phones: once the tools have merged, the headline settles to the foot of the screen, so no empty
           half-screen scrolls past before the first problem row */
        const prH = q(".pr-h", prStage);
        const one = q('[data-m="prone"]', prStage);
        const oneCard = one ? q(".pr-one-card", one) : null;
        const oneRows = one ? qa("li", one) : [];
        if (one) gsap.set(one, { autoAlpha: 0 });
        if (!desk && fits && prH) {
          conv.to(prH, { y: () => Math.max(0, prStage.offsetHeight / 2 - prH.offsetHeight / 2 - 40), duration: 0.22, ease: "power2.inOut" }, lead + 0.86);
          /* ...and the space it leaves fills with the payoff: the ten tools have become one workspace */
          if (one && oneCard) {
            conv
              .to(one, { autoAlpha: 1, duration: 0.01 }, lead + 0.9)
              .fromTo(oneCard, { y: 60, scale: 0.7, rotation: -4, opacity: 0 }, { y: 0, scale: 1, rotation: 0, opacity: 1, duration: 0.16, ease: "back.out(1.6)" }, lead + 0.9)
              .fromTo(oneRows, { x: -24, opacity: 0 }, { x: 0, opacity: 1, duration: 0.08, stagger: 0.025, ease: "power2.out" }, lead + 0.98);
          }
        } else {
          conv.to({}, { duration: 0.14 });
        }

        /* The four problem rows: words rain into place, then the highlight switches on */
        qa(".pr-row").forEach((row) => {
          const words = qa(".wd", row);
          const hl = q(".mp-hl", row);
          const k = q(".pr-k", row);
          const t = gsap.timeline({ scrollTrigger: { trigger: row, start: "top 84%", toggleActions: "play none none reverse" } });
          t.from(k, { x: -24, opacity: 0, duration: 0.45, ease: "expo.out" }, 0)
            .from(words, { y: -40, opacity: 0, rotation: (i: number) => ((i * 37) % 13) - 6, duration: 0.45, ease: "back.out(2.2)", stagger: 0.016 }, 0.04);
          if (hl) t.fromTo(hl, { backgroundColor: "#1e3a2f", color: "#f1f0ea" }, { backgroundColor: "#ddee6b", color: "#0d1411", duration: 0.3, ease: "power2.out" }, "-=0.15");
        });
      });

      /* Scene 3 · Modules: cards stack on every screen size */
      scene("modules", () => {
        const mods = q("#modules")!;
        reveal(mods);
        const cards = qa(".card", mods);
        const baseTops = cards.map((c) => {
          c.style.top = "";
          return parseFloat(getComputedStyle(c).top) || 92;
        });
        /* A card taller than the screen sticks when its bottom edge arrives, so nothing on it is ever hidden */
        const fitTops = () => cards.forEach((c, i) => { c.style.top = Math.round(Math.min(baseTops[i], VH() - c.offsetHeight - 14)) + "px"; });
        fitTops();
        ScrollTrigger.addEventListener("refreshInit", fitTops);
        offs.push(() => {
          ScrollTrigger.removeEventListener("refreshInit", fitTops);
          cards.forEach((c) => { c.style.top = ""; });
        });
        cards.forEach((c, i) => {
          const ph = q(".m-photo", c);
          if (ph) gsap.fromTo(ph, { clipPath: "inset(0% 0% 100% 0% round 20px)" }, { clipPath: "inset(0% 0% 0% 0% round 20px)", ease: "none", scrollTrigger: { trigger: c, start: "top 88%", end: "top 45%", scrub: 0.5 } });
          rain(qa(".m-flow span", c), c, { scrollTrigger: { trigger: c, start: "top 70%" } });
          rain(qa(".m-left li", c), c, { y: -28, rotation: 0, stagger: { each: 0.03 }, scrollTrigger: { trigger: c, start: "top 62%" } });
          /* Each card swings in on its way up and settles flat as it docks */
          gsap.fromTo(c, { rotation: i % 2 ? 2.4 : -2.4, y: 36 }, {
            rotation: 0, y: 0, ease: "power1.out",
            scrollTrigger: { trigger: c, start: "top bottom", end: () => "top " + (parseFloat(c.style.top) + 60) + "px", scrub: true, invalidateOnRefresh: true },
          });
          const next = cards[i + 1];
          if (!next) return;
          gsap
            .timeline({ scrollTrigger: { trigger: next, start: "top bottom", end: () => "top " + (parseFloat(next.style.top) || 120) + "px", scrub: true, invalidateOnRefresh: true } })
            .to(c, { scale: desk ? 0.92 : 0.94, ease: "none" }, 0)
            .to(q(".card-shade", c), { opacity: 0.38, ease: "none" }, 0);
        });
        rain(qa(".shared li", mods), q(".shared", mods), { rotation: 0, y: -32 });
        const band = q('[data-m="band"]', mods);
        if (band) {
          const loop = gsap.to(band, { xPercent: -50, ease: "none", duration: desk ? 38 : 28, repeat: -1 });
          const skew = gsap.quickTo(band, "skewX", { duration: 0.4, ease: "power3" });
          let settle = 0;
          offs.push(() => window.clearTimeout(settle));
          ScrollTrigger.create({
            trigger: band,
            start: "top bottom",
            end: "bottom top",
            onToggle: (s: Self) => { loop.paused(!s.isActive); },
            onUpdate: (s: Self) => {
              const v = s.getVelocity();
              const dir = s.direction < 0 ? -1 : 1;
              skew(gsap.utils.clamp(desk ? -10 : -5, desk ? 10 : 5, v / -220));
              gsap.to(loop, { timeScale: dir * gsap.utils.clamp(1, 6, 1 + Math.abs(v) / 260), duration: 0.2, overwrite: true });
              window.clearTimeout(settle);
              settle = window.setTimeout(() => {
                skew(0);
                gsap.to(loop, { timeScale: dir, duration: 1, overwrite: true });
              }, 140);
            },
          });
        }
      });

      /* Scene 4 · Recruitment */
      scene("recruitment", () => {
        const rec = q("#recruitment")!;
        openCard(rec);
        reveal(rec);
        const kb = q('[data-m="kb"]', rec);
        const kchips = qa(".kb-chip", rec);
        const photoEl = q(".rec-photo", rec);
        const cnt = q('[data-m="reccount"]', rec);
        const nm = q('[data-m="recname"]', rec);
        const dashes = qa('[data-m="dashes"] i', rec);
        const states = [[0, 0, 0, 1, 1], [0, 0, 1, 1, 2], [0, 1, 1, 2, 2], [1, 1, 2, 2, 3], [1, 2, 3, 3, 3]];
        const names = qa(".feat h3", rec).map((h) => h.textContent || "");
        const smallMQ = window.matchMedia("(max-width: 599.98px)");
        if (photoEl) gsap.fromTo(photoEl, { clipPath: "inset(10% 8% 10% 8% round 20px)" }, { clipPath: "inset(0% 0% 0% 0% round 0px)", ease: "none", scrollTrigger: { trigger: photoEl, start: "top 92%", end: "top 50%", scrub: 0.5 } });
        let cur = -1;
        const go = (k: number, instant = false) => {
          if (k === cur || !kb) return;
          cur = k;
          const rows = [0, 0, 0, 0];
          const small = smallMQ.matches;
          const colW = kb.clientWidth / 4;
          states[k].forEach((col, i) => {
            const row = rows[col]++;
            const ch = kchips[i];
            if (!ch) return;
            const pos = small ? { left: 104 + row * 42, top: [7, 62, 118, 173][col] } : { left: col * colW + 7 - col * 2, top: 36 + row * 60 };
            gsap.to(ch, { left: pos.left, top: pos.top, backgroundColor: col === 3 ? "#ddee6b" : "#ffffff", duration: instant ? 0 : 0.75, delay: instant ? 0 : i * 0.04, ease: "power3.inOut" });
          });
          setText(cnt, "0" + (k + 1));
          setText(nm, names[k] || "");
          dashes.forEach((d, j) => d.classList.toggle("on", j <= k));
        };
        go(0, true);
        qa(".feat", rec).forEach((f) => rain(qa(".feat-tags .mp-tag", f), f, { scrollTrigger: { trigger: f, start: "top 75%" } }));
        if (desk) {
          qa(".feat", rec).forEach((f, i) => ScrollTrigger.create({ trigger: f, start: "top 60%", end: "bottom 60%", onToggle: (s: Self) => { if (s.isActive) go(i); } }));
        } else {
          /* Phones: the card holds still under the header and the pipeline moves one stage per stretch of scroll
             (when the screen is too short to hold the card, the stages follow the card's own scroll instead) */
          const card = q(".rec-card", rec);
          if (card) {
            const top = 72;
            const byScroll = (s: Self) => go(Math.min(4, Math.floor(s.progress * 5)));
            ScrollTrigger.create(
              card.offsetHeight + top + 12 <= VH()
                ? { trigger: card, start: "top " + top + "px", end: () => "+=" + Math.round(VH() * 1.3), pin: true, pinSpacing: true, invalidateOnRefresh: true, onUpdate: byScroll }
                : { trigger: card, start: "top 75%", end: "bottom 25%", onUpdate: byScroll },
            );
          }
          qa(".feat", rec).forEach((f) => rain([f], f, { y: -30, rotation: 0, duration: 0.6 }));
        }
      });

      /* Scene 5 · HR services: a deck of records that peels one card at a time */
      scene("hr", () => {
        const hr = q("#hr")!;
        openCard(hr);
        reveal(hr);
        const stage = q('[data-m="hrstage"]', hr);
        const tray = q('[data-m="hrtray"]', hr)!;
        const shot = q('[data-m="hrshot"]', hr);
        const bar = q('[data-m="hrbar"]', hr);
        const count = q('[data-m="hrcount"]', hr);
        const cap = q('[data-m="hrcap"]', hr);
        const items = qa(".hrx-item", hr);
        const titles = items.map((it) => q("h3", it)?.textContent || "");
        const cards = qa(".hrx-card", hr);
        const fills = qa(".hc-bar i, .hc-track i", hr);
        /* Deck, in the same style as the module cards: each record slides up from below and settles flat on top of
           the pile while the ones beneath shrink back and darken; scrubbed, so it follows the scroll both ways */
        const LIFT = desk ? 12 : 11;
        gsap.set(cards, { transformOrigin: "50% 0%", x: 0, rotation: 0, "--shade": 0, zIndex: (i: number) => i + 1 });
        gsap.set(cards.slice(1), { yPercent: 118, rotation: (i: number) => (i % 2 ? 2.4 : -2.4), opacity: 0 });
        const deck = (tl: gsap.core.Timeline) => {
          cards.forEach((c, i) => {
            if (!i) return;
            const at = 0.2 * (i - 1) + 0.1;
            const len = 0.15;
            tl.to(c, { yPercent: 0, rotation: 0, ease: "power2.out", duration: len }, at)
              .to(c, { opacity: 1, ease: "none", duration: len * 0.4 }, at);
            cards.slice(0, i).forEach((b, j) => {
              const d = i - j;
              tl.to(b, { y: -d * LIFT, scale: 1 - d * 0.06, "--shade": Math.min(0.5, d * 0.22), opacity: d > 2 ? 0 : 1, ease: "power1.inOut", duration: len }, at);
            });
          });
        };
        let filled = false;
        const fill = () => {
          if (filled) return;
          filled = true;
          gsap.fromTo(fills, { scaleX: 0 }, { scaleX: 1, duration: 0.9, ease: "expo.out", stagger: 0.05 });
        };
        let cur = -1;
        const step = (k: number) => {
          if (k === cur) return;
          const first = cur < 0;
          cur = k;
          if (desk) {
            items.forEach((it, i) => gsap.to(it, { opacity: i === k ? 1 : 0.34, duration: first ? 0 : 0.4, ease: "power2.out", overwrite: "auto" }));
            const it = items[k];
            gsap.to(bar, { y: it.offsetTop, height: it.offsetHeight, opacity: 1, duration: first ? 0 : 0.55, ease: "expo.out", overwrite: "auto" });
            gsap.to(shot, { scale: 1 + k * 0.014, xPercent: -k * 0.7, duration: 1, ease: "power2.out", overwrite: "auto" });
          }
          setText(count, "0" + (k + 1));
          if (cap) {
            setText(cap, titles[k]);
            if (!first) gsap.fromTo(cap, { yPercent: 70, opacity: 0 }, { yPercent: 0, opacity: 1, duration: 0.4, ease: "expo.out", overwrite: "auto" });
          }
          if (k >= 3) fill();
        };
        gsap.set(fills, { scaleX: 0 });
        if (desk) {
          const tl = gsap.timeline({
            scrollTrigger: { trigger: stage, start: "top top", end: "+=200%", pin: true, scrub: SCRUB, invalidateOnRefresh: true, onUpdate: (s: Self) => step(Math.min(4, Math.floor(s.progress * 5))) },
          });
          tl.fromTo(tray, { rotationY: -7, rotationX: 3, transformPerspective: 1800 }, { rotationY: 3, rotationX: -1.5, ease: "none", duration: 1 }, 0);
          deck(tl);
        } else {
          gsap.fromTo(tray, { clipPath: "inset(6% 4% 6% 4% round 32px)" }, { clipPath: "inset(0% 0% 0% 0% round 32px)", ease: "none", scrollTrigger: { trigger: tray, start: "top 95%", end: "top 55%", scrub: 0.5 } });
          /* Phones: the tray holds still under the header while the deck peels, when the screen is tall enough */
          const top = 84;
          const pin = tray.offsetHeight + top + 12 <= VH();
          const tl = gsap.timeline({
            scrollTrigger: pin
              ? { trigger: tray, start: "top " + top + "px", end: () => "+=" + Math.round(VH() * 1.3), pin: true, pinSpacing: true, scrub: 0.45, invalidateOnRefresh: true, onUpdate: (s: Self) => step(Math.min(4, Math.floor(s.progress * 5))) }
              : { trigger: tray, start: "top 70%", end: "bottom 30%", scrub: 0.45, onUpdate: (s: Self) => step(Math.min(4, Math.floor(s.progress * 5))) },
          });
          tl.fromTo(shot, { scale: 1 }, { scale: 1.04, ease: "none", duration: 1 }, 0);
          deck(tl);
          rain(items, q('[data-m="hrindex"]', hr), { rotation: 0, y: -30 });
        }
        step(0);
      });

      /* Scene 6 · Business development: the dotted path fills dot by dot and each stage lights up as it is reached */
      scene("bizdev", () => {
        const bd = q("#bizdev")!;
        openCard(bd);
        reveal(bd);
        const bdStage = q('[data-m="bdstage"]', bd)!;
        const track = q('[data-m="bdtrack"]', bd)!;
        const sts = qa(".st", track);
        const doc = q('[data-m="bddoc"]', bd);
        const dT = q('[data-m="doct"]', bd);
        const dS = q('[data-m="docs"]', bd);
        const dA = q('[data-m="doca"]', bd);
        /* Popup text per stage: data-doc* attributes, falling back to the stage title and its .doc chip */
        const docs = sts.map((s) => [s.dataset.doc || q("h3", s)?.textContent || "", s.dataset.docSub || q(".doc", s)?.textContent || "", s.dataset.docAmount || ""]);
        const DOT = 14;
        let idx = -2;
        const light = (k: number, fwd: boolean) => {
          if (k === idx) return;
          const prev = idx;
          idx = k;
          sts.forEach((s, i) => {
            s.classList.toggle("is-done", i < k);
            s.classList.toggle("is-now", i === k);
          });
          if (k >= 0 && sts[k] && prev > -2) gsap.fromTo(sts[k], { y: 0 }, { y: -10, duration: 0.22, ease: "power2.out", yoyo: true, repeat: 1, overwrite: "auto" });
          if (desk && k >= 0 && doc) {
            const d = docs[k];
            if (!d[0] && !d[1]) return;
            setText(dT, d[0]);
            setText(dS, d[1]);
            setText(dA, d[2]);
            doc.classList.toggle("is-paid", sts[k]?.classList.contains("is-pay") ?? false);
            gsap.fromTo(doc, { rotationX: -80, transformPerspective: 600 }, { rotationX: 0, duration: 0.5, ease: "expo.out", overwrite: "auto" });
          }
          const pay = sts.findIndex((s) => s.classList.contains("is-pay"));
          if (k === pay && fwd && prev === pay - 1) burstAt(q(".st-node", sts[pay]), true);
        };
        if (desk) {
          const line = q('[data-m="bdline"]', bd)!;
          const fill = q('[data-m="bdfill"]', bd)!;
          const pulse = q('[data-m="bdpulse"]', bd)!;
          const rail = q('[data-m="bdrail"]', bd);
          let m = { W: 0, nodes: [] as number[], base: 0, railLeft: 0, dist: 0, h0: 0, h1: 0 };
          const measure = () => {
            const W = track.scrollWidth;
            gsap.set([line, fill], { width: W });
            const nodes = sts.map((s) => s.offsetLeft + 34);
            m = { W, nodes, base: pulse.offsetLeft + 9, railLeft: rail ? rail.offsetLeft : 0, dist: Math.max(0, W - bdStage.clientWidth), h0: nodes[0], h1: nodes[nodes.length - 1] + 4 };
          };
          measure();
          ScrollTrigger.addEventListener("refreshInit", measure);
          offs.push(() => ScrollTrigger.removeEventListener("refreshInit", measure));
          const proxy = { p: 0 };
          let lastP = 0;
          const draw = () => {
            const head = m.h0 + (m.h1 - m.h0) * Math.min(1, proxy.p / 0.9);
            const x = Math.max(0, Math.min(m.dist, head - m.base));
            gsap.set([track, line, fill], { x: -x });
            gsap.set(pulse, { x: head - x - m.base });
            if (doc) gsap.set(doc, { x: Math.max(head - x, doc.offsetWidth / 2 + 16 - m.railLeft) - m.base });
            const filled = Math.min(m.W, Math.floor(head / DOT) * DOT + DOT);
            fill.style.clipPath = "inset(-6px " + Math.max(0, m.W - filled) + "px -6px 0)";
            let k = -1;
            m.nodes.forEach((n, i) => { if (n <= head + 2) k = i; });
            light(k, proxy.p >= lastP);
            lastP = proxy.p;
          };
          gsap
            .timeline({ scrollTrigger: { trigger: bdStage, start: "top top", end: () => "+=" + Math.round((m.h1 - m.h0) * 0.95), pin: true, scrub: SCRUB, invalidateOnRefresh: true } })
            .to(proxy, { p: 1, ease: "none", duration: 1, onUpdate: draw });
          draw();
        } else {
          const vfill = q('[data-m="bdvfill"]', bd)!;
          const proxy = { p: 0 };
          let lastP = 0;
          const draw = () => {
            const h = vfill.offsetHeight;
            const y = proxy.p * h;
            const f = Math.min(h, Math.floor(y / DOT) * DOT + DOT);
            vfill.style.clipPath = "inset(-6px -6px " + Math.max(0, h - f) + "px -6px)";
            let k = -1;
            sts.forEach((s, i) => { if (s.offsetTop + 20 <= y + 12) k = i; });
            light(k, proxy.p >= lastP);
            lastP = proxy.p;
          };
          gsap.timeline({ scrollTrigger: { trigger: track, start: "top 62%", end: "bottom 62%", scrub: 0.35 } }).to(proxy, { p: 1, ease: "none", duration: 1, onUpdate: draw });
          draw();
          sts.forEach((s) => gsap.from(s, { x: 28, opacity: 0, duration: 0.6, ease: "expo.out", scrollTrigger: { trigger: s, start: "top 90%" } }));
        }
      });

      /* Scene 7 · Analytics */
      scene("analytics", () => {
        const an = q("#analytics")!;
        const anStage = q('[data-m="anstage"]', an);
        const world = q('[data-m="anworld"]', an)!;
        const head = q('[data-m="anhead"]', an);
        const words = q('[data-m="anwords"]', an);
        const aps = qa(".ap", world);
        const bars = qa(".mp-kpi-bars span", world);
        const spark = q(".spark path", world);
        const countUp = (b: El | null) => {
          if (!b || b.dataset.done) return;
          b.dataset.done = "1";
          const to = +(b.dataset.count || 0);
          const cur = b.hasAttribute("data-inr");
          const o = { v: 0 };
          gsap.to(o, { v: to, duration: 1.1, ease: "power2.out", onUpdate: () => setText(b, (cur ? "₹" : "") + inr(o.v)) });
        };
        qa("b[data-count]", world).forEach((b) => setText(b, b.hasAttribute("data-inr") ? "₹0" : "0"));
        let drawn = false;
        const draw = () => {
          if (drawn) return;
          drawn = true;
          gsap.fromTo(bars, { scaleY: 0 }, { scaleY: 1, duration: 0.9, ease: "expo.out", stagger: 0.05 });
          if (spark) gsap.fromTo(spark, { strokeDasharray: 1, strokeDashoffset: 1 }, { strokeDashoffset: 0, duration: 1.2, ease: "power2.out" });
        };
        {
          /* Every screen size flies through the panels; phones get their own panel layout (scenes.css) */
          const total = 2600;
          gsap.set(qa("[data-z]", world), { z: ((i: number, el: El) => +(el.dataset.z || 0)) as FnVal });
          const tl = gsap.timeline({
            scrollTrigger: {
              trigger: anStage, start: "top top", end: "+=170%", pin: true, scrub: SCRUB,
              onUpdate: (s: Self) => {
                const wz = s.progress * total;
                aps.forEach((ap) => {
                  if (+(ap.dataset.z || 0) + wz > -900) {
                    countUp(q("b[data-count]", ap));
                    if (ap.classList.contains("ap5")) draw();
                  }
                });
              },
            },
          });
          tl.to(world, { z: total, ease: "none", duration: 1 }, 0)
            .fromTo(words, { xPercent: 15 }, { xPercent: -55, ease: "none", duration: 1 }, 0)
            .to(head, { opacity: 0, y: -40, duration: 0.08 }, desk ? 0.9 : 0.3);
          /* Phones: the panels start low, under the heading; once the heading fades the whole camera rises to the
             middle of the screen, so no empty band is left at the top */
          const cam = q(".an-cam", an);
          if (!desk && cam) tl.fromTo(cam, { yPercent: 0 }, { yPercent: -17, duration: 0.14, ease: "power2.inOut" }, 0.28);
          aps.forEach((ap) => {
            const at = Math.max(0, Math.min(0.95, (-+(ap.dataset.z || 0) + 450) / total));
            tl.to(ap, { opacity: 0, duration: 0.04 }, at);
          });
        }
      });

      /* Scene 8 · Ownership */
      scene("ownership", () => {
        const own = q("#ownership")!;
        const ownStage = q('[data-m="ownstage"]', own);
        const plates = qa(".plate", own);
        const drums = qa(".dl", own).sort((a, b) => +(a.dataset.k || 0) - +(b.dataset.k || 0));
        const lis = qa(".own-list li", own);
        const zs = desk
          ? window.matchMedia("(min-width: 1800px)").matches ? [0, 120, 240, 360] : [0, 96, 192, 288]
          : window.matchMedia("(max-width: 419.98px)").matches ? [0, 52, 104, 156] : [0, 64, 128, 192];
        gsap.set(plates, { z: (i: number) => zs[i] });
        if (desk) {
          const dk = [0, 1, 2, 2];
          const tl = gsap.timeline({ scrollTrigger: { trigger: ownStage, start: "top top", end: "+=130%", pin: true, scrub: SCRUB } });
          plates.forEach((pl, k) => {
            const at = k * 0.22;
            tl.fromTo(pl, { z: zs[k] + 760, opacity: 0 }, { z: zs[k], opacity: 1, duration: 0.2, ease: "power3.out" }, at);
            if (k < 3 && drums[k]) tl.fromTo(drums[k], { rotationX: -95, opacity: 0 }, { rotationX: 0, opacity: 1, duration: 0.16, ease: "power3.out" }, at + 0.06);
            const its = k < 3 ? lis.filter((li) => +(li.dataset.k || 0) === dk[k]) : [];
            if (its.length) tl.fromTo(its, { opacity: 0.25 }, { opacity: 1, duration: 0.12 }, at + 0.08);
          });
        } else {
          const viz = q(".own-viz", own);
          const tl = gsap.timeline({ scrollTrigger: { trigger: viz, start: "top 90%", end: "center 50%", scrub: 0.5 } });
          plates.forEach((pl, k) => tl.fromTo(pl, { z: zs[k] + 420, opacity: 0 }, { z: zs[k], opacity: 1, duration: 0.25, ease: "power2.out" }, k * 0.2));
          gsap.from(qa(".dl", own), { rotationX: -90, opacity: 0, stagger: 0.1, duration: 0.8, ease: "expo.out", scrollTrigger: { trigger: own, start: "top 75%" } });
          rain(lis, q(".own-list", own), { rotation: 0, y: -30 });
        }
      });

      /* Scene 9 · Pricing: a foil sheen sweeps the licence on arrival and follows the pointer */
      scene("pricing", () => {
        const pr = q("#pricing")!;
        reveal(pr);
        const lic = q('[data-m="lic"]', pr)!;
        const licWrap = q('[data-m="licwrap"]', pr)!;
        const price = q('[data-m="price"]', pr);
        const sheen = q('[data-m="sheen"]', pr);
        const amount = +(price?.dataset.amount || 0);
        setText(price, "₹0");
        const sweep = () => {
          if (!sheen) return;
          gsap.timeline()
            .fromTo(sheen, { opacity: 1, backgroundPosition: "120% 0%" }, { backgroundPosition: "-20% 0%", duration: 1.3, ease: "power2.inOut" })
            .to(sheen, { opacity: 0, duration: 0.3 });
        };
        ScrollTrigger.create({
          trigger: lic, start: "top 70%", once: true,
          onEnter: () => {
            const o = { v: 0 };
            gsap.to(o, { v: amount, duration: 1.3, ease: "power3.out", onUpdate: () => setText(price, "₹" + inr(o.v)) });
          },
        });
        ScrollTrigger.create({ trigger: lic, start: "top 55%", onEnter: sweep });
        rain(qa("ul li", lic), q("ul", lic), { rotation: 0, y: -26, stagger: { each: 0.03 } });
        rain(qa(".mp-stat", pr), q(".mp-stats", pr), { rotation: 0, y: -30 });
        if (desk) {
          gsap.fromTo(lic, { rotationY: -40, rotationX: 10, y: 80, opacity: 0 }, { rotationY: 0, rotationX: 0, y: 0, opacity: 1, ease: "power3.out", scrollTrigger: { trigger: licWrap, start: "top 92%", end: "top 45%", scrub: 0.6 } });
          if (fine) {
            gsap.set(licWrap, { transformPerspective: 1400 });
            const ty = gsap.quickTo(licWrap, "rotationY", { duration: 0.8, ease: "power3" });
            const tx = gsap.quickTo(licWrap, "rotationX", { duration: 0.8, ease: "power3" });
            on(licWrap, "pointermove", (e) => {
              const r = licWrap.getBoundingClientRect();
              const px = (e.clientX - r.left) / r.width;
              ty((px - 0.5) * 10);
              tx(((e.clientY - r.top) / r.height - 0.5) * -8);
              if (sheen) gsap.to(sheen, { opacity: 1, backgroundPosition: ((1.2125 - px) / 1.5) * 100 + "% 0%", duration: 0.5, ease: "power3", overwrite: "auto" });
            });
            on(licWrap, "pointerleave", () => {
              tx(0);
              ty(0);
              if (sheen) gsap.to(sheen, { opacity: 0, duration: 0.5, overwrite: "auto" });
            });
          }
        } else {
          gsap.from(lic, { y: 60, rotationX: 16, opacity: 0, duration: 0.9, ease: "expo.out", scrollTrigger: { trigger: lic, start: "top 90%" } });
        }
      });

      /* Scene 10 · Closing CTA and the footer wordmark */
      scene("cta", () => {
        const cta = q("#cta")!;
        const ctaStage = q('[data-m="ctastage"]', cta);
        const cwords = qa(".wd", q('[data-m="ctah"]', cta)!);
        const merge = q('[data-m="ctamerge"]', cta);
        const cms = qa(".cm", cta);
        const cbtn = q(".cta-btn", cta);
        const k = desk ? 1 : 0.35;
        /* The words fly in while the sheet slides up (so it never arrives as an empty dark screen); on desktop the
           stage then pins only for the tags merging into the button */
        const tl = gsap.timeline({
          scrollTrigger: desk
            ? { trigger: ctaStage, start: "top 85%", end: "top top", scrub: SCRUB, invalidateOnRefresh: true }
            : { trigger: ctaStage, start: "top 85%", end: "center 60%", scrub: 0.5, invalidateOnRefresh: true },
        });
        const sx = [-520, 420, -300, 480, -440, 320];
        const sy = [-280, 240, 320, -300, 200, -220];
        const sz = [-900, 380, -620, 300, -420, 260];
        const srx = [70, -50, 85, -65, 40, -55];
        const sry = [-60, 45, -30, 70, -50, 35];
        tl.from(cwords, {
          x: (i: number) => sx[i % 6] * k, y: (i: number) => sy[i % 6] * k, z: (i: number) => sz[i % 6] * k,
          rotationX: (i: number) => srx[i % 6], rotationY: (i: number) => sry[i % 6],
          opacity: 0, duration: 0.5, ease: "power3.out", stagger: 0.03,
        }, 0).from(cms, { x: (i: number) => [-640, 0, 640][i] * k, y: (i: number) => [0, 260, 0][i] * k, opacity: 0, duration: 0.3, ease: "power3.out", stagger: 0.04 }, 0.18);
        if (desk && cbtn && merge) {
          const toBtn = (el: El) => ({
            x: cbtn.offsetLeft + cbtn.offsetWidth / 2 - (el.offsetLeft + el.offsetWidth / 2),
            y: cbtn.offsetTop + cbtn.offsetHeight / 2 - (el.offsetTop + el.offsetHeight / 2),
          });
          const pinTl = gsap.timeline({
            scrollTrigger: { trigger: ctaStage, start: "top top", end: "+=60%", pin: true, scrub: SCRUB, invalidateOnRefresh: true },
          });
          pinTl.fromTo(cms, { x: 0, y: 0, scale: 1, opacity: 1 }, { x: ((i: number, el: El) => toBtn(el).x) as FnVal, y: ((i: number, el: El) => toBtn(el).y) as FnVal, scale: 0.4, opacity: 0, duration: 0.2, ease: "power3.in", stagger: 0.03, immediateRender: false }, 0.04)
            .to(cbtn, { x: () => merge.offsetWidth / 2 - (cbtn.offsetLeft + cbtn.offsetWidth / 2), duration: 0.2, ease: "power3.inOut" }, 0.18)
            .fromTo(cbtn, { scale: 0.8 }, { scale: 1.1, duration: 0.1, ease: "power2.out", immediateRender: false }, 0.22)
            .to(cbtn, { scale: 1, duration: 0.1 }, 0.32)
            .to({}, { duration: 0.08 });
        }
        rain(qa(".foot > div:not(.foot-base):not(.foot-mark)", cta), q(".foot", cta), { rotation: 0, y: -30 });
        const mark = q('[data-m="footmark"]', cta);
        const letters = mark ? qa("span", mark) : [];
        if (letters.length) {
          let landed = false;
          gsap.from(letters, {
            yPercent: -150, rotation: (i: number) => (i % 2 ? 16 : -14), opacity: 0, duration: 1, ease: "bounce.out", stagger: { each: 0.07, from: "random" },
            scrollTrigger: { trigger: mark, start: "top 95%", toggleActions: "play none none reverse" },
            onComplete: () => { landed = true; },
            onReverseComplete: () => { landed = false; },
          });
          const jump = (l: El) => {
            if (!landed || l.dataset.j === "1") return;
            l.dataset.j = "1";
            gsap.timeline({ onComplete: () => { l.dataset.j = ""; } })
              .to(l, { yPercent: -24, rotation: (Math.random() - 0.5) * 22, duration: 0.26, ease: "power2.out" })
              .to(l, { yPercent: 0, rotation: 0, duration: 0.8, ease: "bounce.out" });
          };
          letters.forEach((l) => {
            if (fine) on(l, "pointerenter", () => jump(l));
            on(l, "click", () => jump(l));
          });
        }
      });

      /* Section labels decode as each section arrives */
      qa("section p.label").forEach((l) => {
        if (l.children.length || !/^\(/.test((l.textContent || "").trim()) || l.closest(".hero")) return;
        ScrollTrigger.create({ trigger: l, start: "top 92%", once: true, onEnter: () => scramble(l) });
      });

      /* Magnetic buttons */
      if (fine) {
        qa(".mag").forEach((b) => {
          const xTo = gsap.quickTo(b, "x", { duration: 0.6, ease: "power3" });
          const yTo = gsap.quickTo(b, "y", { duration: 0.6, ease: "power3" });
          on(b, "pointermove", (e) => {
            const r = b.getBoundingClientRect();
            xTo(gsap.utils.clamp(-10, 10, (e.clientX - r.left - r.width / 2) * 0.3));
            yTo(gsap.utils.clamp(-8, 8, (e.clientY - r.top - r.height / 2) * 0.4));
          });
          on(b, "pointerleave", () => { xTo(0); yTo(0); });
        });
      }

      /* Header: tone, section pill and reading progress (created last so the pins above are measured first) */
      scene("nav", () => {
        qa("section[data-nav]").forEach((sec) => {
          if (sec.id === "platform") return;
          ScrollTrigger.create({ trigger: sec, start: "top 40px", end: "bottom 40px", onToggle: (s: Self) => { if (s.isActive) setTone(sec.dataset.nav === "dark" ? "dark" : "light"); } });
        });
        /* With the seam the hero's last screen lies under the problem scene, so the light tone ends one stage earlier */
        const problemsEl = q("#problems");
        const heroH = () => (problemsEl ? Math.max(0, -parseFloat(getComputedStyle(problemsEl).marginTop) || 0) : 0);
        ScrollTrigger.create({ trigger: q("#platform"), start: "top top", end: () => "bottom " + (heroH() + 40) + "px", onToggle: (s: Self) => { if (s.isActive) setTone("light"); } });
        (Object.keys(GROUPS) as SectionKey[]).forEach((key) =>
          GROUPS[key].forEach((id) => {
            const el = q("#" + id);
            if (el) ScrollTrigger.create({ trigger: el, start: "top 50%", end: "bottom 50%", onToggle: (s: Self) => { if (s.isActive) setPill(key); } });
          }),
        );
        setPill("platform");
        const prog = q('[data-m="navprog"]');
        if (prog) gsap.fromTo(prog, { scaleX: 0 }, { scaleX: 1, ease: "none", scrollTrigger: { trigger: root, start: "top top", end: "bottom bottom", scrub: 0.3 } });
      });

      return () => offs.forEach((f) => f());
    },
  );

  let fontsDone = false;
  document.fonts?.ready.then(() => {
    if (!fontsDone) ScrollTrigger.refresh();
  });

  return {
    setScrollLocked(locked) {
      if (!lenis) return;
      if (locked) lenis.stop();
      else lenis.start();
    },
    destroy() {
      fontsDone = true;
      unbindBurst();
      mm.revert();
      document.documentElement.classList.remove("live");
    },
  };
}
