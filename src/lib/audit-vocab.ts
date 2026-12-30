// Web mirror of server/lib/audit-vocab.ts (kept here so the bundle stays
// frontend-only). server/lib/audit-vocab.test.ts fails if the two drift apart.

export const AUDIT_LABELS: Record<string, string> = {
  'auth.login': 'Signed in',
  'auth.login_failed': 'Failed sign-in attempt',
  'auth.logout': 'Signed out',
  'auth.password_changed': 'Password changed',
  'auth.password_change_failed': 'Failed password change (wrong current password)',
  'contact.created': 'Client created',
  'contact_file.uploaded': 'File uploaded to the client record',
  'contact_file.downloaded': 'Uploaded file opened',
  'contact_file.deleted': 'Uploaded file removed',
  'contact.updated': 'Client details changed',
  'contact.viewed': 'Client record opened',
  'contact.archived': 'Client archived',
  'contact.restored': 'Client restored',
  'contact.tag_added': 'Tag added',
  'contact.tag_removed': 'Tag removed',
  'contact.texted': 'Text message sent to the client',
  'contact.custom_fields_updated': 'Custom fields changed',
  'contact.updated_from_intake': 'Client details updated from intake form',
  'contact.note_added': 'Client record note added',
  'contact.note_updated': 'Client record note edited',
  'contact.note_deleted': 'Client record note deleted',
  'task.created': 'Task created',
  'task.completed': 'Task completed',
  'appointment.booked': 'Appointment booked by client',
  'appointment.created': 'Appointment created',
  'appointment.updated': 'Appointment details changed',
  'appointment.rescheduled': 'Appointment rescheduled',
  'appointment.status_changed': 'Appointment status changed',
  'appointment.checked_in': 'Client checked in',
  'appointment.deleted': 'Appointment deleted',
  'appointment.video_started': 'Video room opened',
  'appointment.video_admitted': 'Client admitted to video session',
  'appointment.video_ended': 'Video session ended',
  'opportunity.created': 'Pipeline card created',
  'opportunity.updated': 'Pipeline card edited',
  'opportunity.status_changed': 'Pipeline card status changed',
  'opportunity.deleted': 'Pipeline card deleted',
  'pipeline.stage_changed': 'Moved to another pipeline stage',
  'workflow.run_started': 'Automation started',
  'workflow.step_executed': 'Automation step executed',
  'workflow.run_finished': 'Automation finished',
  'workflow.loop_prevented': 'Automation loop prevented',
  'note.created': 'Session note created',
  'note.updated': 'Session note edited',
  'note.autosaved': 'Session note autosaved',
  'note.signed': 'Session note signed',
  'note.signed_late': 'Session note signed after the edit window',
  'note.viewed': 'Session note opened',
  'note.printed': 'Session note printed',
  'note.deleted': 'Session note deleted',
  'note.addendum_added': 'Addendum added to session note',
  'note.revision_viewed': 'Session note revision opened',
  'note.edit_rejected_locked': 'Edit of a locked session note rejected',
  'risk.level_changed': 'Risk level changed',
  'template.created': 'Document template created',
  'template.updated': 'Document template edited',
  'template.version_created': 'Document template version created',
  'template.activated': 'Document template activated',
  'template.retired': 'Document template retired',
  'packet.created': 'Document packet created',
  'packet.updated': 'Document packet edited',
  'packet.sent': 'Document packet sent',
  'packet.completed': 'Document packet completed',
  'packet.age_mismatch': 'Packet audience does not match client age',
  'packet.voided': 'Document packet voided',
  'packet.expired': 'Document packet expired',
  'packet.resent': 'Document link re-sent',
  'packet.code_issued': 'Verification code given by the therapist',
  'document.verification_changed': 'Therapist-given verification codes turned on or off',
  'signer.locked': 'Signer locked after failed verification attempts',
  'inquiry.received': 'Request received from the public page',
  'inquiry.invited': 'Request answered with an invitation',
  'inquiry.handled': 'Request marked as handled',
  'inquiry.deleted': 'Request deleted',
  'publicpage.updated': 'Public page edited',
  'publicpage.banner_updated': 'Public page banner changed',
  'invite.sent': 'Client invitation sent',
  'invite.resent': 'Client invitation re-sent',
  'invite.voided': 'Client invitation cancelled',
  'invite.completed': 'Client completed their registration',
  'invite.expired': 'Client invitation expired',
  'practice.branding_updated': 'Practice branding changed',
  'practice.module_enabled': 'Module turned on for the practice',
  // calendar sync (.ics) — only time blocks cross, never client details
  'calendar.feed_created': 'Calendar feed address created',
  'calendar.feed_regenerated': 'Calendar feed address replaced (the old one stopped working)',
  'calendar.feed_revoked': 'Calendar feed turned off',
  'calendar.feed_title_changed': 'Calendar feed title changed',
  'calendar.feed_fetched': 'Calendar feed read by a subscribed calendar',
  'calendar.external_connected': 'Personal calendar connected',
  'calendar.external_removed': 'Personal calendar disconnected',
  'calendar.external_toggled': 'Personal calendar paused or resumed',
  'calendar.external_sync_failed': 'Personal calendar could not be read',
  // billing (A4): charges and superbills. Details carry ids, codes and states, never clinical text.
  'billing.profile_updated': 'Billing details changed',
  'charge.created': 'Charge added',
  'charge.note_linked': 'Charge linked to a session note',
  'charge.note_dismissed': 'Session set aside from billing',
  'charge.note_restored': 'Session offered for billing again',
  'charge.updated': 'Charge edited',
  'payment.recorded': 'Payment recorded',
  'receipt.issued': 'Receipt issued',
  'receipt.viewed': 'Receipt opened',
  'receipt.printed': 'Receipt printed',
  'receipt.emailed': 'Receipt emailed to the client',
  'receipt.voided': 'Receipt voided (its payments with it)',
  'invoice.issued': 'Invoice issued',
  'invoice.viewed': 'Invoice opened',
  'invoice.printed': 'Invoice printed',
  'invoice.emailed': 'Invoice emailed to the client',
  'invoice.voided': 'Invoice voided',
  'charge.voided': 'Charge voided',
  'superbill.issued': 'Superbill issued',
  'superbill.viewed': 'Superbill opened',
  'superbill.printed': 'Superbill printed',
  'superbill.voided': 'Superbill voided',
  'document.viewed': 'Document opened by client',
  'document.signed': 'Document signed',
  'document.downloaded': 'Signed documents downloaded',
  'document.viewed_by_operator': 'Signed document opened',
  'signer.completed': 'Signer completed all documents',
  // AI notes. Ids, model and counts only, never what a source or a draft says
  'ai.connection_checked': 'AI connection tested with an invented session',
  'ai.source_uploaded': 'Source for an AI draft added',
  'ai.source_deleted': 'Source for an AI draft erased',
  'ai.draft_generated': 'Note draft written by AI',
  'ai.dictation_started': 'Dictation into a note started',
  'ai.research_query': 'Research question asked to the AI',
  'ai.style_updated': 'Writing style rules changed',
  'audit.exported': 'Audit log exported',
}

