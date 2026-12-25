/**
 * Instant, local CV field extraction (no AI, no network) – the fast path.
 *
 * Pattern follows maintained open-source resume parsers (leverparser / pyresparser style):
 * contact details by regex, name from the first lines, sections split on headings, skills and
 * qualifications matched from their sections. This runs in well under a millisecond on typical
 * CV text, so most CVs never wait for (or get sent to) an AI model at all. The AI is only
 * asked for fields this pass could not find (see drop-to-fill/ask-ai.ts).
 *
 * Every value is copied from the CV text itself, so confidence is "high" except notes,
 * which is assembled from copied lines and still marked "low" for staff to check, and a name that is
 * only a guess from its position.
 */
import { isPlaceholderPhone, phoneProblem, phoneShapeProblem, plainDigits } from "@/lib/phone"
import { CV_FIELDS, isSkillOrHeading, stripRoleSectionPrefix, type CvConfidence, type CvFieldKey, type CvFields } from "./fields"

export const EMAIL_RE = /[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}/
const LABELLED_PHONE = /(?:phone|mobile|contact|tel|whatsapp|cell)\s*(?:no\.?|number)?\s*[:\-]?\s*(\+?\(?\d[\d\s().\-/]{7,}\d)/gi
/** A label followed by any number on the same line, whole or not: "Mobile: 99999 9994" has a digit missing and is still the phone line. */
const LABELLED_DIGITS = /(?:phone|mobile|contact|tel|whatsapp|cell)\s*(?:no\.?|number)?\s*[:\-]?\s*(\+?\(?\d[\d ().\-/]{4,}\d)/gi
/** Whole numbers only: ten digits out of a longer run would be a different number. */
const INDIAN_MOBILE = /(?<!\d)(?:\+91[\s\-.]?|91[\s\-.]|0)?[6-9]\d{4}[\s\-.]?\d{5}(?!\d)/g
const INTL_PHONE = /(?:\+|00)\d{1,3}[\s\-.]?\(?\d{2,4}\)?[\s\-.]?\d{3,4}[\s\-.]?\d{3,4}\b/g
/** Any digit run with phone separators: dotted/grouped mobiles, "(0484) 234 5678", "+91 (0)98…". */
const GENERIC_PHONE = /\+?\(?\d[\d\s().\-/]{8,}\d/g

const SECTION_RE =
  /^(summary|profile|objective|about|experience|work experience|employment|education|qualifications?|skills?|technical skills|key skills|core competencies|certifications?|languages?|projects?|achievements?|references?|personal details|contact)\b[:\-]?$/i
export const TITLE_WORDS =
  /\b(nurse|doctor|engineer|developer|manager|executive|accountant|teacher|driver|technician|supervisor|assistant|analyst|designer|consultant|officer|operator|sales|marketing|hr|human resources|receptionist|pharmacist|electrician|plumber|welder|cook|chef|waiter|cashier|clerk|administrator|coordinator|specialist|lead|head|director|fresher|trainee|intern|caregiver|housekeeping|security guard|data entry|telecaller|customer support|business development|tester|programmer|recruiter|architect|carpenter|mason|painter|mechanic|fitter|helper|packer|storekeeper|surveyor|foreman|lecturer|librarian|physiotherapist|radiographer|counsellor|content writer|graphic artist)\b/i
const DEGREE_RE =
  /\b(b\.?\s?sc|m\.?\s?sc|b\.?\s?tech|m\.?\s?tech|b\.?\s?com|m\.?\s?com|bba|mba|bca|mca|b\.?\s?a\b|m\.?\s?a\b|diploma|iti|gnm|anm|b\.?\s?pharm|mbbs|bds|ph\.?\s?d|higher secondary|plus two|sslc|hsc|degree|bachelor|master)\b/i
export const PLACES =
  /\b(kochi|ernakulam|thiruvananthapuram|trivandrum|kozhikode|calicut|thrissur|kollam|palakkad|kannur|kottayam|alappuzha|malappuram|muvattupuzha|aluva|angamaly|perumbavoor|kakkanad|edappally|thodupuzha|idukki|wayanad|kasaragod|pathanamthitta|kerala|bengaluru|bangalore|chennai|mumbai|delhi|hyderabad|pune|coimbatore|madurai|mysuru|mangaluru|dubai|abu dhabi|sharjah|doha|riyadh|jeddah|kuwait|muscat|india|uae|qatar|saudi arabia|oman|kuwait)\b/i

/** Words of a sentence: a line with one of these talks about a place, it is not itself an address. */
const SENTENCE =
  /\b(?:i|we|am|is|are|my|in|from|for|need(?:ed|s)?|want(?:ed)?|required?|looking|hiring|vacanc(?:y|ies)|job|salary|experience|years?|call)\b/i
/** "Hi, I am Anu Thomas, staff nurse…": who a message says it is from. The name has to start with a capital. */
const INTRODUCED =
  /(?:\b[Ii] am|\b[Ii]['’]m|\b[Tt]his is|\b[Mm]yself|\b[Mm]y name is)[ \t]+(\p{Lu}[\p{L}.'’-]*(?:[ \t]+\p{Lu}[\p{L}.'’-]*){0,3})/u
/** A full stop after a whole word ends the name ("Ravi Kumar. I am …"); after an initial or "Dr" it does not. */
export const upToFullStop = (name: string) => name.split(/(?<=\p{L}{3})\.(?:\s|$)/u)[0]
/** The known place named in a text, with a capital. */
export const placeIn = (text: string) => PLACES.exec(text)?.[0].replace(/(?<!\p{L})\p{Ll}/gu, (c) => c.toUpperCase()) ?? null

function cleanLine(l: string) {
  return l.replace(/[|•·]/g, " ").replace(/\s+/g, " ").trim()
}
export function titleCase(s: string) {
  // A reference such as "QA-HUNT-22" keeps its capitals.
  return s === s.toUpperCase() && !/\d/.test(s) ? s.toLowerCase().replace(/\b\w/g, (c) => c.toUpperCase()) : s
}
/** Words of a postal address: "Test City" or "Gandhi Nagar" at the top of a CV is where someone lives, not who they are. */
const ADDRESS_WORDS = /\b(city|town|village|district|state|road|street|lane|avenue|nagar|colony|junction|apartments?|villa|house|post|pin|taluk|county)\b/i

const CV_HEADING = /\b(curriculum vitae|resume|cv|bio-?data)\b/i
/** The sections a CV body starts with. Names come before them; what follows ("Manual testing" under Skills) is not one. */
const BODY_SECTION =
  /^(work |professional |technical |key |core )?(experience|employment|education|qualifications?|skills?|competencies|certifications?|languages?|projects?|achievements?|references?)\b[:\-]?$/i
const isNotAPerson = (l: string) =>
  SECTION_RE.test(l) || TITLE_WORDS.test(l) || ADDRESS_WORDS.test(l) || PLACES.test(l) || isSkillOrHeading(l)

/** The line a CV opens with, when it could be how the person is identified even though it is not shaped like a name ("Priya", "QA-22"). */
function isProminentLine(l: string) {
  if (l.length < 3 || l.length > 60 || l.split(/\s+/).length > 5) return false
  if (!/^\p{Lu}/u.test(l) || !/\p{L}{2}/u.test(l) || /[@:]|https?|www\./i.test(l) || /\b(page|confidential|date)\b/i.test(l)) return false
  return !isNotAPerson(l)
}

export function isNameLine(l: string) {
  if (l.length < 3 || l.length > 60) return false
  if (/@|\d|https?:|www\.|linkedin/i.test(l)) return false
  if (isNotAPerson(l) || CV_HEADING.test(l)) return false
  const words = l.split(/\s+/)
  return words.length >= 2 && words.length <= 5 && words.every((w) => /^[A-Za-z][A-Za-z.'-]*$/.test(w))
}

/** The text after "<label>:" at the start of a line, tidied; null when there is none or it is too long to be a value. */
export function labelled(text: string, label: string, max: number): string | null {
  const value = new RegExp(`(?:^|\\n)[ \\t|•·*-]*(?:${label})\\s*(?::|\\s[-–]\\s)[ \\t]*([^\\n]+)`, "i").exec(text)?.[1]
  const clean = value ? cleanLine(value.split(/\s+\|\s+|\t/)[0]).replace(/[,;.]+$/, "") : ""
  return clean.length >= 2 && clean.length <= max ? clean : null
}
const labelledLine = (lines: string[], label: string) =>
  lines.find((l) => new RegExp(`^(?:${label})\\s*:\\s*\\S`, "i").test(l) && l.length <= 200)

export function findPhone(text: string): string | null {
  // Every match of every pattern, best first: a labelled number beats a bare one, and a real
  // number beats a placeholder-shaped one. A placeholder printed on the CV (9999999994) is
  // still copied — staff see and correct it in the form, which refuses to save it —
  // instead of the field silently counting as missing. Shape is checked, not placeholder-ness.
  const seen = new Set<string>()
  const candidates: { phone: string; score: number }[] = []
  const patterns: [RegExp, number][] = [
    [LABELLED_PHONE, 0],
    [INDIAN_MOBILE, 1],
    [INTL_PHONE, 2],
    [GENERIC_PHONE, 3],
  ]
  for (const [re, rank] of patterns) {
    for (const m of text.matchAll(re)) {
      // "+91 (0)98765 43210": the bracketed trunk 0 is not part of the number.
      // "salary 18000-20000" is a range, not a number to call.
      if (rank === 3 && /^[1-5]\d{4}\s*-\s*\d{5}$/.test(m[0])) continue
      const phone = (m[1] ?? m[0]).replace(/\(0\)/g, " ").replace(/[\s\-/]+/g, " ").trim()
      const digits = phone.replace(/\D/g, "")
      if (digits.length < 10 || digits.length > 15 || phoneShapeProblem(phone)) continue
      if (seen.has(digits)) continue
      seen.add(digits)
      candidates.push({ phone, score: rank * 2 + (isPlaceholderPhone(phone) ? 1 : 0) })
    }
  }
  return candidates.sort((a, b) => a.score - b.score)[0]?.phone ?? brokenPhone(text)
}

/** A number that is on the CV but cannot be right (a digit missing or too many), as printed: staff correct it, "Apply" waits for that. */
function brokenPhone(text: string): string | null {
  const tidy = (v: string) => v.replace(/[\s\-/]+/g, " ").trim()
  for (const m of text.matchAll(LABELLED_DIGITS)) return tidy(m[1])
  for (const m of text.matchAll(/(?<![\d+])\+?[6-9]\d(?:[ .-]?\d){7,12}(?!\d)/g)) return tidy(m[0])
  return null
}

/** Longer than this is a document, not a message. */
const MESSAGE_MAX = 600
/** Somebody who wants staff, not a job. */
const HIRING = /\b(?:need(?:ed|s)?|required?|wanted|hiring|vacanc(?:y|ies)|looking for (?!(?:an?\s+)?(?:job|work)\b))/i

function sectionLines(lines: string[], names: RegExp, max = 4): string[] {
  const out: string[] = []
  let inside = false
  for (const raw of lines) {
    const l = cleanLine(raw)
    if (!l) continue
    if (SECTION_RE.test(l)) {
      inside = names.test(l)
      continue
    }
    if (inside) {
      out.push(l)
      if (out.length >= max) break
    }
  }
  return out
}

/** Extract what regex/heuristics can, instantly. Missing fields stay null for the AI pass. */
export function heuristicFields(cvText: string): { fields: CvFields; confidence: Record<CvFieldKey, CvConfidence> } {
  cvText = plainDigits(cvText)
  const lines = cvText.split("\n").map(cleanLine).filter(Boolean)
  const fields: CvFields = { name: null, phone: null, email: null, jobRole: null, location: null, notes: null }

  fields.email = EMAIL_RE.exec(cvText)?.[0].toLowerCase() ?? null
  fields.phone = findPhone(cvText)

  // Name: a labelled name wins, else the first name-shaped line near the top.
  // True when the name is only a guess from the layout that nothing else in the CV supports: shown as "check it".
  let guessedName = false
  let guessedPlace = false
  // What a label names is taken as written: it need not look like a dictionary name, job or town.
  const labelledName = labelled(cvText, "(?:full |candidate(?:'s)? |applicant )?name|name of (?:the )?(?:candidate|applicant)|candidate", 60)
  if (labelledName && /\p{L}{2}/u.test(labelledName) && !labelledName.includes("@")) fields.name = titleCase(labelledName)
  const introduced = !fields.name && cvText.length <= MESSAGE_MAX ? upToFullStop(INTRODUCED.exec(cvText)?.[1] ?? "") : ""
  if (introduced && !isNotAPerson(introduced)) fields.name = titleCase(introduced)
  if (!fields.name) {
    // "Asha Nair - Staff Nurse" / "Asha Nair, Kochi": the name is the first part of the line.
    const heads = lines.slice(0, 12).map((l) => l.split(/\s+[-–—]\s+|,\s+/)[0])
    const body = lines.findIndex((l) => BODY_SECTION.test(l))
    const all = heads.map((text, at) => ({ text, at })).filter((h) => isNameLine(h.text))
    const names = body < 0 ? all : all.filter((h) => h.at < body)
    const top = heads.findIndex((l) => !CV_HEADING.test(l))
    const first = top >= 0 && isProminentLine(heads[top]) ? { text: heads[top], at: top } : undefined
    // The e-mail address usually carries the person's name: a line that shares a word with it beats an earlier one.
    const mailbox = fields.email?.split("@")[0].replace(/[^a-z]/g, "") ?? ""
    const inEmail = all.find((h) => h.text.toLowerCase().split(/[\s.'-]+/).some((w) => w.length >= 3 && mailbox.includes(w)))
    const pick = inEmail ?? first ?? names[0] ?? all[0]
    if (pick) {
      fields.name = titleCase(pick.text)
      guessedName = !inEmail && (pick.at > top || !isNameLine(pick.text))
    }
  }

  // Job role: labelled, else a title-shaped line right under the name, else "experience as X".
  const statedRole = labelled(
    cvText,
    "(?:post |position |role |job )?(?:applying|applied) for|(?:current |desired |preferred |target )?(?:job )?(?:role|title|position)|designation|occupation|profession",
    80,
  )
  if (statedRole) fields.jobRole = stripRoleSectionPrefix(statedRole).slice(0, 180) || null
  const labelledRole =
    /(?:applying for|applied for|objective|current role|designation|job title|position)\s*[:\-]\s*([^\n]{3,80})/i.exec(cvText)?.[1]
  if (!fields.jobRole && labelledRole && TITLE_WORDS.test(labelledRole)) fields.jobRole = stripRoleSectionPrefix(cleanLine(labelledRole)).slice(0, 180)
  if (!fields.jobRole) {
    const nameIdx = fields.name ? lines.findIndex((l) => titleCase(l) === fields.name) : -1
    const near = lines.slice(Math.max(0, nameIdx), Math.max(0, nameIdx) + 5)
    const title = near.find((l) => l !== lines[nameIdx] && l.length <= 80 && TITLE_WORDS.test(l) && !/@|\d{5,}/.test(l))
    if (title)
      fields.jobRole = stripRoleSectionPrefix(title)
        .replace(/\s*[-–|]\s*.*$/, "")
        .replace(new RegExp(`\\s+(${PLACES.source.slice(3, -3)})(,.*)?$`, "i"), "")
        .trim()
        .slice(0, 180)
  }
  if (!fields.jobRole) {
    const asRole = /\b(?:experience|working|worked)\s+as\s+(?:a\s+|an\s+)?([A-Za-z][A-Za-z /&-]{2,60})/i.exec(cvText)?.[1]
    if (asRole && TITLE_WORDS.test(asRole)) fields.jobRole = stripRoleSectionPrefix(titleCase(cleanLine(asRole))).slice(0, 180)
  }

  // "electrician, 5 years experience" / "a job as electrician": the title inside a short message.
  if (!fields.jobRole && cvText.length <= MESSAGE_MAX && !HIRING.test(cvText)) {
    const said =
      /\b(?:job|work|vacancy|position)\s+(?:as|of)\s+(?:an?\s+)?([a-z][a-z ]{2,40}?)(?=\s+(?:in|at|near|from|with)\b|[,.;\n]|$)/i.exec(cvText)?.[1] ??
      cvText.split(/[,;.\n]/).map((x) => x.trim()).find((x) => x.length <= 80 && TITLE_WORDS.test(x))?.split(/\s+(?:in|at|near|from|with)\s/i)[0]
    if (said && TITLE_WORDS.test(said) && !SENTENCE.test(said)) fields.jobRole = said.replace(/(?<!\p{L})\p{Ll}/gu, (c) => c.toUpperCase())
  }

  // Location: labelled address/location, else a short line naming a known place.
  fields.location = labelled(cvText, "(?:current |present |permanent |home |preferred )?(?:address|location|city)|place|residence", 120)
  const labelledLoc = /(?:address|location|city|place)\s*[:\-]\s*([^\n]{3,120})/i.exec(cvText)?.[1]
  if (!fields.location && labelledLoc && PLACES.test(labelledLoc)) fields.location = cleanLine(labelledLoc).slice(0, 180)
  if (!fields.location) {
    const loc = lines.slice(0, 12).find((l) => l.length <= 80 && PLACES.test(l) && !/@|phone|mobile/i.test(l) && !TITLE_WORDS.test(l))
    // Any other town is only recognisable by what it calls itself: "Test City", "Gandhi Nagar".
    const town = lines.slice(0, 6).find((l) => /^\p{Lu}[\p{L}.' -]{1,40}\s(city|town|village|nagar|colony|junction)$/iu.test(l) && !isSkillOrHeading(l))
    // Only the place out of a sentence ("Need 3 nurses in Kochi, salary 25000"), never the whole of it.
    if (loc && SENTENCE.test(loc)) fields.location = placeIn(loc)
    else if (loc ?? town)
      fields.location = (loc ?? town)!
        .replace(/^(address|location)\s*[:\-]\s*/i, "")
        .replace(/\s+open to\b.*$/i, "")
        .slice(0, 180)
    else if (cvText.length <= MESSAGE_MAX) {
      fields.location = placeIn(cvText.replace(EMAIL_RE, " "))
      guessedPlace = !!fields.location
    }
  }

  // Notes: copied qualification / experience / skills lines (max 3), never invented.
  const noteLines: string[] = []
  const exp = lines.find((l) => /\b\d+(\.\d+)?\+?\s*(years?|yrs?)\b[^.\n]*\bexperience\b/i.test(l) && l.length <= 160)
  if (exp) noteLines.push(exp)
  const degree = lines.find((l) => DEGREE_RE.test(l) && l.length <= 160 && l !== exp)
  if (degree) noteLines.push(degree)
  const skills = sectionLines(lines, /skills|competencies/i, 2).filter((l) => l.length <= 200)
  // "Skills: Excel, Tally" on one line has no heading of its own.
  for (const label of ["(?:total |work )?experience", "(?:highest )?(?:qualifications?|education)", "(?:key |technical )?skills"]) {
    const line = labelledLine(lines, label)
    if (line && noteLines.length < 3 && !noteLines.includes(line)) noteLines.push(line)
  }
  for (const s of skills) if (noteLines.length < 3 && !noteLines.includes(s)) noteLines.push(s)
  if (noteLines.length) fields.notes = noteLines.slice(0, 3).join("\n").slice(0, 4000)

  const confidence = {} as Record<CvFieldKey, CvConfidence>
  for (const k of CV_FIELDS)
    confidence[k] =
      !fields[k]
        ? "missing"
        : k === "notes" || (k === "name" && guessedName) || (k === "location" && guessedPlace) || (k === "phone" && !!phoneProblem(fields.phone!))
          ? "low"
          : "high"
  return { fields, confidence }
}

/**
 * The slice of CV text worth sending to the AI: the head (contact/title/location live there)
 * plus skills/experience/education sections when notes are missing. Far smaller than the
 * whole CV, so the model answers much faster.
 */
export function aiSlice(cvText: string, missing: CvFieldKey[]): string {
  const head = cvText.slice(0, 3500)
  if (!missing.includes("notes") || cvText.length <= 3500) return head
  const lines = cvText.split("\n")
  const extra = [
    ...sectionLines(lines, /skills|competencies/i, 6),
    ...sectionLines(lines, /experience|employment/i, 6),
    ...sectionLines(lines, /education|qualifications/i, 4),
  ].join("\n")
  return extra ? `${head}\n${extra}`.slice(0, 6500) : head
}
