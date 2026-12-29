import { BedrockRuntimeClient, ConverseCommand, type ConverseCommandInput, type ConverseCommandOutput } from '@aws-sdk/client-bedrock-runtime'
import type { Message, MessageCreateParamsNonStreaming } from '@anthropic-ai/sdk/resources/messages'

/**
 * Models that are not Claude (Amazon Ergo) are called through Bedrock's Converse API. This translates the request the client
 * builds, and the answer, so that the checks in `client.ts` are the same for both. Text only.
 */
export type ConverseSend = (input: ConverseCommandInput) => Promise<ConverseCommandOutput>

export function converseSend(region: string, send?: ConverseSend): (params: MessageCreateParamsNonStreaming) => Promise<Message> {
  // The task role signs, as with Claude. The SDK logs nothing unless given a logger, so no session reaches the log.
  const client = send ? undefined : new BedrockRuntimeClient({ region, requestHandler: { requestTimeout: 5 * 60_000 } })
  const call: ConverseSend = send ?? ((input) => client!.send(new ConverseCommand(input)))
  return async (params) => {
    const res = await call(converseInput(params))
    const text = (res.output?.message?.content ?? []).map((b) => b.text ?? '').join('')
    return {
      stop_reason: stopReason(res.stopReason),
      content: [{ type: 'text', text }],
      usage: { input_tokens: res.usage?.inputTokens ?? 0, output_tokens: res.usage?.outputTokens ?? 0 },
    } as Message
  }
}

function converseInput(params: MessageCreateParamsNonStreaming): ConverseCommandInput {
  const format = params.output_config?.format
  return {
    modelId: params.model,
    system: [{ text: String(params.system) }],
    messages: params.messages.map((m) => ({
      role: m.role as 'user' | 'assistant',
      content:
        typeof m.content === 'string'
          ? [{ text: m.content }]
          : m.content.map((b) => {
              if (b.type !== 'text') throw new Error('only text can be sent to this model')
              return { text: b.text }
            }),
    })),
    inferenceConfig: { maxTokens: params.max_tokens },
    // No reasoning effort: Ergo always reasons at one fixed level.
    ...(format ? { outputConfig: { textFormat: { type: 'json_schema' as const, structure: { jsonSchema: { name: 'answer', schema: JSON.stringify(format.schema) } } } } } : {}),
  }
}

function stopReason(reason: string | undefined): string {
  if (reason === 'content_filtered' || reason === 'guardrail_intervened') return 'refusal'
  return reason ?? 'unknown'
}
