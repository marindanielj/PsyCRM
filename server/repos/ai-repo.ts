import { createHash } from 'node:crypto'
import { nanoid } from 'nanoid'
import { z } from 'zod'
import type { Database } from '../db/database'
import { type AuditEntry, audit } from '../lib/audit'
import { NOTE_COLUMNS } from '../lib/session-note-schema'

type Ctx = Pick<AuditEntry, 'actor' | 'ip' | 'userAgent'>

export const AI_SOURCE_KINDS = ['photo', 'chat', 'transcript', 'file'] as const
export type AiSourceKind = (typeof AI_SOURCE_KINDS)[number]
export const AI_SOURCE_TYPES = ['text/plain', 'image/jpeg', 'image/png', 'application/pdf'] as const
export type AiSourceType = (typeof AI_SOURCE_TYPES)[number]
/** Bedrock's limit for one image is close to this; a phone photo is resized before it is uploaded. */
export const MAX_AI_SOURCE_BYTES = 5 * 1024 * 1024

export interface AiSource {
  id: string
  note_id: string
  contact_id: string
  kind: AiSourceKind
  content_type: AiSourceType
  size_bytes: number
  created_by: string
  created_at: string
  expires_at: string
}

const COLS = 'id, note_id, contact_id, kind, content_type, size_bytes, created_by, created_at, expires_at'

type Deleted = Pick<AiSource, 'id' | 'note_id' | 'contact_id' | 'kind'>
export type SourceDeletion = 'signed' | 'note_deleted' | 'expired' | 'removed'

const auditDeleted = async (tx: Database, locationId: string, rows: Deleted[], reason: SourceDeletion, ctx: Ctx): Promise<void> => {
  for (const s of rows) {
    await audit(tx, locationId, { action: 'ai.source_deleted', entityType: 'ai_source', entityId: s.id, contactId: s.contact_id, details: { noteId: s.note_id, kind: s.kind, reason }, ...ctx })
  }
}

/**
 * The raw material of an AI note draft (a photo of handwritten notes, what the therapist told the assistant, a transcript).
 * It hangs from a DRAFT note and is erased for good when that note is signed or deleted, or 30 days after it arrived.
 */
export class AiSourcesRepo {
  constructor(private db: Database, private locationId: string) {
    if (!locationId) throw new Error('locationId is required (tenancy guard)')
  }

  async add(
    input: { noteId: string; kind: AiSourceKind; type: AiSourceType; data: Buffer },
    operatorId: string,
    ctx: Ctx,
  ): Promise<{ ok: true; source: AiSource } | { ok: false; error: 'empty' | 'too_large' | 'unknown_note' | 'note_not_draft' }> {
    if (input.data.length === 0) return { ok: false, error: 'empty' }
    if (input.data.length > MAX_AI_SOURCE_BYTES) return { ok: false, error: 'too_large' }
    return this.db.transaction(async (tx) => {
      // The lock makes signing wait: a source can never slip in behind the signature that should have erased it.
      const [note] = await tx.query<{ contact_id: string; status: string; deleted: boolean }>(
        'SELECT contact_id, status, deleted_at IS NOT NULL AS deleted FROM session_notes WHERE location_id = $1 AND id = $2 FOR UPDATE',
        [this.locationId, input.noteId],
      )
      if (!note) return { ok: false as const, error: 'unknown_note' as const }
      if (note.status !== 'draft' || note.deleted) return { ok: false as const, error: 'note_not_draft' as const }
      const [source] = await tx.query<AiSource>(
        `INSERT INTO ai_sources (id, location_id, note_id, contact_id, kind, content_type, size_bytes, sha256, data, created_by)
         VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10) RETURNING ${COLS}`,
        [nanoid(), this.locationId, input.noteId, note.contact_id, input.kind, input.type, input.data.length, createHash('sha256').update(input.data).digest('hex'), input.data, operatorId],
      )
      await audit(tx, this.locationId, { action: 'ai.source_uploaded', entityType: 'ai_source', entityId: source!.id, contactId: note.contact_id, details: { noteId: input.noteId, kind: input.kind, type: input.type, bytes: input.data.length }, ...ctx })
      return { ok: true as const, source: source! }
    })
  }

  /** The sources of one note, oldest first. Never carries the bytes. An expired one is gone even if the cleanup has not run. */
  list(noteId: string): Promise<AiSource[]> {
    return this.db.query<AiSource>(`SELECT ${COLS} FROM ai_sources WHERE location_id = $1 AND note_id = $2 AND expires_at > now() ORDER BY created_at, id`, [this.locationId, noteId])
  }

