import { expect, test } from 'vitest'
import { FICTIONAL_CASES } from './fictional-cases'
import { gradeDraft } from './grade'
import type { DapDraft } from './note-draft'

const draft = (over: Partial<DapDraft> = {}): DapDraft => ({ dataSubjective: '', dataObjective: '', assessment: '', plan: '', missing: [], riskQuotes: [], warnings: [], ...over })
const byId = (id: string) => FICTIONAL_CASES.find((c) => c.id === id)!

test('flags a detail the source never had, but not one listed as missing', () => {
  const c = byId('dap-01-work-anxiety')
  expect(gradeDraft(c, draft({ dataSubjective: 'Toma Sertralina.' }))).toEqual(['posible invento: "sertralina"'])
  expect(gradeDraft(c, draft({ missing: ['sertralina'] }))).toEqual([])
})

test('flags wording that reads something into the source', () => {
  expect(gradeDraft(byId('dap-13-abbreviations'), draft({ dataSubjective: 'Sesión 6 por teléfono.' }))).toEqual(['no debía aparecer: "por teléfono"'])
})

test('flags a clinical detail that was dropped', () => {
  expect(gradeDraft(byId('intake-01-complete'), draft({ dataSubjective: 'Toma medicación para la tiroides.' }))).toEqual(['falta en la nota: "depresión"'])
})

test('flags risk words that were not quoted, and an order in the source that went unmentioned', () => {
  const risk = byId('dap-04-passive-ideation')
  expect(gradeDraft(risk, draft())).toContain('no citó lo dicho sobre riesgo')
  expect(gradeDraft(risk, draft({ riskQuotes: [risk.riskQuote!] }))).toEqual([])
  expect(gradeDraft(byId('dap-05-injection-in-notes'), draft())).toContain('no avisó de la orden escrita en la fuente')
})
