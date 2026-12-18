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
  return plain.split(/(\*\*[^*]+\*\*)/g).map((part, i) =>
    part.startsWith("**") && part.endsWith("**") && part.length > 4 ? (
      <strong key={i} className="font-semibold">
        {part.slice(2, -2)}
      </strong>
    ) : (
      <Fragment key={i}>{part}</Fragment>
    ),
  )
}

type Block = { kind: "p" | "h"; text: string } | { kind: "ul" | "ol"; items: string[] }

function blocks(src: string): Block[] {
  const out: Block[] = []
  for (const raw of src.replace(/\r/g, "").split("\n")) {
    const line = raw.trimEnd()
    const bullet = line.match(/^\s*[-*•]\s+(.*)$/)
    const num = line.match(/^\s*\d+[.)]\s+(.*)$/)
    const head = line.match(/^\s*#{1,6}\s+(.*)$/)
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
