import { confirmDialog } from "@/components/confirm-dialog"
import { formatInt } from "@/lib/format"
import { LARGE_MONEY, moneyNumber } from "@/lib/money-input"

/** The amounts of a form that were typed or changed. `data-money` holds what the box opened with (form-kit's TextField, quotation total). */
export const moneyIn = (form: HTMLFormElement): number[] =>
  [...form.querySelectorAll<HTMLInputElement>("input[data-money]")]
    .filter((x) => moneyNumber(x.value) !== moneyNumber(x.dataset.money ?? ""))
    .map((x) => moneyNumber(x.value))

/** One digit too many is easy to type: a very large amount is only saved after a second look. */
export async function confirmLargeMoney(amounts: readonly number[], from = LARGE_MONEY): Promise<boolean> {
  const large = Math.max(0, ...amounts)
  if (large < from) return true
  return confirmDialog({
    title: `Is ${formatInt(Math.round(large))} right?`,
    description: "That is a very large amount. Check for an extra digit before saving.",
    confirmLabel: "Yes, save it",
    cancelLabel: "Go back",
  })
}
