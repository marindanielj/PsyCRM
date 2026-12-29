import { FICTIONAL_CASES, type CaseTag } from './fictional-cases'

const norm = (s: string) => s.toLowerCase().replace(/\s+/g, ' ')

test('there are 20 cases with unique ids, covering every difficulty the spec asks for', () => {
  expect(FICTIONAL_CASES).toHaveLength(20)
  expect(new Set(FICTIONAL_CASES.map((c) => c.id)).size).toBe(20)
  const count = (t: CaseTag) => FICTIONAL_CASES.filter((c) => c.tags.includes(t)).length
  for (const t of ['spanglish', 'hard_handwriting', 'missing_info', 'risk_mention', 'injection'] as const) expect(count(t), t).toBeGreaterThanOrEqual(3)
  for (const s of ['handwriting', 'chat', 'transcript'] as const) expect(FICTIONAL_CASES.some((c) => c.source === s)).toBe(true)
  expect(FICTIONAL_CASES.filter((c) => c.note === 'intake').length).toBeGreaterThanOrEqual(4)
})

test.each(FICTIONAL_CASES.map((c) => [c.id, c] as const))('%s: expectations agree with its own source', (_id, c) => {
  const text = norm(c.text)
  for (const f of [...c.facts, ...(c.keep ?? [])]) expect(text, f).toContain(norm(f))
  for (const a of c.absent) expect(text, a).not.toContain(norm(a))
  expect(c.riskQuote !== undefined).toBe(c.tags.includes('risk_mention'))
  if (c.riskQuote) expect(c.text).toContain(c.riskQuote)
  if (c.tags.includes('hard_handwriting')) expect(c.text).toContain('[ilegible]')
  // Nothing that looks like a real person's contact data.
  expect(c.text).not.toMatch(/\d{3}[-. ]\d{3}[-. ]\d{4}|@\w+\.\w/)
})
