// WebAudio 合成音效（零外部音频文件，移植自 cyberjimu-local BrickSound）

export class BrickSound {
  constructor() {
    this.ctx = null
    this.muted = false
    this._combo = 0
    this._lastPlaceAt = 0
  }

  _ensure() {
    if (this.muted) return null
    if (!this.ctx) {
      const AC = window.AudioContext || window.webkitAudioContext
      if (!AC) return null
      this.ctx = new AC()
    }
    if (this.ctx.state === 'suspended') this.ctx.resume().catch(() => {})
    return this.ctx
  }

  playSnap() {
    const ctx = this._ensure()
    if (!ctx) return
    const now = ctx.currentTime
    if (now - this._lastPlaceAt < 2.2) this._combo = Math.min(12, this._combo + 1)
    else this._combo = 0
    this._lastPlaceAt = now

    const pitch = 1 + this._combo * 0.045

    // 清脆塑料卡扣双振荡器
    const osc1 = ctx.createOscillator()
    const g1 = ctx.createGain()
    osc1.type = 'triangle'
    osc1.frequency.setValueAtTime(340 * pitch, now)
    osc1.frequency.exponentialRampToValueAtTime(140 * pitch, now + 0.045)
    g1.gain.setValueAtTime(0.22, now)
    g1.gain.exponentialRampToValueAtTime(0.001, now + 0.055)
    osc1.connect(g1).connect(ctx.destination)
    osc1.start(now)
    osc1.stop(now + 0.06)

    const osc2 = ctx.createOscillator()
    const g2 = ctx.createGain()
    osc2.type = 'sine'
    osc2.frequency.setValueAtTime(880 * pitch, now + 0.01)
    osc2.frequency.exponentialRampToValueAtTime(1320 * pitch, now + 0.065)
    g2.gain.setValueAtTime(0.09, now + 0.01)
    g2.gain.exponentialRampToValueAtTime(0.001, now + 0.08)
    osc2.connect(g2).connect(ctx.destination)
    osc2.start(now + 0.01)
    osc2.stop(now + 0.09)
  }

  playStepDone() {
    const ctx = this._ensure()
    if (!ctx) return
    const now = ctx.currentTime
    const notes = [523.25, 659.25, 783.99, 1046.5]
    notes.forEach((freq, i) => {
      const osc = ctx.createOscillator()
      const g = ctx.createGain()
      osc.type = 'sine'
      osc.frequency.setValueAtTime(freq, now + i * 0.055)
      g.gain.setValueAtTime(0.11, now + i * 0.055)
      g.gain.exponentialRampToValueAtTime(0.001, now + i * 0.055 + 0.22)
      osc.connect(g).connect(ctx.destination)
      osc.start(now + i * 0.055)
      osc.stop(now + i * 0.055 + 0.24)
    })
  }

  playComplete() {
    const ctx = this._ensure()
    if (!ctx) return
    const now = ctx.currentTime
    const notes = [523.25, 659.25, 783.99, 1046.5, 1318.5, 1567.98]
    notes.forEach((freq, i) => {
      const osc = ctx.createOscillator()
      const g = ctx.createGain()
      osc.type = 'triangle'
      osc.frequency.setValueAtTime(freq, now + i * 0.075)
      g.gain.setValueAtTime(0.14, now + i * 0.075)
      g.gain.exponentialRampToValueAtTime(0.001, now + i * 0.075 + 0.36)
      osc.connect(g).connect(ctx.destination)
      osc.start(now + i * 0.075)
      osc.stop(now + i * 0.075 + 0.38)
    })
  }
}
