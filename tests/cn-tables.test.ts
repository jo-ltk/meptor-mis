import { readdirSync, readFileSync } from "node:fs"
import path from "node:path"
import { createCn } from "cn/config"
import { describe, expect, it } from "vitest"
import { cn } from "@/lib/utils"
import classes from "../scripts/cn-classes.mjs"

describe("the ready-made class tables", () => {
  it("merge every class list of the app like the full configuration does", () => {
    const slow = createCn(classes as Parameters<typeof createCn>[0])
    const files = readdirSync("src", { recursive: true, encoding: "utf8" }).filter((f) => f.endsWith(".tsx"))
    const lists = files.flatMap((f) => [...readFileSync(path.join("src", f), "utf8").matchAll(/"([^"\n]{3,})"/g)].map((m) => m[1]))
    expect(lists.length).toBeGreaterThan(5_000)
    const wrong = lists.filter(
      (list, i) =>
        cn(list, lists[i - 1]) !== slow(list, lists[i - 1]) ||
        cn(list, lists[(i * 7919) % lists.length]) !== slow(list, lists[(i * 7919) % lists.length]),
    )
    expect(wrong).toEqual([])
  })
  it("know the Meptor names", () => {
    expect(cn("text-card-title", "text-muted-foreground", "text-kpi")).toBe("text-muted-foreground text-kpi")
    expect(cn("shadow-sm", "shadow-card", "bg-none", "bg-hatch")).toBe("shadow-card bg-hatch")
  })
})
