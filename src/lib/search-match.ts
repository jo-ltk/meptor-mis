/**
 * Why a row is in the search result when what it shows does not say so: the first of these fields, which the row itself leaves out, that
 * holds the text. "Deep" found a company by its e-mail while the row only showed the phone number, and looked like a wrong result.
 */
export function foundIn(search: string, hidden: readonly (readonly [label: string, value: string | null | undefined])[]): string | null {
  const q = search.trim().toLowerCase()
  const hit = q ? hidden.find(([, value]) => value?.toLowerCase().includes(q)) : undefined
  return hit ? `${hit[0]}: ${hit[1]}` : null
}
