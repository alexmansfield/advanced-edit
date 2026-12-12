/**
 * Which links the app hands to the person's browser. Anything else (file:,
 * smb:, custom app schemes, javascript:) is refused, so a link can never make
 * macOS open a local file or launch another app.
 */
const EXTERNAL_PROTOCOLS = new Set(['https:', 'http:', 'mailto:'])

export function isSafeExternalLink(url: string): boolean {
  try {
    return EXTERNAL_PROTOCOLS.has(new URL(url).protocol)
  } catch {
    return false
  }
}
