import { createHash } from 'node:crypto'
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { renderVideoPage } from './video-page'
import { renderVideoRoomPage } from './video-room-page'
import { videoBundleUrl, videoBundleVersion } from './video-bundle'

function staticDirWith(js: string | null) {
  const dir = mkdtempSync(join(tmpdir(), 'psycrm-static-'))
  if (js !== null) {
    mkdirSync(join(dir, 'video'))
    writeFileSync(join(dir, 'video', 'chime-client.js'), js)
  }
  return dir
}

test('the fingerprint follows the bundle: same content, same value; any change, a new one', () => {
  const a = staticDirWith('console.log(1)')
  const same = staticDirWith('console.log(1)')
  const changed = staticDirWith('console.log(2)')
  try {
    expect(videoBundleVersion(a)).toMatch(/^[0-9a-f]{12}$/)
    expect(videoBundleVersion(a)).toBe(createHash('sha256').update('console.log(1)').digest('hex').slice(0, 12))
    expect(videoBundleVersion(same)).toBe(videoBundleVersion(a))
    expect(videoBundleVersion(changed)).not.toBe(videoBundleVersion(a))
  } finally {
    for (const d of [a, same, changed]) rmSync(d, { recursive: true, force: true })
  }
})

test('with no bundle (no static directory, or the video build was not run) there is no fingerprint, and the plain address is used', () => {
  const empty = staticDirWith(null)
  try {
    expect(videoBundleVersion(undefined)).toBeUndefined()
    expect(videoBundleVersion(empty)).toBeUndefined()
    expect(videoBundleUrl(undefined)).toBe('/video/chime-client.js')
  } finally {
    rmSync(empty, { recursive: true, force: true })
  }
})

test('only hex digits reach the page', () => {
  expect(videoBundleUrl('0123abcdef45')).toBe('/video/chime-client.js?v=0123abcdef45')
  for (const bad of ['"><script>alert(1)</script>', 'abc', 'ABCDEF123456', '12 34 56 78', "x'y"]) expect(videoBundleUrl(bad)).toBe('/video/chime-client.js')
})

test('both call pages load the bundle with its fingerprint, and plainly when there is none', () => {
  const client = (v?: string) => renderVideoPage({ practice: 'P', nonce: 'n', token: 'T'.repeat(43), state: 'lobby', bundleVersion: v })
  const room = (v?: string) => renderVideoRoomPage({ title: 'T', base: '/b', nonce: 'n', startsLabel: 'x', bundleVersion: v })
  expect(client('abcdef012345')).toContain('<script src="/video/chime-client.js?v=abcdef012345" nonce="n"></script>')
  expect(room('abcdef012345')).toContain('<script src="/video/chime-client.js?v=abcdef012345" nonce="n"></script>')
  expect(client()).toContain('<script src="/video/chime-client.js" nonce="n"></script>')
  expect(room()).toContain('<script src="/video/chime-client.js" nonce="n"></script>')
})
