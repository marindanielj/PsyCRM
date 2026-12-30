import { writeFileSync } from 'node:fs'
import { AiError, bedrockAi } from './lib/ai/client'
import { FICTIONAL_CASES } from './lib/ai/fictional-cases'
import { gradeDraft } from './lib/ai/grade'
import { DEFAULT_AI_MODEL, modelProblem } from './lib/ai/models'
import { draftNote, draftSections } from './lib/ai/note-draft'

/**
 * `npm run ai:eval [-- <model id>]`: draft every FICTIONAL case with one model and write them to a file to read. Run it from
 * a shell with AWS credentials (CloudShell); it needs no database and touches no client data.
 */
async function main() {
  const model = process.argv[2] ?? DEFAULT_AI_MODEL
  const problem = modelProblem(model)
  if (problem) throw new Error(`model ${problem}`)
  const ai = bedrockAi({ region: process.env.BEDROCK_REGION ?? 'us-east-1', models: { fallback: model, byTask: {} } })
  const report: string[] = [`# Borradores de prueba (sesiones INVENTADAS): ${model}`]
  let flagged = 0
  let tokensIn = 0
  let tokensOut = 0
  for (const c of FICTIONAL_CASES) {
    let lines: string[]
    let summary: string
    try {
      const { output: d, inputTokens, outputTokens } = await draftNote(ai, { kind: c.note, source: c.text })
      tokensIn += inputTokens
      tokensOut += outputTokens
      const flags = gradeDraft(c, d)
      summary = flags.length ? `REVISAR: ${flags.join('; ')}` : 'sin alertas'
      lines = ['**Fuente**', c.text, ...draftSections(d).filter(([, text]) => text.trim()).flatMap(([key, text]) => [`**${key}**`, text]),
        `**Falta:** ${d.missing.join(' · ')}`, `**Riesgo (citas):** ${d.riskQuotes.join(' · ')}`, `**Avisos:** ${d.warnings.join(' · ')}`]
    } catch (err) {
      if (!(err instanceof AiError)) throw err
      // Retention or access problems would repeat in every case: stop at once.
      if (err.code === 'retention_not_none' || err.code === 'unavailable') throw err
      summary = `FALLÓ: ${err.code}`
      lines = ['**Fuente**', c.text]
    }
    if (summary !== 'sin alertas') flagged++
    console.log(`${c.id}: ${summary}`)
    report.push(`## ${c.id} · ${c.title}`, `_${summary}_`, ...lines)
  }
  const file = `ai-eval-${model.replace(/[^a-z0-9]+/gi, '-')}.md`
  writeFileSync(file, `${report.join('\n\n')}\n`)
  console.log(`${FICTIONAL_CASES.length} casos, ${flagged} para revisar, ${tokensIn} tokens de entrada, ${tokensOut} de salida. Archivo: ${file}`)
}

main().catch((err: unknown) => {
  console.error('ai-eval failed:', err instanceof Error ? err.message : 'unknown error')
  process.exit(1)
})
