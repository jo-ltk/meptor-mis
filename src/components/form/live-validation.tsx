"use client"

/**
 * Live validation for every plain form in the app, mounted once in the root layout. It reads the native constraints
 * already on the controls (required, type=email, min/max, maxLength, pattern) plus two app rules (phone numbers and
 * `data-not-before="<other field name>"` for dates), and shows a message under the control while the user types
 * (after a short pause), on blur and on submit, in place of the browser's bubble.
 * Forms with `noValidate` or `data-no-live-validation`, and controls inside a ui-sdk Field, are left alone.
 */
import { useEffect } from "react"
import { phoneProblem } from "@/lib/phone"

type Control = HTMLInputElement | HTMLSelectElement | HTMLTextAreaElement

const CONTROLS =
  "input:not([type=hidden],[type=checkbox],[type=radio],[type=submit],[type=button],[type=reset],[type=file],[type=range],[type=color]),select,textarea"
const SETTLE_MS = 450
const PHONE_CHARS = /^[0-9\s().+\-/]*$/

function controlOf(target: EventTarget | null): Control | null {
  if (!(target instanceof HTMLElement) || !target.matches(CONTROLS)) return null
  const el = target as Control
  if (!el.form || el.form.noValidate || el.form.hasAttribute("data-no-live-validation")) return null
  if (el.closest('[data-slot="field"]')) return null
  return el
}

const isPhone = (el: Control) => el instanceof HTMLInputElement && (el.type === "tel" || /(^|[^a-z])(phone|mobile)/i.test(el.name))

function labelOf(el: Control): string {
  const aria = el.getAttribute("aria-label")
  if (aria) return aria
  const label = el.labels?.[0]
  if (!label) return "This field"
  const text = [...label.childNodes]
    .filter((n) => !(n instanceof Element && (n.matches(CONTROLS) || n.querySelector(CONTROLS) || n.matches("[data-live-error]"))))
    .map((n) => n.textContent ?? "")
    .join(" ")
    .replace(/\(.*?\)/g, "")
    .replace(/[*:]/g, "")
    .replace(/\s+/g, " ")
    .trim()
  return text || "This field"
}

const showDate = (iso: string) => (/^\d{4}-\d{2}-\d{2}$/.test(iso) ? iso.split("-").reverse().join("/") : iso)
const lower = (s: string) => s.charAt(0).toLowerCase() + s.slice(1)

function localToday() {
  const d = new Date()
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`
}

function applyAppRules(el: Control) {
  let message = ""
  if (isPhone(el)) message = phoneProblem(el.value) ?? ""
  const ref = el.dataset.notBefore
  if (!message && ref && el.value && el.form) {
    const other = el.form.elements.namedItem(ref)
    if (other instanceof HTMLInputElement && other.value && el.value < other.value)
      message = `${labelOf(el)} can't be before the ${lower(labelOf(other))} (${showDate(other.value)}).`
  }
  if (el.validationMessage !== message || el.validity.customError !== !!message) el.setCustomValidity(message)
}

function messageFor(el: Control): string | null {
  const v = el.validity
  if (v.valid) return null
  const label = labelOf(el)
  if (v.customError) return el.validationMessage
  if (v.badInput)
    return el instanceof HTMLInputElement && el.type === "date"
      ? `Enter a complete date for ${lower(label)}.`
      : `Enter a valid ${lower(label)}.`
  if (v.valueMissing)
      return el instanceof HTMLSelectElement ? `Choose ${/^[aeiou]/i.test(label) ? "an" : "a"} ${lower(label)}.` : `${label} is required.`
  if (v.typeMismatch && el instanceof HTMLInputElement && el.type === "email") return "Enter a valid email address, like name@example.com."
  if (v.typeMismatch && el instanceof HTMLInputElement && el.type === "url") return "Enter a full web address, like https://example.com."
  if (el instanceof HTMLInputElement && v.rangeOverflow) {
    if (el.type === "date")
      return el.max === localToday() ? `${label} can't be in the future.` : `${label} can't be after ${showDate(el.max)}.`
    return `${label} can't be more than ${el.max}.`
  }
  if (el instanceof HTMLInputElement && v.rangeUnderflow)
    return el.type === "date" ? `${label} can't be before ${showDate(el.min)}.` : `${label} can't be less than ${el.min}.`
  if (v.tooLong) return `Keep ${lower(label)} under ${(el as HTMLInputElement).maxLength} characters.`
  if (v.tooShort) return `${label} needs at least ${(el as HTMLInputElement).minLength} characters.`
  if (v.patternMismatch) return el.title || el.validationMessage
  return el.validationMessage
}

let nextId = 0

function render(el: Control, { ignoreMissing = false } = {}) {
  const problem = messageFor(el)
  const message = problem && !(ignoreMissing && el.validity.valueMissing) ? problem : null
  const anchor = el.closest<HTMLElement>('[data-slot="input-group"]') ?? el
  let note =
    anchor.nextElementSibling instanceof HTMLElement && anchor.nextElementSibling.matches("[data-live-error]")
      ? anchor.nextElementSibling
      : null

  if (!message) {
    if (note) {
      el.setAttribute(
        "aria-describedby",
        (el.getAttribute("aria-describedby") ?? "")
          .split(" ")
          .filter((id) => id && id !== note!.id)
          .join(" "),
      )
      note.remove()
    }
    if (el.hasAttribute("data-live-invalid")) {
      el.removeAttribute("data-live-invalid")
      el.removeAttribute("aria-invalid")
    }
    return
  }
  if (!note) {
    note = document.createElement("p")
    note.id = `live-error-${++nextId}`
    note.dataset.liveError = ""
    note.setAttribute("role", "alert")
    note.className = "mt-1 text-caption font-normal text-destructive"
    anchor.after(note)
    el.setAttribute("aria-describedby", `${el.getAttribute("aria-describedby") ?? ""} ${note.id}`.trim())
  }
  if (note.textContent !== message) note.textContent = message
  el.setAttribute("data-live-invalid", "")
  el.setAttribute("aria-invalid", "true")
}