  async read(id: string): Promise<{ type: AiSourceType; data: Buffer } | null> {
    const [row] = await this.db.query<{ content_type: AiSourceType; data: Buffer }>('SELECT content_type, data FROM ai_sources WHERE location_id = $1 AND id = $2 AND expires_at > now()', [this.locationId, id])
    return row ? { type: row.content_type, data: Buffer.from(row.data) } : null
  }

  async remove(id: string, ctx: Ctx): Promise<boolean> {
    return this.db.transaction(async (tx) => {
      const rows = await tx.query<Deleted>('DELETE FROM ai_sources WHERE location_id = $1 AND id = $2 RETURNING id, note_id, contact_id, kind', [this.locationId, id])
      await auditDeleted(tx, this.locationId, rows, 'removed', ctx)
      return rows.length > 0
    })
  }

  /** Erase everything a note was drafted from. Call it with the `tx` that signs or deletes the note. */
  async eraseForNote(noteId: string, reason: 'signed' | 'note_deleted', ctx: Ctx): Promise<number> {
    const rows = await this.db.query<Deleted>('DELETE FROM ai_sources WHERE location_id = $1 AND note_id = $2 RETURNING id, note_id, contact_id, kind', [this.locationId, noteId])
    await auditDeleted(this.db, this.locationId, rows, reason, ctx)
    return rows.length
  }
}

/** Erase, in every practice, the sources whose 30 days are up. Runs on a schedule (jobs/boss.ts). */
export async function eraseExpiredAiSources(db: Database): Promise<number> {
  let total = 0
  for (;;) {
    const erased = await db.transaction(async (tx) => {
      const rows = await tx.query<Deleted & { location_id: string }>(
        `DELETE FROM ai_sources WHERE id IN (SELECT id FROM ai_sources WHERE expires_at <= now() ORDER BY expires_at LIMIT 50 FOR UPDATE SKIP LOCKED)
         RETURNING id, note_id, contact_id, kind, location_id`,
      )
      for (const r of rows) await auditDeleted(tx, r.location_id, [r], 'expired', { actor: { type: 'system', label: 'AI source cleanup' } })
      return rows.length
    })
    total += erased
    if (erased === 0) return total
  }
}

/**
 * Where each field of a draft came from. Ids and closed values only: a quotation here would outlive the source it was
 * copied from, which must disappear at signing.
 */
export const provenanceSchema = z.partialRecord(
  z.enum(Object.keys(NOTE_COLUMNS) as [string, ...string[]]),
  z.object({ basis: z.enum(['source', 'record', 'missing']), sourceIds: z.array(z.string().max(64)).max(50).default([]) }).strict(),
)
export type Provenance = z.input<typeof provenanceSchema>

/** One line per draft the AI wrote: for which note, with which model and prompt, and where each field came from. */
export class AiDraftsRepo {
  constructor(private db: Database, private locationId: string) {
    if (!locationId) throw new Error('locationId is required (tenancy guard)')
  }

  async record(
    input: { noteId: string; model: string; promptVersion: string; provenance: Provenance; inputTokens: number; outputTokens: number },
    operatorId: string,
    ctx: Ctx,
  ): Promise<{ ok: true; id: string } | { ok: false; error: 'unknown_note' }> {
    const provenance = provenanceSchema.parse(input.provenance)
    return this.db.transaction(async (tx) => {
      const id = nanoid()
      const [row] = await tx.query<{ contact_id: string }>(
        `INSERT INTO ai_drafts (id, location_id, note_id, contact_id, model, prompt_version, provenance, input_tokens, output_tokens, created_by)
         SELECT $3, n.location_id, n.id, n.contact_id, $4, $5, $6::jsonb, $7, $8, $9
           FROM session_notes n WHERE n.location_id = $1 AND n.id = $2 AND n.deleted_at IS NULL
         RETURNING contact_id`,
        [this.locationId, input.noteId, id, input.model, input.promptVersion, JSON.stringify(provenance), input.inputTokens, input.outputTokens, operatorId],
      )
      if (!row) return { ok: false as const, error: 'unknown_note' as const }
      await audit(tx, this.locationId, { action: 'ai.draft_generated', entityType: 'ai_draft', entityId: id, contactId: row.contact_id, details: { noteId: input.noteId, model: input.model, promptVersion: input.promptVersion, fields: Object.keys(provenance) }, ...ctx })
      return { ok: true as const, id }
    })
  }
}
