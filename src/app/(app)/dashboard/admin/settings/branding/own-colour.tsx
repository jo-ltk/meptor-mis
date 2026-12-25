"use client"

import {
  ColorPicker,
  ColorPickerArea,
  ColorPickerAreaThumb,
  ColorPickerInput,
  ColorPickerSlider,
  ColorPickerSliderThumb,
} from "@ui-sdk/react/color-picker"
import { RotateCcwIcon } from "lucide-react"
import { FOCUS, INPUT } from "@/components/sdk/styles"
import { Button } from "@/components/ui/button"
import { buttonShade } from "@/lib/branding/colour"
import { DEFAULT_COLOURS } from "@/lib/branding/model"
import { cn } from "@/lib/utils"

const THUMB = cn("size-5 rounded-full border-2 border-white bg-(--color-picker-color) shadow-pop", FOCUS)

/** One colour of the customer's own; the rest of the theme is made from it. Only changes the draft. */
export function OwnColour({
  value,
  onChange,
  onReset,
}: {
  value: string
  onChange: (colour: string) => void
  onReset: () => void
}) {
  const used = buttonShade(value)
  return (
    <ColorPicker aria-label="Your colour" format="hex" value={value} onValueChange={onChange} className="grid gap-4 sm:grid-cols-2">
      <div className="grid gap-3">
        <ColorPickerArea className="relative h-36 touch-none rounded-lg border" style={{ background: "var(--color-area-background)" }}>
          <ColorPickerAreaThumb className={THUMB} />
        </ColorPickerArea>
        <ColorPickerSlider
          channel="hue"
          className="relative h-5 touch-none rounded-full border"
          style={{ background: "var(--color-slider-background)" }}
        >
          <ColorPickerSliderThumb className={THUMB} />
        </ColorPickerSlider>
      </div>
      <div className="grid content-start gap-3">
        <label className="grid gap-1.5 text-label">
          Colour code
          <span className="flex items-center gap-2">
            <span aria-hidden className="size-9 shrink-0 rounded-md border" style={{ background: used }} />
            <ColorPickerInput aria-label="Colour code" className={cn(INPUT, "font-mono uppercase max-sm:h-11")} />
          </span>
        </label>
        <p role="status" className="text-caption text-muted-foreground">
          {used === value
            ? "Easy to read. Your colour is used as it is."
            : `Buttons in this colour would be hard to read, so we use a slightly darker shade: ${used.toUpperCase()}.`}
        </p>
        <Button
          type="button"
          variant="outline"
          className="justify-self-start"
          disabled={value === DEFAULT_COLOURS.primary}
          onClick={onReset}
        >
          <RotateCcwIcon data-icon="inline-start" /> Reset to default
        </Button>
      </div>
    </ColorPicker>
  )
}
