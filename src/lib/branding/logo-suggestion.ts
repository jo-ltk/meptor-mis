/**
 * Logo → brand suggestion through a vision model (OpenRouter). This file is pure: it builds the request messages and
 * reads the answer. The model's reply is untrusted text: only HEX colours and short plain strings are kept, and they are
 * rendered as text, never as HTML.
 */
import { z } from "zod"
import { normaliseHex } from "./colour"

export type LogoSuggestion = {
  /** Main brand colour (HEX). */
  primary: string
  /** Other colours seen in the logo (HEX), at most 4. */
  palette: string[]
  /** Two or three word theme name, e.g. "Coastal Blue". */
  name: string
  /** One short sentence about the feel of the brand. */
  mood: string
  /** Up to three tagline ideas. */
  taglines: string[]
}

type Part = { type: "text"; text: string } | { type: "image_url"; image_url: { url: string } }
export type LogoMessage = { role: "system" | "user"; content: string | Part[] }

const SYSTEM = [
  "You are a brand designer. You look at a company logo and describe its brand colours.",
  "Reply with ONLY a JSON object, no other text, in exactly this shape:",
  '{"primary":"#RRGGBB","palette":["#RRGGBB"],"name":"Two Words","mood":"One short sentence.","taglines":["Tagline one","Tagline two","Tagline three"]}',
  "primary: the main brand colour of the logo itself. Never the white or transparent background. Use black or dark grey only if the logo has no other colour.",
  "palette: up to 4 other colours that appear in the logo.",
  "name: a 2 or 3 word name for the colour theme.",
  "mood: one sentence (at most 14 words) on the feel of the brand.",
  "taglines: 3 short, plain tagline ideas (at most 8 words each) for the company. No emojis, no quotes.",
].join("\n")

/** Messages for one request. `measured` are the colours the browser measured from the same image (a hint, may be empty). */
export function logoMessages(imageDataUrl: string, company: string, measured: string[]): LogoMessage[] {
  const name =
    company
      .replace(/[\r\n"]+/g, " ")
      .trim()
      .slice(0, 80) || "the company"
  const hint = measured.length ? ` Colours measured from the image: ${measured.join(", ")}.` : ""
  return [
    { role: "system", content: SYSTEM },
    {
      role: "user",
      content: [
        { type: "text", text: `This is the logo of ${name}.${hint} Return the JSON.` },
        { type: "image_url", image_url: { url: imageDataUrl } },
      ],
    },
  ]
}

const plain = (max: number) =>
  z
    .string()
    .transform((s) =>
      s
        .replace(/[\u0000-\u001f<>"`*_#]+/g, " ")
        .replace(/\s+/g, " ")
        .trim(),
    )
    .pipe(z.string().min(1).max(max))

const hex = z.string().transform((s, ctx) => normaliseHex(s) ?? (ctx.addIssue({ code: "custom", message: "not a colour" }), z.NEVER))

const answer = z.object({
  primary: hex,
  palette: z.array(z.unknown()).catch([]),
  name: plain(40).catch("Your brand"),
  mood: plain(140).catch(""),
  taglines: z.array(z.unknown()).catch([]),
})

/** The suggestion in a model reply, or null when it holds no usable primary colour. */
export function parseLogoSuggestion(text: string): LogoSuggestion | null {
  const start = text.indexOf("{")
  const end = text.lastIndexOf("}")
  if (start < 0 || end <= start) return null
  let raw: unknown
  try {
    raw = JSON.parse(text.slice(start, end + 1))
  } catch {
    return null
  }
  const parsed = answer.safeParse(raw)
  if (!parsed.success) return null
  const { primary, palette, name, mood, taglines } = parsed.data
  const colours = palette.map((c) => (typeof c === "string" ? normaliseHex(c) : null)).filter((c): c is string => !!c && c !== primary)
  const ideas = taglines.map((t) => plain(80).safeParse(t)).flatMap((r) => (r.success ? [r.data] : []))
  return { primary, palette: [...new Set(colours)].slice(0, 4), name, mood, taglines: ideas.slice(0, 3) }
}
