import { AlertTriangle, ArrowUp, Loader2, Plus, Sparkles, X } from 'lucide-react'
import { Fragment, useEffect, useRef, useState } from 'react'
import { Button } from '../../components/ui/button'
import { type AiDraft, type AiDraftResult, ApiError, api } from '../../lib/api'
import { FUNCTIONING_ROWS, INTAKE_TEXTS, MH_HISTORY_ROWS, PERSONAL_HISTORY_ROWS } from '../../lib/intake-form'
import { type NoteForm } from './note-utils'
import { type DraftSection, applySection, draftSections, sectionText } from './ai-draft'
import { DictateButton } from './DictateButton'

const UI = {
  en: {
    title: 'Draft with AI', close: 'Close', what: 'What happened in the session?', next: 'Ask for a change…', hello: 'Tell me what happened in the session, typing or dictating. I draft; you decide what goes into the note.',
    attach: 'Attach a text file (.txt, .vtt)', remove: 'Remove', send: 'Send', drafting: 'Drafting… this can take a minute', again: 'Draft again', use: 'Use', append: 'Add below', used: 'Added', draft: 'Draft', there: 'The draft is on the right.', older: 'An earlier draft.',
    missing: 'Not in your text', risk: 'Said about risk — you assess it; the AI leaves it blank', warnings: 'Check these', erased: 'You review everything. The text is erased when you sign the note.', empty: 'Nothing to draft from this text.',
  },
  es: {
    title: 'Borrador con IA', close: 'Cerrar', what: '¿Qué pasó en la entrevista?', next: 'Pida un cambio…', hello: 'Cuénteme qué pasó en la entrevista, escribiendo o dictando. Yo redacto; usted decide qué entra a la nota.',
    attach: 'Adjuntar un archivo de texto (.txt, .vtt)', remove: 'Quitar', send: 'Enviar', drafting: 'Redactando… puede tardar un minuto', again: 'Redactar de nuevo', use: 'Usar', append: 'Añadir debajo', used: 'Añadido', draft: 'Borrador', there: 'El borrador está a la derecha.', older: 'Un borrador anterior.',
    missing: 'No está en su texto', risk: 'Dicho sobre riesgo — lo evalúa usted; la IA lo deja en blanco', warnings: 'Revise esto', erased: 'Usted lo revisa todo. El texto se borra al firmar la nota.', empty: 'No hay nada que redactar con este texto.',
  },
}

