import { Hono } from 'hono'
import type { AppEnv } from '../app-env'
import type { WorkflowEvent } from '../jobs/workflow-dispatcher'
import { AppointmentsRepo } from '../repos/appointments-repo'
import { addLocation, freshDb } from '../test-utils/pglite'
import { assistantRoute } from './assistant'

/** Confirming what the assistant prepared, against a real database: audited, same side effects as by hand, never twice. */
let db: Awaited<ReturnType<typeof freshDb>>['db']
const events: WorkflowEvent[] = []
let app: Hono<AppEnv>

beforeAll(async () => {
  ;({ db } = await freshDb())
  await addLocation(db, 'loc_a')
  await db.query("INSERT INTO operators (id, email, name, password_hash) VALUES ('op1','dra@x.com','Dra. Rivera','h')")
  await db.query("INSERT INTO contacts (id, location_id, name) VALUES ('c1','loc_a','Ana Inventada')")
  await db.query("INSERT INTO calendars (id, location_id, name, default_modality) VALUES ('cal1','loc_a','Sessions','telehealth_video')")
  await db.query("INSERT INTO pipelines (id, location_id, name) VALUES ('p1','loc_a','Onboarding')")
  await db.query("INSERT INTO pipeline_stages (id, location_id, pipeline_id, name, position) VALUES ('s1','loc_a','p1','Uno',0),('s2','loc_a','p1','Dos',1)")
  await db.query("INSERT INTO opportunities (id, location_id, pipeline_id, stage_id, contact_id, name) VALUES ('o1','loc_a','p1','s1','c1','Ana')")
  app = new Hono<AppEnv>()
  app.use('*', async (c, next) => {
    c.set('operatorId', 'op1')
    c.set('locationId', 'loc_a')
    await next()
  })
  app.onError((_e, c) => c.json({ error: 'boom' }, 500))
  app.route('/', assistantRoute({ db, dispatch: (e) => void events.push(e) }))
})
beforeEach(() => void (events.length = 0))

const confirm = async (id: string | undefined, verb: string, params: Record<string, unknown>) => {
  const res = await app.request('/confirm', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ id, verb, params }) })
  return { status: res.status, json: (await res.json()) as { message?: string; error?: string } }
}
const audits = (action: string) => db.query<{ actor_id: string; contact_id: string; details: Record<string, unknown> }>('SELECT actor_id, contact_id, details FROM audit_log WHERE action = $1 ORDER BY chain_seq', [action])
const count = async (table: string) => (await db.query(`SELECT 1 FROM ${table}`)).length

test('a booking is audited to the operator, starts the same automation, and warns about the missing consent', async () => {
  const r = await confirm('b1', 'book_appointment', { contactId: 'c1', start: '2027-01-05T14:00:00Z' })
  expect(r.status).toBe(200)
  expect(r.json.message).toMatch(/^Booked .*telepsychology consent/)
  expect(await audits('appointment.created')).toMatchObject([{ actor_id: 'op1', contact_id: 'c1', details: { via: 'assistant', modality: 'telehealth_video' } }])
  expect(events).toMatchObject([{ triggerType: 'appointment_booked', contactId: 'c1', payload: { source: 'operator' } }])
})

test('a second tap on the same card does nothing, one after the other or at the same time', async () => {
  const task = { contactId: 'c1', title: 'Llamar' }
  await confirm('t1', 'create_task', task)
  expect((await confirm('t1', 'create_task', task)).json.message).toMatch(/already done/)
  expect(await count('contact_tasks')).toBe(1)

  await Promise.all([confirm('t2', 'create_task', task), confirm('t2', 'create_task', task)])
  expect(await count('contact_tasks')).toBe(2)
  // The same request on a NEW card is a new wish, not a repeat.
  await confirm('t3', 'create_task', task)
  expect(await count('contact_tasks')).toBe(3)
  expect(await audits('task.created')).toHaveLength(3)
})

test('a taken time books nothing and leaves the card usable', async () => {
  const start = '2027-01-06T14:00:00Z'
  await confirm('b2', 'book_appointment', { contactId: 'c1', start })
  const before = await count('appointments')
  expect((await confirm('b3', 'book_appointment', { contactId: 'c1', start })).json.message).toMatch(/Nothing was booked/)
  expect(await count('appointments')).toBe(before)
  await db.query("DELETE FROM appointments WHERE starts_at = $1", [start])
  expect((await confirm('b3', 'book_appointment', { contactId: 'c1', start })).json.message).toMatch(/^Booked/)
})

test('an action that broke half way is not retried blindly', async () => {
  const params = { contactId: 'c1', start: '2027-01-07T14:00:00Z' }
  const spy = vi.spyOn(AppointmentsRepo.prototype, 'create').mockRejectedValueOnce(new Error('connection lost'))
  expect((await confirm('b4', 'book_appointment', params)).status).toBe(500)
  spy.mockRestore()
  const again = await confirm('b4', 'book_appointment', params)
  expect(again.status).toBe(409)
  expect(again.json.error).toMatch(/Check the record/)
})

test('tags, stage moves and statuses are audited as prepared by the assistant', async () => {
  await confirm('g1', 'tag_contact', { contactId: 'c1', tag: 'vip' })
  await confirm('g2', 'untag_contact', { contactId: 'c1', tag: 'vip' })
  await confirm('g3', 'move_opportunity', { opportunityId: 'o1', stageId: 's2' })
  await confirm('g4', 'set_opportunity_status', { opportunityId: 'o1', status: 'won' })
  for (const action of ['contact.tag_added', 'contact.tag_removed', 'pipeline.stage_changed', 'opportunity.status_changed']) {
    expect(await audits(action), action).toMatchObject([{ actor_id: 'op1', contact_id: 'c1', details: { via: 'assistant' } }])
  }
  expect(events.map((e) => e.triggerType)).toEqual(['pipeline_stage_changed'])
})

test('a confirmation without its card id is refused', async () => {
  expect((await confirm(undefined, 'tag_contact', { contactId: 'c1', tag: 'x' })).status).toBe(400)
})
