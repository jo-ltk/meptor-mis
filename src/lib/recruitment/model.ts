/**
 * Recruitment vacancies + CV submissions: validation and suitable-vacancy matching.
 * Pure (no server imports) so the forms, the server actions and the unit tests share one definition.
 *
 * Matching is deterministic word overlap over fields that already exist -- the candidate's job role,
 * location and skill-ish imported columns, against the vacancy title, location and requirement
 * details staff typed. No AI, no external calls. A suggestion is only a shortlist aid for staff:
 * it never shares a CV or changes a record by itself.
 */
import { z } from "zod"
import { isISODate } from "@/lib/dates"
import { SUBMISSION_OUTCOMES, SUBMISSION_STAGES, VACANCY_STATUSES, normaliseKey } from "@/lib/domain"

const optionalText = (max: number) => z.string().trim().max(max).optional().default("")
const optionalDate = z
  .union([z.literal(""), z.string().refine(isISODate, "Enter a valid date.")])
  .optional()
  .default("")

export const vacancyInputSchema = z
  .object({
    id: z.uuid().optional(),
    employerLeadId: z.uuid("Choose the employer."),
    title: z.string().trim().min(1, "Enter the job title.").max(180),
    positions: z.coerce.number().int("Positions must be a whole number.").min(1, "At least 1 position.").max(10000),
    location: optionalText(180),
    status: z.enum(VACANCY_STATUSES).default("open"),
    requirements: optionalText(4000),
    openedDate: z.string().refine(isISODate, "Enter the date the vacancy opened."),
    closedDate: optionalDate,
  })
  .refine((v) => !v.closedDate || v.closedDate >= v.openedDate, { message: "The closed date cannot be before the opened date." })
export type VacancyInput = z.input<typeof vacancyInputSchema>

export const submissionInputSchema = z
  .object({
    candidateLeadId: z.uuid("Choose the candidate."),
    /** Either an employer, a vacancy (its employer is used), or both -- both must agree. */
    employerLeadId: z
      .union([z.literal(""), z.uuid()])
      .optional()
      .default(""),
    vacancyId: z
      .union([z.literal(""), z.uuid()])
      .optional()
      .default(""),
    sharedDate: z.string().refine(isISODate, "Enter the date the CV was shared."),
    interviewStage: z.enum(SUBMISSION_STAGES).default("cv_shared"),
    interviewDate: optionalDate,
    outcome: z.enum(SUBMISSION_OUTCOMES).default("pending"),
    notes: optionalText(2000),
    confirmed: z.boolean().default(false),
  })
  .refine((v) => Boolean(v.employerLeadId || v.vacancyId), { message: "Choose the employer or the vacancy the CV was shared for." })
  .refine((v) => !v.interviewDate || v.interviewDate >= v.sharedDate, { message: "The interview date cannot be before the CV was shared." })
export type SubmissionInput = z.input<typeof submissionInputSchema>

export const submissionUpdateSchema = z.object({
  id: z.uuid(),
  interviewStage: z.enum(SUBMISSION_STAGES),
  interviewDate: optionalDate,
  outcome: z.enum(SUBMISSION_OUTCOMES),
  notes: optionalText(2000),
  /** The person said yes to joinedQuestion. */
  confirmed: z.boolean().default(false),
})
export type SubmissionUpdateInput = z.input<typeof submissionUpdateSchema>

// ───────────────────────────────────────────── Suitable-vacancy matching

export type MatchCandidate = {
  id: string
  name: string
  jobRole?: string | null
  location?: string | null
  /** Skill / qualification / experience text already on the record (imported extra columns). */
  skillsText?: string | null
}

export type MatchVacancy = {
  id: string
  title: string
  location?: string | null
  requirements?: string | null
  status: string
}

export type MatchResult = { score: number; reasons: string[] }

/** Words too common in role/requirement text to mean a match on their own. */
const STOP = new Set([
  "the",
  "and",
  "for",
  "with",
  "who",
  "are",
  "our",
  "you",
  "will",
  "has",
  "have",
  "per",
  "all",
  "any",
  "job",
  "work",
  "role",
  "staff",
  "team",
  "years",
  "year",
  "experience",
  "experienced",
  "required",
  "requirement",
  "requirements",
  "candidate",
  "candidates",
  "good",
  "able",
  "must",
  "should",
  "plus",
  "male",
  "female",
  "immediate",
  "joining",
  "urgent",
  "wanted",
  "hiring",
  "opening",
  "openings",
  "vacancy",
  "vacancies",
  "position",
  "positions",
  "salary",
  "month",
  "monthly",
  "day",
  "days",
])

