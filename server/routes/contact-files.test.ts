import { Hono } from 'hono'
import type { AppEnv } from '../app-env'
import { MAX_CONTACT_FILE_BYTES, cleanFileName, contentDisposition, detectContactFileType } from '../lib/contact-files'
import { addLocation, freshDb } from '../test-utils/pglite'
import { contactFilesRoute } from './contact-files'

const pdf = (extra = 40) => Buffer.concat([Buffer.from('%PDF-1.7\n'), Buffer.alloc(extra, 1)])
const png = () => Buffer.concat([Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]), Buffer.alloc(40, 7)])
const zip = () => Buffer.concat([Buffer.from([0x50, 0x4b, 0x03, 0x04]), Buffer.alloc(40, 2)])

async function setup() {
  const { db } = await freshDb()
  await addLocation(db, 'loc_a')
  await addLocation(db, 'loc_b')
  await db.query("INSERT INTO operators (id, email, name, password_hash) VALUES ('op1','dra@x.com','Dra. Rivera','h')")
  for (const [id, loc] of [['c1', 'loc_a'], ['cb', 'loc_b']] as const) {
    await db.query("INSERT INTO contacts (id, location_id, name, first_name, last_name, custom_fields) VALUES ($1,$2,'Maria Lopez','Maria','Lopez','{}'::jsonb)", [id, loc])
  }
  const mount = (loc: string) => {
    const a = new Hono<AppEnv>()
    a.use('/files/*', async (c, next) => { c.set('operatorId', 'op1'); c.set('locationId', loc); await next() })
    a.route('/files', contactFilesRoute({ db }))
    return a
  }
  const A = mount('loc_a')
  const B = mount('loc_b')
  const upload = async (app: Hono<AppEnv>, bytes: Buffer, name = 'carta.pdf', over: Record<string, string> = {}) => {
    const form = new FormData()
    form.set('contactId', over.contactId ?? 'c1')
    form.set('file', new File([new Uint8Array(bytes)], name))
    if (over.category) form.set('category', over.category)
    const res = await app.request('/files', { method: 'POST', body: form })
    return { status: res.status, body: (await res.json().catch(() => null)) as any }
  }
  const json = async (app: Hono<AppEnv>, method: string, path: string, body?: unknown) => {
    const res = await app.request(`/files${path}`, { method, ...(body !== undefined ? { body: JSON.stringify(body), headers: { 'Content-Type': 'application/json' } } : {}) })
    return { status: res.status, body: (await res.json().catch(() => null)) as any }
  }
  return { db, A, B, upload, json }
}

test('what a file is comes from its first bytes: PDF, JPEG, PNG and DOCX only', () => {
  expect(detectContactFileType(pdf(), 'x.pdf')).toBe('application/pdf')
  expect(detectContactFileType(png(), 'x.png')).toBe('image/png')
  expect(detectContactFileType(Buffer.from([0xff, 0xd8, 0xff, 0xe0, 1, 2, 3]), 'x.jpg')).toBe('image/jpeg')
  expect(detectContactFileType(zip(), 'carta.docx')).toContain('wordprocessingml')
  expect(detectContactFileType(zip(), 'archivo.zip')).toBeNull() // a zip is only accepted as a .docx
  expect(detectContactFileType(Buffer.from('<svg><script>alert(1)</script></svg>'), 'x.svg')).toBeNull()
  expect(detectContactFileType(Buffer.from('<!doctype html><script>1</script>'), 'x.pdf')).toBeNull() // the name does not decide
  expect(cleanFileName('C:\\temp\\../carta médica.pdf')).toBe('carta médica.pdf')
  expect(cleanFileName('a'.repeat(300) + '.pdf')).toHaveLength(150)
  expect(contentDisposition('attachment', 'baja "médica".pdf')).toContain("filename*=UTF-8''baja%20%22m%C3%A9dica%22.pdf")
})