export const AUDIT_CATEGORIES: { key: string; label: string; prefixes: string[] }[] = [
  { key: 'auth', label: 'Sign-ins', prefixes: ['auth.'] },
  { key: 'contacts', label: 'Clients', prefixes: ['contact.', 'invite.', 'inquiry.'] },
  { key: 'notes', label: 'Session notes', prefixes: ['note.', 'risk.'] },
  { key: 'documents', label: 'Documents', prefixes: ['template.', 'packet.', 'document.', 'signer.', 'contact_file.'] },
  { key: 'pipeline', label: 'Pipeline', prefixes: ['pipeline.', 'opportunity.'] },
  { key: 'appointments', label: 'Appointments', prefixes: ['appointment.'] },
  { key: 'workflows', label: 'Automations', prefixes: ['workflow.'] },
  { key: 'tasks', label: 'Tasks', prefixes: ['task.'] },
  { key: 'settings', label: 'Settings', prefixes: ['practice.', 'publicpage.'] },
  { key: 'calendar', label: 'Calendar sync', prefixes: ['calendar.'] },
  { key: 'billing', label: 'Billing', prefixes: ['billing.', 'charge.', 'superbill.', 'invoice.', 'receipt.', 'payment.'] },
  { key: 'ai', label: 'AI', prefixes: ['ai.'] },
  { key: 'audit', label: 'Audit log', prefixes: ['audit.'] },
]

export const auditLabel = (action: string): string => AUDIT_LABELS[action] ?? action

/** One-line, human summary of an entry's details (field names, from→to), no PHI values. */
export function auditSummary(action: string, details: Record<string, unknown>): string {
  const fields = Array.isArray(details.fields) ? (details.fields as unknown[]).join(', ') : null
  const fromTo = 'from' in details || 'to' in details ? `${fmt(details.from)} → ${fmt(details.to)}` : null
  switch (action) {
    case 'pipeline.stage_changed':
      return `to “${fmt(details.toStage)}”${details.origin === 'workflow' ? ' (by automation)' : ''}`
    case 'contact.tag_added':
    case 'contact.tag_removed':
      return `“${fmt(details.tag)}”`
    case 'workflow.step_executed':
      return `step ${Number(details.position ?? 0) + 1}: ${fmt(details.type)} — ${fmt(details.status)}`
    case 'workflow.run_started':
      return `trigger: ${fmt(details.trigger)}`
    case 'workflow.run_finished':
      return fmt(details.status)
    case 'appointment.status_changed':
    case 'appointment.rescheduled':
      return fromTo ?? ''
    default:
      return fields ? `fields: ${fields}` : (fromTo ?? (typeof details.to === 'string' ? `to ${details.to}` : ''))
  }
}

function fmt(v: unknown): string {
  if (v === null || v === undefined || v === '') return '—'
  return typeof v === 'string' ? v : JSON.stringify(v)
}
