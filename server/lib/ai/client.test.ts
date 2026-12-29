import type { Message, MessageCreateParamsNonStreaming } from '@anthropic-ai/sdk/resources/messages'
import { APIError } from '@anthropic-ai/sdk'
import { z } from 'zod'
import { loadConfig } from '../config'
import type { ConverseCommandInput, ConverseCommandOutput } from '@aws-sdk/client-bedrock-runtime'
import { AiError, bedrockAi } from './client'
import { converseSend } from './converse'
import { DEFAULT_AI_MODEL, modelFor, modelProblem, parseTaskModels } from './models'

const schema = z.object({ facts: z.array(z.string()) })
const SECRET = 'Cliente refiere algo muy privado'
const message = (over: Partial<Message> = {}): Message =>
  ({ stop_reason: 'end_turn', content: [{ type: 'thinking', thinking: 'x', signature: 's' }, { type: 'text', text: '{"facts":["a"]}' }], usage: { input_tokens: 10, output_tokens: 4 }, ...over }) as Message

function setup(opts: { reply?: () => Promise<Message>; mode?: () => Promise<string | undefined> } = {}) {
  const sent: MessageCreateParamsNonStreaming[] = []
  let reads = 0
  let clock = 0
  const ai = bedrockAi({
    region: 'us-east-1',
    models: { fallback: DEFAULT_AI_MODEL, byTask: { research: 'us.anthropic.other' } },
    send: async (p) => {
      sent.push(p)
      return (opts.reply ?? (async () => message()))()
    },
    readRetention: async () => {
      reads++
      return (opts.mode ?? (async () => 'none'))()
    },
    now: () => clock,
  })
  const ask = (task: 'note_draft' | 'research' = 'note_draft') => ai.generate({ task, system: 's', content: SECRET, schema })
  return { ask, sent, reads: () => reads, tick: (ms: number) => void (clock += ms) }
}
const failure = async (p: Promise<unknown>): Promise<AiError> => {
  const err = await p.then(() => null, (e: unknown) => e)
  expect(err).toBeInstanceOf(AiError)
  return err as AiError
}

test('returns the checked answer with the model and the token counts, and asks for the exact shape', async () => {
  const s = setup()
  expect(await s.ask()).toEqual({ output: { facts: ['a'] }, model: DEFAULT_AI_MODEL, inputTokens: 10, outputTokens: 4 })
  expect(s.sent[0]).toMatchObject({ model: DEFAULT_AI_MODEL, output_config: { effort: 'medium', format: { type: 'json_schema', schema: { type: 'object', required: ['facts'] } } } })
  await s.ask('research')
  expect(s.sent[1]?.model).toBe('us.anthropic.other')
})

test.each([['default'], ['aws_review'], [undefined]])('sends nothing while the account retention is %s', async (mode) => {
  const s = setup({ mode: async () => mode })
  expect((await failure(s.ask())).code).toBe('retention_not_none')
  expect(s.sent).toHaveLength(0)
})

test('sends nothing when the retention cannot be read, and checks it again every five minutes', async () => {
  const blind = setup({ mode: async () => { throw new Error('denied') } })
  expect((await failure(blind.ask())).code).toBe('retention_not_none')
  expect(blind.sent).toHaveLength(0)

  let mode = 'none'
  const s = setup({ mode: async () => mode })
  await s.ask()
  await s.ask()
  expect(s.reads()).toBe(1)
  mode = 'default'
  s.tick(5 * 60_000)
  expect((await failure(s.ask())).code).toBe('retention_not_none')
  expect(s.sent).toHaveLength(2)
})

test('an unusable answer is an error, never a half-filled result', async () => {
  const cases: [Partial<Message>, string][] = [
    [{ stop_reason: 'refusal', content: [] }, 'refused'],
    [{ stop_reason: 'max_tokens' }, 'incomplete'],
    [{ content: [{ type: 'text', text: '{"facts":' }] as Message['content'] }, 'invalid_output'],
    [{ content: [{ type: 'text', text: '{"facts":[1]}' }] as Message['content'] }, 'invalid_output'],
    [{ content: [] }, 'invalid_output'],
  ]
  for (const [over, code] of cases) expect((await failure(setup({ reply: async () => message(over) }).ask())).code).toBe(code)
})

