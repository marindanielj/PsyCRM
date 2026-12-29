import { Pool } from 'pg'
import { PgDatabase } from './db/database'
import { checkAiConnection } from './lib/ai/check'
import { AiError, bedrockAi } from './lib/ai/client'
import { loadConfig } from './lib/config'

/** A mistake in the command or the configuration: its text is ours and safe to print. */
class UsageError extends Error {}

/**
 * `npm run ai:check [-- <practice slug>]`: one real call to Claude on Bedrock with an INVENTED session, recorded in that
 * practice's audit log. In production run it as a one-off ECS task (docs/psycrm/INFRA_AWS.md). It never reads client data.
 */
async function main() {
  const slug = process.argv[2]
  const config = loadConfig()
  if (!config.ENABLED_INTEGRATIONS.includes('ai_bedrock') || !config.BEDROCK_REGION) throw new UsageError('ai_bedrock is not in ENABLED_INTEGRATIONS')
  if (!config.DATABASE_URL) throw new UsageError('DATABASE_URL is required')
  const pool = new Pool({ connectionString: config.DATABASE_URL })
  try {
    const db = new PgDatabase(pool)
    // Without a slug: the only practice there is.
    const [practice, another] = await db.query<{ id: string }>('SELECT id FROM locations WHERE $1::text IS NULL OR slug = $1 LIMIT 2', [slug ?? null])
    if (!practice) throw new UsageError('no practice with that slug')
    if (another) throw new UsageError('there is more than one practice: npm run ai:check -- <practice slug>')
    const ai = bedrockAi({ region: config.BEDROCK_REGION, models: { fallback: config.BEDROCK_MODEL, byTask: config.BEDROCK_TASK_MODELS } })
    const r = await checkAiConnection({ db, ai }, practice.id)
    // Counts only: a model's answer never goes to the log, not even this invented one.
    console.log(`ai-check ok: ${r.model}, retention none, ${r.inputTokens} tokens in, ${r.outputTokens} out, ${r.output.facts.length} facts read`)
  } finally {
    await pool.end()
  }
}

main().catch((err: unknown) => {
  console.error('ai-check failed:', err instanceof AiError || err instanceof UsageError ? err.message : ((err as { code?: string }).code ?? 'unknown error'))
  process.exit(1)
})
