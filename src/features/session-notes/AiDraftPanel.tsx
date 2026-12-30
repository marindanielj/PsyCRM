import { AlertTriangle, Loader2, Sparkles, X } from 'lucide-react'
import { useEffect, useState } from 'react'
import { Button } from '../../components/ui/button'
import { Textarea } from '../../components/ui/textarea'
import { type AiDraft, type AiDraftResult, ApiError, api } from '../../lib/api'
import { FUNCTIONING_ROWS, INTAKE_TEXTS, MH_HISTORY_ROWS, PERSONAL_HISTORY_ROWS } from '../../lib/intake-form'
import { type NoteForm } from './note-utils'
import { type DraftSection, applySection, draftSections, sectionText } from './ai-draft'
import { DictateButton } from './DictateButton'

const UI = {
  en: {
    title: 'Draft with AI', close: 'Close', what: 'What happened in the session?', hint: 'Write it in your own words, or paste text. You review everything: nothing goes into the note until you take it.',
    file: 'Or add a text file (.txt, .vtt)', how: 'How do you want it? (optional)', howHint: 'For example: shorter, or put the homework first.', draft: 'Draft', again: 'Draft again', drafting: 'Drafting… this can take a minute', source: 'What it was drafted from', use: 'Use', append: 'Add below', used: 'Added',
    missing: 'Not in your text', risk: 'Said about risk — you assess it; the AI leaves it blank', warnings: 'Check these', erased: 'The text is erased when you sign the note.', empty: 'Nothing to draft from this text.',
  },
  es: {
    title: 'Borrador con IA', close: 'Cerrar', what: '¿Qué pasó en la entrevista?', hint: 'Escríbalo con sus palabras o pegue el texto. Usted lo revisa todo: nada entra a la nota hasta que lo tome.',
    file: 'O añada un archivo de texto (.txt, .vtt)', how: '¿Cómo la quiere? (opcional)', howHint: 'Por ejemplo: más breve, o la tarea primero.', draft: 'Redactar', again: 'Redactar de nuevo', drafting: 'Redactando… puede tardar un minuto', source: 'De dónde salió', use: 'Usar', append: 'Añadir debajo', used: 'Añadido',
    missing: 'No está en su texto', risk: 'Dicho sobre riesgo — lo evalúa usted; la IA lo deja en blanco', warnings: 'Revise esto', erased: 'El texto se borra al firmar la nota.', empty: 'No hay nada que redactar con este texto.',
  },
}

const DAP_LABELS: Record<string, string> = { dataSubjective: 'Subjective', dataObjective: 'Objective', assessment: 'Assessment', plan: 'Plan' }
const ROW_LABELS: Record<string, readonly (readonly [string, string])[]> = { functioning: FUNCTIONING_ROWS, mh_history: MH_HISTORY_ROWS, personal_history: PERSONAL_HISTORY_ROWS }

function label(s: DraftSection): string {
  if (s.group === 'dap') return DAP_LABELS[s.key] ?? s.key
  if (s.group === 'texts') return INTAKE_TEXTS[s.key as keyof typeof INTAKE_TEXTS]?.[0] ?? s.key
  return ROW_LABELS[s.group]?.find(([k]) => k === s.key)?.[1] ?? s.key
}

const PROBLEMS: Record<string, string> = {
  ai_retention_not_none: 'The AI is off: the account could not confirm that nothing is kept. Your text was not sent.',
  ai_unavailable: 'The AI could not be reached. Try again in a moment.',
  ai_refused: 'The model declined to draft this.',
  ai_incomplete: 'The draft was cut off. Try a shorter text.',
  ai_invalid_output: 'The draft came back unreadable. Try again.',
  note_not_draft: 'This note is already signed.',
}

/**
 * Source on the left, proposed text on the right. She takes what she wants, one section at a time: there is no "accept all",
 * and what she already wrote is never replaced.
 */
