/** The Meptor class names that `cn` must know, so that `text-card-title` is a font size and not a colour. After a change: pnpm cn:tables */
const classes = {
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
}

export default classes
