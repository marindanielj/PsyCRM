/**
 * Which model does which job. Everything starts on one default (BEDROCK_MODEL); BEDROCK_TASK_MODELS moves a single task to
 * another model ("note_draft=us.anthropic.…") when the fictional cases show the default is not good enough for it.
 * Decided in docs/psycrm/specs/future-ai-assistant.md §8.
 */
export const DEFAULT_AI_MODEL = 'us.anthropic.claude-sonnet-5-6'

export const AI_TASKS = ['connection_check', 'note_draft', 'queries', 'actions', 'style', 'research'] as const
export type AiTask = (typeof AI_TASKS)[number]

export type AiModels = { fallback: string; byTask: Partial<Record<AiTask, string>> }

/** On Bedrock these require up to 30 days of retention and allow human review by AWS, so they may never see clinical text. */
const NEEDS_REVIEW = /claude-(opus-5-6|fable)/

/** Why a model may not be used, or null when it may. */
export function modelProblem(id: string): string | null {
  if (NEEDS_REVIEW.test(id)) return 'requires data retention and possible human review on Bedrock, which is not allowed for clinical data'
  // `us.` keeps the request inside US regions; `global.` can leave them, and other ids are served by another endpoint.
  if (!/^us\.(anthropic\.|amazon\.ergo-)/.test(id)) return 'must be a US inference profile id of Claude or Amazon Ergo (us.anthropic.claude-…, us.amazon.ergo-…)'
  return null
}

export function parseTaskModels(raw: string): { byTask: AiModels['byTask']; problems: string[] } {
  const byTask: AiModels['byTask'] = {}
  const problems: string[] = []
  for (const part of raw.split(',').map((p) => p.trim()).filter(Boolean)) {
    const [task = '', model = ''] = part.split('=').map((s) => s.trim())
    if (!(AI_TASKS as readonly string[]).includes(task)) problems.push(`unknown AI task "${task}" (valid: ${AI_TASKS.join(', ')})`)
    else if (modelProblem(model)) problems.push(`${task}: model "${model}" ${modelProblem(model)}`)
    else byTask[task as AiTask] = model
  }
  return { byTask, problems }
}

export const modelFor = (models: AiModels, task: AiTask): string => models.byTask[task] ?? models.fallback