test('a file is uploaded to a client, listed without its bytes, opened and downloaded through the session, and logged', async () => {
  const s = await setup()
  const up = await s.upload(s.A, pdf(), 'Carta de baja.pdf', { category: 'Letter' })
  expect(up.status).toBe(201)
  expect(up.body.file).toMatchObject({ contact_id: 'c1', name: 'Carta de baja.pdf', category: 'Letter', content_type: 'application/pdf', uploaded_by_name: 'Dra. Rivera' })
  const list = await s.json(s.A, 'GET', '?contactId=c1')
  expect(list.body.files).toHaveLength(1)
  expect(JSON.stringify(list.body)).not.toContain('"data"')
  const res = await s.A.request(`/files/${up.body.file.id}/download?inline=1`)
  expect(res.status).toBe(200)
  expect(res.headers.get('content-type')).toBe('application/pdf')
  expect(res.headers.get('content-disposition')).toMatch(/^inline;/)
  expect(res.headers.get('x-content-type-options')).toBe('nosniff')
  expect(res.headers.get('content-security-policy')).toContain('sandbox')
  expect(Buffer.from(await res.arrayBuffer()).equals(pdf())).toBe(true)
  const dl = await s.A.request(`/files/${up.body.file.id}/download`)
  expect(dl.headers.get('content-disposition')).toMatch(/^attachment;/)
  const log = await s.db.query<{ action: string; details: Record<string, unknown> }>("SELECT action, details FROM audit_log WHERE entity_type = 'contact_file' ORDER BY id")
  expect(log.map((l) => l.action)).toEqual(['contact_file.uploaded', 'contact_file.downloaded', 'contact_file.downloaded'])
  expect(JSON.stringify(log)).not.toMatch(/Carta|Letter/) // names and labels can be clinical: never in the log
})

test('only PDF, JPEG, PNG and DOCX under 10 MB are accepted, and only for a client of this practice', async () => {
  const s = await setup()
  expect((await s.upload(s.A, Buffer.from('<script>alert(1)</script>'), 'x.pdf')).body.error).toBe('unsupported_file')
  expect((await s.upload(s.A, pdf(), 'x.pdf', { contactId: 'nobody' })).status).toBe(404)
  expect((await s.upload(s.A, pdf(), 'x.pdf', { contactId: 'cb' })).status).toBe(404) // another practice's client
  const big = await s.upload(s.A, pdf(MAX_CONTACT_FILE_BYTES), 'big.pdf')
  expect(big.status).toBe(413)
  expect(big.body.error).toBe('file_too_large')
  expect((await s.upload(s.A, pdf(MAX_CONTACT_FILE_BYTES - 100), 'edge.pdf')).status).toBe(201)
  expect((await s.A.request('/files', { method: 'POST', body: JSON.stringify({}), headers: { 'Content-Type': 'application/json' } })).status).toBe(400)
})

test('another practice cannot list, open or remove a file', async () => {
  const s = await setup()
  const id = (await s.upload(s.A, pdf())).body.file.id
  expect((await s.B.request(`/files/${id}/download`)).status).toBe(404)
  expect((await s.json(s.B, 'POST', `/${id}/delete`, { reason: 'not mine to remove' })).status).toBe(404)
  expect((await s.json(s.B, 'GET', '?contactId=c1')).body.files).toEqual([])
})

test('removing a file hides it, keeps who and why, and needs a reason', async () => {
  const s = await setup()
  const id = (await s.upload(s.A, png(), 'foto.png')).body.file.id
  expect((await s.json(s.A, 'POST', `/${id}/delete`, { reason: 'ab' })).status).toBe(400)
  expect((await s.json(s.A, 'POST', `/${id}/delete`, { reason: 'Uploaded to the wrong client' })).status).toBe(200)
  expect((await s.json(s.A, 'GET', '?contactId=c1')).body.files).toEqual([])
  expect((await s.A.request(`/files/${id}/download`)).status).toBe(404)
  expect((await s.json(s.A, 'POST', `/${id}/delete`, { reason: 'again, to be sure' })).status).toBe(404)
  const row = (await s.db.query<{ deleted_by: string; delete_reason: string; n: number }>('SELECT deleted_by, delete_reason, octet_length(data) AS n FROM contact_files'))[0]!
  expect(row).toMatchObject({ deleted_by: 'op1', delete_reason: 'Uploaded to the wrong client' })
  expect(row.n).toBeGreaterThan(0) // the bytes stay
})
