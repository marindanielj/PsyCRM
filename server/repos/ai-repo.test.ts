import { readFileSync } from 'node:fs'
import { bedrockAi } from '../lib/ai/client'
import { checkAiConnection } from '../lib/ai/check'
import { DEFAULT_AI_MODEL } from '../lib/ai/models'
import { addLocation, asActor, freshDb } from '../test-utils/pglite'
import { AiDraftsRepo, AiSourcesRepo, MAX_AI_SOURCE_BYTES, eraseExpiredAiSources } from './ai-repo'
import { SessionNotesRepo } from './session-notes-repo'

const TEXT = 'Texto inventado de una sesión inventada'
const ctx = { actor: { type: 'operator' as const, id: 'op1' } }
const actor = { operatorId: 'op1' }

// One database for the whole file (loading the schema is the slow part); every test uses its own note.
type Db = Awaited<ReturnType<typeof freshDb>>
let db: Db['db']
let pg: Db['pg']
let n = 0
beforeAll(async () => {
  ;({ db, pg } = await freshDb())
  await addLocation(db, 'loc_a')
  await addLocation(db, 'loc_b')
  await db.query("INSERT INTO operators (id, email, name, password_hash) VALUES ('op1','dra@x.com','Dra. Rivera','h')")
  await db.query("INSERT INTO contacts (id, location_id, name) VALUES ('c1','loc_a','Ana Inventada')")
})

const newNote = async (): Promise<string> => {
  const id = `n${++n}`
  await asActor(db, 'op1', (tx) =>
    tx.query("INSERT INTO session_notes (id, location_id, contact_id, session_date, created_by, risk_suicidal, risk_self_harm, risk_harm_others, risk_level) VALUES ($1,'loc_a','c1','2026-12-01','op1','denied','denied','denied','low')", [id]))
  return id
}
const sources = (loc = 'loc_a') => new AiSourcesRepo(db, loc)
const addText = (noteId: string, loc = 'loc_a') => sources(loc).add({ noteId, kind: 'chat', type: 'text/plain', data: Buffer.from(TEXT) }, 'op1', ctx)
const left = async (noteId: string) => (await db.query('SELECT 1 FROM ai_sources WHERE note_id = $1', [noteId])).length
const audits = (noteId: string) => db.query<{ action: string; actor_type: string; details: Record<string, unknown> }>("SELECT action, actor_type, details FROM audit_log WHERE details->>'noteId' = $1 ORDER BY chain_seq", [noteId])

test('a source is stored on a draft, read back, and audited without its content', async () => {
  const note = await newNote()
  const r = await addText(note)
  if (!r.ok) throw new Error(r.error)
  expect(await sources().list(note)).toHaveLength(1)
  expect((await sources().read(r.source.id))?.data.toString()).toBe(TEXT)
  const log = await audits(note)
  expect(log.map((a) => a.action)).toEqual(['ai.source_uploaded'])
  expect(JSON.stringify(log)).not.toContain('inventada')
})

test('another practice can neither add to, see, read nor remove it', async () => {
  const note = await newNote()
  const r = await addText(note)
  if (!r.ok) throw new Error(r.error)
  expect(await addText(note, 'loc_b')).toEqual({ ok: false, error: 'unknown_note' })
  expect(await sources('loc_b').list(note)).toEqual([])
  expect(await sources('loc_b').read(r.source.id)).toBeNull()
  expect(await sources('loc_b').remove(r.source.id, ctx)).toBe(false)
  expect(await left(note)).toBe(1)
})

test('empty and oversized sources are refused', async () => {
  const note = await newNote()
  const add = (data: Buffer) => sources().add({ noteId: note, kind: 'photo', type: 'image/jpeg', data }, 'op1', ctx)
  expect(await add(Buffer.alloc(0))).toEqual({ ok: false, error: 'empty' })
  expect(await add(Buffer.alloc(MAX_AI_SOURCE_BYTES + 1))).toEqual({ ok: false, error: 'too_large' })
})

test('signing the note erases its sources, audits each one, and accepts no more', async () => {
  const note = await newNote()
  const other = await newNote()
  await addText(note)
  await addText(note)
  await addText(other)
  expect((await new SessionNotesRepo(db, 'loc_a').sign(note, actor)).ok).toBe(true)
  expect(await left(note)).toBe(0)
  expect(await left(other)).toBe(1)
  const erased = (await audits(note)).filter((a) => a.action === 'ai.source_deleted')
  expect(erased.map((a) => a.details.reason)).toEqual(['signed', 'signed'])
  expect(await addText(note)).toEqual({ ok: false, error: 'note_not_draft' })
})

