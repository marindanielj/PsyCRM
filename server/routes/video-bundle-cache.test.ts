import { createHash } from 'node:crypto'
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { createApp } from '../index'
import { createSession } from '../lib/session'
import { fakeVideoProvider } from '../lib/video/provider'
import { addLocation, freshDb } from '../test-utils/pglite'

/** The assembled app serving a built web app that includes the call's browser bundle. */
async function setup(bundle: string) {
  const dir = mkdtempSync(join(tmpdir(), 'psycrm-app-'))
  mkdirSync(join(dir, 'video'))
  writeFileSync(join(dir, 'index.html'), '<!doctype html><title>app</title>')
  writeFileSync(join(dir, 'video', 'chime-client.js'), bundle)
  const secret = 's'.repeat(32)
  const { db } = await freshDb()
  await addLocation(db, 'loc_a')
  await db.query("INSERT INTO operators (id, email, name, password_hash) VALUES ('op1','dra@x.com','Dra','h')")
  await db.query("INSERT INTO operator_locations (operator_id, location_id) VALUES ('op1','loc_a')")
  await db.query("INSERT INTO calendars (id, location_id, name) VALUES ('cal1','loc_a','S')")
  await db.query("INSERT INTO appointments (id, location_id, calendar_id, title, starts_at, ends_at, modality) VALUES ('a1','loc_a','cal1','S',now(),now() + interval '50 minutes','telehealth_video')")
  const app = createApp({ db, sessionSecret: secret, webhookSecret: 'w', video: fakeVideoProvider(), staticDir: dir, revokedBefore: async () => null })
  const cookie = `ol_session=${createSession({ operatorId: 'op1' }, secret)}`
  const hash = createHash('sha256').update(bundle).digest('hex').slice(0, 12)
  return { app, cookie, hash, cleanup: () => rmSync(dir, { recursive: true, force: true }) }
}

test('both call pages ask for the bundle by its fingerprint, and the fingerprint is the bundle\'s own', async () => {
  const s = await setup('/* bundle one */')
  try {
    const room = await s.app.request('/api/loc/loc_a/video/appointments/a1/room', { headers: { cookie: s.cookie } })
    expect(await room.text()).toContain(`/video/chime-client.js?v=${s.hash}`)

    const link = (await (await s.app.request('/api/loc/loc_a/video/appointments/a1/video', { headers: { cookie: s.cookie } })).json()).video.link as string
    const client = await s.app.request(`/v/${link.split('/v/')[1]}`)
    expect(client.status).toBe(200)
    expect(await client.text()).toContain(`/video/chime-client.js?v=${s.hash}`)
  } finally {
    s.cleanup()
  }
})

test('a changed bundle gets a different fingerprint, so browsers fetch it again', async () => {
  const one = await setup('/* bundle one */')
  const two = await setup('/* bundle two */')
  try {
    expect(one.hash).not.toBe(two.hash)
    const room = await two.app.request('/api/loc/loc_a/video/appointments/a1/room', { headers: { cookie: two.cookie } })
    const html = await room.text()
    expect(html).toContain(`?v=${two.hash}`)
    expect(html).not.toContain(`?v=${one.hash}`)
  } finally {
    one.cleanup()
    two.cleanup()
  }
})

test('the bundle may be kept for good when asked for with a fingerprint, and must be rechecked when asked for without one', async () => {
  const s = await setup('/* bundle one */')
  try {
    const keyed = await s.app.request(`/video/chime-client.js?v=${s.hash}`)
    expect(keyed.status).toBe(200)
    expect(await keyed.text()).toBe('/* bundle one */')
    expect(keyed.headers.get('cache-control')).toBe('public, max-age=31536000, immutable')

    const plain = await s.app.request('/video/chime-client.js')
    expect(plain.status).toBe(200)
    expect(plain.headers.get('cache-control')).toBe('no-cache')

    // the HTML pages that name the fingerprint are never kept
    const room = await s.app.request('/api/loc/loc_a/video/appointments/a1/room', { headers: { cookie: s.cookie } })
    expect(room.headers.get('cache-control')).toBe('no-store')
  } finally {
    s.cleanup()
  }
})
