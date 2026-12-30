import { Hono } from 'hono'
import type { AppEnv } from '../app-env'
import { AiError, type AiClient, type AiRequest } from '../lib/ai/client'
import { type Dictation, DictationError } from '../lib/ai/dictation'
import { addLocation, freshDb } from '../test-utils/pglite'
import { sessionNotesRoute } from './session-notes'

const TODAY = '2026-11-05'
const SOURCE = 'Cliente refiere dormir 4 horas. Seguimos la semana que viene.'
const RISK_OK = { riskSuicidal: 'denied', riskSelfHarm: 'denied', riskHarmOthers: 'denied', riskLevel: 'low' }
const DAP = { dataSubjective: 'Refiere dormir 4 horas.', dataObjective: '', assessment: '', plan: 'Seguir la semana que viene.', missing: ['Observaciones'], riskQuotes: [], warnings: [] }
const INTAKE = { texts: { presenting_problem: 'Duerme poco.' }, functioning: { sleep: 'Dormir 4 horas.' }, mh_history: {}, personal_history: {}, missing: [], riskQuotes: [], warnings: [] }

async function setup(opts: { fail?: AiError; off?: boolean; dictation?: Dictation } = {}) {
  const { db } = await freshDb()
  const loc = await addLocation(db, 'loc_a')
  const other = await addLocation(db, 'loc_b')
  await db.query("INSERT INTO operators (id, email, name, password_hash) VALUES ('op1','dra@x.com','Dra. Rivera','h')")
  await db.query("INSERT INTO contacts (id, location_id, name) VALUES ('c1',$1,'Ana Rivera')", [loc])
  const asked: AiRequest<unknown>[] = []
  const ai: AiClient = {
    async generate(req) {
      asked.push(req)
      if (opts.fail) throw opts.fail
      return { output: (String(req.content).includes('entrevista inicial') ? INTAKE : DAP) as never, model: 'us.amazon.ergo-1.0', inputTokens: 10, outputTokens: 20 }
    },
  }
  const mount = (location: string) => {
    const app = new Hono<AppEnv>()
    app.use('*', async (c, next) => {
      c.set('operatorId', 'op1')
      c.set('locationId', location)
      await next()
    })
    app.route('/', sessionNotesRoute({ db, today: () => TODAY, ai: opts.off ? undefined : ai, dictation: opts.dictation }))
    return app
  }
  const app = mount(loc)
  const call = async (method: string, path: string, body?: unknown, a = app) => {
    const res = await a.request(path, { method, headers: { 'content-type': 'application/json' }, body: body === undefined ? undefined : JSON.stringify(body) })
    const json: any = await res.json().catch(() => null)
    return { status: res.status, json }
  }
  const create = async (extra: Record<string, unknown> = {}) => (await call('POST', '/', { contactId: 'c1', sessionDate: TODAY, ...extra })).json.note.id as string
  const audits = () => db.query<{ action: string; details: Record<string, unknown> }>('SELECT action, details FROM audit_log WHERE location_id=$1 ORDER BY chain_seq', [loc])
  return { db, loc, other, call, create, audits, asked, mount }
}

test('a draft is returned without touching the note; the source and the line about the draft are kept, with no text in the audit', async () => {
  const s = await setup()
  const id = await s.create({ dataSubjective: 'Lo que ella ya había escrito.' })
  const r = await s.call('POST', `/${id}/ai-draft`, { source: SOURCE })
  expect(r.status, JSON.stringify(r.json)).toBe(200)
  expect(r.json).toMatchObject({ format: 'dap', draft: DAP })

  const note = (await s.call('GET', `/${id}`)).json.note
  expect(note).toMatchObject({ data_subjective: 'Lo que ella ya había escrito.', plan: null, risk_level: null, diagnosis_codes: [] })
  expect((await s.call('GET', `/${id}/ai-sources`)).json.sources).toMatchObject([{ kind: 'chat', text: SOURCE }])
  const [draft] = await s.db.query<{ model: string; provenance: Record<string, { basis: string }> }>('SELECT model, provenance FROM ai_drafts')
  expect(draft!.model).toBe('us.amazon.ergo-1.0')
  expect(draft!.provenance.plan!.basis).toBe('source')
  expect(draft!.provenance.assessment!.basis).toBe('missing')
  expect((await s.audits()).map((a) => a.action)).toEqual(expect.arrayContaining(['ai.source_uploaded', 'ai.draft_generated']))
  expect(JSON.stringify(await s.audits())).not.toContain('4 horas')
})

