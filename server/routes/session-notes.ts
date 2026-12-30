import { zValidator } from '@hono/zod-validator'
import { type Context, Hono } from 'hono'
import { z } from 'zod'
import type { AppEnv } from '../app-env'
import type { Database } from '../db/database'
import type { WorkflowDispatch } from '../jobs/workflow-dispatcher'
import { AiError, type AiClient } from '../lib/ai/client'
import { type Dictation, DictationError } from '../lib/ai/dictation'
import { NOTE_PROMPT_VERSION, draftNote, draftSections } from '../lib/ai/note-draft'
import { todayIn } from '../lib/age'
import { clientIp } from '../lib/client-ip'
import { isIntakeForm } from '../lib/intake-form'
import { addendumSchema, createNoteSchema, deleteNoteSchema, patchNoteSchema } from '../lib/session-note-schema'
import { AiDraftsRepo, AiSourcesRepo, type Provenance } from '../repos/ai-repo'
import { type NoteActor, type NoteError, SessionNotesRepo } from '../repos/session-notes-repo'

const listQuery = z.object({
  contactId: z.string().min(1).max(64),
  includeDeleted: z.enum(['true', 'false']).optional(),
})
const lockingQuery = z.object({ hours: z.coerce.number().int().min(1).max(72).optional() })
const missingQuery = z.object({ days: z.coerce.number().int().min(1).max(30).optional() })
const latestRiskQuery = z.object({ contactId: z.string().min(1).max(64) })

/** A 50-minute session is about 60 000 characters; this leaves room for a long one. */
const draftBody = z.object({ source: z.string().trim().min(1).max(200_000), kind: z.enum(['chat', 'file', 'transcript']).default('chat'), instructions: z.string().max(4000).optional() }).strict()

const dictationBody = z.object({ sampleRate: z.number().int().min(8000).max(48000) }).strict()

/** What the editor is told when no draft came out. Codes only: the reason can quote the session. */
const AI_STATUS = { retention_not_none: 503, unavailable: 503, refused: 422, incomplete: 502, invalid_output: 502 } as const

/** Honest HTTP answers for every way a note operation can be refused. */
function refuse(c: Context<AppEnv>, r: NoteError) {
  switch (r.error) {
    case 'not_found':
      return c.json({ error: 'not found' }, 404)
    case 'note_deleted':
      return c.json({ error: 'note_deleted' }, 409)
    case 'note_locked':
      // 72 h have passed: the note can no longer be edited or deleted; only an addendum can be added.
      return c.json({ error: 'note_locked' }, 409)
    case 'change_reason_required':
      return c.json({ error: 'change_reason_required' }, 422)
    case 'autosave_on_signed':
      return c.json({ error: 'autosave_on_signed' }, 422)
    case 'risk_incomplete':
      return c.json({ error: 'risk_incomplete', missing: r.missing }, 422)
    case 'unknown_contact':
      return c.json({ error: 'unknown contact' }, 400)
    case 'unknown_appointment':
      return c.json({ error: 'unknown appointment' }, 400)
    case 'appointment_mismatch':
      return c.json({ error: 'appointment belongs to another client' }, 400)
    case 'intake_exists':
      // A client has one live intake note; a second one is refused.
      return c.json({ error: 'intake_exists' }, 409)
    case 'not_intake':
      return c.json({ error: 'not_intake' }, 422)
    case 'intake_incomplete':
      return c.json({ error: 'intake_incomplete', missing: r.missing }, 422)
  }
}

/**
 * Map a database refusal that slipped past the pre-checks (a race with the 72 h clock,
 * a CHECK constraint) to the same answers. Anything else is a real fault: rethrown.
 */
