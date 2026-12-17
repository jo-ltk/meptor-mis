/** "Good morning" / "Good afternoon" / "Good evening" in the organisation's time zone. */
export function greeting(timeZone: string, now: Date) {
  let hour = now.getHours()
  try {
    hour = Number(new Intl.DateTimeFormat("en-GB", { hour: "numeric", hourCycle: "h23", timeZone }).format(now))
  } catch {
    /* unknown time zone: server time */
  }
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
