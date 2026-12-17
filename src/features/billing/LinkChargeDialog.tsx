import { useEffect, useState } from 'react'
import { Button } from '../../components/ui/button'
import { type ChargeRow, type ChargeSuggestion, api } from '../../lib/api'
import { chargeTitle, formatServiceDate } from '../../lib/billing'
import { formatMoneyExact } from '../../lib/utils'
import { Modal, apiMessage } from './BillingDialogs'

/**
 * For a signed session that was already charged before its note was finished: pick the existing charge instead of
 * creating a second one. Only the link changes; the charge's amounts and documents stay as they are.
 */
export function LinkChargeDialog({ loc, suggestion, onClose, onLinked }: { loc: string; suggestion: ChargeSuggestion; onClose: () => void; onLinked: () => void }) {
  const [options, setOptions] = useState<ChargeRow[] | null>(null)
  const [busyId, setBusyId] = useState<string | null>(null)
  const [error, setError] = useState<string | null>(null)

  useEffect(() => {
    let live = true
    api.billing
      .charges(loc, { status: 'active', contactId: suggestion.contact_id })
      .then((r) => live && setOptions(r.charges.filter((c) => !c.session_note_id)))
      .catch(() => live && setError('The charges could not be loaded.'))
    return () => { live = false }
  }, [loc, suggestion.contact_id])

  async function link(c: ChargeRow) {
    if (busyId) return
    setBusyId(c.id)
    setError(null)
    try {
      await api.billing.linkChargeNote(loc, c.id, suggestion.note_id)
      onLinked()
    } catch (e) {
      setError(apiMessage(e))
      setBusyId(null)
    }
  }

  // Charges on the session's own day first, then the closest dates.
  const sorted = (options ?? []).slice().sort((a, b) => Number(b.service_date === suggestion.service_date) - Number(a.service_date === suggestion.service_date) || b.service_date.localeCompare(a.service_date))

  return (
    <Modal title="Link an existing charge" onClose={onClose}>
      <p className="mt-1 text-sm text-slate-600">
        Choose the charge that already covers the session of {formatServiceDate(suggestion.service_date)}. It will stop appearing under “Ready to bill”; nothing else changes.
      </p>
      <div className="mt-4 max-h-72 overflow-y-auto">
        {options === null && !error && <p className="text-sm text-slate-400">Loading…</p>}
        {options !== null && sorted.length === 0 && <p className="text-sm text-slate-500">This client has no charges without a session note.</p>}
        <ul className="divide-y divide-slate-100">
          {sorted.map((c) => (
            <li key={c.id} className="flex items-center justify-between gap-3 py-2">
              <div className="min-w-0 text-sm">
                <div className="font-medium text-slate-900">{formatServiceDate(c.service_date)} · {chargeTitle(c)}</div>
                <div className="text-xs text-slate-500">{c.cpt_code ? `${c.cpt_code} · ` : ''}{formatMoneyExact(c.fee_cents)}{c.invoice_number ? ` · ${c.invoice_number}` : ''}{c.superbill_number ? ` · ${c.superbill_number}` : ''}</div>
              </div>
              <Button size="sm" variant="outline" disabled={busyId !== null} onClick={() => void link(c)}>{busyId === c.id ? 'Linking…' : 'Link'}</Button>
            </li>
          ))}
        </ul>
      </div>
      {error && <p role="alert" className="mt-3 text-sm font-medium text-rose-600">{error}</p>}
      <div className="mt-5 flex justify-end">
        <Button type="button" variant="outline" onClick={onClose}>Close</Button>
      </div>
    </Modal>
  )
}
