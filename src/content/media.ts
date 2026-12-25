/**
 * Every picture on the site. The files in /public/images are on-brand placeholders: replace a file with your own
 * photo or screenshot (any format next/image supports) and update its `src` here. Keep the suggested crops:
 * hero 21:9 (it is cropped to 4:5 on phones), module cards 16:9, the recruitment card and screenshots 16:10.
 */
export const media = {
  /* raw: served as the original file, not recompressed by next/image, for full clarity */
  hero: { src: "/images/hero-studio.webp", alt: "A smiling team member stretching at her desk in a creative studio", raw: true },
  recruitment: { src: "/images/module-recruitment-call.png", alt: "A recruiter juggling a phone call at a busy desk", raw: true },
  hr: { src: "/images/module-hr.png", alt: "A professional on a call while reviewing plans at his desk", raw: true },
  business: { src: "/images/module-business.png", alt: "A thoughtful business professional in a bright office", raw: true },
  interview: { src: "/images/recruitment-handshake.png", alt: "A smiling candidate shaking hands after being placed", raw: true },
  hrScreen: {
    src: "/images/screen-bd-dashboard.png",
    alt: "Meptor MIS business development dashboard showing invoiced versus collected and enquiry trend",
    url: "meptor-mis.vercel.app / business-development",
    raw: true,
  },
  analyticsScreen: {
    src: "/images/screen-dashboard.png",
    alt: "Meptor MIS dashboard showing income versus target and enquiry trend",
    url: "meptor-mis.vercel.app / dashboard",
    raw: true,
  },
} as const

export type MediaKey = keyof typeof media
