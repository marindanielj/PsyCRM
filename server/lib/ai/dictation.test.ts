import { DictationError, optedOutOfTranscribe, transcribeDictation } from './dictation'

const credentials = async () => ({ accessKeyId: 'AKIAEXAMPLE', secretAccessKey: 'secret', sessionToken: 'token' })
const OUT = JSON.stringify({ services: { default: { opt_out_policy: 'optOut' } } })
const at = () => new Date('2026-12-30T12:00:00Z')

test('a signed stream URL, only for an account that opted out', async () => {
  const d = transcribeDictation({ region: 'us-east-1', credentials, readPolicy: async () => OUT, now: at })
  const url = new URL(await d.url(48000))
  expect(url.origin).toBe(d.origin)
  expect(url.pathname).toBe('/stream-transcription-websocket')
  expect(Object.fromEntries(url.searchParams)).toMatchObject({ 'X-Amz-Expires': '300', 'X-Amz-SignedHeaders': 'host', 'sample-rate': '48000', 'language-options': 'es-US,en-US', 'X-Amz-Security-Token': 'token' })
  expect(url.searchParams.get('X-Amz-Signature')).toMatch(/^[0-9a-f]{64}$/)
})

test('no URL without the opt-out, or when it cannot be read', async () => {
  const code = async (readPolicy: () => Promise<string>) =>
    transcribeDictation({ region: 'us-east-1', credentials, readPolicy }).url(16000).then(() => 'signed', (e) => (e as DictationError).code)
  expect(await code(async () => '{}')).toBe('not_opted_out')
  expect(await code(() => Promise.reject(Object.assign(new Error(), { name: 'EffectivePolicyNotFoundException' })))).toBe('not_opted_out')
  expect(await code(() => Promise.reject(Object.assign(new Error(), { name: 'AccessDeniedException' })))).toBe('unavailable')
})

test("Transcribe's own entry wins over the default", () => {
  expect(optedOutOfTranscribe(OUT)).toBe(true)
  expect(optedOutOfTranscribe(JSON.stringify({ services: { default: { opt_out_policy: 'optOut' }, transcribe: { opt_out_policy: 'optIn' } } }))).toBe(false)
})
