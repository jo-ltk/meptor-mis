"use client"

/**
 * Shared form kit on ui-sdk primitives, styled with Meptor tokens. Fields validate while the user types (after a
 * short pause), at once on blur, and all together on submit; the form stays on screen with its values when the
 * server action returns an error. Use it for every new or reworked create/edit form.
 */
import { controlClass } from "@/components/ui/control"
import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useId,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  useSyncExternalStore,
  type ReactNode,
} from "react"
import { usePathname, useRouter } from "next/navigation"
import { toast } from "sonner"
import {
  AlertCircleIcon,
  CalendarIcon,
  CheckIcon,
  ChevronDownIcon,
  ChevronLeftIcon,
  ChevronRightIcon,
  Loader2Icon,
  XIcon,
  type LucideIcon,
} from "lucide-react"
import { Checkbox, CheckboxIndicator } from "@ui-sdk/react/checkbox"
import {
  CalendarDay,
  CalendarGrid,
  CalendarHeading,
  CalendarNext,
  CalendarPrevious,
  CalendarWeekday,
  CalendarWeekdays,
  CalendarWeeks,
  DatePicker,
  DatePickerContent,
  DatePickerInput,
  DatePickerTrigger,
} from "@ui-sdk/react/date-picker"
import { Field, FieldDescription, FieldError, FieldLabel } from "@ui-sdk/react/field"
import { isLong, SearchDropdown, type DropdownOption, type DropdownSearch } from "@/components/ui/app-dropdown"
import { Input } from "@ui-sdk/react/input"
import { Radio, RadioGroup } from "@ui-sdk/react/radio"
import { Select, SelectContent, SelectItem, SelectItemIndicator, SelectItemText, SelectTrigger, SelectValue } from "@ui-sdk/react/select"
import { Textarea } from "@ui-sdk/react/textarea"
import { Button } from "@/components/ui/button"
import { confirmDialog } from "@/components/confirm-dialog"
import { useOpen } from "@/lib/use-open"
import { cn } from "@/lib/utils"
import { useRecordsChanged } from "@/lib/query/records-changed"
import { savedOnThisPage } from "@/lib/saved-message"
import { useAdoptTypedValue } from "@/components/form/adopt-typed-value"
import { FillTag, markOf, type FillMarks } from "@/components/form/fill-mark"
import { useIsMobile } from "@/hooks/use-mobile"
import { showTypedDay, today, typedDay } from "@/lib/dates"
import { MONEY_TYPING, moneyTypingProblem, withMoneyCheck } from "@/lib/money-input"
import { emailProblem, saveFailureMessage } from "@/lib/entry-validation"
import { isStaleServerAction, reloadForStaleAction, clearFormDraft, peekFormDraft, storeFormDraft } from "@/lib/stale-action"
import { FAST_SAVE_TIMEOUT_MESSAGE, FAST_SAVE_TIMEOUT_MS, hasIdempotentSaveKey, isUnconfirmedSave, SAVE_UNCONFIRMED_TITLE, SaveTimeoutError, SAVE_TIMEOUT_MS, withVerifiedSaveTimeout } from "@/lib/save-timeout"

export type FormValues = Record<string, string>
export type Validator = (value: string, values: FormValues) => string | null | undefined
export type FormActionResult =
  | { error?: string; fields?: Record<string, string>; redirectTo?: string }
  | void
  | undefined

const SETTLE_MS = 450
const NONE = "__none__"

const CONTROL = controlClass

const POPUP =
  "z-50 rounded-xl border border-border bg-popover text-popover-foreground shadow-pop origin-(--transform-origin) transition-[opacity,scale] duration-150 data-starting-style:scale-96 data-starting-style:opacity-0 data-ending-style:scale-96 data-ending-style:opacity-0 motion-reduce:transition-none"

/**
 * Field values live in this small store, not in React state, so typing in one field does not re-render every field of
 * the form (it used to: about 250 component renders per keystroke on the lead form). Readers subscribe to just what they
 * show: a field to its own error message, `useFormValue` to one value, `useFormValues` to all of them.
 */
type ValueStore = {
  get: () => FormValues
  set: (name: string, value: string) => void
  reset: () => void
  subscribe: (listener: () => void) => () => void
}

function createValueStore(): ValueStore {
  let values: FormValues = {}
  const listeners = new Set<() => void>()
  const emit = () => listeners.forEach((l) => l())
  return {
    get: () => values,
    set: (name, value) => {
      if (values[name] === value) return
      values = { ...values, [name]: value }
      emit()
    },
    reset: () => {
      values = {}
      emit()
    },
    subscribe: (listener) => {
      listeners.add(listener)
      return () => void listeners.delete(listener)
    },
  }
}

const NO_VALUES: FormValues = {}

/**
 * Values pushed into the form from outside its fields (Drop-to-Fill, a chosen company). Each fill is a new object, so a
 * field applies it once: the same mechanism as a controlled `value`, without wiring every field.
 */
type Fill = { values: FormValues; marks: FillMarks }
type FillStore = {
  get: () => Fill
  /**
   * With `check` the fields are shown as filled in for the staff, those in the list as "Please check". `back`: values put back as they
   * were, in the same step (a field only sees the last fill).
   */
  set: (values: FormValues, check?: readonly string[], back?: FormValues) => void
  subscribe: (listener: () => void) => () => void
}

function createFillStore(): FillStore {
  let fill: Fill = { values: {}, marks: {} }
  const listeners = new Set<() => void>()
  return {
    get: () => fill,
    set: (values, check, back = {}) => {
      const marks = { ...fill.marks }
      for (const [name, value] of Object.entries(values)) {
        if (check) marks[name] = { value: value.trim(), check: check.includes(name) }
        else delete marks[name]
      }
      for (const name of Object.keys(back)) delete marks[name]
      fill = { values: { ...values, ...back }, marks }
      listeners.forEach((l) => l())
    },
    subscribe: (listener) => {
      listeners.add(listener)
      return () => void listeners.delete(listener)
    },
  }
}

type FormCtx = {
  dirty: boolean
  store: ValueStore
  fill: FillStore
  setValue: (name: string, value: string) => void
  register: (name: string, check: () => string | null) => () => void
  submitted: boolean
  pending: boolean
  /** Saved; waiting for the next page to open. Nothing on this form may be saved again or "cancelled" any more. */
  leaving: boolean
  /** The user chose to leave without saving: the form starts empty the next time it is opened. */
  discard: () => void
  serverErrors: Record<string, string>
  clearServerError: (name: string) => void
}

const Ctx = createContext<FormCtx | null>(null)

