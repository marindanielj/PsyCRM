import type { Database } from '../db/database'
import type { WorkflowDispatch } from '../jobs/workflow-dispatcher'
import { type AuditEntry, audit } from './audit'
import type { MODALITIES } from './clinical-vocab'
import { isUniqueViolation } from './db-errors'
import { hasTelepsychologyConsent } from './telepsychology-consent'
import { AppointmentsRepo } from '../repos/appointments-repo'
import { CalendarSyncRepo } from '../repos/calendar-sync-repo'
import { CalendarsRepo } from '../repos/calendars-repo'
import { ContactsRepo } from '../repos/contacts-repo'

export interface BookingInput {
  calendarId: string
  title: string
  startsAt: string
  endsAt: string
  contactId?: string | null
  locationText?: string | null
  notes?: string | null
  /** Omitted: the calendar's default applies. */
  modality?: (typeof MODALITIES)[number]
}

export type BookingWarning = 'overlaps_personal_calendar' | 'telepsychology_consent_missing'

export type BookingResult =
  | { ok: true; appointment: Awaited<ReturnType<AppointmentsRepo['create']>>; warnings: BookingWarning[] }
  | { ok: false; error: 'unknown calendar' | 'unknown contact' | 'time already booked' }

export interface ServiceContext {
  audit: Pick<AuditEntry, 'actor' | 'ip' | 'userAgent'>
  /** Set when the AI assistant prepared the action and the operator confirmed it: the audit keeps both facts. */
  via?: 'assistant'
  dispatch?: WorkflowDispatch
}

/** Advice, never a refusal: she may knowingly book over her own personal calendar. */
export async function overlapWarnings(db: Database, loc: string, startsAt: string, endsAt: string, externalBusy: boolean | undefined): Promise<BookingWarning[]> {
  return externalBusy && (await new CalendarSyncRepo(db, loc).overlaps(new Date(startsAt), new Date(endsAt))) ? ['overlaps_personal_calendar'] : []
}

/**
 * Book an appointment for the operator. The one way to do it: the calendar page and the assistant both come through here,
 * so either one is audited, starts the same automations and gives the same warnings.
 */
export async function bookAppointment(db: Database, loc: string, input: BookingInput, ctx: ServiceContext & { externalBusy?: boolean }): Promise<BookingResult> {
  // Both lookups are scoped to the practice, so another tenant's calendar or client can never be attached.
  const calendar = await new CalendarsRepo(db, loc).get(input.calendarId)
  if (!calendar) return { ok: false, error: 'unknown calendar' }
  if (input.contactId && !(await new ContactsRepo(db, loc).get(input.contactId))) return { ok: false, error: 'unknown contact' }

  let appointment: Awaited<ReturnType<AppointmentsRepo['create']>>
  try {
    appointment = await db.transaction(async (tx) => {
      const created = await new AppointmentsRepo(tx, loc).create({ ...input, modality: input.modality ?? calendar.default_modality })
      await audit(tx, loc, {
        action: 'appointment.created',
        entityType: 'appointment',
        entityId: created.id,
        contactId: created.contact_id ?? null,
        details: { calendarId: input.calendarId, startsAt: created.starts_at, modality: created.modality, via: ctx.via },
        ...ctx.audit,
      })
      return created
    })
  } catch (err) {
    // The no-double-book index refused this calendar and time.
    if (isUniqueViolation(err)) return { ok: false, error: 'time already booked' }
    throw err
  }
  // A session booked by the therapist counts exactly like one a client booked: the onboarding card moves on to
  // "First appointment booked" (a live appointment_booked workflow does it).
  if (appointment.contact_id) {
    await ctx.dispatch?.({ locationId: loc, triggerType: 'appointment_booked', contactId: appointment.contact_id, payload: { appointmentId: appointment.id, calendarId: input.calendarId, source: 'operator' }, depth: 0 })
  }
  const warnings = await overlapWarnings(db, loc, appointment.starts_at, appointment.ends_at, ctx.externalBusy)
  // A video session with no signed telepsychology consent on file: tell her, never block her.
  if (appointment.modality === 'telehealth_video' && appointment.contact_id && !(await hasTelepsychologyConsent(db, loc, appointment.contact_id))) {
    warnings.push('telepsychology_consent_missing')
  }
  return { ok: true, appointment, warnings }
}
