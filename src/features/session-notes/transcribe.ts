import { EventStreamCodec } from '@smithy/core/event-streams'

/** The two frames Amazon Transcribe's WebSocket speaks: audio going out, transcript (or an error) coming back. */

const decoder = new TextDecoder()
const codec = new EventStreamCodec(
  (bytes) => decoder.decode(bytes as Uint8Array),
  (text) => new TextEncoder().encode(String(text)),
)

export function audioFrame(pcm: Uint8Array): Uint8Array {
  return codec.encode({
    headers: {
      ':message-type': { type: 'string', value: 'event' },
      ':event-type': { type: 'string', value: 'AudioEvent' },
      ':content-type': { type: 'string', value: 'application/octet-stream' },
    },
    body: pcm,
  })
}

export interface Heard {
  /** Phrases that will not change any more. */
  final: string[]
  /** The phrase still being heard. */
  partial: string
}

export function readFrame(data: ArrayBuffer): Heard {
  const message = codec.decode(new Uint8Array(data))
  const body = JSON.parse(decoder.decode(message.body)) as { Message?: string; Transcript?: { Results?: { IsPartial?: boolean; Alternatives?: { Transcript?: string }[] }[] } }
  if (message.headers[':message-type']?.value !== 'event') throw new Error(body.Message ?? 'transcription failed')
  const heard: Heard = { final: [], partial: '' }
  for (const result of body.Transcript?.Results ?? []) {
    const text = result.Alternatives?.[0]?.Transcript ?? ''
    if (result.IsPartial) heard.partial = text
    else if (text) heard.final.push(text)
  }
  return heard
}
