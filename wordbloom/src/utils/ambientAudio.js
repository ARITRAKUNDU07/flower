// Optional soft generative Web Audio ambience (off by default).

class AmbientAudio {
  constructor() {
    this.ctx = null
    this.master = null
    this.enabled = false
  }

  toggle() {
    this.enabled = !this.enabled
    if (this.enabled) this._start()
    else this._stop()
    return this.enabled
  }

  _start() {
    const AudioCtx = window.AudioContext || window.webkitAudioContext
    if (!AudioCtx) return
    if (!this.ctx) {
      this.ctx = new AudioCtx()
      this.master = this.ctx.createGain()
      this.master.gain.value = 0.0001
      this.master.connect(this.ctx.destination)
      for (const freq of [130.81, 196.0, 293.66, 329.63]) {
        const osc = this.ctx.createOscillator()
        const g = this.ctx.createGain()
        osc.type = 'sine'
        osc.frequency.value = freq
        g.gain.value = 0.028
        osc.connect(g)
        g.connect(this.master)
        osc.start()
      }
    }
    if (this.ctx.state === 'suspended') this.ctx.resume()
    this.master.gain.cancelScheduledValues(this.ctx.currentTime)
    this.master.gain.setTargetAtTime(0.42, this.ctx.currentTime, 0.8)
  }

  _stop() {
    if (!this.ctx || !this.master) return
    this.master.gain.cancelScheduledValues(this.ctx.currentTime)
    this.master.gain.setTargetAtTime(0.0001, this.ctx.currentTime, 0.35)
  }

  chime(norm = 0.5) {
    if (!this.enabled || !this.ctx || !this.master) return
    const notes = [523.25, 587.33, 659.25, 783.99, 880.0, 1046.5]
    const freq = notes[Math.floor(Math.max(0, Math.min(0.999, norm)) * notes.length)]
    const now = this.ctx.currentTime
    const osc = this.ctx.createOscillator()
    const g = this.ctx.createGain()
    osc.type = 'triangle'
    osc.frequency.setValueAtTime(freq, now)
    g.gain.setValueAtTime(0.0001, now)
    g.gain.exponentialRampToValueAtTime(0.075, now + 0.04)
    g.gain.exponentialRampToValueAtTime(0.0001, now + 1.05)
    osc.connect(g)
    g.connect(this.master)
    osc.start(now)
    osc.stop(now + 1.1)
  }
}

export const ambientAudio = new AmbientAudio()
