import { Paperclip, Upload } from 'lucide-react'
import { useCallback, useEffect, useRef, useState } from 'react'
import { Button } from '../../components/ui/button'
import { Input } from '../../components/ui/input'
import { Label } from '../../components/ui/label'
import { ApiError, type ContactFileRow, api } from '../../lib/api'
import { Modal } from '../billing/BillingDialogs'

const MAX_BYTES = 10 * 1024 * 1024
const ACCEPT = '.pdf,.jpg,.jpeg,.png,.docx'
const fmtDate = (iso: string) => new Date(iso).toLocaleDateString('en-US', { timeZone: 'America/Puerto_Rico', month: 'short', day: 'numeric', year: 'numeric' })
const fmtSize = (n: number) => (n >= 1024 * 1024 ? `${(n / 1024 / 1024).toFixed(1)} MB` : `${Math.max(1, Math.round(n / 1024))} KB`)

const MESSAGES: Record<string, string> = {
  file_too_large: 'That file is larger than 10 MB.',
  unsupported_file: 'Only PDF, JPG, PNG and Word (.docx) files can be uploaded.',
  invalid_upload: 'The file could not be read. Try again.',
  unknown_contact: 'That client was not found.',
}
const message = (e: unknown) => (e instanceof ApiError ? MESSAGES[e.message] ?? 'The file could not be uploaded.' : 'The file could not be uploaded.')

/**
 * Files on a client's record that did not come from a template (a letter, a report, a scan). Therapist only: they are
 * opened through the signed-in session, never by a shareable link.
 */
export function ContactFiles({ locationId, contactId }: { locationId: string; contactId: string }) {
  const [files, setFiles] = useState<ContactFileRow[] | null>(null)
  const [failed, setFailed] = useState(false)
  const [picked, setPicked] = useState<File | null>(null)
  const [category, setCategory] = useState('')
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [removing, setRemoving] = useState<ContactFileRow | null>(null)
  const input = useRef<HTMLInputElement>(null)

  const load = useCallback(async () => {
    try {
      setFiles((await api.contactFiles.list(locationId, contactId)).files)
      setFailed(false)
    } catch {
      setFailed(true)
    }
  }, [locationId, contactId])

  useEffect(() => {
    setFiles(null)
    void load()
  }, [load])

  function choose(f: File | undefined) {
    setError(null)
    if (!f) return
    if (f.size > MAX_BYTES) { setError(MESSAGES.file_too_large!); return }
    setPicked(f)
  }

  async function upload() {
    if (!picked || busy) return
    setBusy(true)
    setError(null)
    try {
      await api.contactFiles.upload(locationId, contactId, picked, category)
      setPicked(null)
      setCategory('')
      if (input.current) input.current.value = ''
      await load()
    } catch (e) {
      setError(message(e))
    } finally {
      setBusy(false)
    }
  }

  const inlineOk = (t: string) => t === 'application/pdf' || t.startsWith('image/')

  return (
    <section aria-label="Uploaded files" className="mt-6">
      <div className="mb-2 flex flex-wrap items-center justify-between gap-2">
        <h4 className="text-xs font-semibold uppercase tracking-wide text-slate-500">Uploaded files</h4>
        <Button size="sm" variant="outline" onClick={() => input.current?.click()}><Upload className="h-4 w-4" /> Upload a file</Button>
        <input ref={input} type="file" accept={ACCEPT} className="sr-only" aria-label="Choose a file to upload" onChange={(e) => choose(e.target.files?.[0])} />
      </div>

      {picked && (
        <div className="mb-3 rounded-lg border border-slate-200 bg-white p-3">
          <p className="text-sm font-medium text-slate-800">{picked.name} <span className="font-normal text-slate-500">· {fmtSize(picked.size)}</span></p>
          <div className="mt-2">
            <Label htmlFor="file-category">Label (optional)</Label>
            <Input id="file-category" value={category} maxLength={60} placeholder="e.g. Letter, Report, Referral" onChange={(e) => setCategory(e.target.value)} />
          </div>
          <div className="mt-3 flex justify-end gap-2">
            <Button size="sm" variant="outline" disabled={busy} onClick={() => { setPicked(null); if (input.current) input.current.value = '' }}>Cancel</Button>
            <Button size="sm" disabled={busy} onClick={() => void upload()}>{busy ? 'Uploading…' : 'Upload'}</Button>
          </div>
        </div>
      )}
      {error && <p role="alert" className="mb-2 text-sm font-medium text-rose-600">{error}</p>}
      {failed && <p role="alert" className="text-sm text-rose-700">Could not load the uploaded files.</p>}
      {files !== null && files.length === 0 && !picked && <p className="text-sm text-slate-500">No uploaded files. PDF, JPG, PNG or Word, up to 10 MB.</p>}
      {files !== null && files.length > 0 && (
        <ul className="divide-y divide-slate-100 rounded-xl border border-slate-200 bg-white">
          {files.map((f) => (
            <li key={f.id} className="flex flex-wrap items-center gap-3 px-4 py-2.5 text-sm">
              <Paperclip className="h-4 w-4 shrink-0 text-slate-400" aria-hidden />
              <a className="min-w-0 flex-1 truncate font-medium text-brand-700 hover:underline" href={api.contactFiles.url(locationId, f.id, inlineOk(f.content_type))} target="_blank" rel="noopener noreferrer">{f.name}</a>
              <span className="text-xs text-slate-500">{f.category ? `${f.category} · ` : ''}{fmtSize(f.size_bytes)} · {fmtDate(f.uploaded_at)}</span>
              <a className="text-xs text-slate-600 underline" href={api.contactFiles.url(locationId, f.id)} download>Download</a>
              <button type="button" className="text-xs text-rose-700 underline" onClick={() => setRemoving(f)}>Remove</button>
            </li>
          ))}
        </ul>
      )}
      {removing && <RemoveDialog locationId={locationId} file={removing} onClose={() => setRemoving(null)} onRemoved={() => { setRemoving(null); void load() }} />}
    </section>
  )
}

function RemoveDialog({ locationId, file, onClose, onRemoved }: { locationId: string; file: ContactFileRow; onClose: () => void; onRemoved: () => void }) {
  const [reason, setReason] = useState('')
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)
  async function go() {
    if (busy || reason.trim().length < 3) return
    setBusy(true)
    setError(null)
    try {
      await api.contactFiles.remove(locationId, file.id, reason.trim())
      onRemoved()
    } catch {
      setError('The file could not be removed.')
      setBusy(false)
    }
  }
  return (
    <Modal title="Remove this file?" onClose={onClose}>
      <p className="mt-1 text-sm text-slate-600">It will no longer appear on the client’s record. The removal and its reason are kept in the audit log.</p>
      <div className="mt-4">
        <Label htmlFor="file-remove-reason">Reason</Label>
        <Input id="file-remove-reason" value={reason} maxLength={300} placeholder="e.g. Uploaded to the wrong client" onChange={(e) => setReason(e.target.value)} />
      </div>
      {error && <p role="alert" className="mt-3 text-sm font-medium text-rose-600">{error}</p>}
      <div className="mt-5 flex justify-end gap-2">
        <Button type="button" variant="outline" onClick={onClose}>Cancel</Button>
        <Button type="button" variant="danger" disabled={busy || reason.trim().length < 3} onClick={() => void go()}>{busy ? 'Removing…' : 'Remove file'}</Button>
      </div>
    </Modal>
  )
}
