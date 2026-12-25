/** The candidate form fields a CV can fill, and the word lists its reader shares with the AI step. */

export const CV_FIELDS = ["name", "phone", "email", "jobRole", "location", "notes"] as const
export type CvFieldKey = (typeof CV_FIELDS)[number]
/** "high": copied from the CV. "low": likely, or a summary; the form shows "Please check". "missing": not found. */
export type CvConfidence = "high" | "low" | "missing"
export type CvFields = Record<CvFieldKey, string | null>

/** Words of a skills list or a section heading. A line holding one ("Manual testing", "Team Management") is never someone's name. */
const SKILL_OR_HEADING =
  /\b(testing|automation|regression|selenium|cypress|playwright|postman|jira|agile|scrum|javascript|typescript|python|java|react|angular|node|html|css|php|sql|excel|tally|word|powerpoint|photoshop|autocad|communication|management|leadership|team ?work|team player|problem solving|analysis|development|programming|support|services?|skills?|tools?|software|hardware|networking|databases?|maintenance|planning|accounting|billing|nursing|quality|assurance|training|technical|computer|microsoft|office|data|api|web|test cases?|bug tracking|reporting|experience|employment|education|qualifications?|declaration|references?|strengths?|hobbies|interests|personal|details|contact|career|objective|summary|profile|professional|history|gender|marital|nationality|languages?|certifications?|projects?|achievements?|competencies)\b/i
export const isSkillOrHeading = (line: string) => SKILL_OR_HEADING.test(line)

/** "Experience Sales Executive" (section heading merged with the title line) is not a job role. */
export function stripRoleSectionPrefix(role: string) {
  return role
    .replace(/^(?:work\s+)?(?:experience|employment(?:\s+history)?|profile|summary|objective|about(?:\s+me)?)\s*[:\-]?\s+/i, "")
    .trim()
}