test('an intake note gets the form\'s sections, and its instructions never ask for dangerousness or a risk rating', async () => {
  const s = await setup()
  const id = await s.create({ sessionType: 'intake' })
  const r = await s.call('POST', `/${id}/ai-draft`, { source: SOURCE })
  expect(r.json).toMatchObject({ format: 'intake', draft: { texts: { presenting_problem: 'Duerme poco.' } } })
  const { z } = await import('zod')
  const shape = JSON.stringify(z.toJSONSchema(s.asked[0]!.schema))
  expect(shape).toContain('presenting_problem')
  expect(shape).not.toMatch(/dangerousness|riskLevel|diagnosisCodes/)
})

test('signing erases what the draft was written from, and a signed note cannot be drafted again', async () => {
  const s = await setup()
  const id = await s.create(RISK_OK)
  await s.call('POST', `/${id}/ai-draft`, { source: SOURCE })
  expect((await s.call('POST', `/${id}/sign`)).status).toBe(200)
  expect((await s.call('GET', `/${id}/ai-sources`)).json.sources).toEqual([])
  expect((await s.call('POST', `/${id}/ai-draft`, { source: SOURCE })).status).toBe(409)
  expect(s.asked).toHaveLength(1)
})

test('a model failure answers with a code and keeps her text', async () => {
  const s = await setup({ fail: new AiError('retention_not_none', 'mode is default') })
  const id = await s.create()
  const r = await s.call('POST', `/${id}/ai-draft`, { source: SOURCE })
  expect(r).toEqual({ status: 503, json: { error: 'ai_retention_not_none' } })
  expect((await s.call('GET', `/${id}/ai-sources`)).json.sources).toHaveLength(1)
})

test('without the integration there is no draft; another practice reaches nothing; an empty source is refused', async () => {
  const off = await setup({ off: true })
  const id0 = await off.create()
  expect((await off.call('GET', '/ai')).json).toEqual({ available: false, dictation: false })
  expect((await off.call('POST', `/${id0}/dictation`, { sampleRate: 48000 })).status).toBe(404)
  expect((await off.call('POST', `/${id0}/ai-draft`, { source: SOURCE })).status).toBe(404)

  const s = await setup()
  const id = await s.create()
  expect((await s.call('GET', '/ai')).json).toEqual({ available: true, dictation: false })
  expect((await s.call('POST', `/${id}/ai-draft`, { source: '   ' })).status).toBe(400)
  const foreign = s.mount(s.other)
  expect((await s.call('POST', `/${id}/ai-draft`, { source: SOURCE }, foreign)).status).toBe(404)
  expect((await s.call('GET', `/${id}/ai-sources`, undefined, foreign)).status).toBe(404)
  expect(s.asked).toHaveLength(0)
})

test('dictation gives a URL for a draft note only, and says why when the account has not opted out', async () => {
  const s = await setup({ dictation: { origin: 'wss://x', url: async (rate) => `wss://x/?sample-rate=${rate}` } })
  const id = await s.create(RISK_OK)
  expect((await s.call('POST', `/${id}/dictation`, { sampleRate: 48000 })).json).toEqual({ url: 'wss://x/?sample-rate=48000' })
  expect((await s.audits()).map((a) => a.action)).toContain('ai.dictation_started')
  await s.call('POST', `/${id}/sign`)
  expect((await s.call('POST', `/${id}/dictation`, { sampleRate: 48000 })).status).toBe(409)

  const no = await setup({ dictation: { origin: 'wss://x', url: () => Promise.reject(new DictationError('not_opted_out', 'x')) } })
  const id2 = await no.create()
  expect(await no.call('POST', `/${id2}/dictation`, { sampleRate: 48000 })).toEqual({ status: 503, json: { error: 'dictation_not_opted_out' } })
})

test('her instructions travel outside the source, so a file cannot give orders through them', async () => {
  const s = await setup()
  const id = await s.create()
  await s.call('POST', `/${id}/ai-draft`, { source: SOURCE, instructions: 'Más breve.' })
  expect(s.asked[0]!.content).toContain('</fuente>\n<instrucciones>\nMás breve.\n</instrucciones>')
})
