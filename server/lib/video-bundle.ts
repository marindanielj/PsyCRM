import { createHash } from 'node:crypto'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'

/**
 * A short fingerprint of the call's browser bundle (`<staticDir>/video/chime-client.js`), read once when the server starts. The call
 * pages ask for `/video/chime-client.js?v=<fingerprint>`, so a deploy that changes the bundle makes every browser download the new one,
 * and a bundle that did not change can be kept by the browser. Without it the file always had the same address, and a browser that had
 * kept the old copy ran the old code under a page that expected the new one (a MacBook showed empty microphone lists after a deploy).
 * Undefined when there is no bundle (no static directory, or the video build was not run): the pages then ask for the plain address.
 */
export function videoBundleVersion(staticDir: string | undefined): string | undefined {
  if (!staticDir) return undefined
  try {
    return createHash('sha256').update(readFileSync(join(staticDir, 'video', 'chime-client.js'))).digest('hex').slice(0, 12)
  } catch {
    return undefined
  }
}

/** The script address for a fingerprint. Only hex digits pass, so nothing odd can ever end up in the page. */
export const videoBundleUrl = (version?: string): string =>
  version && /^[0-9a-f]{6,64}$/.test(version) ? `/video/chime-client.js?v=${version}` : '/video/chime-client.js'
