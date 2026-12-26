<!-- BEGIN:nextjs-agent-rules -->

## This is NOT the Next.js you know

This version has breaking changes — APIs, conventions, and file structure may all differ from your training data. Read the relevant guide in `node_modules/next/dist/docs/` (resolved from this file's directory; in monorepos the `next` package may not be visible from the repo root) before writing any code. Heed deprecation notices.

This block is written and re-added by `next dev` — verify at `node_modules/next/dist/server/lib/generate-agent-files.js`. Removing it from a diff only re-creates the uncommitted change; committing it with your work keeps the tree clean.

<!-- END:nextjs-agent-rules -->

## UI rule

UI RULE: All new UI must use @ui-sdk/react (@ui-sdk/core) only - tables, tabs, badges, dialogs, inputs, buttons AND dropdowns. Dropdowns: always use the shared wrapper src/components/ui/app-dropdown.tsx, which is built on the UI SDK dropdown/select component with our styling. Never use native <select> and never create a new dropdown implementation in a page; import and reuse that one component.

## ui-sdk

Before using ui-sdk, follow the ui-sdk skill if it's installed, and read `node_modules/@ui-sdk/react/docs/llms.txt`. To build a new component, also search `node_modules/@ui-sdk/react/docs/core.md` by heading, and read `rendering.md` next to it.
This app does not load `@ui-sdk/core/web.css` (it targets `data-slot` names that shadcn/ui also uses); style ui-sdk parts with Meptor tokens instead (see `src/components/dashboard/sdk.tsx`).

<!-- BEGIN:nextjs-agent-upgrade -->

## Next.js upgrade reminders

Upgrade reminders emitted by this project's installed Next.js CLI during `next dev` or `next build` are part of the `experimental.agentUpgrade` workflow. Follow these reminders' instructions while respecting user instructions declining upgrades.

<!-- END:nextjs-agent-upgrade -->
