/**
 * The only place where the models for Drop-to-Fill are named. Free models only; every OpenRouter request also carries a price limit of 0.
 * Checked against the live lists on 2026-12-25 (openrouter.ai/api/v1/models and /api/v1/endpoints/zdr, console.groq.com/docs/structured-outputs).
 *
 * Google's free Gemini tier is left out on purpose: its terms let Google train on what is sent and let people read it.
 */
export type Attempt = { provider: "openrouter" | "groq"; models: string[]; zeroRetention?: true }

/** In order of preference. One drop uses at most the first two that are set up and not resting after a limit. */
export const ATTEMPTS: Attempt[] = [
  // Keeps nothing at all.
  { provider: "openrouter", models: ["z-ai/glm-5.3:free"], zeroRetention: true },
  { provider: "groq", models: ["openai/gpt-oss-120b"] },
  // Any of these that promises not to collect data; the others are skipped by OpenRouter.
  { provider: "openrouter", models: ["prime-intellect/intellect-4:free", "particle-ai/particle-1:free", "z-ai/glm-5.3:free"] },
]
export const MAX_ATTEMPTS = 2
export const TIMEOUT_MS = 7_000
