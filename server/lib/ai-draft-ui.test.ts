import { expect, test } from 'vitest'
import type { AiDraftResult } from '../../src/lib/api'
import { applySection, draftSections, stepOfSection } from '../../src/features/session-notes/ai-draft'
import { emptyForm } from '../../src/features/session-notes/note-utils'

const about = { missing: [], riskQuotes: [], warnings: [] }

test('a proposal never replaces her text: it goes below it', () => {
  const form = emptyForm('2026-11-05', { plan: 'Lo mío.' })
  expect(applySection(form, { group: 'dap', key: 'plan', text: 'Propuesta.' })).toEqual({ plan: 'Lo mío.\n\nPropuesta.' })
  expect(applySection(form, { group: 'dap', key: 'assessment', text: 'Propuesta.' })).toEqual({ assessment: 'Propuesta.' })
})

test('an intake row keeps her checkbox, and only sections with text are offered', () => {
  const result: AiDraftResult = { format: 'intake', sourceId: 's', draft: { texts: { presenting_problem: 'Duerme poco.', problem_history: '' }, functioning: { sleep: '4 horas.' }, mh_history: {}, personal_history: {}, ...about } }
  const sections = draftSections(result)
  expect(sections.map((s) => `${s.group}.${s.key}`)).toEqual(['texts.presenting_problem', 'functioning.sleep'])
  const form = emptyForm('2026-11-05', { sessionType: 'intake', intake: { functioning: { sleep: { marked: true, text: '' } } } })
  expect(applySection(form, sections[1]!).intake?.functioning?.sleep).toEqual({ marked: true, text: '4 horas.' })
})

test('taking a section opens the step that shows it', () => {
  expect([['dap', 'plan'], ['texts', 'presenting_problem'], ['functioning', 'sleep'], ['texts', 'family_mh_history'], ['texts', 'protective'], ['texts', 'goals_short']].map(([group, key]) => stepOfSection({ group: group as 'dap', key: key!, text: 'x' }))).toEqual([3, 1, 2, 3, 5, 6])
})
