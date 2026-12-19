/**
 * Template-placeholder leak guard for model-written assistant text.
 *
 * Free models sometimes answer with an unfilled template ("{{company}} owes
 * [insert amount]", "<amount>", "₹X", "TBD") instead of the retrieved figures.
 * Such text must never reach the user: the route discards the model answer and
 * falls back to the deterministic summary / help guide built from real data.
 * Patterns are deliberately narrow so ordinary prose, citations like [1],
 * comparisons ("x < 5") and example document numbers in the help guide
 * (QT-2026-XXXXXXXX, which never passes through the model) are not flagged.
 */
const PLACEHOLDER_PATTERNS: RegExp[] = [
  /\{\{[^}]{0,80}\}\}/, // {{company}}, {{ amount }}
  /\$\{[^}]{0,80}\}/, // ${amount}
  /\{(?:company|name|amount|total|date|invoice|payment|status|customer|client|value|balance|outstanding|count|number|record|field|placeholder|insert[^}]*)\}/i,
  /\[\s*(?:(?:insert|enter|add|fill)(?: [^\]]{0,40})?|placeholder|company(?: name)?|customer(?: name)?|client(?: name)?|name|amount|total|date|invoice(?: number)?|payment|status|value|balance|outstanding|count|number|record|todo|tbd|xxx+|your [^\]]{0,40})\s*\]/i,
  /<\s*(?:insert|company|name|amount|total|date|invoice|payment|status|customer|client|value|balance|outstanding|count|number|record|placeholder|mis_data|help_guide)[^>]{0,40}>/i,
  /(?<![\w-])(?:₹|Rs\.?|INR|\$|€|£)\s*(?:X{1,3}|x{1,3}|\?{2,})(?![\w-])/, // ₹X, $XX
  /\b(?:TBD|TODO|Lorem ipsum|placeholder text|insert (?:amount|name|company|date|value|total) here)\b/i,
  /(?<![\w%])%[sd](?![\w])/, // printf leftovers %s / %d
]

/** True when model text still contains an unfilled template placeholder. */
export function hasPlaceholderLeak(text: string): boolean {
  return PLACEHOLDER_PATTERNS.some((re) => re.test(text))
}
