/** The form an action was called with. A hand-made request can send anything instead: that counts as an empty form, so the usual checks refuse it. */
export const formOf = (input: unknown): FormData => (input instanceof FormData ? input : new FormData())
