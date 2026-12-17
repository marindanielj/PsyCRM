import { zValidator } from '@hono/zod-validator'
import { type Context, Hono } from 'hono'
import { z } from 'zod'
import type { AppEnv } from '../app-env'
import type { Database } from '../db/database'
import { auditContext } from '../lib/audit'
import { MAX_CONTACT_FILE_BYTES, cleanFileName, contentDisposition, detectContactFileType } from '../lib/contact-files'
import { ContactFilesRepo } from '../repos/contact-files-repo'

/**
 * Files the therapist uploads to a client's record, at /api/loc/:loc/contact-files (behind operatorAuth + locationAccess +
 * the `documents` module). Therapist only: there is no public or client-facing route. Bytes are served through the
 * session, never by a shareable link, and never sniffed or run by the browser.
 */
export function contactFilesRoute(deps: { db: Database }): Hono<AppEnv> {
  const app = new Hono<AppEnv>()
  const repo = (c: Context<AppEnv>) => new ContactFilesRepo(deps.db, c.get('locationId'))
  const ctx = auditContext

  app.get('/', zValidator('query', z.object({ contactId: z.string().min(1) })), async (c) => {
    return c.json({ files: await repo(c).list(c.req.valid('query').contactId) })
  })

  // multipart/form-data: contactId, file, category (optional).
  app.post('/', async (c) => {
    const declared = Number(c.req.header('content-length') ?? 0)
    if (declared > MAX_CONTACT_FILE_BYTES + 64 * 1024) return c.json({ error: 'file_too_large' }, 413)
    let form: Record<string, unknown>
    try {
      form = await c.req.parseBody()
    } catch {
      return c.json({ error: 'invalid_upload' }, 400)
    }
    const file = form.file
    const contactId = typeof form.contactId === 'string' ? form.contactId : ''
    if (!(file instanceof File) || !contactId) return c.json({ error: 'invalid_upload' }, 400)
    if (file.size > MAX_CONTACT_FILE_BYTES) return c.json({ error: 'file_too_large' }, 413)
    const data = Buffer.from(await file.arrayBuffer())
    const name = cleanFileName(file.name)
    const type = name ? detectContactFileType(data, name) : null
    if (!type) return c.json({ error: 'unsupported_file' }, 422)
    const category = typeof form.category === 'string' && form.category.trim() ? form.category.trim().slice(0, 60) : null
    const r = await repo(c).add({ contactId, name, category, type, data }, c.get('operatorId'), ctx(c))
    if (r.ok) return c.json({ ok: true, file: r.file }, 201)
    return c.json({ error: r.error === 'too_large' ? 'file_too_large' : r.error }, r.error === 'unknown_contact' ? 404 : r.error === 'too_large' ? 413 : 400)
  })

  // PDF and images open in the browser (`?inline=1`), inside a sandbox; everything else downloads.
  app.get('/:id/download', async (c) => {
    const f = await repo(c).read(c.req.param('id'), ctx(c))
    if (!f) return c.json({ error: 'not found' }, 404)
    const inline = c.req.query('inline') === '1' && f.type !== 'application/vnd.openxmlformats-officedocument.wordprocessingml.document'
    return new Response(new Uint8Array(f.data), {
      headers: {
        'Content-Type': f.type,
        'Content-Length': String(f.data.length),
        'Content-Disposition': contentDisposition(inline ? 'inline' : 'attachment', f.name),
        'X-Content-Type-Options': 'nosniff',
        'Content-Security-Policy': "sandbox; default-src 'none'; style-src 'unsafe-inline'; img-src data:",
        'Cache-Control': 'no-store',
      },
    })
  })

  app.post('/:id/delete', zValidator('json', z.object({ reason: z.string().trim().min(3).max(300) })), async (c) => {
    return (await repo(c).remove(c.req.param('id'), c.req.valid('json').reason, c.get('operatorId'), ctx(c))) ? c.json({ ok: true }) : c.json({ error: 'not found' }, 404)
  })

  return app
}
