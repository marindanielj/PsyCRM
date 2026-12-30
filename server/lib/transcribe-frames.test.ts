import { EventStreamCodec } from '@smithy/core/event-streams'
import { audioFrame, readFrame } from '../../src/features/session-notes/transcribe'

const codec = new EventStreamCodec((b) => Buffer.from(b as Uint8Array).toString('utf8'), (s) => Buffer.from(String(s), 'utf8'))
const reply = (type: string, body: unknown) => Uint8Array.from(codec.encode({ headers: { ':message-type': { type: 'string', value: type } }, body: Buffer.from(JSON.stringify(body)) })).buffer

test('audio goes out as an AudioEvent; settled phrases and the one being heard come back apart', () => {
  const sent = codec.decode(audioFrame(new Uint8Array([1, 2])))
  expect(sent.headers[':event-type']).toEqual({ type: 'string', value: 'AudioEvent' })
  expect([...sent.body]).toEqual([1, 2])
  const heard = readFrame(reply('event', { Transcript: { Results: [{ IsPartial: false, Alternatives: [{ Transcript: 'Vino tarde.' }] }, { IsPartial: true, Alternatives: [{ Transcript: 'Hablamos' }] }] } }))
  expect(heard).toEqual({ final: ['Vino tarde.'], partial: 'Hablamos' })
  expect(() => readFrame(reply('exception', { Message: 'no' }))).toThrow('no')
})
