/**
 * Instant, local CV field extraction (no AI, no network) – the fast path.
 *
 * Pattern follows maintained open-source resume parsers (leverparser / pyresparser style):
 * contact details by regex, name from the first lines, sections split on headings, skills and
 * qualifications matched from their sections. This runs in well under a millisecond on typical
 * CV text, so most CVs never wait for (or get sent to) an AI model at all. The AI is only
 * asked for fields this pass could not find (see service.ts).
 *
 * Every value is copied from the CV text itself, so confidence is "high" except notes,
 * which is assembled from copied lines and still marked "low" for staff to check.
 */
import { phoneProblem } from "@/lib/phone"
import { CV_FIELDS, stripRoleSectionPrefix, type CvConfidence, type CvFieldKey, type CvFields } from "./fields"

const EMAIL_RE = /[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}/
const LABELLED_PHONE = /(?:phone|mobile|contact|tel|whatsapp|cell)\s*(?:no\.?|number)?\s*[:\-]?\s*(\+?\d[\d\s().\-/]{7,}\d)/i
const INDIAN_MOBILE = /(?:\+91[\s\-]?|91[\s\-]|0)?[6-9]\d{4}[\s\-]?\d{5}\b/
const INTL_PHONE = /\+\d{1,3}[\s\-]?\(?\d{2,4}\)?[\s\-]?\d{3,4}[\s\-]?\d{3,4}\b/

const SECTION_RE =
  /^(summary|profile|objective|about|experience|work experience|employment|education|qualifications?|skills?|technical skills|key skills|core competencies|certifications?|languages?|projects?|achievements?|references?|personal details|contact)\b[:\-]?$/i
const TITLE_WORDS =
  /\b(nurse|doctor|engineer|developer|manager|executive|accountant|teacher|driver|technician|supervisor|assistant|analyst|designer|consultant|officer|operator|sales|marketing|hr|human resources|receptionist|pharmacist|electrician|plumber|welder|cook|chef|waiter|cashier|clerk|administrator|coordinator|specialist|lead|head|director|fresher|trainee|intern|caregiver|housekeeping|security guard|data entry|telecaller|customer support|business development|tester|programmer|recruiter|architect|carpenter|mason|painter|mechanic|fitter|helper|packer|storekeeper|surveyor|foreman|lecturer|librarian|physiotherapist|radiographer|counsellor|content writer|graphic artist)\b/i
const DEGREE_RE =
  /\b(b\.?\s?sc|m\.?\s?sc|b\.?\s?tech|m\.?\s?tech|b\.?\s?com|m\.?\s?com|bba|mba|bca|mca|b\.?\s?a\b|m\.?\s?a\b|diploma|iti|gnm|anm|b\.?\s?pharm|mbbs|bds|ph\.?\s?d|higher secondary|plus two|sslc|hsc|degree|bachelor|master)\b/i
const PLACES =
  /\b(kochi|ernakulam|thiruvananthapuram|trivandrum|kozhikode|calicut|thrissur|kollam|palakkad|kannur|kottayam|alappuzha|malappuram|muvattupuzha|kerala|bengaluru|bangalore|chennai|mumbai|delhi|hyderabad|pune|coimbatore|madurai|mysuru|mangaluru|dubai|abu dhabi|sharjah|doha|riyadh|jeddah|kuwait|muscat|india|uae|qatar|saudi arabia|oman|kuwait)\b/i

function cleanLine(l: string) {
  return l.replace(/[|•·]/g, " ").replace(/\s+/g, " ").trim()
}
function titleCase(s: string) {
  return s === s.toUpperCase() ? s.toLowerCase().replace(/\b\w/g, (c) => c.toUpperCase()) : s
}
/** Words of a postal address: "Test City" or "Gandhi Nagar" at the top of a CV is where someone lives, not who they are. */
const ADDRESS_WORDS = /\b(city|town|village|district|state|road|street|lane|avenue|nagar|colony|junction|apartments?|villa|house|post|pin|taluk|county)\b/i

