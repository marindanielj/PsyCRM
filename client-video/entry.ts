import { ConsoleLogger, DefaultDeviceController, DefaultMeetingSession, LogLevel, MeetingSessionConfiguration, MeetingSessionStatusCode } from 'amazon-chime-sdk-js'

/**
 * The browser half of a video session, bundled to one script (dist/video/chime-client.js) and used by
 * the client page (/v/<token>) and the therapist's room. It only turns the credentials the server
 * handed out into a call; it never talks to our API and nothing is recorded.
 */
/** A microphone or speaker the person can choose. `label` is the browser's name for it (may be empty without permission). */
export interface DeviceChoice {
  id: string
  label: string
}

/** What can be chosen, and what is in use. `canChooseSpeaker` is false where the browser cannot route sound (Safari, iPhone). */
export interface DeviceState {
  mics: DeviceChoice[]
  speakers: DeviceChoice[]
  mic: string | null
  speaker: string | null
  canChooseSpeaker: boolean
}

export interface JoinOptions {
  meeting: unknown
  attendee: unknown
  audioEl: HTMLAudioElement
  remoteVideoEl: HTMLVideoElement
  localVideoEl: HTMLVideoElement
  /**
   * The call ended. `reason` is the SDK's own status name: Left, MeetingEnded and OK are a normal end; anything else
   * (SignalingBadRequest, TURNCredentialsForbidden, AudioCallAtCapacity...) is a failure the page should explain.
   */
  onEnd: (reason: string) => void
  /** The call is up: media is flowing. Until then the page shows "connecting". */
  onConnected?: () => void
  /** Whether anyone besides us is in the room (true/false as people come and go). */
  onPeer?: (present: boolean) => void
  /**
   * How the connection is doing, after the call came up. `poor`: the SDK sees trouble (slow or lossy network).
   * `reconnecting`: it lost the signalling heartbeat and is reconnecting by itself (usually 1-2 seconds).
   * `good`: back to normal. Without this the person sees frozen video and no explanation.
   */
  onConnection?: (state: 'good' | 'poor' | 'reconnecting') => void
  /**
   * The browser refused to play the other person's sound (Safari, above all on iPhone, only lets sound start inside a tap).
   * The page should offer a button that calls `resumeAudio()` on the handle: that tap is what unblocks it.
   */
  onAudioBlocked?: () => void
  /**
   * How loud each side is AS CHIME'S SERVERS RECEIVE IT (0 to 1): `me` is our own microphone as the call hears it,
   * `peer` the other person. If `me` stays flat while we speak, our voice is not reaching the call at all.
   */
  onVolume?: (who: 'me' | 'peer', level: number) => void
  /** The microphones and speakers on offer, at start and whenever one is plugged in or out. */
  onDevices?: (state: DeviceState) => void
  /** The person's earlier choices on this browser, if any; used when still plugged in. */
  preferredMic?: string | null
  preferredSpeaker?: string | null
  /** The connection has been poor for a while: sending video is likely what is starving the audio. The page may offer to turn the camera off. */
  onSuggestStopVideo?: () => void
  /** No camera or microphone could be used (permission denied, none present). */
  onDeviceProblem?: (what: 'camera' | 'microphone') => void
}

export interface CallHandle {
  /** Call from a tap: starts the other person's sound where the browser had blocked it. True when it plays. */
  resumeAudio(): Promise<boolean>
  /** Switch microphone, mid-call. */
  setMic(deviceId: string): Promise<void>
  /** Send the call's sound to another speaker or headset (only where `canChooseSpeaker`). */
  setSpeaker(deviceId: string): Promise<void>
  leave(): void
  setMuted(muted: boolean): void
  setCamera(on: boolean): Promise<void>
}