interface Turn {
  /** Her bubble. */
  said: string
  /** Everything there is to write about, as of this turn. */
  material: string
  /** What she asked to be different, when this turn was a request. */
  change?: string
  result?: AiDraftResult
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
 * A conversation, like the assistants she already knows: her first message (and any file) is what there is to write about;
 * the ones after it say how she wants it. The draft answers below. She takes what she wants one section at a time: there is
 * no "accept all", and what she already wrote is never replaced.
 */
export function AiDraftPanel({ loc, noteId, canDictate, lang, form, patch, onClose }: { loc: string; noteId: string; canDictate: boolean; lang: 'en' | 'es'; form: NoteForm; patch: (p: Partial<NoteForm>) => void; onClose: () => void }) {
  const t = UI[lang]
  // The conversation, oldest first: what she said and, once it arrives, the draft that answered it.
  const [turns, setTurns] = useState<Turn[]>([])
  const [saved, setSaved] = useState('')
  const [text, setText] = useState('')
  const [file, setFile] = useState<{ name: string; text: string } | null>(null)
  const [busy, setBusy] = useState(false)
  const [listening, setListening] = useState(false)
  const [problem, setProblem] = useState<string | null>(null)
  const [used, setUsed] = useState<ReadonlySet<string>>(new Set())
  // What the drafts are written from, and the changes she has asked for so far.
  const source = turns[0]?.material ?? saved
  const material = turns.at(-1)?.material ?? saved
  const changes = turns.map((turn) => turn.change).filter((c): c is string => !!c)
  const end = useRef<HTMLDivElement>(null)
  const picker = useRef<HTMLInputElement>(null)

  // What this note was drafted from before (a reload, or yesterday).
  useEffect(() => {
    let active = true
    api.sessionNotes
      .aiSources(loc, noteId)
      .then((r) => active && setSaved((s) => s || (r.sources.at(-1)?.text ?? '')))
      .catch(() => undefined)
    return () => {
      active = false
    }
  }, [loc, noteId])

  useEffect(() => {
    end.current?.scrollIntoView({ block: 'nearest' })
  }, [turns, busy, problem])

  /** Asks for a draft and hangs it under the message that asked. False when none came. */
  async function ask(turn: Turn, asked: string[]) {
    const before = turns
    setTurns([...before, turn])
    setBusy(true)
    setProblem(null)
    try {
      const result = await api.sessionNotes.aiDraft(loc, noteId, turn.material, asked.join('\n').slice(-4000))
      setTurns([...before, { ...turn, result }])
      return true
    } catch (e) {
      const code = e instanceof ApiError ? e.message : ''
      setProblem(PROBLEMS[code] ?? 'Could not draft. Your text is still here.')
      setTurns(before)
      return false
    } finally {
      setBusy(false)
    }
  }

  const canSend = !busy && !listening && (text.trim() !== '' || file !== null)

  async function send() {
    if (!canSend) return
    const typed = text.trim()
    const first = material === ''
    // A file is always material; only what she types after the first message is a request.
    const next = [material, first ? typed : '', file?.text ?? ''].filter((p) => p.trim()).join('\n\n')
    const change = !first && typed ? typed : undefined
    if (!next) return
    const held = { text, file }
    setText('')
    setFile(null)
    const said = [typed, file ? `📎 ${file.name}` : ''].filter(Boolean).join('\n')
    if (!(await ask({ said, material: next, change }, change ? [...changes, change] : changes))) {
      // Give her words back to the box they came from.
      setText(held.text)
      setFile(held.file)
    }
  }

  const getUrl = (sampleRate: number) => api.sessionNotes.dictation(loc, noteId, sampleRate).then((r) => r.url)

  // The newest draft, shown beside the conversation on a wide screen.
  const latest = turns.map((turn, i) => ({ result: turn.result, i })).findLast((x) => x.result)

  function reply(result: AiDraftResult, turn: number) {
    const about: AiDraft = result.draft
    const sections = draftSections(result)
    return (
      <div className="space-y-3">
        {about.warnings.length > 0 ? <Note tone="amber" title={t.warnings} items={about.warnings} /> : null}
        {about.riskQuotes.length > 0 ? <Note tone="rose" title={t.risk} items={about.riskQuotes.map((q) => `«${q}»`)} /> : null}
        {sections.length === 0 ? <p className="text-sm text-slate-600">{t.empty}</p> : null}
        {sections.map((s) => {
          const id = `${s.group}.${s.key}`
          const taken = `${turn}:${id}`
          return (
            <section key={id} className="rounded-lg border border-slate-200 p-3">
              <div className="mb-1 flex items-center justify-between gap-3">
                <h3 className="text-sm font-semibold text-slate-900">{label(s)}</h3>
                <Button
                  type="button"
                  variant="outline"
                  disabled={used.has(taken)}
                  aria-label={`${sectionText(form, s).trim() ? t.append : t.use}: ${label(s)}`}
                  onClick={() => {
                    patch(applySection(form, s))
                    setUsed(new Set([...used, taken]))
                  }}
                >
                  {used.has(taken) ? t.used : sectionText(form, s).trim() ? t.append : t.use}
                </Button>
              </div>
              <p className="whitespace-pre-wrap text-sm text-slate-700">{s.text}</p>
            </section>
          )
        })}
        {about.missing.length > 0 ? <Note tone="slate" title={t.missing} items={about.missing} /> : null}
      </div>
    )
  }

  return (
    <div className="fixed inset-0 z-40 flex justify-end bg-slate-900/40" role="dialog" aria-modal="true" aria-labelledby="ai-title">
      <div className={`${latest ? 'lg:max-w-5xl' : ''} flex h-full w-full max-w-2xl flex-col bg-white shadow-xl`}>
        <header className="flex items-center gap-2 border-b border-slate-200 px-5 py-3">
          <Sparkles className="h-4 w-4 text-brand-600" />
          <h2 id="ai-title" className="text-base font-semibold text-slate-900">{t.title}</h2>
          <Button type="button" variant="outline" className="ml-auto" onClick={onClose}>
            <X className="h-4 w-4" /> {t.close}
          </Button>
        </header>

        <div className="flex min-h-0 flex-1">
        <div className={`flex min-w-0 flex-col ${latest ? 'w-full lg:w-[26rem] lg:shrink-0' : 'w-full'}`}>
        <div className="min-h-0 flex-1 space-y-4 overflow-y-auto p-5" aria-live="polite">
          {!saved && turns.length === 0 ? <p className="pt-10 text-center text-base text-slate-600">{t.hello}</p> : null}
          {saved ? <Said>{saved}</Said> : null}
          {saved && turns.length === 0 && !busy ? (
            <Button type="button" variant="outline" onClick={() => void ask({ said: '', material: source }, changes)}>
              <Sparkles className="h-4 w-4" /> {t.again}
            </Button>
          ) : null}
          {turns.map((turn, i) => (
            <Fragment key={i}>
              {turn.said ? <Said>{turn.said}</Said> : null}
              {turn.result ? (
                <>
                  <div className="lg:hidden">{reply(turn.result, i)}</div>
                  <p className="hidden items-center gap-2 text-sm text-slate-600 lg:flex">
                    <Sparkles className="h-4 w-4 text-brand-600" /> {i === latest?.i ? t.there : t.older}
                  </p>
                </>
              ) : null}
            </Fragment>
          ))}
          {busy ? (
            <p className="flex items-center gap-2 text-sm text-slate-600">
              <Loader2 className="h-4 w-4 animate-spin" /> {t.drafting}
            </p>
          ) : null}
          {problem ? <p role="alert" className="rounded-lg bg-rose-50 px-3 py-2 text-sm text-rose-800">{problem}</p> : null}
          <div ref={end} />
        </div>

        <div className="px-5 pb-4">
          <div className="rounded-3xl border border-slate-300 p-2 shadow-sm focus-within:border-brand-600">
            {file ? (
              <p className="mb-2 inline-flex items-center gap-2 rounded-lg bg-slate-100 px-2 py-1 text-xs text-slate-700">
                {file.name}
                <button type="button" aria-label={`${t.remove}: ${file.name}`} onClick={() => setFile(null)}>
                  <X className="h-3 w-3" />
                </button>
              </p>
            ) : null}
            <div className="flex flex-wrap items-end gap-2">
              <input
                ref={picker}
                type="file"
                accept=".txt,.vtt,text/plain,text/vtt"
                className="hidden"
                onChange={(e) => {
                  const chosen = e.target.files?.[0]
                  e.target.value = ''
                  if (chosen) void chosen.text().then((content) => setFile({ name: chosen.name, text: content }))
                }}
              />
              <button type="button" className={ICON} aria-label={t.attach} title={t.attach} onClick={() => picker.current?.click()}>
                <Plus className="h-5 w-5" />
              </button>
              <textarea
                id="ai-source"
                aria-label={material ? t.next : t.what}
                placeholder={material ? t.next : t.what}
                rows={1}
                maxLength={material ? 2000 : 200000}
                className="max-h-60 min-w-0 flex-1 resize-none py-2 bg-transparent text-sm text-slate-900 outline-none placeholder:text-slate-500 [field-sizing:content]"
                value={text}
                onChange={(e) => setText(e.target.value)}
                onKeyDown={(e) => {
                  // Enter sends, Shift+Enter makes a new line.
                  if (e.key === 'Enter' && !e.shiftKey && !e.nativeEvent.isComposing) {
                    e.preventDefault()
                    void send()
                  }
                }}
              />
              {canDictate ? <DictateButton lang={lang} getUrl={getUrl} onText={(heard) => setText((s) => (s.trim() ? `${s.trimEnd()} ${heard}` : heard))} onListening={setListening} /> : null}
              <button type="button" className={`${ICON} bg-brand-600 text-white hover:bg-brand-700 disabled:bg-slate-200 disabled:text-slate-500`} aria-label={t.send} title={t.send} disabled={!canSend} onClick={() => void send()}>
                <ArrowUp className="h-5 w-5" />
              </button>
            </div>
          </div>
          <p className="mt-2 text-center text-xs text-slate-500">{t.erased}</p>
        </div>
        </div>
        {latest?.result ? (
          <aside className="hidden min-w-0 flex-1 overflow-y-auto border-l border-slate-200 bg-slate-50 p-5 lg:block" aria-label={t.draft}>
            <h3 className="mb-3 text-sm font-semibold text-slate-900">{t.draft}</h3>
            <div className="rounded-xl bg-white p-4 shadow-sm">{reply(latest.result, latest.i)}</div>
          </aside>
        ) : null}
        </div>
      </div>
    </div>
  )
}

const ICON = 'inline-flex h-9 w-9 items-center justify-center rounded-full text-slate-600 hover:bg-slate-100'

function Said({ children }: { children: string }) {
  return <p className="ml-auto max-h-48 w-fit max-w-[85%] overflow-y-auto whitespace-pre-wrap rounded-2xl bg-slate-100 px-4 py-2 text-sm text-slate-900">{children}</p>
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
