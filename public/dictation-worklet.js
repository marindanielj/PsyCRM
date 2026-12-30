// Turns the microphone into 16-bit PCM, about a tenth of a second at a time.
class PcmCapture extends AudioWorkletProcessor {
  constructor() {
    super()
    this.buf = new Int16Array(Math.round(sampleRate / 10))
    this.n = 0
  }

  process(inputs) {
    const ch = inputs[0] && inputs[0][0]
    if (ch) {
      for (let i = 0; i < ch.length; i++) {
        const v = Math.max(-1, Math.min(1, ch[i]))
        this.buf[this.n++] = v < 0 ? v * 0x8000 : v * 0x7fff
        if (this.n === this.buf.length) {
          this.port.postMessage(this.buf.slice().buffer)
          this.n = 0
        }
      }
    }
    return true
  }
}
registerProcessor('pcm-capture', PcmCapture)