async function startCall(o: JoinOptions): Promise<CallHandle> {
  const logger = new ConsoleLogger('call', LogLevel.WARN)
  const devices = new DefaultDeviceController(logger)
  const config = new MeetingSessionConfiguration(o.meeting as never, o.attendee as never)
  const session = new DefaultMeetingSession(config, logger, devices)
  const av = session.audioVideo
  const selfId = config.credentials?.attendeeId ?? null

  // A call that never comes up must say so: on a network that blocks the media connection the SDK just keeps retrying.
  const CONNECT_TIMEOUT_MS = 25_000
  let connected = false
  let ended = false
  let cameraOn = false
  const releaseDevices = () => {
    try {
      av.stopLocalVideoTile()
      av.stopVideoPreviewForVideoInput(o.localVideoEl)
    } catch {
      /* already stopped */
    }
    void av.stopVideoInput().catch(() => undefined) // turns the camera light off
    void av.stopAudioInput().catch(() => undefined)
  }
  // The first reason wins: stopping the call after a timeout makes the SDK report a second, less useful one.
  const finish = (reason: string) => {
    if (ended) return
    ended = true
    clearTimeout(timer)
    releaseDevices()
    o.onEnd(reason)
  }
  const timer = setTimeout(() => {
    if (connected) return
    console.error('call did not connect in', CONNECT_TIMEOUT_MS, 'ms')
    finish('ConnectTimeout')
    av.stop()
  }, CONNECT_TIMEOUT_MS)

  // Listen FIRST. The SDK announces a video tile once, when it is created; a listener added afterwards never hears it,
  // which left the therapist's own panel black.
  const others = new Set<string>()
  av.addObserver({
    audioVideoDidStartConnecting(reconnecting) {
      if (reconnecting && connected) o.onConnection?.('reconnecting')
    },
    audioVideoDidStart() {
      const wasReconnecting = connected
      connected = true
      clearTimeout(timer)
      if (cameraOn) av.startLocalVideoTile() // now there is a call to send the picture into
      o.onConnected?.()
      if (wasReconnecting) o.onConnection?.('good')
    },
    connectionDidBecomePoor() {
      o.onConnection?.('poor')
    },
    connectionDidBecomeGood() {
      o.onConnection?.('good')
    },
    connectionDidSuggestStopVideo() {
      if (cameraOn) o.onSuggestStopVideo?.()
    },
    videoTileDidUpdate(tile) {
      // Only the OTHER person's picture goes in the big panel; our own preview comes straight from the camera below.
      if (!tile.tileId || tile.isContent || tile.localTile) return
      av.bindVideoElement(tile.tileId, o.remoteVideoEl)
    },
    audioVideoDidStop(status) {
      const code = status.statusCode()
      const name = MeetingSessionStatusCode[code] ?? String(code)
      if (!ended && !['OK', 'Left', 'MeetingEnded'].includes(name)) console.error('call ended abnormally', name)
      finish(name)
    },
  })
  // Who else is in the room, so the page can say "waiting for the other person" instead of showing a black panel.
  const peerVolume = (_id: string, volume: number | null) => o.onVolume?.('peer', volume ?? 0)
  av.realtimeSubscribeToAttendeeIdPresence((attendeeId, present) => {
    if (attendeeId === selfId) return
    if (present && !others.has(attendeeId)) av.realtimeSubscribeToVolumeIndicator(attendeeId, peerVolume)
    if (!present && others.has(attendeeId)) av.realtimeUnsubscribeFromVolumeIndicator(attendeeId, peerVolume)
    if (present) others.add(attendeeId)
    else others.delete(attendeeId)
    o.onPeer?.(others.size > 0)
  })
  // Our own level, as measured by Chime on what it receives from us.
  if (selfId) av.realtimeSubscribeToVolumeIndicator(selfId, (_id, volume) => o.onVolume?.('me', volume ?? 0))

  // Choosing where sound comes out needs setSinkId: Chrome and Edge have it, Safari (and every browser on iPhone) does not.
  const canChooseSpeaker = typeof HTMLMediaElement !== 'undefined' && 'setSinkId' in HTMLMediaElement.prototype
  let micId: string | null = null
  let speakerId: string | null = null
  const reportDevices = async () => {
    try {
      const [mics, outs] = await Promise.all([av.listAudioInputDevices(), canChooseSpeaker ? av.listAudioOutputDevices() : Promise.resolve([] as MediaDeviceInfo[])])
      const pick = (list: MediaDeviceInfo[]) => list.map((d) => ({ id: d.deviceId, label: d.label }))
      o.onDevices?.({ mics: pick(mics), speakers: pick(outs), mic: micId, speaker: speakerId, canChooseSpeaker })
    } catch (err) {
      console.warn('could not list devices', err)
    }
  }
  // A headset plugged in or out mid-session shows up in the lists at once.
  av.addDeviceChangeObserver({ audioInputsChanged: () => void reportDevices(), audioOutputsChanged: () => void reportDevices() })

  try {
    const mics = await av.listAudioInputDevices()
    // Chrome and Edge list a 'default' entry (the system's chosen microphone); elsewhere the first one is the system's.
    const mic = (o.preferredMic ? mics.find((d) => d.deviceId === o.preferredMic) : undefined) ?? mics.find((d) => d.deviceId === 'default') ?? mics[0]
    if (!mic) throw new Error('no microphone')
    await av.startAudioInput(mic.deviceId)
    micId = mic.deviceId
  } catch (err) {
    console.warn('microphone unavailable', err)
    o.onDeviceProblem?.('microphone')
  }
  const startCamera = async () => {
    const cams = await av.listVideoInputDevices()
    if (!cams[0]) throw new Error('no camera')
    await av.startVideoInput(cams[0].deviceId)
    av.startVideoPreviewForVideoInput(o.localVideoEl) // our own picture, straight from the camera
    cameraOn = true
    if (connected) av.startLocalVideoTile()
  }
  try {
    await startCamera()
  } catch (err) {
    console.warn('camera unavailable', err)
    o.onDeviceProblem?.('camera')
  }

  // The SDK only sets the stream and `autoplay`: it never calls play() and its promise was ignored, so a browser that blocked the
  // sound did it in silence. Play explicitly WHEN THE OTHER PERSON'S AUDIO ARRIVES (the SDK attaches it after the call connects),
  // and tell the page when the browser refuses. Never wait on play() before starting the call: on an element with nothing
  // attached yet its promise can stay pending forever. Only NotAllowedError is a block; an AbortError just means a newer stream
  // replaced the old one.
  const playAudio = async (): Promise<boolean> => {
    try {
      await o.audioEl.play()
      return true
    } catch (err) {
      if ((err as { name?: string } | null)?.name !== 'NotAllowedError') return true
      console.warn('audio playback blocked', err)
      return false
    }
  }
  o.audioEl.addEventListener('loadedmetadata', () => {
    void playAudio().then((ok) => {
      if (!ok) o.onAudioBlocked?.()
    })
  })
  try {
    await av.bindAudioElement(o.audioEl)
  } catch (err) {
    console.warn('could not attach the call audio', err)
  }
  if (canChooseSpeaker && o.preferredSpeaker) {
    try {
      const outs = await av.listAudioOutputDevices()
      if (outs.some((d) => d.deviceId === o.preferredSpeaker)) {
        await av.chooseAudioOutput(o.preferredSpeaker)
        speakerId = o.preferredSpeaker
      }
    } catch (err) {
      console.warn('could not use the chosen speaker', err)
    }
  }
  av.start()
  void reportDevices()

  return {
    resumeAudio: playAudio,
    async setMic(deviceId) {
      await av.startAudioInput(deviceId)
      micId = deviceId
      void reportDevices()
    },
    async setSpeaker(deviceId) {
      if (!canChooseSpeaker) return
      await av.chooseAudioOutput(deviceId)
      speakerId = deviceId
      void reportDevices()
    },
    leave() {
      releaseDevices()
      av.stop()
    },
    setMuted(muted) {
      if (muted) av.realtimeMuteLocalAudio()
      else av.realtimeUnmuteLocalAudio()
    },
    async setCamera(on) {
      if (on) {
        await startCamera()
      } else {
        cameraOn = false
        av.stopLocalVideoTile()
        av.stopVideoPreviewForVideoInput(o.localVideoEl)
        await av.stopVideoInput()
      }
    },
  }
}

/** Logs why starting a call failed to the browser console (where a person helping can read it), then lets the page explain. */
async function join(o: JoinOptions): Promise<CallHandle> {
  try {
    return await startCall(o)
  } catch (err) {
    console.error('join failed', err)
    throw err
  }
}

;(globalThis as unknown as { PsyVideo: { join: typeof join } }).PsyVideo = { join }
