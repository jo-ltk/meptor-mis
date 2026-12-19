import { hourInTimeZone } from "@/lib/dates"

/** "Good morning" / "Good afternoon" / "Good evening" in the organisation's time zone (IST by default, never server UTC). */
export function greeting(timeZone: string, now: Date) {
  const hour = hourInTimeZone(timeZone, now)
  return hour < 12 ? "Good morning" : hour < 17 ? "Good afternoon" : "Good evening"
}

export const firstName = (name: string) => name.trim().split(/\s+/)[0] || "there"

/** The hero title: "Good evening, Anil 👋" (the hand waves twice). */
export function HeroGreeting({ name, timeZone, now }: { name: string; timeZone: string; now: Date }) {
  return (
    <>
      {greeting(timeZone, now)}, {firstName(name)}{" "}
      <span aria-hidden className="hero-wave">
        👋
      </span>
    </>
  )
}
