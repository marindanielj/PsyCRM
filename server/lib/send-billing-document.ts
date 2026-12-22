import type { Database } from '../db/database'
import type { AuditEntry } from './audit'
import { sendBillingLinkEmail } from './document-mail'
import { hashToken, newToken } from './document-tokens'
import type { SlidingWindowRateLimiter } from './rate-limit'
import { type ResolvedEmailSender, resolveEmailSender } from './sending/resolve'
import { BillingInvoicesRepo, PaymentsRepo } from '../repos/billing-documents-repo'
import { BillingSharesRepo, SHARE_TTL_DAYS, type ShareKind } from '../repos/billing-shares-repo'
import { displayName } from '../repos/branding-repo'

export type SendBillingResult =
  | { ok: true }
  | { ok: false; error: 'not found' | 'voided' | 'email_not_on_file' | 'rate_limited' }
  | { ok: false; error: 'email_unavailable'; reason?: string }

/**
 * Email an invoice or a receipt to the client: a link only, and the page behind it asks for a code sent to the same address.
 * A superbill is never sent. Everything that sends one of these goes through here, so the address must be on the client's
 * record and the practice's hourly limit counts them all.
 */
export async function sendBillingDocument(
  deps: { db: Database; limiter: SlidingWindowRateLimiter; publicBaseUrl: string; resolveEmail?: (db: Database, locationId: string) => Promise<ResolvedEmailSender> },
  loc: string,
  input: { kind: ShareKind; documentId: string; email: string },
  who: { operatorId: string; audit: Pick<AuditEntry, 'actor' | 'ip' | 'userAgent'> },
): Promise<SendBillingResult> {
  const { kind, email } = input
  const doc = kind === 'invoice' ? await new BillingInvoicesRepo(deps.db, loc).get(input.documentId) : await new PaymentsRepo(deps.db, loc).getReceipt(input.documentId)
  if (!doc) return { ok: false, error: 'not found' }
  if (doc.voided_at) return { ok: false, error: 'voided' }
  const shares = new BillingSharesRepo(deps.db, loc)
  const onFile = ((await shares.contactEmails(doc.contact_id)) ?? []).map((e) => e.trim().toLowerCase())
  if (!onFile.includes(email)) return { ok: false, error: 'email_not_on_file' }
  if (!deps.limiter.check(loc, Date.now()).allowed) return { ok: false, error: 'rate_limited' }

  const token = newToken()
  const shareId = await shares.create({ kind, documentId: doc.id, contactId: doc.contact_id, email, tokenHash: hashToken(token), createdBy: who.operatorId, number: doc.number }, who.audit)
  const sender = await (deps.resolveEmail ?? resolveEmailSender)(deps.db, loc)
  const name = (await displayName(deps.db, loc)) || 'Su terapeuta'
  const link = `${deps.publicBaseUrl.replace(/\/$/, '')}/b/${token}`
  const r = await sendBillingLinkEmail(sender.ok ? sender.sender : null, sender.ok ? undefined : sender.reason, { practice: name, to: email, name: doc.snapshot.client.name, kind, link, days: SHARE_TTL_DAYS })
  if (r.sent) return { ok: true }
  // Nobody received this link, so it must not stay alive.
  await shares.remove(shareId)
  return { ok: false, error: 'email_unavailable', reason: r.reason }
}