/** The popup a form is in. It asks before unsaved typing is lost, and may finish a save itself instead of the form opening a page. */
export type FormHost = {
  onDirty: (dirty: boolean) => void
  /** True: the popup has closed and shown the result. */
  onSaved: (redirectTo: string | null) => boolean
}
export const FormHostContext = createContext<FormHost | null>(null)

/** The current value of another field in the same form (for hints that follow a choice). */
export function useFormValue(name: string): string | undefined {
  const { store } = useFormCtx()
  return useSyncExternalStore(
    store.subscribe,
    () => store.get()[name],
    () => undefined,
  )
}

function useFormCtx() {
  const ctx = useContext(Ctx)
  if (!ctx) throw new Error("Form fields must be inside <ValidatedForm>.")
  return ctx
}

/** Set several fields at once from outside them (each field shows the value and validates it as if typed). */
export function useFormFill() {
  return useFormCtx().fill.set
}

export function useFormValues() {
  const { store } = useFormCtx()
  return useSyncExternalStore(store.subscribe, store.get, () => NO_VALUES)
}

/** For controls that keep their own state (the lines of a quotation): tells the form what they hold, so that it asks before that is lost. */
export function useReportValue(name: string, value: string) {
  const { setValue } = useFormCtx()
  useEffect(() => setValue(name, value), [name, value, setValue])
}

/** How many of these fields hold a filled-in value that staff should look at. */
export function useFillsToCheck(names: readonly string[]) {
  const { store, fill } = useFormCtx()
  const values = useSyncExternalStore(store.subscribe, store.get, () => NO_VALUES)
  const { marks } = useSyncExternalStore(fill.subscribe, fill.get, fill.get)
  return names.filter((n) => markOf(marks, n, values[n]) === "check").length
}

export function useServerError(name: string) {
  return useFormCtx().serverErrors[name] ?? null
}

/** The server's field messages that still hold after `name` was edited. A duplicate warning is about the contact details. */
export function withoutStaleErrors(errors: Record<string, string>, name: string) {
  const stale = [name, ...(["name", "phone", "email"].includes(name) ? ["confirmDuplicate", "duplicateHref"] : [])].filter((k) => k in errors)
  if (!stale.length) return errors
  return Object.fromEntries(Object.entries(errors).filter(([k]) => !stale.includes(k)))
}

/** Where a server action's redirect() goes, from the error Next throws in the browser. */
function redirectTarget(digest: string): string | null {
  return digest.startsWith("NEXT_REDIRECT") ? digest.split(";").slice(2, -2).join(";") : null
}

