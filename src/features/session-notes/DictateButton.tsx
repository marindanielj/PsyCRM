import { Mic, Square } from 'lucide-react'
import { useEffect, useRef, useState } from 'react'
import { ApiError } from '../../lib/api'
import { audioFrame, readFrame } from './transcribe'

const MAX_MINUTES = 10

const UI = {
  en: { start: 'Dictate', stop: 'Stop', starting: 'Starting…', note: 'Dictate your own voice, after the session — not to record a session', mic: 'Could not use your microphone. Check the browser permission.', off: 'Dictation is off: the account has not opted out of AWS using the audio.', failed: 'Dictation stopped. What was already written is kept.' },
  es: { start: 'Dictar', stop: 'Parar', starting: 'Iniciando…', note: 'Dicte con su voz, después de la sesión — no es para grabar la sesión', mic: 'No se pudo usar el micrófono. Revise el permiso del navegador.', off: 'El dictado está apagado: la cuenta no ha excluido el uso del audio por AWS.', failed: 'El dictado se detuvo. Lo ya escrito se conserva.' },
}

/** Speak instead of typing: the text lands in the box as each phrase settles. Nothing is recorded or kept as audio. */
export function DictateButton({ lang, getUrl, onText, onListening }: { lang: 'en' | 'es'; getUrl: (sampleRate: number) => Promise<string>; onText: (text: string) => void; onListening: (on: boolean) => void }) {
  const t = UI[lang]
  const [state, setState] = useState<'idle' | 'starting' | 'on'>('idle')
  const [partial, setPartial] = useState('')
  const [problem, setProblem] = useState<string | null>(null)
  const stopRef = useRef<(() => void) | null>(null)
  const alive = useRef(true)

  // So the message is not sent with half of it still being heard.
  useEffect(() => {
    onListening(state !== 'idle')
  }, [state, onListening])

  // Closing the panel turns the microphone off.
  useEffect(() => {
    alive.current = true
    return () => {
      alive.current = false
      stopRef.current?.()
    }
  }, [])

  async function start() {
    setProblem(null)
    setState('starting')
    let stream: MediaStream | null = null
    let audio: AudioContext | null = null
    let socket: WebSocket | null = null
    let timer: number | undefined
    const release = () => {
      window.clearTimeout(timer)
      stream?.getTracks().forEach((track) => track.stop())
      void audio?.close().catch(() => undefined)
      audio = null
      stopRef.current = null
    }
    const fail = (message: string) => {
      release()
      socket?.close()
      setState('idle')
      setPartial('')
      setProblem(message)
    }

    try {
      stream = await navigator.mediaDevices.getUserMedia({ audio: true })
    } catch {
      return fail(t.mic)
    }
    try {
      audio = new AudioContext()
      await audio.audioWorklet.addModule('/dictation-worklet.js')
      socket = new WebSocket(await getUrl(Math.round(audio.sampleRate)))
      socket.binaryType = 'arraybuffer'
      const ws = socket
      await new Promise<void>((resolve, reject) => {
        ws.onopen = () => resolve()
        ws.onerror = () => reject(new Error('socket'))
      })
      if (!alive.current) return fail('')

      let stopping = false
      ws.onmessage = (e) => {
        try {
          const heard = readFrame(e.data as ArrayBuffer)
          for (const phrase of heard.final) onText(phrase)
          setPartial(heard.partial)
        } catch {
          fail(t.failed)
        }
      }
      ws.onclose = () => {
        release()
        setState('idle')
        setPartial('')
        if (!stopping) setProblem(t.failed)
      }

      const node = new AudioWorkletNode(audio, 'pcm-capture')
      node.port.onmessage = (e: MessageEvent<ArrayBuffer>) => {
        if (ws.readyState === WebSocket.OPEN) ws.send(audioFrame(new Uint8Array(e.data)) as Uint8Array<ArrayBuffer>)
      }
      audio.createMediaStreamSource(stream).connect(node)
      node.connect(audio.destination) // it outputs silence; some browsers only run a node that leads somewhere
      void audio.resume()

      // Stop: the microphone goes off at once; the socket stays for the last phrase and then closes.
      stopRef.current = () => {
        stopping = true
        release()
        setState('idle')
        if (ws.readyState === WebSocket.OPEN) ws.send(audioFrame(new Uint8Array()) as Uint8Array<ArrayBuffer>)
        window.setTimeout(() => ws.close(), 3000)
      }
      timer = window.setTimeout(() => stopRef.current?.(), MAX_MINUTES * 60_000)
      setState('on')
    } catch (err) {
      fail(err instanceof ApiError && err.message === 'dictation_not_opted_out' ? t.off : t.failed)
    }
  }

  const action = state === 'on' ? t.stop : state === 'starting' ? t.starting : t.start
  return (
    <>
      {state === 'on' ? <p className="order-first basis-full text-xs text-slate-500">{t.note}</p> : null}
      {partial ? <p className="order-first basis-full text-sm italic text-slate-500">{partial}</p> : null}
      {problem ? <p role="alert" className="order-first basis-full text-sm text-rose-700">{problem}</p> : null}
      <button
        type="button"
        aria-label={action}
        title={state === 'idle' ? t.note : action}
        disabled={state === 'starting'}
        onClick={() => (state === 'on' ? stopRef.current?.() : void start())}
        className={`inline-flex h-9 w-9 items-center justify-center rounded-full ${state === 'on' ? 'bg-rose-100 text-rose-700' : 'text-slate-600 hover:bg-slate-100'}`}
      >
        {state === 'on' ? <Square className="h-4 w-4" /> : <Mic className="h-5 w-5" />}
      </button>
    </>
  )
}
