import { Sha256 } from '@aws-crypto/sha256-js'
import { DescribeEffectivePolicyCommand, OrganizationsClient } from '@aws-sdk/client-organizations'
import { fromNodeProviderChain } from '@aws-sdk/credential-providers'
import { SignatureV4 } from '@smithy/signature-v4'

/**
 * Dictation: the therapist speaks AFTER the session, to tell the assistant what happened or how to write the note.
 * The session itself is never captured. Audio goes from her browser straight to Amazon Transcribe over a URL signed here;
 * it does not pass through, and is not kept by, this server.
 *
 * Transcribe may keep audio to improve the service unless the organization has opted out, so no URL is signed until the
 * account's effective policy says so (the same fail-closed stance as Bedrock's data retention).
 */

export class DictationError extends Error {
  constructor(readonly code: 'not_opted_out' | 'unavailable', message: string) {
    super(message)
    this.name = 'DictationError'
  }
}

export interface Dictation {
  /** Where the browser will connect (for the Content-Security-Policy). */
  origin: string
  /** A URL good for opening one stream within five minutes. */
  url(sampleRate: number): Promise<string>
}

/** The effective policy, as Organizations returns it: the service's own entry wins over `default`. */
export function optedOutOfTranscribe(policyContent: string): boolean {
  const services = (JSON.parse(policyContent) as { services?: Record<string, { opt_out_policy?: string }> }).services ?? {}
  return (services.transcribe ?? services.default)?.opt_out_policy === 'optOut'
}

async function readPolicy(): Promise<string> {
  // Organizations is a global service with one endpoint.
  const client = new OrganizationsClient({ region: 'us-east-1' })
  const out = await client.send(new DescribeEffectivePolicyCommand({ PolicyType: 'AISERVICES_OPT_OUT_POLICY' }))
  return out.EffectivePolicy?.PolicyContent ?? '{}'
}

export function transcribeDictation(deps: {
  region: string
  credentials?: ReturnType<typeof fromNodeProviderChain>
  readPolicy?: () => Promise<string>
  now?: () => Date
}): Dictation {
  const host = `transcribestreaming.${deps.region}.amazonaws.com`
  const signer = new SignatureV4({ service: 'transcribe', region: deps.region, credentials: deps.credentials ?? fromNodeProviderChain(), sha256: Sha256 })
  const now = deps.now ?? (() => new Date())
  let confirmedUntil = 0

  async function confirmOptOut(): Promise<void> {
    if (now().getTime() < confirmedUntil) return
    let ok: boolean
    try {
      ok = optedOutOfTranscribe(await (deps.readPolicy ?? readPolicy)())
    } catch (err) {
      // No policy at all is a definite "not opted out"; anything else means we could not tell.
      const name = (err as { name?: string }).name
      if (name !== 'EffectivePolicyNotFoundException' && name !== 'AWSOrganizationsNotInUseException') throw new DictationError('unavailable', 'the opt-out policy could not be read')
      ok = false
    }
    if (!ok) throw new DictationError('not_opted_out', 'this account has not opted out of AI services data use')
    confirmedUntil = now().getTime() + 60 * 60_000
  }

  return {
    origin: `wss://${host}:8443`,
    async url(sampleRate) {
      await confirmOptOut()
      const signed = await signer.presign(
        {
          method: 'GET',
          protocol: 'wss:',
          hostname: host,
          port: 8443,
          path: '/stream-transcription-websocket',
          headers: { host: `${host}:8443` },
          query: {
            'media-encoding': 'pcm',
            'sample-rate': String(sampleRate),
            'identify-multiple-languages': 'true',
            'language-options': 'es-US,en-US',
            'preferred-language': 'es-US',
          },
        },
        { expiresIn: 300, signingDate: now() },
      )
      const query = Object.entries(signed.query ?? {})
        .map(([k, v]) => `${encodeURIComponent(k)}=${encodeURIComponent(String(v))}`)
        .join('&')
      return `wss://${host}:8443/stream-transcription-websocket?${query}`
    },
  }
}
