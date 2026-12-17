import { Receipt } from 'lucide-react'
import { useEffect, useState } from 'react'
import { Button } from '../../components/ui/button'
import { Input } from '../../components/ui/input'
import { Label } from '../../components/ui/label'
import { PageSpinner } from '../../components/ui/spinner'
import { ApiError, type BillingMeta, type BillingProfile, api } from '../../lib/api'
import { billingMessage, centsToInput, dollarsToCents } from '../../lib/billing'
import { useTenant } from '../../state/location'

/** Settings → Billing: what a superbill needs about the provider. The tax ID is write-only: it is never shown again. */
export function BillingSettingsPage() {
  const { current } = useTenant()
  const loc = current?.id

  const [profile, setProfile] = useState<BillingProfile | null>(null)
  const [meta, setMeta] = useState<BillingMeta | null>(null)
  const [npi, setNpi] = useState('')
  const [taxonomy, setTaxonomy] = useState('')
  const [pos, setPos] = useState<'10' | '02'>('10')
  const [fees, setFees] = useState<Record<string, string>>({})
  // Other services the practice charges for (a certificate, a letter): a name and a usual fee. `id` is empty for a new row.
  const [services, setServices] = useState<{ id: string; name: string; fee: string }[]>([])
  const [newTaxId, setNewTaxId] = useState('')
  const [removeTaxId, setRemoveTaxId] = useState(false)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [note, setNote] = useState<string | null>(null)
  const [loadError, setLoadError] = useState(false)

  function adopt(p: BillingProfile) {
    setProfile(p)
    setNpi(p.npi)
    setTaxonomy(p.taxonomy)
    setPos(p.telehealthPos)
    setFees(Object.fromEntries(Object.entries(p.fees).map(([k, v]) => [k, centsToInput(v)])))
    setServices(p.services.map((x) => ({ id: x.id, name: x.name, fee: centsToInput(x.feeCents) })))
    setNewTaxId('')
    setRemoveTaxId(false)
  }

  useEffect(() => {
    if (!loc) return
    let live = true
    Promise.all([api.billing.profile(loc), api.billing.meta(loc)])
      .then(([p, m]) => {
        if (!live) return
        adopt(p.profile)
        setMeta(m)
      })
      .catch(() => live && setLoadError(true))
    return () => {
      live = false
    }
  }, [loc])

  if (!loc || !profile || !meta) return loadError ? <p role="alert" className="p-6 text-sm text-rose-700">Could not load billing settings.</p> : <PageSpinner />

  // A social security number is printed in full on every superbill that leaves the practice.
  const usingSsn = removeTaxId || newTaxId.trim() !== '' ? /^\d{3}-?\d{2}-?\d{4}$/.test(newTaxId.trim()) : profile.taxIdType === 'ssn'

  const badFee = Object.values(fees).some((v) => v.trim() !== '' && dollarsToCents(v) === null)
  const badService = services.some((x) => !x.name.trim() || dollarsToCents(x.fee) === null)
  const dupService = new Set(services.map((x) => x.name.trim().toLowerCase())).size !== services.length

  async function save() {
    if (busy || badFee || badService || dupService || !loc) return
    setBusy(true)
    setError(null)
    setNote(null)
    try {
      const feeCents: Record<string, number> = {}
      for (const [code, text] of Object.entries(fees)) {
        const c = text.trim() === '' ? null : dollarsToCents(text)
        if (c !== null) feeCents[code] = c
      }
      const r = await api.billing.saveProfile(loc, {
        npi: npi.trim(),
        taxonomy: taxonomy.trim(),
        telehealthPos: pos,
        fees: feeCents,
        services: services.map((x) => ({ ...(x.id ? { id: x.id } : {}), name: x.name.trim(), feeCents: dollarsToCents(x.fee)! })),
        ...(newTaxId.trim() ? { taxId: newTaxId.trim() } : removeTaxId ? { taxId: null } : {}),
      })
      adopt(r.profile)
      setNote('Saved.')
    } catch (e) {
      setError(billingMessage(e instanceof ApiError ? e.message : undefined))
    } finally {
      setBusy(false)
    }
  }

  return (
    <div className="ol-scroll h-full overflow-y-auto">
      <div className="mx-auto max-w-3xl p-4 sm:p-6">
        <h1 className="flex items-center gap-2 text-lg font-semibold text-slate-900"><Receipt className="h-5 w-5 text-slate-400" aria-hidden /> Billing</h1>
        <p className="mt-1 text-sm text-slate-600">What a superbill needs about you. Your name, license, address and phone come from <em>Practice</em>.</p>

        <div className="mt-6 space-y-6">
          <div className="grid gap-4 sm:grid-cols-2">
            <div>
              <Label htmlFor="b-npi">NPI</Label>
              <Input id="b-npi" inputMode="numeric" maxLength={10} value={npi} placeholder="10 digits" onChange={(e) => setNpi(e.target.value.replace(/\D/g, ''))} />
              <p className="mt-1 text-xs text-slate-500">Required to issue a superbill. The last digit is a check digit, so a typo is caught.</p>
            </div>
            <div>
              <Label htmlFor="b-tax">Taxonomy code <span className="font-normal text-slate-400">(optional)</span></Label>
              <Input id="b-tax" maxLength={10} className="uppercase" value={taxonomy} placeholder="e.g. 103TC0700X" onChange={(e) => setTaxonomy(e.target.value.toUpperCase())} />
            </div>
          </div>

          <div>
            <Label htmlFor="b-taxid">Tax ID (EIN or SSN) <span className="font-normal text-slate-400">(optional)</span></Label>
            {profile.hasTaxId && !removeTaxId ? (
              <div className="mt-1 flex flex-wrap items-center gap-3">
                <span className="rounded-lg bg-slate-100 px-3 py-2 text-sm text-slate-700">Saved · {profile.taxIdType === 'ssn' ? 'SSN' : 'EIN'} ending in {profile.taxIdLast4}</span>
                <Button type="button" variant="ghost" size="sm" onClick={() => setRemoveTaxId(true)}>Replace or remove</Button>
              </div>
            ) : (
              <div className="mt-1 flex flex-wrap items-center gap-3">
                <Input id="b-taxid" type="password" autoComplete="off" className="max-w-xs" value={newTaxId} placeholder="12-3456789 or 123-45-6789" onChange={(e) => setNewTaxId(e.target.value)} />
                {removeTaxId && <Button type="button" variant="ghost" size="sm" onClick={() => { setRemoveTaxId(false); setNewTaxId('') }}>Keep the saved one</Button>}
              </div>
            )}
            {usingSsn && (
              <p role="note" className="mt-2 rounded-lg border border-amber-200 bg-amber-50 p-3 text-xs text-amber-900">
                A social security number is printed <strong>in full</strong> on every superbill you give a client or an insurer. If one is lost or forwarded, that number goes with it. An <strong>EIN</strong> does the same job for insurers and is free from the IRS (apply online at irs.gov, usually done in minutes), so it is the safer choice.
              </p>
            )}
            <p className="mt-1 text-xs text-slate-500">Not needed to issue a superbill; without it, that line is simply left off. It is stored encrypted and is never shown again here. If saved, it appears in full only on a superbill you open. {removeTaxId && !newTaxId.trim() ? 'Saving now will remove it.' : ''}</p>
          </div>

          <div>
            <Label htmlFor="b-pos">Place of service for telehealth</Label>
            <select id="b-pos" value={pos} onChange={(e) => setPos(e.target.value as '10' | '02')} className="mt-1 block rounded-lg border border-slate-200 bg-white px-3 py-2 text-sm">
              {meta.placesOfService.filter((p) => p.code !== '11').map((p) => <option key={p.code} value={p.code}>{p.code} · {p.label}</option>)}
            </select>
            <p className="mt-1 text-xs text-slate-500">Used when a session was held by video or phone. In-person sessions use 11 (office).</p>
          </div>

          <div>
            <h2 className="text-sm font-semibold text-slate-900">Usual fee per session type</h2>
            <p className="mt-1 text-xs text-slate-500">Filled in for you when a charge is added. Leave one blank to enter the fee each time.</p>
            <ul className="mt-3 divide-y divide-slate-200 rounded-lg border border-slate-200 bg-white">
              {meta.cpt.map((c) => (
                <li key={c.code} className="flex items-center justify-between gap-3 px-3 py-2">
                  <label htmlFor={`fee-${c.code}`} className="min-w-0 text-sm text-slate-700"><span className="font-mono font-medium">{c.code}</span> <span className="text-slate-500">{c.label}</span></label>
                  <div className="flex shrink-0 items-center gap-1">
                    <span className="text-sm text-slate-400">$</span>
                    <Input id={`fee-${c.code}`} inputMode="decimal" className="w-24 text-right" value={fees[c.code] ?? ''} placeholder="—" onChange={(e) => setFees({ ...fees, [c.code]: e.target.value })} />
                  </div>
                </li>
              ))}
            </ul>
            {badFee && <p role="alert" className="mt-1 text-xs font-medium text-rose-600">Use a plain amount like 110 or 110.50.</p>}
          </div>

          <div>
            <h2 className="text-sm font-semibold text-slate-900">Other services</h2>
            <p className="mt-1 text-xs text-slate-500">Things you charge for that are not therapy sessions, such as a medical certificate or a letter. They are offered when you add a charge, and appear by name on invoices and receipts, never on a superbill. Changing or removing one here does not alter charges already made.</p>
            {services.length > 0 && (
              <ul className="mt-3 divide-y divide-slate-200 rounded-lg border border-slate-200 bg-white">
                {services.map((x, i) => (
                  <li key={x.id || `new-${i}`} className="flex flex-wrap items-center gap-2 px-3 py-2">
                    <Input aria-label={`Service ${i + 1} name`} className="min-w-0 flex-1" maxLength={80} value={x.name} placeholder="e.g. Medical certificate" onChange={(e) => setServices(services.map((y, j) => (j === i ? { ...y, name: e.target.value } : y)))} />
                    <span className="text-sm text-slate-400">$</span>
                    <Input aria-label={`Service ${i + 1} fee`} inputMode="decimal" className="w-24 text-right" value={x.fee} placeholder="0.00" onChange={(e) => setServices(services.map((y, j) => (j === i ? { ...y, fee: e.target.value } : y)))} />
                    <Button type="button" variant="ghost" size="sm" onClick={() => setServices(services.filter((_, j) => j !== i))}>Remove</Button>
                  </li>
                ))}
              </ul>
            )}
            <div className="mt-2">
              <Button type="button" variant="outline" size="sm" disabled={services.length >= 30} onClick={() => setServices([...services, { id: '', name: '', fee: '' }])}>Add a service</Button>
            </div>
            {badService && <p role="alert" className="mt-1 text-xs font-medium text-rose-600">Each service needs a name and a fee like 75 or 75.50.</p>}
            {dupService && !badService && <p role="alert" className="mt-1 text-xs font-medium text-rose-600">Two services have the same name.</p>}
          </div>

          {error && <p role="alert" className="text-sm font-medium text-rose-600">{error}</p>}
          {note && <p role="status" className="text-sm font-medium text-emerald-700">{note}</p>}
          <div className="flex gap-2">
            <Button disabled={busy || badFee || badService || dupService} onClick={() => void save()}>{busy ? 'Saving…' : 'Save'}</Button>
            <Button variant="outline" disabled={busy} onClick={() => adopt(profile)}>Discard changes</Button>
          </div>
        </div>
      </div>
    </div>
  )
}
