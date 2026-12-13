import { createCn } from "cn/config"

/**
 * Class-name merger (clsx + tailwind-merge semantics) taught the Meptor design-system utilities,
 * so e.g. `text-card-title` is merged as a font size (not a colour) and `bg-hatch` as a background image.
 */
export const cn = createCn({
  extend: {
    classGroups: {
      "font-size": [
        {
          text: ["hero-title", "page-title", "section-title", "card-title", "kpi", "kpi-sm", "body-sm", "label", "caption", "overline"],
        },
      ],
      shadow: [{ shadow: ["card", "pop"] }],
      "bg-image": [{ bg: ["hatch"] }],
    },
  },
})
