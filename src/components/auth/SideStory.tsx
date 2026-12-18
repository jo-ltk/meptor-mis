import Image from "next/image"
import type { ReactNode } from "react"
import type { OnboardingStepKey } from "@/lib/onboarding/model"

/*
 * Photo side panel of the Get Started sign-up and workspace set-up. The photo is the panel: it fills a rounded card
 * edge to edge, and only a short label and headline sit at its foot. Moving between set-up steps cross-fades the photo
 * and replays the text. Photos live in public/images/get-started; `position` is the crop focus of each.
 */

export type SideScene = "account" | OnboardingStepKey | "done"

type Scene = { photo: string; position: string; eyebrow: string; title: string; light: string; lede: string }

const DIR = "/images/get-started/"

export const SCENES: Record<SideScene, Scene> = {
  account: {
    photo: "account-laptop.webp",
    position: "50% 40%",
    eyebrow: "Create your account",
    title: "Your business,",
    light: "in one place.",
    lede: "Create your account in under a minute with your name, work email and a password. Next, you will set up a private workspace just for your company.",
  },
  welcome: {
    photo: "workspace-home.webp",
    position: "50% 35%",
    eyebrow: "Workspace",
    title: "Give your team",
    light: "a home.",
    lede: "Pick the name your team will see every time they sign in. It is your company’s own space in Meptor, and you can rename it at any time.",
  },
  company: {
    photo: "company-team.webp",
    position: "50% 30%",
    eyebrow: "Company",
    title: "Tell us about",
    light: "your company.",
    lede: "Tell us your business type, country and time zone. Meptor uses them to get dates, currency and reports right from day one.",
  },
  branding: {
    photo: "branding-posters.webp",
    position: "50% 40%",
    eyebrow: "Branding",
    title: "Make it look",
    light: "like you.",
    lede: "Add your logo, choose your colours and write a short tagline. Your team will see your brand every time they open the workspace.",
  },
  modules: {
    photo: "modules-desk.webp",
    position: "50% 45%",
    eyebrow: "Modules",
    title: "Choose what",
    light: "your team needs.",
    lede: "Turn on Recruitment, HR Services or Business Development: only the parts your team will use. You can switch modules on or off at any time.",
  },
  preferences: {
    photo: "workspace-shelves.webp",
    position: "50% 35%",
    eyebrow: "Preferences",
    title: "Set it up",
    light: "your way.",
    lede: "Choose a light or dark theme, how the sidebar opens and how much the dashboard shows. Set it once for everyone and change it whenever you like.",
  },
  team: {
    photo: "team-sofa.webp",
    position: "50% 60%",
    eyebrow: "Team",
    title: "Bring in",
    light: "your people.",
    lede: "Invite administrators and employees by email. Each person sees only what their role allows, so your data stays in the right hands.",
  },
  review: {
    photo: "review-portrait.webp",
    position: "50% 30%",
    eyebrow: "Review",
    title: "One last",
    light: "look.",
    lede: "Check your company, branding, modules and team in one place. When it looks right, open your dashboard. Everything stays editable in Settings.",
  },
  done: {
    photo: "done-relaxed.webp",
    position: "60% 40%",
    eyebrow: "Ready",
    title: "You're",
    light: "all set.",
    lede: "Your workspace is ready and private to your company. Open your dashboard and start working with your team.",
  },
}

/** Every photo the set-up flow can show, once each, so a step change only cross-fades (nothing new to fetch). */
const SETUP_PHOTOS = Array.from(new Set((Object.keys(SCENES) as SideScene[]).filter((k) => k !== "account").map((k) => SCENES[k].photo)))
/** Crop focus of each photo (the first scene that uses it). */
const FOCUS: Record<string, string> = {}
for (const s of Object.values(SCENES)) FOCUS[s.photo] ??= s.position

/** The photo card behind the panel, plus the scrim that keeps the top bar and the caption readable. The files are
 *  already high-quality WebP at full source size, so they are served as they are (a second compression softened them). */
export function SidePhoto({ scene }: { scene: SideScene }) {
  const active = SCENES[scene].photo
  const photos = scene === "account" ? [active] : SETUP_PHOTOS
  return (
    <div className="side-photo" aria-hidden="true">
      {photos.map((p) => (
        <Image
          key={p}
          src={DIR + p}
          alt=""
          fill
          unoptimized
          priority={p === active}
          data-on={p === active ? "" : undefined}
          style={{ objectPosition: FOCUS[p] }}
        />
      ))}
      <span className="side-scrim" />
    </div>
  )
}

/** Caption at the foot of the photo: label, headline and, for the set-up, a step counter. Keyed so each change re-plays. */
export function SideCopy({
  scene,
  eyebrow,
  count,
  children,
}: {
  scene: SideScene
  eyebrow?: string
  count?: { at: number; of: number }
  children?: ReactNode
}) {
  const s = SCENES[scene]
  const two = (n: number) => String(n).padStart(2, "0")
  return (
    <div className="side-body side-story" data-in="">
      <div className="side-caption">
        <div className="side-swap" key={scene}>
          <p className="side-eyebrow">{eyebrow ?? s.eyebrow}</p>
          <h2 className="side-title">
            {s.title} <span>{s.light}</span>
          </h2>
          <p className="side-lede">{s.lede}</p>
        </div>
        {count ? (
          <p className="side-count" aria-hidden="true">
            <b>{two(count.at)}</b>
            <i style={{ ["--p" as string]: count.at / count.of }} />
            <span>{two(count.of)}</span>
          </p>
        ) : null}
      </div>
      {children}
    </div>
  )
}
