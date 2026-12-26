"use client"

import { useState } from "react"

/** The version of the record this form was opened with. It stays the same when the page behind is redrawn, like the values in the fields. */
export function VersionInput({ value }: { value: Date | string }) {
  const [version] = useState(() => (typeof value === "string" ? value : value.toISOString()))
  return <input type="hidden" name="version" value={version} />
}
