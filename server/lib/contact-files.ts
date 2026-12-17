/** Files uploaded to a client's record. What a file IS is decided by its first bytes, never by its name or the type it claims. */

export const MAX_CONTACT_FILE_BYTES = 10 * 1024 * 1024

export const CONTACT_FILE_TYPES = {
  pdf: 'application/pdf',
  jpeg: 'image/jpeg',
  png: 'image/png',
  docx: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
} as const
export type ContactFileType = (typeof CONTACT_FILE_TYPES)[keyof typeof CONTACT_FILE_TYPES]

/** PDF, JPEG, PNG or DOCX (a zip whose name ends in .docx); anything else is refused. SVG, HTML and scripts never get in. */
export function detectContactFileType(buf: Uint8Array, name: string): ContactFileType | null {
  const is = (...bytes: number[]) => buf.length > bytes.length && bytes.every((b, i) => buf[i] === b)
  if (is(0x25, 0x50, 0x44, 0x46, 0x2d)) return CONTACT_FILE_TYPES.pdf
  if (is(0xff, 0xd8, 0xff)) return CONTACT_FILE_TYPES.jpeg
  if (is(0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a)) return CONTACT_FILE_TYPES.png
  if (is(0x50, 0x4b, 0x03, 0x04) && /\.docx$/i.test(name)) return CONTACT_FILE_TYPES.docx
  return null
}

/** A file name without any path or control characters, at most 150 long. */
export function cleanFileName(raw: string): string {
  const base = raw.split(/[\\/]/).pop() ?? ''
  // eslint-disable-next-line no-control-regex
  const cleaned = base.replace(/[\u0000-\u001f\u007f]/g, '').trim()
  if (cleaned.length <= 150) return cleaned
  const dot = cleaned.lastIndexOf('.')
  const ext = dot > 0 && cleaned.length - dot <= 8 ? cleaned.slice(dot) : ''
  return cleaned.slice(0, 150 - ext.length) + ext
}

/** Content-Disposition with a safe ASCII fallback and the real name (RFC 5987). */
export function contentDisposition(kind: 'inline' | 'attachment', name: string): string {
  const ascii = name.replace(/[^\x20-\x7e]/g, '_').replace(/["\\]/g, '_')
  return `${kind}; filename="${ascii}"; filename*=UTF-8''${encodeURIComponent(name)}`
}