test('a provider error keeps only its kind: its message could quote the session', async () => {
  const boom = (text: string) => async (): Promise<Message> => { throw new APIError(400, { message: text }, text, new Headers()) }
  const err = await failure(setup({ reply: boom(`bad input: ${SECRET}`) }).ask())
  expect(err.code).toBe('unavailable')
  expect(`${err.message} ${JSON.stringify(err)} ${err.stack}`).not.toContain(SECRET)
  expect(err.cause).toBeUndefined()
  expect((await failure(setup({ reply: boom('schema_enforcement_failed') }).ask())).code).toBe('invalid_output')
})

test('models: the default is allowed; the ones that need review, or can leave the US, are not', () => {
  expect(modelProblem(DEFAULT_AI_MODEL)).toBeNull()
  for (const id of ['us.anthropic.claude-opus-5-6', 'us.anthropic.claude-fable-5-2', 'global.anthropic.claude-sonnet-5-6', 'anthropic.claude-opus-5-5', '']) expect(modelProblem(id), id).not.toBeNull()
  const { byTask, problems } = parseTaskModels('note_draft=us.anthropic.x, nope=us.anthropic.y')
  expect(byTask).toEqual({ note_draft: 'us.anthropic.x' })
  expect(problems).toHaveLength(1)
  expect(modelFor({ fallback: 'f', byTask }, 'queries')).toBe('f')
})

test('the server refuses to start with a forbidden model, an unknown task, or no US region', () => {
  const on = { ENABLED_INTEGRATIONS: 'ai_bedrock', BEDROCK_REGION: 'us-east-1' }
  expect(loadConfig(on).BEDROCK_MODEL).toBe(DEFAULT_AI_MODEL)
  expect(() => loadConfig({ ENABLED_INTEGRATIONS: 'ai_bedrock' })).toThrow(/BEDROCK_REGION/)
  expect(() => loadConfig({ ...on, BEDROCK_REGION: 'eu-west-1' })).toThrow(/BEDROCK_REGION/)
  expect(() => loadConfig({ ...on, BEDROCK_MODEL: 'us.anthropic.claude-opus-5-6' })).toThrow(/human review/)
  expect(() => loadConfig({ ...on, BEDROCK_TASK_MODELS: 'nota=us.anthropic.x' })).toThrow(/unknown AI task/)
})

test('Amazon Ergo goes through Converse with the same schema, and a filtered answer counts as a refusal', async () => {
  const inputs: ConverseCommandInput[] = []
  let stop = 'end_turn'
  const converse = converseSend('us-east-1', async (input) => {
    inputs.push(input)
    return { stopReason: stop, output: { message: { role: 'assistant', content: [{ reasoningContent: { reasoningText: { text: 'x' } } }, { text: '{"facts":["a"]}' }] } }, usage: { inputTokens: 3, outputTokens: 2 } } as ConverseCommandOutput
  })
  const ai = bedrockAi({ region: 'us-east-1', models: { fallback: 'us.amazon.ergo-1.0', byTask: {} }, send: converse, readRetention: async () => 'none' })
  const ask = () => ai.generate({ task: 'note_draft', system: 's', content: 'c', schema })

  await expect(ask()).resolves.toMatchObject({ output: { facts: ['a'] }, inputTokens: 3, outputTokens: 2 })
  expect(inputs[0]).toMatchObject({ modelId: 'us.amazon.ergo-1.0', system: [{ text: 's' }], messages: [{ role: 'user', content: [{ text: 'c' }] }] })
  expect(JSON.parse(inputs[0]!.outputConfig!.textFormat!.structure!.jsonSchema!.schema!)).toMatchObject({ type: 'object', additionalProperties: false })

  stop = 'content_filtered'
  expect((await failure(ask())).code).toBe('refused')
})

test('only Claude and Ergo, through a US profile, may see clinical text', () => {
  expect(modelProblem('us.amazon.ergo-1.0')).toBeNull()
  expect(modelProblem('amazon.ergo-1.0')).not.toBeNull()
  expect(modelProblem('global.amazon.ergo-1.0')).not.toBeNull()
  expect(modelProblem('us.meta.llama')).not.toBeNull()
})
