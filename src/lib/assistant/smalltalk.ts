/**
 * Greetings and small talk ("Hi", "Thanks", "Good morning", "How are you?") get a normal conversational
 * reply – they never trigger a database search. `smallTalkReply` is used when no AI model is available.
 */

const CLAUSES = [
  /^(hi|hii+|hello+|hey+|hiya|yo|howdy|greetings|namaste)( there| all| team| meptor| assistant| ai| bot)?$/,
  /^good (morning|afternoon|evening|day|night)( to you)?( there| team| meptor)?$/,
  /^(how are you|how r u|how are you doing|how is it going|hows it going|how's it going|how do you do|what's up|whats up|sup)( today)?$/,
  /^(thanks|thank you|thankyou|thx|ty|many thanks|cheers)( so much| a lot| very much| again)?$/,
  /^(ok|okay|cool|great|nice|awesome|perfect|got it|sounds good|alright|fine)$/,
  /^(bye|goodbye|see you|see ya|take care|good bye)( later| soon)?$/,
  /^(who are you|what can you do|what do you do|help)$/,
  /^(i am|i'm) (good|fine|great|well)( too| thanks| thank you)?$/,
]

function clauses(text: string) {
  return text
    .toLowerCase()
    .replace(/[\u{1F300}-\u{1FAFF}\u{2600}-\u{27BF}]/gu, " ")
    .split(/[.!?,;\n]+/)
    .map((c) =>
      c
        .replace(/[^a-z' ]/g, " ")
        .replace(/\s+/g, " ")
        .trim(),
    )
    .filter(Boolean)
}

export function isSmallTalk(text: string): boolean {
  if (text.length > 120) return false
  const parts = clauses(text)
  return parts.length > 0 && parts.every((p) => CLAUSES.some((re) => re.test(p)))
}

const CAPABILITIES =
  "I can find candidates, employers and HR service enquiries by name, look up Business Development quotations, work orders, invoices and payments by number or company, summarise recruitment performance, income and the Weekly / Monthly MIS, and explain step by step how to do things in Meptor MIS (like adding a user or importing Excel)."

export function smallTalkReply(text: string): string {
  const parts = clauses(text).join(" ")
  if (/\b(thanks|thank you|thankyou|thx|ty|cheers)\b/.test(parts))
    return "You're welcome! Let me know if there's anything else you'd like to check in the MIS."
  if (/\b(bye|goodbye|see you|see ya|take care)\b/.test(parts)) return "Goodbye! I'm here whenever you need MIS information."
  if (/\bhow are you|how r u|how is it going|hows it going|how's it going|how do you do\b/.test(parts))
    return `I'm doing well, thank you for asking! ${CAPABILITIES} What would you like to know?`
  if (/\b(who are you|what can you do|what do you do|help)\b/.test(parts))
    return `I'm the Meptor AI Assistant. ${CAPABILITIES} For example, try "Find candidate John Mathew", "Show invoice INV-1" or "How many candidates joined this month?"`
  if (
    /\b(ok|okay|cool|great|nice|awesome|perfect|got it|sounds good|alright|fine|good|well)\b/.test(parts) &&
    !/\bgood (morning|afternoon|evening|day)\b/.test(parts)
  )
    return "Great! What else would you like to look up?"
  const greeting = parts.match(/\bgood (morning|afternoon|evening)\b/)?.[0]
  return `${greeting ? `${greeting[0].toUpperCase()}${greeting.slice(1)}` : "Hello"}! I'm the Meptor AI Assistant. ${CAPABILITIES} What would you like to know?`
}
