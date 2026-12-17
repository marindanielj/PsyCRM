import { createHash } from 'node:crypto'
import { nanoid } from 'nanoid'
import type { Database } from '../db/database'
import { type AuditEntry, audit } from '../lib/audit'
import { type ContactFileType, MAX_CONTACT_FILE_BYTES } from '../lib/contact-files'

type Ctx = Pick<AuditEntry, 'actor' | 'ip' | 'userAgent'>

export interface ContactFile {
  id: string
  contact_id: string
  name: string
  category: string | null
  content_type: ContactFileType
  size_bytes: number
  uploaded_by: string
  uploaded_by_name: string | null
  uploaded_at: string
}

const COLS = `f.id, f.contact_id, f.name, f.category, f.content_type, f.size_bytes, f.uploaded_by, o.name AS uploaded_by_name, f.uploaded_at`

export class ContactFilesRepo {
  constructor(private db: Database, private locationId: string) {
    if (!locationId) throw new Error('locationId is required (tenancy guard)')
  }

  /** The files on one client's record, newest first. Never carries the bytes. */
  async list(contactId: string): Promise<ContactFile[]> {
    return this.db.query<ContactFile>(
      `SELECT ${COLS} FROM contact_files f LEFT JOIN operators o ON o.id = f.uploaded_by
        WHERE f.location_id = $1 AND f.contact_id = $2 AND f.deleted_at IS NULL
        ORDER BY f.uploaded_at DESC LIMIT 500`,
      [this.locationId, contactId],
    )
  }

  async add(input: { contactId: string; name: string; category: string | null; type: ContactFileType; data: Buffer }, operatorId: string, ctx: Ctx): Promise<{ ok: true; file: ContactFile } | { ok: false; error: 'unknown_contact' | 'too_large' | 'empty' }> {
    if (input.data.length === 0) return { ok: false, error: 'empty' }
    if (input.data.length > MAX_CONTACT_FILE_BYTES) return { ok: false, error: 'too_large' }
    return this.db.transaction(async (tx) => {
      const contact = await tx.query('SELECT 1 FROM contacts WHERE location_id = $1 AND id = $2', [this.locationId, input.contactId])
      if (contact.length === 0) return { ok: false as const, error: 'unknown_contact' as const }
      const id = nanoid()
      await tx.query(
        `INSERT INTO contact_files (id, location_id, contact_id, name, category, content_type, size_bytes, sha256, data, uploaded_by)
         VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10)`,
        [id, this.locationId, input.contactId, input.name, input.category, input.type, input.data.length, createHash('sha256').update(input.data).digest('hex'), input.data, operatorId],
      )
      // The name and category can be clinical ("sick leave letter"): the log keeps ids, type and size only.
      await audit(tx, this.locationId, { action: 'contact_file.uploaded', entityType: 'contact_file', entityId: id, contactId: input.contactId, details: { type: input.type, bytes: input.data.length }, ...ctx })
      const row = (await tx.query<ContactFile>(`SELECT ${COLS} FROM contact_files f LEFT JOIN operators o ON o.id = f.uploaded_by WHERE f.id = $1`, [id]))[0]!
      return { ok: true as const, file: row }
    })
  }

  /** The bytes of one live file of this practice. Opening it is logged. */
  async read(id: string, ctx: Ctx): Promise<{ name: string; type: ContactFileType; data: Buffer } | null> {
    return this.db.transaction(async (tx) => {
      const r = (await tx.query<{ name: string; content_type: ContactFileType; data: Buffer; contact_id: string }>(
        'SELECT name, content_type, data, contact_id FROM contact_files WHERE location_id = $1 AND id = $2 AND deleted_at IS NULL', [this.locationId, id]))[0]
      if (!r) return null
      await audit(tx, this.locationId, { action: 'contact_file.downloaded', entityType: 'contact_file', entityId: id, contactId: r.contact_id, ...ctx })
      return { name: r.name, type: r.content_type, data: Buffer.from(r.data) }
    })
  }

  /** Hides a file and keeps who, when and why; the bytes stay. */
  async remove(id: string, reason: string, operatorId: string, ctx: Ctx): Promise<boolean> {
    return this.db.transaction(async (tx) => {
      const r = await tx.query<{ contact_id: string }>(
        'UPDATE contact_files SET deleted_at = now(), deleted_by = $3, delete_reason = $4 WHERE location_id = $1 AND id = $2 AND deleted_at IS NULL RETURNING contact_id',
        [this.locationId, id, operatorId, reason],
      )
      if (r.length === 0) return false
      await audit(tx, this.locationId, { action: 'contact_file.deleted', entityType: 'contact_file', entityId: id, contactId: r[0]!.contact_id, ...ctx })
      return true
    })
  }
}