function isNameLine(l: string) {
  if (l.length < 3 || l.length > 60) return false
  if (/@|\d|https?:|www\.|linkedin/i.test(l)) return false
  if (SECTION_RE.test(l) || TITLE_WORDS.test(l) || ADDRESS_WORDS.test(l) || PLACES.test(l)) return false
  if (/\b(curriculum vitae|resume|cv|profile)\b/i.test(l)) return false
  const words = l.split(/\s+/)
  return words.length >= 2 && words.length <= 5 && words.every((w) => /^[A-Za-z][A-Za-z.'-]*$/.test(w))
}

/** The text after "<label>:" at the start of a line, tidied; null when there is none or it is too long to be a value. */
function labelled(text: string, label: string, max: number): string | null {
  const value = new RegExp(`(?:^|\\n)[ \\t|•·*-]*(?:${label})\\s*(?::|\\s[-–]\\s)[ \\t]*([^\\n]+)`, "i").exec(text)?.[1]
  const clean = value ? cleanLine(value.split(/\s+\|\s+|\t/)[0]).replace(/[,;.]+$/, "") : ""
  return clean.length >= 2 && clean.length <= max ? clean : null
}
const labelledLine = (lines: string[], label: string) =>
  lines.find((l) => new RegExp(`^(?:${label})\\s*:\\s*\\S`, "i").test(l) && l.length <= 200)

function findPhone(text: string): string | null {
  const candidates = [LABELLED_PHONE.exec(text)?.[1], INDIAN_MOBILE.exec(text)?.[0], INTL_PHONE.exec(text)?.[0]]
  for (const c of candidates) {
    if (!c) continue
    const phone = c.replace(/[\s\-/]+/g, " ").trim()
    const digits = phone.replace(/\D/g, "")
    if (digits.length >= 10 && digits.length <= 15 && !phoneProblem(phone)) return phone
  }
  return null
}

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
  const lines = cvText.split("\n").map(cleanLine).filter(Boolean)
  const fields: CvFields = { name: null, phone: null, email: null, jobRole: null, location: null, notes: null }

  fields.email = EMAIL_RE.exec(cvText)?.[0].toLowerCase() ?? null
  fields.phone = findPhone(cvText)

  // Name: a labelled name wins, else the first name-shaped line near the top.
  // True when the name is only a guess from the layout that nothing else in the CV supports: shown as "check it".
  let guessedName = false
  // What a label names is taken as written: it need not look like a dictionary name, job or town.
  const labelledName = labelled(cvText, "(?:full |candidate(?:'s)? |applicant )?name|name of (?:the )?(?:candidate|applicant)|candidate", 60)
  if (labelledName && /\p{L}{2}/u.test(labelledName) && !labelledName.includes("@")) fields.name = titleCase(labelledName)
  else {
    // "Asha Nair - Staff Nurse" / "Asha Nair, Kochi": the name is the first part of the line.
    const heads = lines.slice(0, 12).map((l) => l.split(/\s+[-–—]\s+|,\s+/)[0])
    const names = heads.map((text, at) => ({ text, at })).filter((h) => isNameLine(h.text))
    // The e-mail address usually carries the person's name: a line that shares a word with it beats an earlier one.
    const mailbox = fields.email?.split("@")[0].replace(/[^a-z]/g, "") ?? ""
    const inEmail = names.find((h) => h.text.toLowerCase().split(/[\s.'-]+/).some((w) => w.length >= 3 && mailbox.includes(w)))
    const pick = inEmail ?? names[0]
    if (pick) {
      fields.name = titleCase(pick.text)
      guessedName = !inEmail && pick.at > 0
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

  // Location: labelled address/location, else a short line naming a known place.
  fields.location = labelled(cvText, "(?:current |present |permanent |home |preferred )?(?:address|location|city)|place|residence", 120)
  const labelledLoc = /(?:address|location|city|place)\s*[:\-]\s*([^\n]{3,120})/i.exec(cvText)?.[1]
  if (!fields.location && labelledLoc && PLACES.test(labelledLoc)) fields.location = cleanLine(labelledLoc).slice(0, 180)
  if (!fields.location) {
    const loc = lines.slice(0, 12).find((l) => l.length <= 80 && PLACES.test(l) && !/@|phone|mobile/i.test(l) && !TITLE_WORDS.test(l))
    if (loc)
      fields.location = loc
        .replace(/^(address|location)\s*[:\-]\s*/i, "")
        .replace(/\s+open to\b.*$/i, "")
        .slice(0, 180)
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
    confidence[k] = !fields[k] ? "missing" : k === "notes" || (k === "name" && guessedName) ? "low" : "high"
  return { fields, confidence }
}

/** Fields still worth asking the AI for. */
export function missingFields(fields: CvFields): CvFieldKey[] {
  return CV_FIELDS.filter((k) => !fields[k])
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
