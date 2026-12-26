import { Button as ButtonPrimitive } from "@base-ui/react/button"
import { cva, type VariantProps } from "class-variance-authority"
import { cn } from "@/lib/utils"

/* Meptor: pill buttons (radius-full) · sm 32px · default 36px · lg 40px. Focus = solid 2px ring + 2px offset. */
const variants = cva(
  "group/button inline-flex shrink-0 items-center justify-center rounded-full border border-transparent bg-clip-padding text-[0.8125rem] font-medium whitespace-nowrap transition-colors duration-150 outline-none select-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-2 focus-visible:ring-offset-background disabled:pointer-events-none disabled:opacity-50 aria-busy:pointer-events-none aria-invalid:border-destructive aria-invalid:ring-2 aria-invalid:ring-destructive/30 [&_svg]:pointer-events-none [&_svg]:shrink-0 [&_svg:not([class*='size-'])]:size-4",
  {
    variants: {
      variant: {
        default: "bg-primary text-primary-foreground hover:bg-primary-strong active:bg-primary-active aria-expanded:bg-primary-strong",
        outline:
          "border-input bg-card text-foreground hover:bg-accent hover:text-accent-foreground active:bg-[color-mix(in_oklab,var(--accent),var(--foreground)_10%)] aria-expanded:bg-accent aria-expanded:text-accent-foreground",
        secondary:
          "bg-secondary text-secondary-foreground hover:bg-[color-mix(in_oklab,var(--secondary),var(--foreground)_6%)] active:bg-[color-mix(in_oklab,var(--secondary),var(--foreground)_14%)] aria-expanded:bg-[color-mix(in_oklab,var(--secondary),var(--foreground)_6%)]",
        ghost:
          "hover:bg-accent hover:text-accent-foreground active:bg-[color-mix(in_oklab,var(--accent),var(--foreground)_10%)] aria-expanded:bg-accent aria-expanded:text-accent-foreground",
        // Outlined, never filled: with a red company colour a filled Delete looks the same as Save.
        destructive:
          "border-destructive bg-destructive-soft text-destructive hover:bg-[color-mix(in_oklab,var(--destructive-soft),var(--destructive)_10%)] active:bg-[color-mix(in_oklab,var(--destructive-soft),var(--destructive)_22%)] focus-visible:ring-destructive",
        link: "h-auto! rounded-sm px-0! text-primary underline underline-offset-4 hover:text-primary-strong",
      },
      // Touch heights on phones (44px for all), compact density from sm up.
      size: {
        default: "h-11 gap-1.5 sm:h-9 px-4 has-data-[icon=inline-end]:pr-3 has-data-[icon=inline-start]:pl-3",
        xs: "h-11 gap-1 sm:h-7 px-2.5 text-xs has-data-[icon=inline-end]:pr-2 has-data-[icon=inline-start]:pl-2 [&_svg:not([class*='size-'])]:size-3.5",
        sm: "h-11 gap-1.5 sm:h-8 px-3 has-data-[icon=inline-end]:pr-2.5 has-data-[icon=inline-start]:pl-2.5",
        lg: "h-11 gap-2 sm:h-10 px-5 text-sm has-data-[icon=inline-end]:pr-4 has-data-[icon=inline-start]:pl-4",
        icon: "size-11 sm:size-9",
        "icon-xs": "size-11 sm:size-7 [&_svg:not([class*='size-'])]:size-3.5",
        "icon-sm": "size-11 sm:size-8",
        "icon-lg": "size-11 sm:size-10",
      },
    },
    defaultVariants: {
      variant: "default",
      size: "default",
    },
  },
)

/** Merged, so an outline keeps its border: the base's transparent one used to win when this was used on its own. */
const buttonVariants = ({ className, ...props }: VariantProps<typeof variants> & { className?: string } = {}) =>
  cn(variants(props), className)

function Button({ className, variant = "default", size = "default", ...props }: ButtonPrimitive.Props & VariantProps<typeof variants>) {
  return <ButtonPrimitive data-slot="button" className={cn(variants({ variant, size, className }))} {...props} />
}

export { Button, buttonVariants }
