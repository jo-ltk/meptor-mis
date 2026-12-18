/**
 * QA50 - 50 entirely fictional candidate profiles for the end-to-end recruitment test campaign.
 * No real people: names are generated combinations, e-mails use the reserved .test TLD (RFC 2606), and phone numbers
 * use the UK Ofcom range reserved for drama/fiction (+44 7700 900000-900999), which is never assigned to subscribers.
 * Every record is traceable to the run: CRM ID "QA50-20261122-NNN" (imports) and the notes tag "[QA50-20261122]".
 */
export const RUN_ID = "QA50-20261122"
export const TAG = `[${RUN_ID}]`
export const DOMAIN = "meptor-qa50.test"

export type Scenario =
  | "hired"
  | "followup1"
  | "followup2"
  | "followup3"
  | "waiting"
  | "interview"
  | "rejected"
  | "failed"
  | "withdrawn"
  | "dup_invalid"

/** Real stage label in the application (DEFAULT_STAGES.candidate) each scenario is mapped to. Nothing is invented. */
export const TARGET_STAGE: Record<Scenario, string> = {
  hired: "Joined",
  followup1: "Contacted",
  followup2: "Contacted",
  followup3: "Contacted",
  waiting: "On Hold",
  interview: "Interview",
  rejected: "Rejected",
  failed: "Lost",
  withdrawn: "Not Interested",
  dup_invalid: "(archived)",
}

/** Ordered stage path used to walk a candidate forward, one supported transition at a time. */
export const PATH: Record<Exclude<Scenario, "dup_invalid">, string[]> = {
  hired: ["Contacted", "Screening", "Registered", "Suitable for Vacancy", "CV Shared", "Interview", "Selected", "Joined"],
  followup1: ["Contacted"],
  followup2: ["Contacted"],
  followup3: ["Contacted"],
  waiting: ["Contacted", "On Hold"],
  interview: ["Contacted", "Screening", "Registered", "Suitable for Vacancy", "CV Shared", "Interview"],
  rejected: ["Contacted", "Screening", "Rejected"],
  failed: ["Contacted", "Screening", "Lost"],
  withdrawn: ["Contacted", "Not Interested"],
}

export const REASON: Partial<Record<Scenario, string>> = {
  rejected: "Salary mismatch",
  failed: "Not a fit",
  withdrawn: "Candidate not interested",
}

export type Profile = {
  no: number
  code: string // C01..C50
  externalId: string | null // import rows only
  channel: "ui" | "import"
  scenario: Scenario
  name: string
  email: string
  phone: string
  jobRole: string
  skills: string
  experienceYears: number
  education: string
  location: string
  expectedSalary: string // INR per month
  source: string // lead source as the application knows it
  recruiter: string
  enquiryDate: string // ISO
  notes: string
}

const FIRST = [
  "Aarav",
  "Diya",
  "Rohan",
  "Meera",
  "Arjun",
  "Kavya",
  "Nikhil",
  "Sneha",
  "Vivek",
  "Anjali",
  "Rahul",
  "Pooja",
  "Siddharth",
  "Lakshmi",
  "Varun",
  "Nisha",
  "Kiran",
  "Divya",
  "Aditya",
  "Riya",
  "Manoj",
  "Asha",
  "Harish",
  "Gayathri",
  "Suresh",
  "Bhavana",
  "Ajay",
  "Revathi",
  "Deepak",
  "Swathi",
  "Naveen",
  "Keerthana",
  "Prakash",
  "Anupama",
  "Vishnu",
  "Malavika",
  "Sanjay",
  "Neethu",
  "Tarun",
  "Shruthi",
  "Abhinav",
  "Fathima",
  "Joel",
  "Mariam",
  "Gokul",
  "Athira",
  "Irfan",
  "Sreeja",
  "Kunal",
  "Tessa",
]
const LAST = [
  "Menon",
  "Nair",
  "Pillai",
  "Varma",
  "Iyer",
  "Kurian",
  "Thomas",
  "Rao",
  "Shetty",
  "Das",
  "Krishnan",
  "Joseph",
  "Mathew",
  "Reddy",
  "Kumar",
  "Pai",
  "Panicker",
  "Warrier",
  "George",
  "Hegde",
]
const ROLES = [
  "Welder",
  "Electrician",
  "Staff Nurse",
  "Accountant",
  "HVAC Technician",
  "Civil Site Engineer",
  "Sales Executive",
  "Data Entry Operator",
  "Plumber",
  "Pipe Fitter",
  "Warehouse Supervisor",
  "Front Office Executive",
  "Driver (HMV)",
  "Chef de Partie",
  "Medical Lab Technician",
]
const SKILLS = [
  "TIG/MIG welding; blueprint reading",
  "LV panel wiring; PLC basics",
  "ICU care; BLS certified",
  "Tally ERP; GST filing",
  "Chiller servicing; brazing",
  "AutoCAD; site supervision",
  "B2B sales; CRM",
  "Typing 45 wpm; MS Excel",
  "Pipe threading; sanitary fittings",
  "Isometric drawings; hydro testing",
  "Inventory control; SAP MM",
  "Guest relations; PMS Opera",
  "GCC licence; route planning",
  "Continental cuisine; HACCP",
  "Phlebotomy; haematology analysers",
]
const EDU = [
  "ITI Welder",
  "ITI Electrician",
  "B.Sc Nursing",
  "B.Com",
  "Diploma Mechanical",
  "B.Tech Civil",
  "MBA Marketing",
  "Plus Two",
  "ITI Plumber",
  "Diploma Mechanical",
  "B.Com",
  "BHM",
  "SSLC",
  "Diploma Culinary Arts",
  "DMLT",
]
const LOC = ["Kochi", "Thrissur", "Kozhikode", "Thiruvananthapuram", "Kollam", "Kannur", "Palakkad", "Alappuzha", "Kottayam", "Malappuram"]
const SOURCES = ["Google Ads", "Meta Ads", "Website", "Referral", "Walk-in", "Other"]
export const RECRUITERS = ["QA Recruiter Anu", "QA Recruiter Basil", "QA Recruiter Chitra"]

