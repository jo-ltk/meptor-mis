/** Reads an employer's message ("Need 3 staff nurses in Kochi, 2 years ICU…") into the vacancy form. Plain rules, in the browser: works without AI and sends nothing. */
import { placeIn, PLACES } from "@/lib/cv-autofill/heuristic"

export type VacancyFields = { title?: string; positions?: number; location?: string; employerLeadId?: string }

const NUMBERS = ["one", "two", "three", "four", "five", "six", "seven", "eight", "nine", "ten"]
const COUNT = `\\d{1,3}|${NUMBERS.join("|")}`
const ASK =
  "need(?:ed|s)?|require[sd]?|requirement(?:s)?(?: for| of)?|want(?:ed)?|looking (?:for|to hire)|searching for|hiring(?: for)?|vacanc(?:y|ies) (?:for|of)|openings? (?:for|of)"
/** Where a job title ends. */
const END =
  `(?=\\s+(?:${PLACES.source.slice(3, -3)}|salary|pay|ctc|in|at|for|with|who|having|required|needed|wanted|immediately|urgently|asap|to join|based|from|near|on|and salary)\\b|[,.;:()\\n/–-]|\\s+\\d|$)`
const NOT_A_JOB =
  /^(?:candidates?|people|persons?|staff|someone|somebody|profiles?|cvs?|resumes?|your help|help|new|more|good|some|the following|following|you|us|we|to)$|^(?:jobs?|work|vacanc(?:y|ies)|positions?)\b|\b(?:years?|yrs?|months?|experience|salary)\b/i

const labelled = (text: string, labels: string) =>
  new RegExp(`^[ \\t*•-]*(?:${labels})[ \\t]*[:=–-][ \\t]*(.{1,180})$`, "im").exec(text)?.[1].trim()
const toNumber = (v: string | undefined) => {
  const n = v ? (/^\d+$/.test(v) ? Number(v) : NUMBERS.indexOf(v.toLowerCase()) + 1) : 0
  return n > 0 ? n : undefined
}
const words = (v: string) =>
  ` ${v
    .toLowerCase()
    .replace(/[^\p{L}\p{N}]+/gu, " ")
    .trim()} `

/** "2 staff nurses" -> "Staff Nurse". Short words in capitals (ICU, HR) stay as they are. */
function jobTitle(raw: string | undefined): string | undefined {
  const text = raw
    ?.replace(/\([^)]*\)?/g, " ")
    .replace(new RegExp(`^(?:(?:an?|the|some|for|of|experienced|qualified|${COUNT}|nos?\\.?|x)\\s+)+`, "i"), "")
    .replace(/[\s.,;:*–-]+$/, "")
    .replace(/\s+/g, " ")
    .trim()
  if (!text || text.length < 2 || text.split(" ").length > 6 || !/\p{L}{2}/u.test(text) || NOT_A_JOB.test(text)) return undefined
  const single = text.replace(/([^s\W])s$/i, "$1")
  return single
    .split(" ")
    .map((w) => (/^[A-Z]{2,4}$/.test(w) ? w : w[0].toUpperCase() + w.slice(1).toLowerCase()))
    .join(" ")
    .slice(0, 180)
}

export function readVacancy(message: string, employers: readonly { id: string; name: string }[] = []): VacancyFields {
  const text = message.replace(/\r/g, "").trim()
  if (!text) return {}
  const flat = text.replace(/\b(?:urgent|immediate)(?:ly)?\b/gi, " ").replace(/[ \t]+/g, " ")

  const count =
    toNumber(
      labelled(text, "(?:no\\.?|number) of (?:positions?|vacanc(?:y|ies)|openings?|posts?|staff)|positions|vacancies|openings|nos?")?.match(
        new RegExp(`^(${COUNT})\\b`, "i"),
      )?.[1],
    ) ??
    toNumber(
      new RegExp(
        `\\b(${COUNT})\\s*(?:nos?\\b|numbers?\\b|positions?\\b|openings?\\b|vacanc(?:y|ies)\\b|posts?\\b|people\\b|persons?\\b|candidates?\\b)`,
        "i",
      ).exec(flat)?.[1],
    ) ??
    toNumber(
      new RegExp(`\\b(?:${ASK})\\s+(?:an?\\s+)?(${COUNT})\\b(?!\\s*(?:\\+|-|to|years?|yrs?|months?|k\\b|lakhs?|%))`, "i").exec(flat)?.[1],
    )

  const title =
    jobTitle(
      labelled(
        text,
        "position(?: name)?|job(?: title| role)?|title|role|post|designation|vacancy(?: for)?|opening(?: for)?|requirement",
      )?.split(/[,;|]/)[0],
    ) ??
    jobTitle(
      new RegExp(
        `(?:^|[.,:\\n])\\s*(?:(?:${COUNT}|nos?\\.?)\\s+)*([a-z][a-z &]{1,60}?)\\s+(?:required|needed|wanted|vacancy)\\b`,
        "im",
      ).exec(flat)?.[1],
    ) ??
    jobTitle(
      new RegExp(
        `\\b(?:${ASK})\\s+(?:(?:an?|the|some|for|of|${COUNT}|nos?\\.?|positions?|candidates?|people)\\s+)*([a-z][a-z &/]{1,60}?)${END}`,
        "i",
      ).exec(flat)?.[1],
    )

  const place =
    labelled(text, "location|place|job location|work location|city|site") ??
    /\b(?:in|near|based (?:in|at))\s+(\p{Lu}\p{Ll}[\p{L}'-]+(?:[ ]\p{Lu}\p{Ll}[\p{L}'-]+){0,2})/u.exec(flat)?.[1].split(/ (?:Salary|Need|Call|Contact|With|Experience|Urgent|Immediate|Food|Accommodation)\b/)[0] ??
    placeIn(text)
  const said = words(text)
  const employer = [...employers]
    .sort((a, b) => b.name.length - a.name.length)
    .find((x) => words(x.name).trim().length > 2 && said.includes(words(x.name)))
  return {
    title,
    positions: count,
    location: place?.replace(/[\s.,;]+$/, "").slice(0, 180) || undefined,
    employerLeadId: employer?.id,
  }
}