function checkForm(form: HTMLFormElement) {
  for (const el of form.querySelectorAll<Control>(CONTROLS)) if (controlOf(el)) applyAppRules(el)
}

export function LiveValidation() {
  // Chrome autofill fires keydown events without a `key`. ui-sdk's document-level shortcut handlers read `event.key.length`
  // and throw on them ("Cannot read properties of undefined (reading 'length')"). Window capture runs before any
  // document listener, so those key-less events are stopped here; they carry nothing a shortcut could use.
  useEffect(() => {
    const dropKeyless = (e: KeyboardEvent) => {
      if (typeof e.key !== "string") e.stopImmediatePropagation()
    }
    window.addEventListener("keydown", dropKeyless, { capture: true })
    return () => window.removeEventListener("keydown", dropKeyless, { capture: true })
  }, [])

  useEffect(() => {
    const timers = new WeakMap<Control, ReturnType<typeof setTimeout>>()
    let focusedThisSubmit = false

    const onBeforeInput = (e: Event) => {
      const el = controlOf(e.target)
      const data = (e as InputEvent).data
      if (el && isPhone(el) && data && !PHONE_CHARS.test(data)) e.preventDefault()
    }

    const onInput = (e: Event) => {
      const el = controlOf(e.target)
      if (!el) return
      applyAppRules(el)
      clearTimeout(timers.get(el))
      if (el.validity.valid || el.hasAttribute("data-live-invalid")) render(el, { ignoreMissing: !el.dataset.liveTouched })
      else
        timers.set(
          el,
          setTimeout(() => render(el, { ignoreMissing: !el.dataset.liveTouched }), SETTLE_MS),
        )
      if (el.name && el.form) {
        for (const dep of el.form.querySelectorAll<Control>(`[data-not-before="${CSS.escape(el.name)}"]`)) {
          applyAppRules(dep)
          if (dep.value) render(dep)
        }
      }
    }

    const onCommit = (e: Event) => {
      const el = controlOf(e.target)
      if (!el) return
      clearTimeout(timers.get(el))
      el.dataset.liveTouched = "true"
      applyAppRules(el)
      render(el)
    }

    const onFocusIn = (e: Event) => {
      const el = controlOf(e.target)
      if (el) applyAppRules(el)
    }

    const onInvalid = (e: Event) => {
      const el = controlOf(e.target)
      if (!el) return
      e.preventDefault()
      el.dataset.liveTouched = "true"
      render(el)
      if (!focusedThisSubmit) {
        focusedThisSubmit = true
        el.focus({ preventScroll: true })
        el.scrollIntoView({ block: "center", behavior: "smooth" })
        setTimeout(() => (focusedThisSubmit = false), 0)
      }
    }

    const beforeSubmit = (form: HTMLFormElement | null | undefined) => {
      if (form && !form.noValidate && !form.hasAttribute("data-no-live-validation")) checkForm(form)
    }
    const onClick = (e: MouseEvent) => {
      const button =
        e.target instanceof Element ? e.target.closest<HTMLButtonElement | HTMLInputElement>("button,input[type=submit]") : null
      if (button && button.type === "submit") beforeSubmit(button.form)
    }
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === "Enter" && e.target instanceof HTMLInputElement) beforeSubmit(e.target.form)
    }
    // A submit that passed validation: clear any message the live check left on a field whose value was then
    // changed without an input event (React state, auto-fill), so no red border outlives a corrected value.
    const onSubmit = (e: Event) => {
      const form = e.target
      if (!(form instanceof HTMLFormElement)) return
      form.querySelectorAll<Control>("[data-live-invalid]").forEach((el) => {
        if (!controlOf(el)) return
        applyAppRules(el)
        render(el, { ignoreMissing: true })
      })
    }
    const onReset = (e: Event) => {
      const form = e.target as HTMLFormElement
      form.querySelectorAll("[data-live-error]").forEach((n) => n.remove())
      form.querySelectorAll<Control>("[data-live-invalid]").forEach((el) => {
        el.removeAttribute("data-live-invalid")
        el.removeAttribute("aria-invalid")
        delete el.dataset.liveTouched
      })
    }

    const options = { capture: true }
    document.addEventListener("beforeinput", onBeforeInput, options)
    document.addEventListener("input", onInput, options)
    document.addEventListener("change", onCommit, options)
    document.addEventListener("focusout", onCommit, options)
    document.addEventListener("focusin", onFocusIn, options)
    document.addEventListener("invalid", onInvalid, options)
    document.addEventListener("click", onClick, options)
    document.addEventListener("keydown", onKeyDown, options)
    document.addEventListener("reset", onReset, options)
    document.addEventListener("submit", onSubmit, options)
    return () => {
      document.removeEventListener("submit", onSubmit, options)
      document.removeEventListener("beforeinput", onBeforeInput, options)
      document.removeEventListener("input", onInput, options)
      document.removeEventListener("change", onCommit, options)
      document.removeEventListener("focusout", onCommit, options)
      document.removeEventListener("focusin", onFocusIn, options)
      document.removeEventListener("invalid", onInvalid, options)
      document.removeEventListener("click", onClick, options)
      document.removeEventListener("keydown", onKeyDown, options)
      document.removeEventListener("reset", onReset, options)
    }
  }, [])
  return null
}