function scenarioFor(no: number): Scenario {
  if (no === 1) return "hired"
  if (no === 2) return "interview"
  if (no === 3) return "rejected"
  if (no === 4) return "withdrawn"
  if (no === 5 || no === 6) return "dup_invalid"
  if (no <= 13) return "hired" // 7-13 (7) -> 8 hired with C01
  if (no <= 19) return "followup1" // 14-19 (6)
  if (no <= 24) return "followup2" // 20-24 (5)
  if (no <= 29) return "followup3" // 25-29 (5)
  if (no <= 34) return "waiting" // 30-34 (5)
  if (no <= 38) return "interview" // 35-38 (4) -> 5 with C02
  if (no <= 42) return "rejected" // 39-42 (4) -> 5 with C03
  if (no <= 46) return "failed" // 43-46 (4)
  if (no <= 48) return "withdrawn" // 47-48 (2) -> 3 with C04
  return "dup_invalid" // 49-50 -> 4 with C05, C06
}

/** Deterministic ISO date, `daysAgo` days before the anchor (the campaign date in Asia/Kolkata). */
export function isoDaysAgo(daysAgo: number, anchor = "2026-11-22") {
  const d = new Date(`${anchor}T00:00:00Z`)
  d.setUTCDate(d.getUTCDate() - daysAgo)
  return d.toISOString().slice(0, 10)
}

const pad = (n: number, w = 3) => String(n).padStart(w, "0")

export function buildProfiles(): Profile[] {
  const out: Profile[] = []
  for (let no = 1; no <= 50; no++) {
    const first = FIRST[no - 1]
    const last = LAST[(no * 7) % LAST.length]
    const r = (no * 5) % ROLES.length
    const scenario = scenarioFor(no)
    const code = `C${pad(no, 2)}`
    let name = `${first} ${last}`
    // Unicode, apostrophes, accents and a stored-XSS probe are exercised on purpose.
    if (no === 8) name = "Ananya D'Souza"
    if (no === 9) name = "Zoë Fernandes-Pereira"
    if (no === 10) name = "ശ്രീലക്ഷ്മി Nair" // Malayalam script
    if (no === 11) name = "முருகன் Selvam" // Tamil script
    if (no === 6) name = `<img src=x onerror=alert(1)> QA Probe`
    const notesBase = `${TAG} ${code} scenario=${scenario}. Skills: ${SKILLS[r]}. Experience: ${(no % 12) + 1} yrs. Education: ${EDU[r]}. Expected salary: INR ${(18 + (no % 9) * 4) * 1000}/month.`
    out.push({
      no,
      code,
      externalId: no <= 6 ? null : `${RUN_ID}-${pad(no)}`,
      channel: no <= 6 ? "ui" : "import",
      scenario,
      name,
      email: `${first.toLowerCase()}.${last.toLowerCase()}.${pad(no)}@${DOMAIN}`,
      phone: `+44 7700 900${pad(no)}`,
      jobRole: ROLES[r],
      skills: SKILLS[r],
      experienceYears: (no % 12) + 1,
      education: EDU[r],
      location: LOC[no % LOC.length],
      expectedSalary: String((18 + (no % 9) * 4) * 1000),
      source: SOURCES[no % SOURCES.length],
      recruiter: RECRUITERS[no % RECRUITERS.length],
      enquiryDate: isoDaysAgo(60 - no), // 2026-09-24 .. 2026-11-12, oldest first
      notes: no === 12 ? `${notesBase} ${"Long note to test storage and rendering. ".repeat(60)}`.slice(0, 3900) : notesBase,
    })
  }
  // C05: same person as C02 re-entered with the phone in another format -> duplicate gate must fire.
  out[4].phone = out[1].phone.replace("+44 ", "0044-").replace(/ /g, "")
  out[4].email = out[1].email.toUpperCase()
  // C49: imported WITH a CRM ID but the same e-mail as UI candidate C01 (does the importer notice?).
  out[48].email = out[0].email
  // C50: imported WITHOUT a CRM ID and with C03's phone in national format -> "possible duplicate".
  out[49].externalId = null
  out[49].phone = `07700 900${pad(3)}`
  return out
}