test('a note that cannot be signed yet keeps its sources', async () => {
  const note = await newNote()
  await addText(note)
  await asActor(db, 'op1', (tx) => tx.query('UPDATE session_notes SET risk_level = NULL WHERE id = $1', [note]))
  expect((await new SessionNotesRepo(db, 'loc_a').sign(note, actor)).ok).toBe(false)
  expect(await left(note)).toBe(1)
})

test('deleting the draft erases its sources too', async () => {
  const note = await newNote()
  await addText(note)
  expect((await new SessionNotesRepo(db, 'loc_a').softDelete(note, 'duplicada', actor)).ok).toBe(true)
  expect(await left(note)).toBe(0)
  expect((await audits(note)).at(-1)?.details.reason).toBe('note_deleted')
})

test('the database erases them even when a note is signed outside the application code', async () => {
  const note = await newNote()
  await addText(note)
  await asActor(db, 'op1', (tx) => tx.query("UPDATE session_notes SET status='signed', signed_at=now(), signed_by='op1' WHERE id=$1", [note]))
  expect(await left(note)).toBe(0)
})

test('after 30 days a source is unreadable at once and the hourly pass erases it; the limit cannot be stretched', async () => {
  const note = await newNote()
  const r = await addText(note)
  if (!r.ok) throw new Error(r.error)
  await expect(db.query("UPDATE ai_sources SET expires_at = created_at + interval '31 days' WHERE id = $1", [r.source.id])).rejects.toThrow(/ai_sources_expiry/)
  await db.query("UPDATE ai_sources SET created_at = now() - interval '31 days', expires_at = now() - interval '1 day' WHERE id = $1", [r.source.id])
  expect(await sources().read(r.source.id)).toBeNull()
  expect(await sources().list(note)).toEqual([])
  expect(await eraseExpiredAiSources(db)).toBe(1)
  expect(await left(note)).toBe(0)
  expect((await audits(note)).at(-1)).toMatchObject({ action: 'ai.source_deleted', actor_type: 'system', details: { reason: 'expired' } })
  expect(await eraseExpiredAiSources(db)).toBe(0)
})

test('a draft records model, prompt and the origin of each field, and refuses free text there', async () => {
  const note = await newNote()
  const base = { noteId: note, model: DEFAULT_AI_MODEL, promptVersion: 'dap-1', inputTokens: 1, outputTokens: 2 }
  const drafts = new AiDraftsRepo(db, 'loc_a')
  expect((await drafts.record({ ...base, provenance: { dataSubjective: { basis: 'source', sourceIds: ['s1'] }, plan: { basis: 'missing' } } }, 'op1', ctx)).ok).toBe(true)
  expect((await audits(note)).at(-1)).toMatchObject({ action: 'ai.draft_generated', details: { fields: ['dataSubjective', 'plan'], promptVersion: 'dap-1' } })
  await expect(drafts.record({ ...base, provenance: { plan: { basis: 'source', quote: TEXT } as never } }, 'op1', ctx)).rejects.toThrow()
  expect(await new AiDraftsRepo(db, 'loc_b').record({ ...base, provenance: {} }, 'op1', ctx)).toEqual({ ok: false, error: 'unknown_note' })
})

test('the connection check calls the model once with an invented session and leaves its line in the audit log, pass or fail', async () => {
  const sent: unknown[] = []
  const ai = (mode: string) =>
    bedrockAi({
      region: 'us-east-1', models: { fallback: DEFAULT_AI_MODEL, byTask: {} }, readRetention: async () => mode,
      send: async (p) => {
        sent.push(p)
        return { stop_reason: 'end_turn', content: [{ type: 'text', text: '{"facts":["Duerme 5 horas"],"missing":[]}' }], usage: { input_tokens: 5, output_tokens: 6 } } as never
      },
    })
  await checkAiConnection({ db, ai: ai('none') }, 'loc_b')
  await expect(checkAiConnection({ db, ai: ai('default') }, 'loc_b')).rejects.toThrow(/retention_not_none/)
  await expect(checkAiConnection({ db, ai: ai('none') }, 'nope')).rejects.toThrow(/unknown practice/)
  expect(sent).toHaveLength(1)
  const log = await db.query<{ details: unknown }>("SELECT details FROM audit_log WHERE action = 'ai.connection_checked' ORDER BY chain_seq")
  expect(log.map((l) => l.details)).toEqual([
    { ok: true, model: DEFAULT_AI_MODEL, inputTokens: 5, outputTokens: 6, sample: 'dap-01-work-anxiety' },
    { ok: false, error: 'retention_not_none' },
  ])
})

test('the schema applies again over existing data', async () => {
  await pg.exec(readFileSync(new URL('../../db/schema.sql', import.meta.url), 'utf8'))
  const note = await newNote()
  expect((await addText(note)).ok).toBe(true)
})