export function AiDraftPanel({ loc, noteId, canDictate, lang, form, patch, onClose }: { loc: string; noteId: string; canDictate: boolean; lang: 'en' | 'es'; form: NoteForm; patch: (p: Partial<NoteForm>) => void; onClose: () => void }) {
  const t = UI[lang]
  const [source, setSource] = useState('')
  const [instructions, setInstructions] = useState('')
  const [result, setResult] = useState<AiDraftResult | null>(null)
  const [busy, setBusy] = useState(false)
  const [problem, setProblem] = useState<string | null>(null)
  const [used, setUsed] = useState<ReadonlySet<string>>(new Set())

  // What this note was drafted from before (a reload, or yesterday).
  useEffect(() => {
    let active = true
    api.sessionNotes
      .aiSources(loc, noteId)
      .then((r) => active && setSource((s) => s || (r.sources.at(-1)?.text ?? '')))
      .catch(() => undefined)
    return () => {
      active = false
    }
  }, [loc, noteId])

  async function draft() {
    setBusy(true)
    setProblem(null)
    try {
      setResult(await api.sessionNotes.aiDraft(loc, noteId, source, instructions))
      setUsed(new Set())
    } catch (e) {
      const code = e instanceof ApiError ? e.message : ''
      setProblem(PROBLEMS[code] ?? 'Could not draft. Your text is still here.')
    } finally {
      setBusy(false)
    }
  }

  const addFile = async (file: File | undefined) => {
    if (!file) return
    const text = await file.text()
    setSource((s) => (s.trim() ? `${s}\n\n${text}` : text))
  }

  const getUrl = (sampleRate: number) => api.sessionNotes.dictation(loc, noteId, sampleRate).then((r) => r.url)
  const add = (set: (f: (s: string) => string) => void) => (text: string) => set((s) => (s.trim() ? `${s.trimEnd()} ${text}` : text))

  const about: AiDraft | null = result?.draft ?? null
  const sections = result ? draftSections(result) : []

  return (
    <div className="fixed inset-0 z-40 flex justify-end bg-slate-900/40" role="dialog" aria-modal="true" aria-labelledby="ai-title">
      <div className="flex h-full w-full max-w-5xl flex-col bg-white shadow-xl">
        <header className="flex items-center gap-2 border-b border-slate-200 px-5 py-3">
          <Sparkles className="h-4 w-4 text-brand-600" />
          <h2 id="ai-title" className="text-base font-semibold text-slate-900">{t.title}</h2>
          <Button type="button" variant="outline" className="ml-auto" onClick={onClose}>
            <X className="h-4 w-4" /> {t.close}
          </Button>
        </header>

        <div className="grid min-h-0 flex-1 gap-5 overflow-y-auto p-5 lg:grid-cols-2">
          <div>
            <label htmlFor="ai-source" className="text-sm font-semibold text-slate-900">{result ? t.source : t.what}</label>
            <p className="mb-2 mt-1 text-xs text-slate-600">{t.hint} {t.erased}</p>
            <Textarea id="ai-source" rows={10} maxLength={200000} value={source} onChange={(e) => setSource(e.target.value)} />
            {canDictate ? <DictateButton lang={lang} getUrl={getUrl} onText={add(setSource)} /> : null}
            <label className="mt-2 block text-xs text-slate-600">
              {t.file}
              <input type="file" accept=".txt,.vtt,text/plain,text/vtt" className="mt-1 block text-xs" onChange={(e) => void addFile(e.target.files?.[0])} />
            </label>
            <label htmlFor="ai-how" className="mt-4 block text-sm font-semibold text-slate-900">{t.how}</label>
            <p className="mb-2 mt-1 text-xs text-slate-600">{t.howHint}</p>
            <Textarea id="ai-how" rows={2} maxLength={4000} value={instructions} onChange={(e) => setInstructions(e.target.value)} />
            {canDictate ? <DictateButton lang={lang} getUrl={getUrl} onText={add(setInstructions)} /> : null}
            <Button type="button" className="mt-3" disabled={busy || !source.trim()} onClick={() => void draft()}>
              {busy ? <Loader2 className="h-4 w-4 animate-spin" /> : <Sparkles className="h-4 w-4" />}
              {busy ? t.drafting : result ? t.again : t.draft}
            </Button>
            {problem ? <p role="alert" className="mt-3 rounded-lg bg-rose-50 px-3 py-2 text-sm text-rose-800">{problem}</p> : null}
          </div>

          <div aria-live="polite">
            {about ? (
              <div className="space-y-4">
                {about.warnings.length > 0 ? <Note tone="amber" title={t.warnings} items={about.warnings} /> : null}
                {about.riskQuotes.length > 0 ? <Note tone="rose" title={t.risk} items={about.riskQuotes.map((q) => `«${q}»`)} /> : null}
                {sections.length === 0 ? <p className="text-sm text-slate-600">{t.empty}</p> : null}
                {sections.map((s) => {
                  const id = `${s.group}.${s.key}`
                  return (
                    <section key={id} className="rounded-lg border border-slate-200 p-3">
                      <div className="mb-1 flex items-center justify-between gap-3">
                        <h3 className="text-sm font-semibold text-slate-900">{label(s)}</h3>
                        <Button
                          type="button"
                          variant="outline"
                          disabled={used.has(id)}
                          aria-label={`${sectionText(form, s).trim() ? t.append : t.use}: ${label(s)}`}
                          onClick={() => {
                            patch(applySection(form, s))
                            setUsed(new Set([...used, id]))
                          }}
                        >
                          {used.has(id) ? t.used : sectionText(form, s).trim() ? t.append : t.use}
                        </Button>
                      </div>
                      <p className="whitespace-pre-wrap text-sm text-slate-700">{s.text}</p>
                    </section>
                  )
                })}
                {about.missing.length > 0 ? <Note tone="slate" title={t.missing} items={about.missing} /> : null}
              </div>
            ) : null}
          </div>
        </div>
      </div>
    </div>
  )
}

const TONES = { amber: 'bg-amber-50 text-amber-900', rose: 'bg-rose-50 text-rose-900', slate: 'bg-slate-100 text-slate-700' }

function Note({ tone, title, items }: { tone: keyof typeof TONES; title: string; items: string[] }) {
  return (
    <div className={`rounded-lg px-3 py-2 text-sm ${TONES[tone]}`}>
      <p className="flex items-center gap-1.5 font-medium">
        {tone === 'slate' ? null : <AlertTriangle className="h-3.5 w-3.5" />} {title}
      </p>
      <ul className="mt-1 list-disc pl-5">
        {items.map((item, i) => (
          <li key={i}>{item}</li>
        ))}
      </ul>
    </div>
  )
}
