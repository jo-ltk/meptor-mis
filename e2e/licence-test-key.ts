import { createPrivateKey, createPublicKey } from "node:crypto"

/**
 * TEST-ONLY Ed25519 key pair derived from a fixed public seed, so the Playwright config (which sets LICENCE_PUBLIC_KEY for the throw-away
 * e2e server) and the spec (which signs a key) agree without committing any PEM. It protects nothing: never use it outside the e2e profile.
 */
const SEED = Buffer.alloc(32, 7)
const PKCS8_PREFIX = Buffer.from("302e020100300506032b657004220420", "hex")
export const TEST_PRIVATE_KEY = createPrivateKey({ key: Buffer.concat([PKCS8_PREFIX, SEED]), format: "der", type: "pkcs8" })
  .export({ type: "pkcs8", format: "pem" })
  .toString()
export const TEST_PUBLIC_KEY = createPublicKey(TEST_PRIVATE_KEY).export({ type: "spki", format: "pem" }).toString()
