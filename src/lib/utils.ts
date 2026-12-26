import { createCn } from "cn/engine"
import tables from "@/lib/cn-tables"

/** Joins class names; of two that set the same thing the last one wins. It knows the design-system names of scripts/cn-classes.mjs. */
export const cn = createCn(tables)
