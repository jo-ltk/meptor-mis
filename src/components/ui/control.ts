// One look for every text input, select and textarea in the app. Error states follow the field's CURRENT validity:
// React (`aria-invalid`) and the global live validation (`data-live-invalid`, cleared as soon as the value is valid).
// `:user-invalid` is deliberately not styled: after a successful submit the browser keeps it on a required field the
// form had just cleared (vacancy "Add another"), so the red border stayed on a field that no longer had an error.
export const controlClass =
  "h-11 w-full min-w-0 rounded-lg border border-input bg-input-background px-3 text-base text-foreground shadow-xs transition-[border-color,box-shadow] outline-none placeholder:text-muted-foreground/70 hover:border-input-hover focus-visible:border-ring focus-visible:ring-3 focus-visible:ring-ring/20 disabled:cursor-not-allowed disabled:opacity-60 aria-invalid:border-destructive aria-invalid:ring-3 aria-invalid:ring-destructive/15 data-live-invalid:border-destructive data-live-invalid:ring-3 data-live-invalid:ring-destructive/15 sm:h-10 sm:text-sm"

export const textareaClass = `${controlClass} h-auto min-h-24 py-2.5 leading-relaxed sm:h-auto`