/** Meaningful words of a text: lower-case, punctuation split, stop words and 1-2 letter words dropped. */
export function matchTokens(text: string | null | undefined): Set<string> {
  const out = new Set<string>()
  for (const raw of normaliseKey(text).split(/[^a-z0-9+#.]+/)) {
    const w = raw.replace(/^\.+|\.+$/g, "")
    if (w.length >= 3 && !STOP.has(w)) out.add(w)
  }
  return out
}

const overlap = (a: Set<string>, b: Set<string>) => [...a].filter((w) => b.has(w)).sort()

const UNKNOWN_PLACE = /^(n\/?a|nil|none|null|unknown|any|anywhere|tbd|not (known|given|specified|available|applicable)|[-–—.?]+)$/
/** Words that say what kind of place it is, or which state/country: sharing one of them is not being in the same city. */
const PLACE_KIND = /\b(city|town|village|district|dist|dt|taluk|state|area|near|po|pin|kerala|tamil ?nadu|karnataka|andhra pradesh|telangana|maharashtra|goa|india|bharat|uae|united arab emirates)\b/g

/** "Kakkanad, Kochi City, Kerala - 682030" -> kakkanad, kochi. */
function places(location: string | null | undefined): Set<string> {
  const whole = normaliseKey(location)
  if (!whole || UNKNOWN_PLACE.test(whole)) return new Set()
  const parts = whole
    .split(/[,;|/()\n]+|\s[-–—]\s/)
    .map((p) => p.replace(/[^\p{L}\p{M}\s]+/gu, " ").replace(PLACE_KIND, " ").replace(/\s+/g, " ").trim())
    .filter((p) => p.length > 1)
  return new Set(parts)
}

/** True only when both locations are known and name the same place. Empty or unknown is never "same". */
export function sameLocation(a: string | null | undefined, b: string | null | undefined): boolean {
  const [x, y] = [places(a), places(b)]
  if ([...x].some((p) => y.has(p))) return true
  // Both only name a state or country ("Kerala"): the same text is still the same place.
  const [wholeA, wholeB] = [normaliseKey(a), normaliseKey(b)]
  return !!wholeA && wholeA === wholeB && !UNKNOWN_PLACE.test(wholeA)
}

/**
 * Score one candidate against one vacancy, 0-100. Role words in the vacancy title count most,
 * then skill words in the requirement details, then the same location. Closed vacancies and
 * pairs with nothing in common score 0 (never suggested).
 */
export function matchScore(candidate: MatchCandidate, vacancy: MatchVacancy): MatchResult {
  if (vacancy.status !== "open") return { score: 0, reasons: [] }
  const reasons: string[] = []
  let score = 0

  const role = matchTokens(candidate.jobRole)
  const title = matchTokens(vacancy.title)
  const requirements = matchTokens(vacancy.requirements)
  const roleInTitle = overlap(role, title)
  const roleInRequirements = overlap(role, requirements).filter((w) => !roleInTitle.includes(w))
  if (role.size && roleInTitle.length) {
    // Full role in the title is the strongest signal; a partial role still counts, scaled.
    score += Math.round(55 * (roleInTitle.length / role.size))
    reasons.push(`Role matches: ${roleInTitle.join(", ")}`)
  }
  if (roleInRequirements.length) {
    score += Math.min(15, roleInRequirements.length * 5)
    reasons.push(`Role in requirements: ${roleInRequirements.join(", ")}`)
  }

  const skills = matchTokens(candidate.skillsText)
  const skillHits = overlap(skills, new Set([...title, ...requirements])).filter((w) => !role.has(w))
  if (skillHits.length) {
    score += Math.min(20, skillHits.length * 5)
    reasons.push(`Skills mentioned: ${skillHits.slice(0, 6).join(", ")}`)
  }

  if (sameLocation(candidate.location, vacancy.location)) {
    score += 10
    reasons.push(`Same location: ${vacancy.location?.trim()}`)
  }

  return { score: Math.min(100, score), reasons }
}

/** Open vacancies that suit one candidate, best first. `excludeIds` = vacancies already submitted to. */
export function suggestedVacancies<T extends MatchVacancy>(
  candidate: MatchCandidate,
  vacancies: readonly T[],
  excludeIds: ReadonlySet<string> = new Set(),
  limit = 5,
) {
  return vacancies
    .filter((v) => !excludeIds.has(v.id))
    .map((vacancy) => ({ vacancy, ...matchScore(candidate, vacancy) }))
    .filter((x) => x.score > 0)
    .sort((a, b) => b.score - a.score || a.vacancy.title.localeCompare(b.vacancy.title) || a.vacancy.id.localeCompare(b.vacancy.id))
    .slice(0, limit)
}

/** Candidates who suit one vacancy, best first. `excludeIds` = candidates already submitted to it. */
export function suggestedCandidates<T extends MatchCandidate>(
  vacancy: MatchVacancy,
  candidates: readonly T[],
  excludeIds: ReadonlySet<string> = new Set(),
  limit = 5,
) {
  return candidates
    .filter((c) => !excludeIds.has(c.id))
    .map((candidate) => ({ candidate, ...matchScore(candidate, vacancy) }))
    .filter((x) => x.score > 0)
    .sort((a, b) => b.score - a.score || a.candidate.name.localeCompare(b.candidate.name) || a.candidate.id.localeCompare(b.candidate.id))
    .slice(0, limit)
}

/** Skill-ish text from a candidate's imported extra columns (keys naming skills/qualification/experience). */
export function skillsTextFromExtra(extra: Record<string, unknown> | null | undefined): string {
  if (!extra) return ""
  return Object.entries(extra)
    .filter(([k, v]) => /skill|qualif|experience|expertise|certificat|trade/i.test(k) && (typeof v === "string" || typeof v === "number"))
    .map(([, v]) => String(v))
    .join(" ")
}
