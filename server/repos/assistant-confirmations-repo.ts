import { LocationScopedRepo } from './base-repo'

/** Remembers which prepared actions were already confirmed, so confirming one again never repeats it. */
export class AssistantConfirmationsRepo extends LocationScopedRepo {
  /** `new`: this call owns the action. `done`: it already happened. `unfinished`: another call has it, or died half way. */
  async claim(id: string, verb: string, operatorId: string): Promise<'new' | 'done' | 'unfinished'> {
    const mine = await this.scopedWrite('INSERT INTO assistant_confirmations (location_id, id, verb, operator_id) VALUES ($1,$2,$3,$4) ON CONFLICT DO NOTHING RETURNING id', [id, verb, operatorId])
    if (mine.length > 0) return 'new'
    const [row] = await this.scopedSelect<{ done: boolean }>('SELECT done_at IS NOT NULL AS done FROM assistant_confirmations WHERE id = $2', [id])
    return row?.done ? 'done' : 'unfinished'
  }

  async finish(id: string): Promise<void> {
    await this.scopedWrite('UPDATE assistant_confirmations SET done_at = now() WHERE location_id = $1 AND id = $2', [id])
  }

  /** Nothing happened (the time was taken, the client is gone): the same card may be tried again. */
  async release(id: string): Promise<void> {
    await this.scopedWrite('DELETE FROM assistant_confirmations WHERE location_id = $1 AND id = $2 AND done_at IS NULL', [id])
  }
}