export function ValidatedForm({
  action,
  children,
  className,
  errorTitle = "Not saved",
  beforeSubmit,
  resetOnSuccess,
  onDirtyChange,
}: {
  action: (form: FormData) => Promise<FormActionResult>
  children: ReactNode
  className?: string
  errorTitle?: string
  /** Runs after validation passes; return false to cancel (for example a confirmation dialog). */
  beforeSubmit?: (data: FormData) => boolean | Promise<boolean>
  /** Clear the fields after a save that stays on the same page. */
  resetOnSuccess?: boolean
  /** Told when the form starts or stops having unsaved changes. Pass a stable function. */
  onDirtyChange?: (dirty: boolean) => void
}) {
  const router = useRouter()
  const host = useContext(FormHostContext)
  const recordsChanged = useRecordsChanged(["notifications"])
  const formRef = useRef<HTMLFormElement>(null)
  const checks = useRef(new Map<string, () => string | null>())
  const [store] = useState(createValueStore)
  const [fill] = useState(createFillStore)
  const [submitted, setSubmitted] = useState(false)
  const [formError, setFormError] = useState<string | null>(null)
  const [serverErrors, setServerErrors] = useState<Record<string, string>>({})
  // Pending is our own state, not useTransition: a transition stays pending while the
  // navigation it triggered renders, so a slow/crashing destination page left this form
  // locked on "Saving…" (fieldset disabled) long after the save itself finished or
  // timed out. Manual pending always clears in finally below.
  const [pending, setPending] = useState(false)
  // Set in the submit event itself: the `pending` state only blocks a second click after the next render.
  const sending = useRef(false)
  // Save-then-Cancel race: staff tap Save, then Cancel/back before the action returns. The form unmounts (or the
  // route changes) while the save is in flight; when it lands, its setState/router.push/NEXT_REDIRECT must not
  // fire from the dead form — that crashed the app ("Application error"). Late results are ignored: the record
  // still saved server-side and shows in the list staff cancelled to.
  const mounted = useRef(true)
  useEffect(() => {
    mounted.current = true
    return () => {
      mounted.current = false
    }
  }, [])
  const [formKey, setFormKey] = useState(0)
  const [dirty, setDirty] = useState(false)
  // The values the form opened with. Dirty means "differs from these", never merely "an input/change
  // event bubbled through": opening a candidate fired programmatic events (adopt-typed-value, select and
  // date controls settling), so Cancel warned about unsaved changes when nothing had been edited.
  const baseline = useRef<FormValues | null>(null)
  const plainDirty = useRef(false)
  const recomputeDirty = useCallback(() => {
    const values = store.get()
    baseline.current ??= { ...values }
    for (const [k, v] of Object.entries(values)) if (!(k in baseline.current)) baseline.current[k] = v
    setDirty(plainDirty.current || Object.entries(baseline.current).some(([k, v]) => (values[k] ?? "") !== v))
  }, [store])
  const markClean = useCallback(() => {
    baseline.current = { ...store.get() }
    plainDirty.current = false
    setDirty(false)
  }, [store])
  // Saved, next page still loading. The form used to unlock here, so Cancel asked "Leave without saving?" about a
  // record that already existed, and Save could create it a second time.
  const [leaving, setLeaving] = useState(false)
  useEffect(() => {
    if (!leaving) return
    // The page change hides or unmounts this form; if it never arrives, do not stay locked for good.
    const timer = setTimeout(() => setLeaving(false), SAVE_TIMEOUT_MS)
    return () => clearTimeout(timer)
  }, [leaving])
  const startFresh = useCallback(() => {
    baseline.current = null
    plainDirty.current = false
    store.reset()
    fill.set({})
    setDirty(false)
    setSubmitted(false)
    setLeaving(false)
    setFormError(null)
    setServerErrors({})
    setFormKey((k) => k + 1)
  }, [store, fill])
  // Next keeps a visited page mounted but hidden (cacheComponents), with everything typed in it. A form that was saved
  // or cancelled must not reappear filled in, so it is emptied when hidden; an unfinished draft is kept.
  const freshOnHide = useRef(false)
  const discard = useCallback(() => {
    freshOnHide.current = true
  }, [])
  useLayoutEffect(
    () => () => {
      if (!freshOnHide.current) return
      freshOnHide.current = false
      startFresh()
    },
    [startFresh],
  )
  // Dirty = a value differs from the baseline the form opened with (see baseline above). Child effects
  // write the initial values before this parent effect subscribes, so the first snapshot is the opening
  // state; a field that mounts later joins the baseline at its first value. A CV auto-fill or a restored
  // draft changes values away from the baseline, so it counts; typing a value back to what it was clears it.
  useEffect(() => {
    recomputeDirty()
    return store.subscribe(recomputeDirty)
  }, [store, recomputeDirty])
  // Refresh/close with unsaved typing warns instead of silently losing it.
  useEffect(() => {
    if (!dirty) return
    const warn = (e: BeforeUnloadEvent) => { e.preventDefault() }
    window.addEventListener("beforeunload", warn)
    return () => window.removeEventListener("beforeunload", warn)
  }, [dirty])
  // For a form in a popup: its owner asks before closing it with unsaved changes.
  useEffect(() => {
    onDirtyChange?.(dirty)
    host?.onDirty(dirty)
  }, [dirty, onDirtyChange, host])
  // A validation alert belongs to this page only: if the form stays mounted across a navigation (router
  // cache / sheet), the old alert must not follow staff onto the next page.
  const pathname = usePathname()
  // Entries carried over the one reload a stale server action forces (stale-action.ts): put them back
  // through the fill store (kit fields) and directly into plain controls, once, on this page only.
  useEffect(() => {
    const draft = peekFormDraft(pathname)
    if (!draft || !Object.keys(draft).length) return
    // Only the form that owns most of these fields claims the draft (a sheet can hold several forms).
    const names = new Set([...(formRef.current?.elements ?? [])].map((el) => (el as HTMLInputElement).name).filter(Boolean))
    const owned = Object.keys(draft).filter((k) => names.has(k)).length
    if (!owned || owned < Object.keys(draft).length / 2) return
    clearFormDraft()
    fill.set(draft) // the fill subscription marks the form dirty
    const timer = setTimeout(() => {
      for (const el of formRef.current?.elements ?? []) {
        if (!(el instanceof HTMLInputElement || el instanceof HTMLSelectElement || el instanceof HTMLTextAreaElement)) continue
        if (el.closest("[data-form-field]") || !(el.name in draft)) continue
        if (el instanceof HTMLInputElement && (el.type === "checkbox" || el.type === "radio")) el.checked = el.value === draft[el.name]
        else el.value = draft[el.name]
        el.dispatchEvent(new Event("input", { bubbles: true }))
        el.dispatchEvent(new Event("change", { bubbles: true }))
      }
    }, 0)
    return () => clearTimeout(timer)
    // Once on mount: a later navigation must not resurrect a draft.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [])
  const [alertPath, setAlertPath] = useState(pathname)
  if (pathname !== alertPath) {
    setAlertPath(pathname)
    setFormError(null)
    setServerErrors({})
    setSubmitted(false)
  }

  const setValue = store.set
  const register = useCallback((name: string, check: () => string | null) => {
    checks.current.set(name, check)
    return () => void checks.current.delete(name)
  }, [])
  const clearServerError = useCallback(
    (name: string) => {
      // The server refused the values as they were: its message is out of date as soon as one of them is corrected.
      setFormError(null)
      setServerErrors((e) => withoutStaleErrors(e, name))
    },
    [],
  )

  const focusField = (name: string) => {
    const el = formRef.current?.querySelector<HTMLElement>(
      `[data-form-field="${CSS.escape(name)}"] :is(input:not([type=hidden]),textarea,button)`,
    )
    // A field in a folded section (records/form-more.tsx) cannot take focus until the section is open.
    el?.closest("details")?.setAttribute("open", "")
    el?.focus()
    el?.scrollIntoView({ block: "center", behavior: "smooth" })
  }

  const onSubmit = (event: React.FormEvent<HTMLFormElement>) => {
    event.preventDefault()
    if (sending.current || pending || leaving) return
    setSubmitted(true)
    setFormError(null)
    const firstInvalid = [...checks.current].find(([, check]) => check())?.[0]
    if (firstInvalid) {
      focusField(firstInvalid)
      return
    }
    // Plain controls that are not part of the kit (for example the quotation item rows) keep their native rules.
    const plainInvalid = [...event.currentTarget.elements].find(
      (el): el is HTMLInputElement | HTMLSelectElement | HTMLTextAreaElement =>
        (el instanceof HTMLInputElement || el instanceof HTMLSelectElement || el instanceof HTMLTextAreaElement) &&
        !el.closest("[data-form-field]") &&
        !el.checkValidity(),
    )
    if (plainInvalid) {
      plainInvalid.reportValidity()
      return
    }
    const data = new FormData(event.currentTarget)
    const startPath = pathname
    const alive = () => mounted.current && window.location.pathname === startPath
    // Saved, and `to` is opening. A redirect back to this same page keeps the form in use.
    const savedAndOpening = (to: string | null) => {
      markClean()
      if (!to || new URL(to, window.location.href).pathname === startPath) {
        // A redirect ends the save here (see below), so the same-page reset has to happen now.
        if (to && resetOnSuccess && alive()) startFresh()
        return
      }
      if (!alive()) return startFresh() // already hidden behind the next page
      freshOnHide.current = true
      setLeaving(true)
    }
    sending.current = true
    setPending(true)
    void (async () => {
      let result
      try {
        if (beforeSubmit && !(await beforeSubmit(data))) return
        // Never stuck on "Saving…", and never a false failure: on timeout an idempotent save (BD create /
        // payment forms carry a dedupe key) is re-sent once to verify whether it landed before any error shows.
        // TEST12 root cause: the dedupe key is injected by the action wrapper (useSubmissionKey sets it on
        // the FormData when the action is invoked), so checking hasIdempotentSaveKey(data) BEFORE starting
        // the action always saw no key and the verify retry never ran — quotation create timed out at 45 s
        // with a false failure while the record existed. Start the first attempt first (the wrapper sets
        // the key synchronously), then decide. The server answers an idempotent create within 9 s (runCreateAction), so
        // after 9.5 s the answer itself was lost: ask once more. The retry is safe and returns the saved record.
        const first = action(data)
        const idempotent = hasIdempotentSaveKey(data)
        result = await withVerifiedSaveTimeout(
          () => first,
          idempotent ? () => action(data) : null,
          idempotent ? FAST_SAVE_TIMEOUT_MS : SAVE_TIMEOUT_MS,
          FAST_SAVE_TIMEOUT_MS,
        )
      } catch (e) {
        const digest = (e as { digest?: string } | null)?.digest
        if (typeof digest === "string" && digest.startsWith("NEXT_REDIRECT")) savedAndOpening(redirectTarget(digest))
        // Cancelled/navigated away mid-save: swallow everything, including the redirect digest — rethrowing it
        // after the route changed is what crashed the app.
        if (!alive()) return
        // Next.js redirect/notFound control flow must pass through.
        if (typeof digest === "string" && (digest.startsWith("NEXT_REDIRECT") || digest.startsWith("NEXT_NOT_FOUND"))) throw e
        // A failure must not lose everything staff typed, and must not blame the connection for a server
        // refusal (see saveFailureMessage).
        setFormError(e instanceof SaveTimeoutError ? (hasIdempotentSaveKey(data) ? FAST_SAVE_TIMEOUT_MESSAGE : e.message) : saveFailureMessage(e))
        // Deploy replaced the action id: keep every entry, reload onto the new build once, staff press Save again.
        if (isStaleServerAction(e)) {
          storeFormDraft(startPath, data)
          reloadForStaleAction()
        }
        formRef.current?.scrollIntoView({ block: "start", behavior: "smooth" })
        return
      }
      const succeeded = !result?.error && !result?.fields
      if (succeeded && alive() && host?.onSaved(result?.redirectTo ?? null)) return markClean()
      if (succeeded) savedAndOpening(result?.redirectTo ?? null)
      if (!alive()) return
      // A successful save clears the submitted flag and any field errors: the allocate-payment
      // form stays on /dashboard/payments after success, and "Enter an amount above 0." from an
      // earlier attempt stayed on screen next to the saved payment.
      if (succeeded) setSubmitted(false)
      setFormError(result?.error ?? null)
      setServerErrors(result?.fields ?? {})
      if (result?.error || result?.fields) {
        const first = Object.keys(result.fields ?? {})[0]
        if (first) focusField(first)
        else formRef.current?.scrollIntoView({ block: "start", behavior: "smooth" })
      } else if (result?.redirectTo) {
        // The action saved and returned where to go instead of redirect()ing server-side, so its response
        // did not have to render the destination page before the form could stop showing "Saving…"
        // (TEST12 quotation create). Navigate now that success is known.
        const message = savedOnThisPage(result.redirectTo, window.location)
        const samePage = new URL(result.redirectTo, window.location.href).pathname === startPath
        if (message || samePage) {
          // Already on that page. The save's answer does NOT carry this page freshly drawn (server
          // components keep the pre-save render), so refresh in place: header, history and actions
          // must show the new status without a manual reload (quotation Reject/Expire stayed "Sent").
          if (message) toast.success(message)
          // Carry the ?saved=… (or drop a stale cursor) without a second full navigation, then redraw now:
          // a reversed payment row kept its pre-reversal actions until a manual reload.
          if (!message) router.replace(result.redirectTo)
          recordsChanged()
          // router.replace already re-reads this page; refreshing again queued a second full
          // render behind it and made every same-page save feel twice as slow.
          if (message) router.refresh()
          // That refresh can still land with the pre-save payload on the pooled connection (Expire and
          // Mark-as-sent stayed stale in-page while Reject refreshed in time). One more redraw a moment
          // later, if staff are still on this page, settles header/history/actions without a reload.
          setTimeout(() => {
            if (mounted.current && window.location.pathname === startPath) router.refresh()
          }, 2_500)
        } else router.push(result.redirectTo)
      } else if (resetOnSuccess) {
        startFresh()
      }
    })().finally(() => {
      // Unlock even on timeout/redirect: the timeout message says entries are still
      // here to retry, so the fieldset must not stay disabled.
      sending.current = false
      if (mounted.current) setPending(false)
    })
  }

  const ctx = useMemo<FormCtx>(
    () => ({ dirty, store, fill, setValue, register, submitted, pending, leaving, discard, serverErrors, clearServerError }),
    [dirty, store, fill, setValue, register, submitted, pending, leaving, discard, serverErrors, clearServerError],
  )

  return (
    <Ctx.Provider value={ctx}>
      <form
        ref={formRef}
        noValidate
        onSubmit={onSubmit}
        // Bubble phase on purpose. In the capture phase React re-rendered the form BEFORE the field had read the
        // keystroke, put the old value back, and the first character typed into every form was lost.
        // Kit fields report through the value store (baseline comparison above). Only plain controls
        // outside the kit (quotation item rows) mark dirty here, and only from a real user event:
        // programmatic input/change dispatched while a form opens must not warn on Cancel.
        onInput={(e) => {
          if (e.nativeEvent.isTrusted && !(e.target as HTMLElement).closest("[data-form-field]")) {
            plainDirty.current = true
            recomputeDirty()
          }
        }}
        onChange={(e) => {
          if (e.nativeEvent.isTrusted && !(e.target as HTMLElement).closest("[data-form-field]")) {
            plainDirty.current = true
            recomputeDirty()
          }
        }}
        aria-busy={pending || leaving}
        className={cn("min-w-0", className)}
      >
        {formError && (
          <div
            role="alert"
            className="col-span-full flex scroll-mt-20 items-start gap-3 rounded-xl border border-destructive/40 bg-destructive/5 px-4 py-3 text-sm"
          >
            <AlertCircleIcon aria-hidden className="mt-0.5 size-4 shrink-0 text-destructive" />
            <div className="grid flex-1 gap-0.5">
              <p className="font-medium text-destructive">{isUnconfirmedSave(formError) ? SAVE_UNCONFIRMED_TITLE : errorTitle}</p>
              <p className="break-words text-foreground/90">{formError}</p>
            </div>
            <button
              type="button"
              aria-label="Dismiss this message"
              onClick={() => setFormError(null)}
              className="shrink-0 rounded-full p-1 text-muted-foreground outline-none transition-colors hover:bg-accent hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring"
            >
              <XIcon aria-hidden className="size-4" />
            </button>
          </div>
        )}
        {/* While saving, every control (inputs, Cancel/Close dialog buttons) is disabled, so staff cannot
            cancel, close or edit mid-save. Links are not form controls — page forms use <CancelButton>. */}
        <fieldset key={formKey} disabled={pending || leaving} className="contents">
          {children}
        </fieldset>
      </form>
    </Ctx.Provider>
  )
}

type FieldRules = {
  label: string
  required?: boolean
  requiredMessage?: string
  validate?: Validator
  /** A problem decided outside the value, for example text typed into a date box that is not a date yet. */
  extra?: string | null
}

function useValidatedField(
  name: string,
  initial: string,
  { label, required, requiredMessage, validate, extra }: FieldRules,
  sync?: string,
) {
  const form = useFormCtx()
  const [value, setLocal] = useState(initial)
  const [touched, setTouched] = useState(false)
  const [dirty, setDirty] = useState(false)
  const [settled, setSettled] = useState(true)
  const timer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined)
  const { store, setValue, register, clearServerError } = form

  const problem = (v: string, all: FormValues) =>
    (!v.trim() ? (required ? (requiredMessage ?? `${label} is required.`) : null) : (validate?.(v, all) ?? null)) ?? extra ?? null

  const [syncSeen, setSyncSeen] = useState(sync)
  if (sync !== undefined && sync !== syncSeen) {
    setSyncSeen(sync)
    setLocal(sync)
    setDirty(true)
  }
  useEffect(() => {
    if (sync !== undefined) setValue(name, sync)
  }, [sync, name, setValue])
  // A fill from outside the field (useFormFill): applied once per fill, only to the fields it names.
  const fill = useSyncExternalStore(form.fill.subscribe, form.fill.get, form.fill.get)
  const [fillSeen, setFillSeen] = useState(fill)
  if (fill !== fillSeen) {
    setFillSeen(fill)
    const v = fill.values[name]
    if (v !== undefined) {
      setLocal(v)
      setDirty(true)
    }
  }
  useEffect(() => {
    const v = fill.values[name]
    if (v === undefined) return
    setValue(name, v)
    clearServerError(name)
  }, [fill, name, setValue, clearServerError])
  // Re-renders when this field's own message changes, including one caused by another field (a date that must not be
  // before the enquiry date), but not on every keystroke elsewhere in the form.
  const error = useSyncExternalStore(
    store.subscribe,
    () => problem(value, store.get()),
    () => problem(value, NO_VALUES),
  )
  const latest = useRef(() => error)
  useEffect(() => {
    latest.current = () => problem(value, store.get())
  })

  useEffect(() => setValue(name, initial), [name, initial, setValue])
  useEffect(() => register(name, () => latest.current()), [name, register])
  useEffect(() => () => clearTimeout(timer.current), [])

  const change = (v: string) => {
    setLocal(v)
    setValue(name, v)
    setDirty(true)
    clearServerError(name)
    setSettled(false)
    clearTimeout(timer.current)
    timer.current = setTimeout(() => setSettled(true), SETTLE_MS)
  }

  // `extra` (a rejected character, an incomplete date) shows at once: the user just did the thing it describes.
  const visible = form.serverErrors[name] ?? (error && (extra || form.submitted || touched || (dirty && settled)) ? error : null)
  return {
    value,
    change,
    // Blurring an untouched empty field (for example closing a dialog) must not flash a required
    // error; submit still validates everything.
    blur: () => {
      if (dirty || value.trim()) setTouched(true)
    },
    error: visible,
    mark: markOf(fill.marks, name, value),
    // No green tick beside a red field: a server error (duplicate phone, say) counts too.
    ok: !error && !visible && dirty && settled && !!value.trim(),
  }
}

type ShellProps = {
  name: string
  label: string
  required?: boolean
  hint?: ReactNode
  aside?: ReactNode
  error: string | null
  mark?: "check" | "filled"
  className?: string
  children: ReactNode
}

function FieldShell({ name, label, required, hint, aside, error, mark, className, children }: ShellProps) {
  return (
    <Field name={name} invalid={!!error} data-form-field={name} data-filled={mark} className={cn("group/field grid min-w-0 content-start gap-1.5", className)}>
      <div className="flex min-h-5 items-baseline justify-between gap-2">
        <FieldLabel className="text-label text-foreground">
          {label}
          {required && (
            <span aria-hidden className="ms-0.5 text-destructive">
              *
            </span>
          )}
        </FieldLabel>
        {aside ?? (mark ? <FillTag mark={mark} /> : !required && <span className="text-caption text-muted-foreground">Optional</span>)}
      </div>
      {children}
      <div className="min-h-4">
        {error ? (
          <FieldError match className="flex items-start gap-1 text-caption text-destructive animate-in fade-in-0 slide-in-from-top-0.5">
            <AlertCircleIcon aria-hidden className="mt-px size-3.5 shrink-0" />
            <span>{error}</span>
          </FieldError>
        ) : hint ? (
          <FieldDescription className="text-caption text-muted-foreground">{hint}</FieldDescription>
        ) : null}
      </div>
    </Field>
  )
}

function Adornment({ icon: Icon, ok }: { icon?: LucideIcon; ok?: boolean }) {
  return (
    <>
      {Icon && (
        <Icon
          aria-hidden
          className="pointer-events-none absolute start-3 top-1/2 size-4 -translate-y-1/2 text-muted-foreground transition-colors group-focus-within/field:text-primary"
        />
      )}
      {ok && <CheckIcon aria-hidden className="pointer-events-none absolute end-3 top-1/2 size-4 -translate-y-1/2 text-primary" />}
    </>
  )
}

export function TextField({
  name,
  label,
  required,
  requiredMessage,
  validate,
  defaultValue = "",
  hint,
  icon,
  className,
  allow,
  allowMessage,
  type = "text",
  value: controlledValue,
  onTextChange,
  suggestions,
  ...input
}: FieldRules & {
  name: string
  id?: string
  value?: string
  onTextChange?: (value: string) => void
  defaultValue?: string
  hint?: ReactNode
  icon?: LucideIcon
  className?: string
  allow?: RegExp
  /** Shown when `allow` rejects typed/pasted characters (defaults to the field validator's message). */
  allowMessage?: string
  /** Values already in use, offered while typing; anything else may still be typed. */
  suggestions?: readonly string[]
  type?: "text" | "email" | "tel" | "url" | "password"
  placeholder?: string
  maxLength?: number
  autoComplete?: string
  autoFocus?: boolean
  inputMode?: React.HTMLAttributes<HTMLInputElement>["inputMode"]
}) {
  // Characters `allow` refuses (letters in a phone number, say) are explained, not silently swallowed:
  // the value stays as it was and the field says why, using the validator's own wording when it has one.
  const [rejected, setRejected] = useState<string | null>(null)
  // An amount is never cut: 1.005 stays on screen as typed and the form cannot be saved until it is corrected. (Refusing the last digit left
  // 1.00 in the box, which the next press of Save would have stored.)
  const money = allow === MONEY_TYPING
  const check = money ? withMoneyCheck(validate) : validate
  const f = useValidatedField(name, defaultValue, { label, required, requiredMessage, validate: check, extra: rejected }, controlledValue)
  const inputRef = useRef<HTMLInputElement>(null)
  const listId = useId()
  useAdoptTypedValue(inputRef, f.value)
  return (
    <FieldShell
      name={name}
      label={label}
      required={required}
      hint={input.maxLength && f.value.length >= input.maxLength ? `Maximum ${input.maxLength} characters reached — extra text was not added.` : hint}
      error={f.error}
      mark={f.mark}
      className={className}
      aside={
        input.maxLength && f.value.length > input.maxLength * 0.9 ? (
          <span className="text-caption tabular-nums text-destructive">{f.value.length} / {input.maxLength}</span>
        ) : undefined
      }
    >
      <div className="relative">
        <Input
          {...input}
          list={suggestions?.length ? listId : undefined}
          ref={inputRef}
          type={type}
          name={name}
          required={required}
          value={f.value}
          onValueChange={(v, details) => {
            if (allow && !money && !allow.test(v)) {
              setRejected(
                allowMessage ??
                  validate?.(v, {}) ??
                  `${label}: remove the unsupported characters and try again.`,
              )
              return details.cancel()
            }
            setRejected(money ? moneyTypingProblem(v) : null)
            f.change(v)
            onTextChange?.(v)
          }}
          onBlur={f.blur}
          autoCorrect="off"
          className={cn(CONTROL, icon && "ps-9", "pe-9")}
        />
        {!!suggestions?.length && (
          <datalist id={listId}>
            {suggestions.map((x) => (
              <option key={x} value={x} />
            ))}
          </datalist>
        )}
        <Adornment icon={icon} ok={f.ok} />
      </div>
    </FieldShell>
  )
}

export function TextareaField({
  name,
  label,
  required,
  requiredMessage,
  validate,
  defaultValue = "",
  hint,
  className,
  maxLength,
  rows = 4,
  placeholder,
}: FieldRules & {
  name: string
  defaultValue?: string
  hint?: ReactNode
  className?: string
  maxLength?: number
  rows?: number
  placeholder?: string
}) {
  const f = useValidatedField(name, defaultValue, { label, required, requiredMessage, validate })
  const near = maxLength && f.value.length > maxLength * 0.9
  const inputRef = useRef<HTMLTextAreaElement>(null)
  useAdoptTypedValue(inputRef, f.value)
  return (
    <FieldShell
      name={name}
      label={label}
      required={required}
      hint={hint}
      error={f.error}
      mark={f.mark}
      className={className}
      aside={
        maxLength && (near || !f.mark) ? (
          <span className={cn("text-caption tabular-nums text-muted-foreground", near && "text-destructive")}>
            {f.value.length} / {maxLength}
          </span>
        ) : undefined
      }
    >
      <Textarea
        ref={inputRef}
        name={name}
        required={required}
        rows={rows}
        maxLength={maxLength}
        placeholder={placeholder}
        value={f.value}
        onValueChange={f.change}
        onBlur={f.blur}
        className={cn(CONTROL, "h-auto min-h-24 resize-y py-2.5 leading-relaxed sm:h-auto")}
      />
    </FieldShell>
  )
}

export type Option = DropdownOption

export function SelectField({
  name,
  label,
  required,
  requiredMessage,
  validate,
  options,
  search,
  placeholder = "Select…",
  defaultValue = "",
  hint,
  icon,
  className,
  emptyLabel = "Clear selection",
}: FieldRules & {
  name: string
  options: Option[]
  /** Finds more options on the server; `options` are then only the first ones. */
  search?: DropdownSearch
  placeholder?: string
  defaultValue?: string
  hint?: ReactNode
  icon?: LucideIcon
  className?: string
  emptyLabel?: string
}) {
  const f = useValidatedField(name, defaultValue, {
    label,
    required,
    requiredMessage: requiredMessage ?? `Choose ${/^[aeiou]/i.test(label) ? "an" : "a"} ${label.toLowerCase()}.`,
    validate,
  })
  const popup = useOpen((open) => !open && f.blur())
  const known = options.map((o) => (o.value === "" ? { ...o, value: NONE } : o))
  // An optional select must be able to go back to empty once something is chosen.
  const list = !required && f.value && !known.some((o) => o.value === NONE) ? [{ value: NONE, label: emptyLabel }, ...known] : known
  // Desktop: non-modal, so pressing the next field while the list is open closes it AND focuses that field (the
  // default swallowed that first click). Phones keep the default: the list is a modal bottom sheet there.
  const isMobile = useIsMobile()
  if (isLong({ options, search }))
    return (
      <FieldShell name={name} label={label} required={required} hint={hint} error={f.error} mark={f.mark} className={className}>
        <SearchDropdown
          name={name}
          required={required}
          placeholder={placeholder}
          aria-label={label}
          aria-invalid={!!f.error || undefined}
          options={required || !f.value || options.some((o) => !o.value) ? options : [{ value: "", label: emptyLabel }, ...options]}
          search={search}
          value={f.value}
          onChange={f.change}
          onClose={f.blur}
        />
      </FieldShell>
    )
  return (
    <FieldShell name={name} label={label} required={required} hint={hint} error={f.error} mark={f.mark} className={className}>
      <Select
        name={name}
        required={required}
        presentation="auto"
        modal={isMobile ? undefined : false}
        placeholder={placeholder}
        items={list}
        value={f.value || null}
        onValueChange={(v) => f.change(typeof v === "string" && v !== NONE ? v : "")}
        {...popup}
      >
        <SelectTrigger
          className={cn(
            CONTROL,
            // Explicit hex, not tokens: inside hero-scope (or a dialog opened from it) --foreground is
            // near-white while the control stays white, so text-foreground rendered "Viewer" invisible.
            "group relative flex cursor-pointer items-center justify-between gap-2 bg-white text-start text-[#0c2328] data-open:border-ring data-open:ring-3 data-open:ring-ring/20 dark:bg-[#0a1b1f] dark:text-[#e8f0ef]",
            icon && "ps-9",
          )}
        >
          {icon && <Adornment icon={icon} />}
          {/* Closed value at full strength; placeholder muted only when nothing is chosen. */}
          <SelectValue
            placeholder={placeholder}
            className="min-w-0 truncate font-medium text-[#0c2328] data-placeholder:font-normal data-placeholder:text-[#4f5f62] dark:text-[#e8f0ef] dark:data-placeholder:text-[#9db1b3]"
          />
          <ChevronDownIcon aria-hidden className="size-4 shrink-0 text-[#4f5f62] transition-transform group-data-open:rotate-180 dark:text-[#9db1b3]" />
        </SelectTrigger>
        <SelectContent
          sideOffset={6}
          collisionPadding={12}
          className={cn(
            POPUP,
            "m-0 max-h-[min(20rem,var(--available-height))] min-w-(--anchor-width) max-w-[calc(100vw-1rem)] overflow-y-auto p-1 pb-[max(0.25rem,env(safe-area-inset-bottom))]",
            // Phone bottom sheet: as tall as its options (up to 70% of the screen), full width, no anchor-sized gap.
            "data-[presentation=sheet]:h-auto data-[presentation=sheet]:max-h-[70dvh] data-[presentation=sheet]:w-full data-[presentation=sheet]:max-w-none data-[presentation=sheet]:min-w-0 data-[presentation=sheet]:rounded-b-none data-[presentation=sheet]:rounded-t-2xl data-[presentation=sheet]:p-2",
          )}
        >
          {options.length === 0 && <p className="px-3 py-2 text-sm text-muted-foreground">Nothing to choose yet.</p>}
          {list.map((o) => (
            <SelectItem
              key={o.value}
              value={o.value}
              label={o.label}
              className="flex cursor-default items-center justify-between gap-3 rounded-md px-2.5 py-2 text-sm outline-none select-none data-highlighted:bg-accent data-selected:font-medium"
            >
              <SelectItemText>{o.label}</SelectItemText>
              <SelectItemIndicator>
                <CheckIcon aria-hidden className="size-4 text-primary" />
              </SelectItemIndicator>
            </SelectItem>
          ))}
        </SelectContent>
      </Select>
    </FieldShell>
  )
}

/** A few choices as chips: one press instead of opening a list. */
export function ChoiceField({
  name,
  label,
  required,
  requiredMessage,
  options,
  defaultValue = "",
  className,
}: FieldRules & { name: string; options: Option[]; defaultValue?: string; className?: string }) {
  const f = useValidatedField(name, defaultValue, { label, required, requiredMessage })
  return (
    <FieldShell name={name} label={label} required={required} error={f.error} mark={f.mark} className={className}>
      <RadioGroup name={name} value={f.value || null} onValueChange={(v) => f.change(String(v ?? ""))} className="flex flex-wrap gap-2">
        {options.map((o) => (
          <label
            key={o.value}
            className={cn(
              "flex min-h-11 cursor-pointer items-center rounded-full border px-4 text-sm transition-colors select-none has-focus-visible:ring-2 has-focus-visible:ring-ring has-focus-visible:ring-offset-2 has-focus-visible:ring-offset-background sm:min-h-9",
              o.value === f.value ? "border-primary bg-primary font-medium text-primary-foreground" : "border-input bg-card hover:bg-accent",
            )}
          >
            <Radio value={o.value} className="sr-only" />
            {o.label}
          </label>
        ))}
      </RadioGroup>
    </FieldShell>
  )
}

const NAV_BUTTON =
  "inline-flex size-8 items-center justify-center rounded-md text-muted-foreground transition-colors hover:bg-accent hover:text-foreground data-disabled:pointer-events-none data-disabled:opacity-30 outline-none focus-visible:ring-2 focus-visible:ring-ring"

/** Why the picker refused the typed text: outside min/max, or not a date it can read. */
export function dateProblem(text: string, label: string, min?: string, max?: string): string {
  const iso = typedDay(text)
  const show = showTypedDay
  if (iso && max && iso > max) return max === today() ? `${label} can't be in the future.` : `${label} can't be after ${show(max)}.`
  if (iso && min && iso < min) return min === today() ? `${label} can't be in the past.` : `${label} can't be before ${show(min)}.`
  return "Enter a complete date, like 15/12/2026."
}

export function DateField({
  name,
  label,
  required,
  requiredMessage,
  validate,
  defaultValue = "",
  min,
  max,
  hint,
  className,
}: FieldRules & { name: string; defaultValue?: string; min?: string; max?: string; hint?: ReactNode; className?: string }) {
  const [draftProblem, setDraftProblem] = useState<string | null>(null)
  const inputRef = useRef<HTMLInputElement>(null)
  // Refused text stays in the box while the accepted value does not change, so the two are compared once the picker has
  // judged the text. Not from onValueChange alone (typing the date it already had reports no change) nor from the input's
  // invalid mark (it also mirrors this field's own error): both left a corrected date marked wrong, and Save blocked.
  const accepted = useRef(defaultValue)
  const check = () =>
    void setTimeout(() => {
      const text = inputRef.current?.value.trim() ?? ""
      setDraftProblem(!text || typedDay(text) === accepted.current ? null : dateProblem(text, label, min, max))
    }, 0)
  const f = useValidatedField(name, defaultValue, {
    label,
    required,
    requiredMessage: requiredMessage ?? `Enter the ${label.toLowerCase()}.`,
    validate,
    extra: draftProblem,
  })
  useEffect(() => {
    accepted.current = f.value
  }, [f.value])
  const calendar = useOpen(check)
  return (
    <FieldShell name={name} label={label} required={required} hint={hint} error={f.error} mark={f.mark} className={className}>
      <DatePicker
        name={name}
        required={required}
        locale="en-IN"
        min={min}
        max={max}
        value={f.value || null}
        // Picking the date it already had from the calendar also replaces refused text without a value change.
        {...calendar}
        onValueChange={(v) => {
          accepted.current = typeof v === "string" ? v : ""
          setDraftProblem(null)
          f.change(accepted.current)
          f.blur()
        }}
      >
        <div className="relative">
          <DatePickerInput
            ref={inputRef}
            placeholder="dd/mm/yyyy"
            onBlur={() => {
              f.blur()
              check()
            }}
            onKeyDown={(e) => e.key === "Enter" && check()}
            className={cn(CONTROL, "pe-11 tabular-nums")}
          />
          <DatePickerTrigger
            aria-label={`Choose ${label.toLowerCase()} from a calendar`}
            className={cn(NAV_BUTTON, "absolute end-1.5 top-1/2 -translate-y-1/2 data-open:bg-accent data-open:text-primary")}
          >
            <CalendarIcon aria-hidden className="size-4" />
          </DatePickerTrigger>
        </div>
        <DatePickerContent collisionPadding={12} className={cn(POPUP, "m-0 max-w-[calc(100vw-1rem)] overflow-x-auto p-3")}>
          <div className="mb-2 flex items-center justify-between gap-2">
            <CalendarPrevious className={NAV_BUTTON}>
              <ChevronLeftIcon aria-hidden className="size-4" />
            </CalendarPrevious>
            <CalendarHeading className="text-sm font-semibold" />
            <CalendarNext className={NAV_BUTTON}>
              <ChevronRightIcon aria-hidden className="size-4" />
            </CalendarNext>
          </div>
          <CalendarGrid className="border-collapse">
            <CalendarWeekdays>
              {(index) => (
                <CalendarWeekday
                  index={index}
                  className="size-9 p-0 text-center align-middle text-caption font-medium text-muted-foreground"
                />
              )}
            </CalendarWeekdays>
            <CalendarWeeks>
              {(cell) => (
                <CalendarDay
                  value={cell.date}
                  className="size-9 cursor-pointer rounded-md p-0 text-center align-middle text-sm tabular-nums transition-colors outline-none hover:bg-accent focus-visible:ring-2 focus-visible:ring-ring data-today:font-semibold data-today:text-primary data-outside:text-muted-foreground/50 data-selected:bg-primary data-selected:text-primary-foreground data-disabled:pointer-events-none data-disabled:opacity-30"
                />
              )}
            </CalendarWeeks>
          </CalendarGrid>
        </DatePickerContent>
      </DatePicker>
    </FieldShell>
  )
}

export function CheckboxField({
  name,
  value = "yes",
  children,
  highlight,
  className,
  suppressServerError,
}: {
  name: string
  value?: string
  children: ReactNode
  highlight?: boolean
  className?: string
  /** The caller already shows the server message (see DuplicateConfirmField); don't repeat it inside the label. */
  suppressServerError?: boolean
}) {
  const id = useId()
  const serverError = useServerError(name)
  return (
    <label
      data-form-field={name}
      htmlFor={id}
      className={cn(
        "flex cursor-pointer items-start gap-3 rounded-lg border border-transparent p-2 text-sm leading-snug transition-colors hover:bg-accent/60",
        (highlight || serverError) && "border-destructive/40 bg-destructive/5",
        className,
      )}
    >
      <Checkbox
        id={id}
        name={name}
        value={value}
        className="mt-0.5 inline-flex size-4.5 shrink-0 items-center justify-center rounded-[5px] border border-input bg-input-background transition-colors outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-2 data-checked:border-primary data-checked:bg-primary data-checked:text-primary-foreground"
      >
        <CheckboxIndicator>
          <CheckIcon aria-hidden className="size-3.5" strokeWidth={3} />
        </CheckboxIndicator>
      </Checkbox>
      <span>
        {children}
        {serverError && !suppressServerError && serverError !== "duplicate" && (
          <span className="mt-1 block text-caption text-destructive">{serverError}</span>
        )}
      </span>
    </label>
  )
}

/**
 * Duplicate override, shown ONLY after the server flags a possible duplicate: the warning sits directly
 * above the confirmation checkbox (next to Save), so "tick the box below" is literally true and staff are
 * not shown an override card before any check has run. Nothing renders until then.
 */
export function DuplicateConfirmField({ children, className }: { children: ReactNode; className?: string }) {
  const flagged = useServerError("confirmDuplicate")
  const href = useServerError("duplicateHref")
  if (!flagged) return null
  const message =
    flagged === "duplicate"
      ? "Not saved yet — a record with the same phone or email already exists. Check that record first; tick the box below only if this is a separate record, then save again."
      : flagged
  return (
    <div className={cn("grid gap-2", className)}>
      <div role="alert" className="flex items-start gap-2 rounded-lg border border-destructive/40 bg-destructive/5 px-3 py-2.5 text-sm">
        <AlertCircleIcon aria-hidden className="mt-0.5 size-4 shrink-0 text-destructive" />
        <p className="break-words text-foreground/90">
          {message}
          {href && (
            <>
              {" "}
              {/* A new tab: following it here would throw away what was typed. */}
              <a href={href} target="_blank" rel="noreferrer" className="font-medium text-primary underline">
                Open the existing record
              </a>
            </>
          )}
        </p>
      </div>
      <CheckboxField name="confirmDuplicate" highlight suppressServerError>
        {children}
      </CheckboxField>
    </div>
  )
}

export function FormSection({
  title,
  description,
  icon: Icon,
  children,
  className,
}: {
  title: string
  description?: ReactNode
  icon?: LucideIcon
  children: ReactNode
  className?: string
}) {
  return (
    <section className={cn("rounded-2xl border border-border bg-card p-4 shadow-xs sm:p-6", className)}>
      <header className="mb-5 flex items-start gap-3">
        {Icon && (
          <span className="flex size-9 shrink-0 items-center justify-center rounded-lg bg-primary/10 text-primary">
            <Icon aria-hidden className="size-4.5" />
          </span>
        )}
        <div className="grid gap-0.5">
          <h2 className="text-base font-semibold text-foreground">{title}</h2>
          {description && <p className="text-sm text-muted-foreground">{description}</p>}
        </div>
      </header>
      <div className="grid gap-x-4 gap-y-3 sm:grid-cols-2">{children}</div>
    </section>
  )
}

export function SubmitButton({
  children,
  pendingText = "Saving…",
  className,
  variant,
  disabled,
}: {
  children: ReactNode
  pendingText?: string
  className?: string
  variant?: "default" | "outline" | "destructive"
  /** Extra disable condition, e.g. required fields still empty/invalid. */
  disabled?: boolean
}) {
  const { pending, leaving } = useFormCtx()
  const busy = pending || leaving
  return (
    <Button type="submit" size="lg" variant={variant} disabled={busy || disabled} aria-busy={busy} className={className}>
      {busy && <Loader2Icon aria-hidden className="animate-spin" />}
      {pending ? pendingText : leaving ? "Saved. Opening…" : children}
    </Button>
  )
}

/** Page-form Cancel link that cannot be tapped while a save is in flight (save-then-cancel crash). */
/** Asks before unsaved typing is thrown away. The app popup, not window.confirm: see CancelButton. */
export const confirmDiscard = () =>
  confirmDialog({
    title: "You have unsaved changes.",
    description: "Leave without saving? What you typed will be lost.",
    confirmLabel: "Leave",
    cancelLabel: "Keep editing",
    destructive: true,
  })

export function CancelButton({
  href,
  children = "Cancel",
  className,
}: {
  href: string
  children?: ReactNode
  className?: string
}) {
  const { pending, leaving, dirty, discard } = useFormCtx()
  const router = useRouter()
  const [asking, setAsking] = useState(false)
  if (pending || leaving)
    return (
      <Button type="button" variant="outline" size="lg" disabled aria-disabled className={className}>
        {children}
      </Button>
    )
  return (
    <Button
      type="button"
      variant="outline"
      size="lg"
      className={className}
      disabled={asking}
      onClick={async () => {
        // The app popup, not window.confirm: in-app browsers (iOS WKWebView) silently auto-answer
        // window.confirm, so the unsaved-changes prompt never appeared on phones.
        if (dirty) {
          setAsking(true)
          const leave = await confirmDiscard()
          setAsking(false)
          if (!leave) return
          discard()
        }
        router.push(href)
      }}
    >
      {children}
    </Button>
  )
}

export { MONEY_TYPING, moneyNumber } from "@/lib/money-input"

export const validators = {
  // Same check the server runs (entry-validation), so the form never accepts what the server rejects.
  email: ((v) => emailProblem(v)) as Validator,
  maxLength:
    (max: number): Validator =>
    (v) =>
      v.length > max ? `Keep it under ${max} characters.` : null,
}
