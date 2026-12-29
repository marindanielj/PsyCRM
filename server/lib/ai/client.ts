import { BedrockClient, GetAccountDataRetentionCommand } from '@aws-sdk/client-bedrock'
import { AnthropicBedrock } from '@anthropic-ai/bedrock-sdk'
import type { MessageCreateParamsNonStreaming, Message, ContentBlockParam } from '@anthropic-ai/sdk/resources/messages'
import { APIError } from '@anthropic-ai/sdk'
import { zodOutputFormat } from '@anthropic-ai/sdk/helpers/zod'
import type { z } from 'zod'
import { converseSend } from './converse'
import { type AiModels, type AiTask, modelFor } from './models'

export type AiErrorCode =
  /** The account's Bedrock retention is not `none`, or could not be read: nothing was sent. */
  | 'retention_not_none'
  /** The model declined to answer. */
  | 'refused'
  /** The answer was cut off. */
  | 'incomplete'
  /** The answer does not match the requested shape. */
  | 'invalid_output'
  /** Bedrock rejected the call or could not be reached. */
  | 'unavailable'

/** Carries a code and at most Bedrock's error name: never the request, the answer or Bedrock's own message (they can quote the session). */
export class AiError extends Error {
  constructor(readonly code: AiErrorCode, readonly detail?: string) {
    super(detail ? `ai: ${code} (${detail})` : `ai: ${code}`)
    this.name = 'AiError'
  }
}

export interface AiRequest<T> {
  task: AiTask
  system: string
  /** Text, or blocks when there are photos of handwritten notes. */
  content: string | ContentBlockParam[]
  /** The shape of the answer. The model is held to it, and the answer is checked again here. */
  schema: z.ZodType<T>
  maxTokens?: number
  effort?: 'low' | 'medium' | 'high'
}

export interface AiReply<T> {
  output: T
  model: string
  inputTokens: number
  outputTokens: number
}

export interface AiClient {
  generate<T>(req: AiRequest<T>): Promise<AiReply<T>>
}

export interface BedrockDeps {
  region: string
  models: AiModels
  /** Injectable for tests. */
  send?: (params: MessageCreateParamsNonStreaming) => Promise<Message>
  readRetention?: () => Promise<string | undefined>
  now?: () => number
}

const RETENTION_RECHECK_MS = 5 * 60_000
/** Thinking counts against this limit and cannot be turned off, so a small number would cut answers short. */
const DEFAULT_MAX_TOKENS = 12_000

/**
 * Claude or Amazon Ergo on Amazon Bedrock. The task's IAM role is the credential: there is no key anywhere. Before anything is sent it
 * confirms that the account keeps no data (retention `none`), and refuses otherwise.
 */
export function bedrockAi(deps: BedrockDeps): AiClient {
  const now = deps.now ?? Date.now
  const send = deps.send ?? sdkSend(deps.region)
  const readRetention = deps.readRetention ?? accountRetention(deps.region)
  let confirmedAt = Number.NEGATIVE_INFINITY

  async function requireNoRetention(): Promise<void> {
    if (now() - confirmedAt < RETENTION_RECHECK_MS) return
    let mode: string | undefined
    try {
      mode = await readRetention()
    } catch (err) {
      throw new AiError('retention_not_none', `could not be read: ${errorName(err)}`)
    }
    if (mode !== 'none') throw new AiError('retention_not_none', `mode is ${mode ?? 'not set'}`)
    confirmedAt = now()
  }

  return {
    async generate<T>(req: AiRequest<T>): Promise<AiReply<T>> {
      await requireNoRetention()
      const model = modelFor(deps.models, req.task)
      let res: Message
      try {
        res = await send({
          model,
          max_tokens: req.maxTokens ?? DEFAULT_MAX_TOKENS,
          system: req.system,
          messages: [{ role: 'user', content: req.content }],
          output_config: { effort: req.effort ?? 'medium', format: { type: 'json_schema', schema: zodOutputFormat(req.schema).schema } },
        })
      } catch (err) {
        if (err instanceof APIError && /schema_enforcement_failed/.test(err.message)) throw new AiError('invalid_output')
        throw new AiError('unavailable', errorName(err))
      }
      if (res.stop_reason === 'refusal') throw new AiError('refused')
      if (res.stop_reason !== 'end_turn') throw new AiError('incomplete', res.stop_reason ?? undefined)

      const text = res.content.map((b) => (b.type === 'text' ? b.text : '')).join('')
      let raw: unknown
      try {
        raw = JSON.parse(text)
      } catch {
        throw new AiError('invalid_output')
      }
      const parsed = req.schema.safeParse(raw)
      if (!parsed.success) throw new AiError('invalid_output')
      return { output: parsed.data, model, inputTokens: res.usage.input_tokens, outputTokens: res.usage.output_tokens }
    },
  }
}

/** The kind of failure (AccessDeniedException, 429…), never its message. */
function errorName(err: unknown): string {
  if (err instanceof APIError && err.status) return `http ${err.status}`
  return err instanceof Error ? err.name : 'unknown'
}

function sdkSend(region: string): NonNullable<BedrockDeps['send']> {
  // apiKey null: only the task role signs, even if a bearer token is lying around in the environment. The log level is fixed
  // because the SDK's debug level (ANTHROPIC_LOG) would write request bodies, that is, sessions.
  const claude = new AnthropicBedrock({ awsRegion: region, apiKey: null, logLevel: 'error', timeout: 5 * 60_000 })
  const converse = converseSend(region)
  return (params) => (params.model.includes('.anthropic.') ? claude.messages.create(params) : converse(params))
}

function accountRetention(region: string): NonNullable<BedrockDeps['readRetention']> {
  const client = new BedrockClient({ region })
  return async () => (await client.send(new GetAccountDataRetentionCommand({}))).mode
}
