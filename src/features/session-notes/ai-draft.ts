import type { AiDraftResult } from '../../lib/api'
import type { IntakeForm, IntakeRow, IntakeTextKey } from '../../lib/intake-form'
import type { NoteForm } from './note-utils'

/** Putting a proposed section into the editor. Nothing she wrote is ever replaced: a proposal goes below it. */

export type DapField = 'dataSubjective' | 'dataObjective' | 'assessment' | 'plan'
export type RowGroup = 'functioning' | 'mh_history' | 'personal_history'
export interface DraftSection {
  group: 'dap' | 'texts' | RowGroup
  key: string
  text: string
}

const DAP_FIELDS: readonly DapField[] = ['dataSubjective', 'dataObjective', 'assessment', 'plan']

/** The sections that have something in them, in the order of the note. */
export function draftSections({ format, draft }: AiDraftResult): DraftSection[] {
  const d = draft as unknown as Record<string, unknown>
  const all: DraftSection[] =
    format === 'dap'
      ? DAP_FIELDS.map((key) => ({ group: 'dap', key, text: String(d[key] ?? '') }))
      : (['texts', 'functioning', 'mh_history', 'personal_history'] as const).flatMap((group) =>
          Object.entries((d[group] ?? {}) as Record<string, string>).map(([key, text]) => ({ group, key, text })),
        )
  return all.filter((s) => s.text.trim() !== '')
}

const rowOf = (form: NoteForm, group: RowGroup, key: string): IntakeRow => ((form.intake[group] ?? {}) as Record<string, IntakeRow>)[key] ?? { marked: false, text: '' }

/** What the note already says in that place. */
export function sectionText(form: NoteForm, s: DraftSection): string {
  if (s.group === 'dap') return form[s.key as DapField]
  if (s.group === 'texts') return form.intake.texts?.[s.key as IntakeTextKey] ?? ''
  return rowOf(form, s.group, s.key).text
}

export function applySection(form: NoteForm, s: DraftSection): Partial<NoteForm> {
  const before = sectionText(form, s)
  const text = before.trim() ? `${before.trimEnd()}\n\n${s.text}` : s.text
  if (s.group === 'dap') return { [s.key]: text }
  if (s.group === 'texts') return { intake: { ...form.intake, texts: { ...(form.intake.texts ?? {}), [s.key]: text } } }
  // The checkbox is her judgement of what is affected: it is left as it was.
  const rows = { ...((form.intake[s.group] ?? {}) as Record<string, IntakeRow>), [s.key]: { ...rowOf(form, s.group, s.key), text } }
  return { intake: { ...form.intake, [s.group]: rows } as IntakeForm }
}

/** The step of the note where a section lives, so that taking it shows it. */
export function stepOfSection({ group, key }: DraftSection): number {
  if (group === 'dap') return 3
  if (group === 'functioning') return 2
  if (group === 'mh_history' || group === 'personal_history') return 3
  if (key === 'presenting_problem' || key === 'problem_history') return 1
  if (key === 'dangerousness' || key === 'protective') return 5
  if (key === 'goals_short' || key === 'goals_long' || key === 'expectations') return 6
  return 3
}

/** The field's element, where it has a known id. */
export const fieldOfSection = ({ group, key }: DraftSection): string | null =>
  group === 'dap' ? ({ dataSubjective: 'dap-s', dataObjective: 'dap-o', assessment: 'dap-a', plan: 'dap-p' }[key] ?? null) : group === 'texts' ? `intake-${key}` : null
