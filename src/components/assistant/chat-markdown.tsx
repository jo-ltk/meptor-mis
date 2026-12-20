/**
 * Tiny, safe renderer for the assistant's answers: paragraphs, bullet / numbered lists, headings and
 * **bold**. Everything is rendered as React text (no HTML injection). Markdown links and bare URLs from
 * the model are shown as plain text – only server-built links are ever clickable.
 */
import { Fragment, type ReactNode } from "react"

function inline(text: string): ReactNode[] {
  const plain = text
    .replace(/!?\[([^\]]*)\]\([^)]*\)/g, "$1") // [label](url) → label
    .replace(/`([^`]*)`/g, "$1")
  // Models emit **bold**, *italic*, ***both***, __bold__ and stray/unclosed asterisks; staff must never
  // see the raw marks. Tokenise the paired forms (bold may contain single *), render them, and strip any
  // leftover asterisks from plain text (keeping a lone * between digits, e.g. 2*3).
  const token = /(\*\*\*[^*]+?\*\*\*|\*\*[^*]+?\*\*|\*[^*\n]+?\*|__[^_]+?__|_[^_\n]+?_)/g
  return plain.split(token).filter(Boolean).map((part, i) => {
    if (part.startsWith("***") && part.endsWith("***") && part.length > 6)
      return (
        <strong key={i} className="font-semibold italic">
          {part.slice(3, -3)}
        </strong>
      )
    if ((part.startsWith("**") && part.endsWith("**") && part.length > 4) || (part.startsWith("__") && part.endsWith("__") && part.length > 4))
      return (
        <strong key={i} className="font-semibold">
          {part.slice(2, -2).replace(/\*/g, "")}
        </strong>
      )
    if ((part.startsWith("*") && part.endsWith("*") && part.length > 2) || (part.startsWith("_") && part.endsWith("_") && part.length > 2))
      return <em key={i}>{part.slice(1, -1)}</em>
    return <Fragment key={i}>{part.replace(/\*\*/g, "").replace(/(?<!\d)\*|\*(?!\d)/g, "")}</Fragment>
  })
}

type Block = { kind: "p" | "h"; text: string } | { kind: "ul" | "ol"; items: string[] }

function blocks(src: string): Block[] {
  const out: Block[] = []
  for (const raw of src.replace(/\r/g, "").split("\n")) {
    const line = raw.trimEnd()
    const bullet = line.match(/^\s*[-*•]\s+(.*)$/)
    const num = line.match(/^\s*\d+[.)]\s+(.*)$/)
    const head = line.match(/^\s*#{1,6}\s+(.*)$/)
    // Markdown table rows: drop the separator row, show cells as plain "a · b" text (no raw pipes).
    if (/^\s*\|?[\s:|-]+\|[\s:|-]*$/.test(line) && line.includes("-")) continue
    const table = line.match(/^\s*\|(.+)\|\s*$/)
    if (table) {
      const cells = table[1].split("|").map((c) => c.trim()).filter(Boolean)
      out.push({ kind: "p", text: cells.join(" · ") })
      continue
    }
    const last = out.at(-1)
    if (bullet || num) {
      const kind = bullet ? "ul" : "ol"
      const text = (bullet ?? num)![1]
      if (last && last.kind === kind && "items" in last) last.items.push(text)
      else out.push({ kind, items: [text] })
    } else if (head) {
      out.push({ kind: "h", text: head[1] })
    } else if (!line.trim()) {
      out.push({ kind: "p", text: "" })
    } else if (last?.kind === "p" && last.text) {
      last.text += `\n${line.trim()}`
    } else {
      out.push({ kind: "p", text: line.trim() })
    }
  }
  return out.filter((b) => ("text" in b ? b.text : b.items.length))
}

export function ChatMarkdown({ text }: { text: string }) {
  return (
    <div className="space-y-2 break-words">
      {blocks(text).map((b, i) => {
        if ("items" in b) {
          const List = b.kind === "ol" ? "ol" : "ul"
          return (
            <List key={i} className={`space-y-1 pl-5 ${b.kind === "ul" ? "list-disc" : "list-decimal"}`}>
              {b.items.map((it, j) => (
                <li key={j}>{inline(it)}</li>
              ))}
            </List>
          )
        }
        if (b.kind === "h")
          return (
            <p key={i} className="font-semibold">
              {inline(b.text)}
            </p>
          )
        return (
          <p key={i} className="whitespace-pre-line">
            {inline(b.text)}
          </p>
        )
      })}
    </div>
  )
}