function databaseRefusal(c: Context<AppEnv>, err: unknown) {
  const message = String((err as { message?: unknown } | null)?.message ?? '')
  if (/session_note_locked/.test(message)) return c.json({ error: 'note_locked' }, 409)
  if (/session_note_deleted/.test(message)) return c.json({ error: 'note_deleted' }, 409)
  if (/session_note_unsign/.test(message)) return c.json({ error: 'note_cannot_be_unsigned' }, 409)
  if (/violates check constraint "session_notes_intake_required"/.test(message)) return c.json({ error: 'intake_incomplete', missing: ['presenting_problem'] }, 422)
  if (/session_notes_one_intake/.test(message)) return c.json({ error: 'intake_exists' }, 409)
  if (/violates check constraint "session_notes_(risk|actions|signed)/.test(message)) return c.json({ error: 'risk_incomplete' }, 422)
  throw err
}

/**
 * Session notes (DAP + mental status + a mandatory risk assessment) for the current
 * location, at /api/loc/:loc/session-notes behind operatorAuth + locationAccess + the
 * `session_notes` module. The 72 h lock, the risk requirement and the append-only
 * history are enforced by the database; this layer validates input, answers honestly
 * (409 locked / 422 incomplete) and records every access in the audit log.
 */
export function sessionNotesRoute(deps: {
  db: Database
  /** Fired after a note is signed so live workflows can react (day 7). */
  dispatch?: WorkflowDispatch
  /** Present only when the `ai_bedrock` integration is on; without it there are no drafts. */
  ai?: AiClient
  /** Present only when the `ai_dictation` integration is on. */
  dictation?: Dictation
  /** Injectable "today" (YYYY-MM-DD, practice time) for the not-in-the-future check. */
  today?: () => string
}): Hono<AppEnv> {
  const app = new Hono<AppEnv>()

  const repo = (c: Context<AppEnv>) => new SessionNotesRepo(deps.db, c.get('locationId'))
  const actor = (c: Context<AppEnv>): NoteActor => {
    const ip = clientIp(c)
    return { operatorId: c.get('operatorId'), ip: ip === 'unknown' ? null : ip, userAgent: c.req.header('user-agent') ?? null }
  }

  // Lists carry no clinical text: dates, type, risk level, status and the lock.
  app.get('/', zValidator('query', listQuery), async (c) => {
    const { contactId, includeDeleted } = c.req.valid('query')
    return c.json({ notes: await repo(c).listByContact(contactId, { includeDeleted: includeDeleted === 'true' }) })
  })

  // Registered before /:id so these literal paths are not read as a note id.
  app.get('/risk/summary', async (c) => c.json({ elevated: await repo(c).elevatedRisk() }))

  // One client's current risk level, for the badge on their record.
  app.get('/risk/latest', zValidator('query', latestRiskQuery), async (c) => {
    return c.json({ risk: await repo(c).latestRisk(c.req.valid('query').contactId) })
  })

  // Sessions that happened recently and still have no note.
  app.get('/without-note', zValidator('query', missingQuery), async (c) => {
    return c.json({ sessions: await repo(c).sessionsWithoutNote(c.req.valid('query').days ?? 3) })
  })

  // The intake for one client: where it stands (no clinical text) and, when asked, the answers of their admission
  // questionnaire that help write it (an audited access to that signed document).
  app.get('/intake', zValidator('query', z.object({ contactId: z.string().min(1).max(64), withAnswers: z.enum(['true', 'false']).optional() })), async (c) => {
    const { contactId, withAnswers } = c.req.valid('query')
    const status = await repo(c).intakeStatus(contactId)
    const clientAnswers = withAnswers === 'true' ? await repo(c).clientAnswers(contactId, actor(c)) : undefined
    return c.json({ intake: status, ...(clientAnswers !== undefined ? { clientAnswers } : {}) })
  })

  app.get('/locking-soon', zValidator('query', lockingQuery), async (c) => {
    return c.json({ notes: await repo(c).lockingSoon(c.req.valid('query').hours ?? 24) })
  })

  // ---- AI drafts --------------------------------------------------------------------
  // Whether the "Draft with AI" button is shown.
  app.get('/ai', (c) => c.json({ available: deps.ai !== undefined, dictation: deps.ai !== undefined && deps.dictation !== undefined }))

  // A short-lived URL to dictate into a draft note. Only her voice, after the session; the audio never reaches this server.
  app.post('/:id/dictation', zValidator('json', dictationBody), async (c) => {
    if (!deps.ai || !deps.dictation) return c.json({ error: 'not found' }, 404)
    const note = await repo(c).get(c.req.param('id'))
    if (!note || note.deleted_at) return c.json({ error: 'not found' }, 404)
    if (note.status !== 'draft') return c.json({ error: 'note_not_draft' }, 409)
    try {
      const url = await deps.dictation.url(c.req.valid('json').sampleRate)
      await repo(c).recordAccess(note.id, 'ai.dictation_started', actor(c))
      return c.json({ url })
    } catch (err) {
      if (!(err instanceof DictationError)) throw err
      return c.json({ error: `dictation_${err.code}` }, 503)
    }
  })

  // What a draft note was drafted from, to read next to it. Reading it is reading clinical text: audited.
  app.get('/:id/ai-sources', async (c) => {
    const id = c.req.param('id')
    const note = await repo(c).get(id)
    if (!note || note.deleted_at) return c.json({ error: 'not found' }, 404)
    const sources = new AiSourcesRepo(deps.db, c.get('locationId'))
    const list = (await sources.list(id)).filter((s) => s.content_type === 'text/plain')
    if (list.length > 0) await repo(c).recordAccess(id, 'note.viewed', actor(c), { part: 'ai_source' })
    const out = []
    for (const s of list) {
      const content = await sources.read(s.id)
      if (content) out.push({ id: s.id, kind: s.kind, createdAt: s.created_at, text: content.data.toString('utf8') })
    }
    return c.json({ sources: out })
  })

  // Draft a note from what she wrote or pasted. The note itself is NOT changed: the draft is returned for her to take from.
  app.post('/:id/ai-draft', zValidator('json', draftBody), async (c) => {
    if (!deps.ai) return c.json({ error: 'not found' }, 404)
    const id = c.req.param('id')
    const note = await repo(c).get(id)
    if (!note || note.deleted_at) return c.json({ error: 'not found' }, 404)
    if (note.status !== 'draft') return c.json({ error: 'note_not_draft' }, 409)
    const { source, kind, instructions } = c.req.valid('json')
    const ctx = { actor: { type: 'operator' as const, id: c.get('operatorId') }, ip: actor(c).ip, userAgent: actor(c).userAgent }

    // Kept first, so nothing she wrote is lost if the model fails; erased when she signs.
    const saved = await new AiSourcesRepo(deps.db, c.get('locationId')).add({ noteId: id, kind, type: 'text/plain', data: Buffer.from(source, 'utf8') }, c.get('operatorId'), ctx)
    if (!saved.ok) return c.json({ error: saved.error }, saved.error === 'note_not_draft' ? 409 : 422)

    const format = isIntakeForm(note) ? ('intake' as const) : ('dap' as const)
    let reply
    try {
      reply = await draftNote(deps.ai, { kind: format, source, instructions })
    } catch (err) {
      if (!(err instanceof AiError)) throw err
      return c.json({ error: `ai_${err.code}` }, AI_STATUS[err.code])
    }

    const sections = draftSections(reply.output)
    const from = (filled: boolean) => ({ basis: filled ? ('source' as const) : ('missing' as const), sourceIds: filled ? [saved.source.id] : [] })
    const provenance: Provenance = format === 'intake'
      ? { intake: from(sections.some(([, text]) => text.trim() !== '')) }
      : Object.fromEntries(sections.map(([key, text]) => [key, from(text.trim() !== '')]))
    await new AiDraftsRepo(deps.db, c.get('locationId')).record(
      { noteId: id, model: reply.model, promptVersion: NOTE_PROMPT_VERSION, provenance, inputTokens: reply.inputTokens, outputTokens: reply.outputTokens },
      c.get('operatorId'),
      ctx,
    )
    return c.json({ format, draft: reply.output, sourceId: saved.source.id })
  })

  app.post('/', zValidator('json', createNoteSchema), async (c) => {
    const input = c.req.valid('json')
    if (input.sessionDate > (deps.today?.() ?? todayIn())) return c.json({ error: 'session_date_in_future' }, 422)
    try {
      const r = await repo(c).create(input, actor(c))
      return r.ok ? c.json({ ok: true, note: r.note }, 201) : refuse(c, r)
    } catch (err) {
      return databaseRefusal(c, err)
    }
  })

  app.get('/:id', async (c) => {
    const id = c.req.param('id')
    const note = await repo(c).get(id)
    if (!note) return c.json({ error: 'not found' }, 404)
    // A deleted note's content is not served on the record view (its history stays
    // available through the audited revisions endpoint).
    if (note.deleted_at) return c.json({ error: 'note_deleted', deletedAt: note.deleted_at }, 410)
    // Opening a clinical note is an access to PHI: logged before anything is returned.
    await repo(c).recordAccess(id, 'note.viewed', actor(c))
    const { addenda, revisionCount, lock, ...rest } = note
    return c.json({ note: { ...rest, lock }, addenda, revisionCount, lock })
  })

  app.patch('/:id', zValidator('json', patchNoteSchema), async (c) => {
    const input = c.req.valid('json')
    if (input.sessionDate !== undefined && input.sessionDate > (deps.today?.() ?? todayIn())) {
      return c.json({ error: 'session_date_in_future' }, 422)
    }
    try {
      const r = await repo(c).update(c.req.param('id'), input, actor(c))
      return r.ok ? c.json({ ok: true, note: r.note, changed: r.changed }) : refuse(c, r)
    } catch (err) {
      return databaseRefusal(c, err)
    }
  })

  app.post('/:id/sign', async (c) => {
    try {
      const r = await repo(c).sign(c.req.param('id'), actor(c), { dispatch: deps.dispatch })
      return r.ok ? c.json({ ok: true, note: r.note, late: r.late }) : refuse(c, r)
    } catch (err) {
      return databaseRefusal(c, err)
    }
  })

  // Soft delete, with a mandatory reason, only inside the 72 h window.
  app.delete('/:id', zValidator('json', deleteNoteSchema), async (c) => {
    try {
      const r = await repo(c).softDelete(c.req.param('id'), c.req.valid('json').reason, actor(c))
      return r.ok ? c.body(null, 204) : refuse(c, r)
    } catch (err) {
      return databaseRefusal(c, err)
    }
  })

  app.post('/:id/addenda', zValidator('json', addendumSchema), async (c) => {
    try {
      const r = await repo(c).addAddendum(c.req.param('id'), c.req.valid('json').body, actor(c))
      return r.ok ? c.json({ ok: true, addendum: r.addendum }, 201) : refuse(c, r)
    } catch (err) {
      return databaseRefusal(c, err)
    }
  })

  app.get('/:id/revisions', async (c) => {
    return c.json({ revisions: await repo(c).listRevisions(c.req.param('id')) })
  })

  app.get('/:id/revisions/:rev', async (c) => {
    const rev = Number(c.req.param('rev'))
    if (!Number.isInteger(rev) || rev < 1) return c.json({ error: 'not found' }, 404)
    const revision = await repo(c).getRevision(c.req.param('id'), rev)
    if (!revision) return c.json({ error: 'not found' }, 404)
    await repo(c).recordAccess(c.req.param('id'), 'note.revision_viewed', actor(c), { revision: rev })
    return c.json({ revision })
  })

  // The report page tells us the clinician printed / saved it as PDF.
  app.post('/:id/printed', async (c) => {
    const ok = await repo(c).recordAccess(c.req.param('id'), 'note.printed', actor(c))
    return ok ? c.body(null, 204) : c.json({ error: 'not found' }, 404)
  })

  return app
}
