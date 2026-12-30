/**
 * AudioEngine — every sound in BEYBLADE: METAL ARENA is synthesised at runtime
 * with the Web Audio API. No sample files, no external audio assets.
 *
 * Layers
 *  - ambience: warm pad drone + filtered rooftop wind (always on, ducked when paused)
 *  - spin voices: per-bey noise whir (band-passed) + low saw motor harmonic, panned
 *    by the top's position and driven by its real spin fraction
 *  - one-shots: metallic clashes, wall scrapes, launch whoosh, rush, guard, UI ticks
 *  - music stings: original arpeggio fanfare for victory, falling motif for defeat
 */

const clamp = (v, lo, hi) => (v < lo ? lo : v > hi ? hi : v);

export class AudioEngine {
  constructor() {
    this.ctx = null;
    this.ready = false;
    this.muted = false;
    this.paused = false;
    this.master = null;
    this.sfxBus = null;
    this.ambienceBus = null;
    this.spinBus = null;
    this.spinVoices = new Map();
    this.noiseBuffer = null;
    this._lastGuard = 0;
    this._lastWall = 0;
    this.unlocked = false;
    this._cleanupTimers = new Set();
  }

  /** Create the audio graph. Safe to call multiple times. */
  init() {
    if (this.ctx) return;
    try {
      const AC = window.AudioContext || window.webkitAudioContext;
      if (!AC) return;
      const ctx = new AC();
      this.ctx = ctx;

      this.master = ctx.createGain();
      this.master.gain.value = this.muted ? 0 : 0.9;
      const comp = ctx.createDynamicsCompressor();
      comp.threshold.value = -16;
      comp.knee.value = 18;
      comp.ratio.value = 4;
      comp.attack.value = 0.004;
      comp.release.value = 0.22;
      this.master.connect(comp);
      comp.connect(ctx.destination);

      this.sfxBus = ctx.createGain();
      this.sfxBus.gain.value = 0.95;
      this.sfxBus.connect(this.master);

      this.ambienceBus = ctx.createGain();
      this.ambienceBus.gain.value = 0.85;
      this.ambienceBus.connect(this.master);

      this.spinBus = ctx.createGain();
      this.spinBus.gain.value = 0.95;
      this.spinBus.connect(this.master);

      // shared 2 s white-noise buffer
      const len = Math.floor(ctx.sampleRate * 2);
      const buf = ctx.createBuffer(1, len, ctx.sampleRate);
      const data = buf.getChannelData(0);
      for (let i = 0; i < len; i++) data[i] = Math.random() * 2 - 1;
      this.noiseBuffer = buf;

      this._buildAmbience();
      this.ready = true;
    } catch (err) {
      console.warn('[audio] init failed', err);
      this.ctx = null;
      this.ready = false;
    }
  }

  async unlock() {
    try {
      if (!this.ctx) this.init();
      if (!this.ctx) return;
      if (this.ctx.state === 'suspended') await this.ctx.resume();
      if (this.ctx.state === 'running') this.unlocked = true;
    } catch {
      /* audio is non-critical */
    }
  }

  setMuted(muted) {
    this.muted = !!muted;
    if (!this.ctx) return;
    const t = this.ctx.currentTime;
    this.master.gain.cancelScheduledValues(t);
    this.master.gain.setTargetAtTime(this.muted ? 0 : 0.9, t, 0.05);
  }

  setPaused(paused) {
    this.paused = !!paused;
    if (!this.ctx) return;
    const t = this.ctx.currentTime;
    this.ambienceBus.gain.setTargetAtTime(this.paused ? 0.28 : 0.85, t, 0.12);
    this.sfxBus.gain.setTargetAtTime(this.paused ? 0.3 : 0.95, t, 0.08);
  }

  /* ------------------------------------------------------------------ */
  /* Ambience                                                            */
  /* ------------------------------------------------------------------ */

  _buildAmbience() {
    const ctx = this.ctx;
    const out = this.ambienceBus;

    // warm pad: D2 / A2 / D3 / F#3 (D major open voicing), slowly breathing
    const padFilter = ctx.createBiquadFilter();
    padFilter.type = 'lowpass';
    padFilter.frequency.value = 520;
    padFilter.Q.value = 0.6;
    const padGain = ctx.createGain();
    padGain.gain.value = 0.055;
    padFilter.connect(padGain);
    padGain.connect(out);

    const padNotes = [
      [73.42, 'triangle', 0.9],
      [110.0, 'triangle', 0.65],
      [146.83, 'sawtooth', 0.32],
      [185.0, 'sine', 0.55],
      [220.0, 'sine', 0.3],
    ];
    for (let i = 0; i < padNotes.length; i++) {
      const [freq, type, level] = padNotes[i];
      const osc = ctx.createOscillator();
      osc.type = type;
      osc.frequency.value = freq;
      osc.detune.value = (i % 2 === 0 ? -1 : 1) * (3 + i);
      const g = ctx.createGain();
      g.gain.value = level * 0.5;
      // slow, independent swell
      const lfo = ctx.createOscillator();
      lfo.frequency.value = 0.045 + i * 0.017;
      const lfoGain = ctx.createGain();
      lfoGain.gain.value = level * 0.28;
      lfo.connect(lfoGain);
      lfoGain.connect(g.gain);
      osc.connect(g);
      g.connect(padFilter);
      osc.start();
      lfo.start();
    }

    // rooftop wind: two band-passed noise layers with slow gusts
    const wind = ctx.createBufferSource();
    wind.buffer = this.noiseBuffer;
    wind.loop = true;
    const bp = ctx.createBiquadFilter();
    bp.type = 'bandpass';
    bp.frequency.value = 480;
    bp.Q.value = 0.65;
    const windGain = ctx.createGain();
    windGain.gain.value = 0.04;
    wind.connect(bp);
    bp.connect(windGain);
    windGain.connect(out);
    const windLfo = ctx.createOscillator();
    windLfo.frequency.value = 0.083;
    const windLfoGain = ctx.createGain();
    windLfoGain.gain.value = 0.022;
    windLfo.connect(windLfoGain);
    windLfoGain.connect(windGain.gain);
    windLfo.start();
    const windFreqLfo = ctx.createOscillator();
    windFreqLfo.frequency.value = 0.061;
    const windFreqGain = ctx.createGain();
    windFreqGain.gain.value = 130;
    windFreqLfo.connect(windFreqGain);
    windFreqGain.connect(bp.frequency);
    windFreqLfo.start();
    wind.start();

    const hiss = ctx.createBufferSource();
    hiss.buffer = this.noiseBuffer;
    hiss.loop = true;
    const hp = ctx.createBiquadFilter();
    hp.type = 'highpass';
    hp.frequency.value = 2600;
    const hissGain = ctx.createGain();
    hissGain.gain.value = 0.006;
    hiss.connect(hp);
    hp.connect(hissGain);
    hissGain.connect(out);
    hiss.start();
  }

  /* ------------------------------------------------------------------ */
  /* Spin voices                                                         */
  /* ------------------------------------------------------------------ */

  /** Create (or reuse) a looped spin voice for a bey. Call once per match start. */
  attachSpinVoice(id) {
    if (!this.ctx || this.spinVoices.has(id)) return;
    try {
      const ctx = this.ctx;
      const panner = ctx.createStereoPanner ? ctx.createStereoPanner() : null;
      const noise = ctx.createBufferSource();
      noise.buffer = this.noiseBuffer;
      noise.loop = true;
      const bp = ctx.createBiquadFilter();
      bp.type = 'bandpass';
      bp.frequency.value = 400;
      bp.Q.value = 4.5;
      const nGain = ctx.createGain();
      nGain.gain.value = 0;
      noise.connect(bp);
      bp.connect(nGain);

      const osc = ctx.createOscillator();
      osc.type = 'sawtooth';
      osc.frequency.value = 70;
      const lp = ctx.createBiquadFilter();
      lp.type = 'lowpass';
      lp.frequency.value = 520;
      lp.Q.value = 1.2;
      const oGain = ctx.createGain();
      oGain.gain.value = 0;
      osc.connect(lp);
      lp.connect(oGain);

      const shimmer = ctx.createOscillator();
      shimmer.type = 'triangle';
      shimmer.frequency.value = 1200;
      const shGain = ctx.createGain();
      shGain.gain.value = 0;
      shimmer.connect(shGain);

      if (panner) {
        nGain.connect(panner);
        oGain.connect(panner);
        shGain.connect(panner);
        panner.connect(this.spinBus);
      } else {
        nGain.connect(this.spinBus);
        oGain.connect(this.spinBus);
        shGain.connect(this.spinBus);
      }
      noise.start();
      osc.start();
      shimmer.start();
      this.spinVoices.set(id, { panner, bp, nGain, osc, lp, oGain, shimmer, shGain, active: false, lastUpdate: -1 });
    } catch (err) {
      console.warn('[audio] spin voice failed', err);
    }
  }

  /**
   * Drive a spin voice from the simulation.
   * @param {string} id
   * @param {{active:boolean, frac:number, alive:boolean, rushing?:boolean, guarding?:boolean, pan?:number}} s
   */
  updateSpin(id, s) {
    if (!this.ctx) return;
    const v = this.spinVoices.get(id);
    if (!v) return;
    try {
      const now = this.ctx.currentTime;
      const active = !!(s.active && !this.paused);
      // Only push parameter automation ~20 Hz, and stop entirely once silent.
      if (!active) {
        if (!v.active) return;
      } else if (v.active && now - v.lastUpdate < 0.05) {
        return;
      }
      v.active = active;
      v.lastUpdate = now;
      const frac = clamp(s.frac || 0, 0, 1);
      const aliveK = s.alive ? 1 : 0.08;
      const rushK = s.rushing ? 1.45 : 1;
      const guardK = s.guarding ? 0.72 : 1;
      const nLevel = active ? (0.035 + 0.075 * frac) * aliveK * rushK * guardK : 0;
      const oLevel = active ? (0.01 + 0.03 * frac) * aliveK * guardK : 0;
      const shLevel = active ? (s.guarding ? 0.016 : 0.005 * frac * frac) * aliveK : 0;
      v.nGain.gain.setTargetAtTime(nLevel, now, 0.06);
      v.oGain.gain.setTargetAtTime(oLevel, now, 0.07);
      v.shGain.gain.setTargetAtTime(shLevel, now, 0.09);
      v.bp.frequency.setTargetAtTime(190 + 760 * frac + (s.rushing ? 240 : 0), now, 0.05);
      v.bp.Q.setTargetAtTime(s.guarding ? 2.2 : 4.4, now, 0.1);
      v.osc.frequency.setTargetAtTime(44 + 92 * frac + (s.rushing ? 22 : 0), now, 0.07);
      v.shimmer.frequency.setTargetAtTime(880 + 1500 * frac, now, 0.08);
      if (v.panner) v.panner.pan.setTargetAtTime(clamp(s.pan || 0, -1, 1), now, 0.08);
    } catch {
      /* ignore */
    }
  }

  detachSpinVoices() {
    // voices stay allocated (cheap) and are silenced by updateSpin(active:false)
    for (const id of this.spinVoices.keys()) this.updateSpin(id, { active: false, frac: 0, alive: false });
  }

  /* ------------------------------------------------------------------ */
  /* Synth helpers                                                       */
  /* ------------------------------------------------------------------ */

  _env(gainNode, t0, peak, attack, decay, sustain = 0.0001) {
    const g = gainNode.gain;
    g.cancelScheduledValues(t0);
    g.setValueAtTime(0.0001, t0);
    g.linearRampToValueAtTime(peak, t0 + attack);
    g.exponentialRampToValueAtTime(Math.max(0.0001, sustain), t0 + attack + decay);
  }

  _panner(pan, dest, cleanup) {
    const ctx = this.ctx;
    if (!ctx.createStereoPanner) return dest;
    const p = ctx.createStereoPanner();
    p.pan.value = clamp(pan || 0, -1, 1);
    p.connect(dest);
    cleanup?.push(p);
    return p;
  }

  /**
   * Disconnect a one-shot synth graph as soon as its source ends. Without this
   * every clash leaves its panner/filter/gain nodes wired to the SFX bus forever,
   * so a full match slowly grows the audio graph until it starts glitching.
   */
  _releaseOnEnd(source, nodes) {
    source.onended = () => {
      for (let i = 0; i < nodes.length; i++) {
        try {
          nodes[i].disconnect();
        } catch {
          /* already disconnected */
        }
      }
      nodes.length = 0;
    };
  }

  _defer(fn, ms) {
    const id = globalThis.setTimeout(() => {
      this._cleanupTimers.delete(id);
      fn();
    }, ms);
    this._cleanupTimers.add(id);
  }

  /**
   * One synth partial.
   * @param {object} o
   */
  _partial(o) {
    const ctx = this.ctx;
    const t0 = o.t ?? ctx.currentTime;
    const osc = ctx.createOscillator();
    osc.type = o.type || 'sine';
    osc.frequency.setValueAtTime(o.freq, t0);
    if (o.freqEnd) osc.frequency.exponentialRampToValueAtTime(Math.max(20, o.freqEnd), t0 + (o.glide || o.dur || 0.2));
    if (o.detune) osc.detune.value = o.detune;
    const g = ctx.createGain();
    this._env(g, t0, o.gain || 0.1, o.attack ?? 0.004, o.dur || 0.3);
    const cleanup = [osc, g];
    let node = g;
    if (o.filter) {
      const f = ctx.createBiquadFilter();
      f.type = o.filter;
      f.frequency.setValueAtTime(o.fc || 1200, t0);
      if (o.fcEnd) f.frequency.exponentialRampToValueAtTime(Math.max(30, o.fcEnd), t0 + (o.dur || 0.3));
      f.Q.value = o.q ?? 0.8;
      g.connect(f);
      node = f;
      cleanup.push(f);
    }
    osc.connect(g);
    node.connect(this._panner(o.pan, o.dest || this.sfxBus, cleanup));
    osc.start(t0);
    osc.stop(t0 + (o.dur || 0.3) + (o.attack ?? 0.004) + 0.08);
    this._releaseOnEnd(osc, cleanup);
    return { osc, g };
  }

  _noise(o) {
    const ctx = this.ctx;
    const t0 = o.t ?? ctx.currentTime;
    const src = ctx.createBufferSource();
    src.buffer = this.noiseBuffer;
    src.loop = true;
    const f = ctx.createBiquadFilter();
    f.type = o.type || 'bandpass';
    f.frequency.setValueAtTime(o.freq || 1000, t0);
    if (o.freqEnd) f.frequency.exponentialRampToValueAtTime(Math.max(30, o.freqEnd), t0 + (o.glide || o.dur || 0.2));
    f.Q.value = o.q ?? 1;
    const g = ctx.createGain();
    this._env(g, t0, o.gain || 0.1, o.attack ?? 0.005, o.dur || 0.2);
    src.connect(f);
    f.connect(g);
    const cleanup = [src, f, g];
    g.connect(this._panner(o.pan, o.dest || this.sfxBus, cleanup));
    src.start(t0, Math.random() * 1.5);
    src.stop(t0 + (o.dur || 0.2) + (o.attack ?? 0.005) + 0.08);
    this._releaseOnEnd(src, cleanup);
  }

  /* ------------------------------------------------------------------ */
  /* Game one-shots                                                      */
  /* ------------------------------------------------------------------ */

  impact(strength = 3, { pan = 0, major = false } = {}) {
    if (!this.ctx || this.paused) return;
    try {
      const s = clamp(strength / 6.2, 0.12, 1);
      const t = this.ctx.currentTime;
      // low body thump
      this._partial({ type: 'sine', freq: 105, freqEnd: 44, glide: 0.16, dur: 0.2, gain: 0.34 * s + 0.06, pan });
      // inharmonic metal partials
      const base = 330 + Math.random() * 260;
      const ratios = [1.0, 1.59, 2.37, 3.13, 4.41, 5.87, 7.42];
      for (let i = 0; i < ratios.length; i++) {
        const f = base * ratios[i] * (1 + (Math.random() - 0.5) * 0.02);
        if (f > 9000) continue;
        const gain = ((0.12 * s + 0.02) / Math.sqrt(i + 1)) * (0.8 + Math.random() * 0.4);
        this._partial({
          type: i < 2 ? 'triangle' : 'sine',
          freq: f * 1.04,
          freqEnd: f,
          glide: 0.1 + i * 0.02,
          dur: 0.32 + 0.22 * Math.random() - i * 0.015,
          gain,
          pan,
        });
      }
      // bright contact noise
      this._noise({ type: 'bandpass', freq: 3000 + Math.random() * 1400, q: 1.1, dur: 0.1 + 0.06 * s, gain: 0.16 * s + 0.03, pan });
      if (major) {
        // extra ringing "shing" partials for heavy clashes
        for (let i = 0; i < 3; i++) {
          this._partial({
            type: 'sine',
            freq: 1700 + Math.random() * 2100,
            freqEnd: 1650 + Math.random() * 1900,
            glide: 0.4,
            dur: 0.55 + Math.random() * 0.3,
            gain: 0.035 + 0.03 * s,
            attack: 0.006,
            pan,
          });
        }
        this._partial({ type: 'sine', freq: 80, freqEnd: 38, glide: 0.22, dur: 0.32, gain: 0.22 * s, pan });
      }
    } catch {
      /* ignore */
    }
  }

  wall(strength = 0.5, pan = 0) {
    if (!this.ctx || this.paused) return;
    const now = performance.now();
    if (now - this._lastWall < 70) return;
    this._lastWall = now;
    try {
      const s = clamp(strength, 0.15, 1);
      const base = 520 + Math.random() * 240;
      this._noise({ type: 'bandpass', freq: 1900 + 600 * s, q: 2.2, dur: 0.1 + 0.08 * s, gain: 0.07 + 0.1 * s, pan });
      this._partial({ type: 'triangle', freq: base, freqEnd: base * 0.93, glide: 0.12, dur: 0.2 + 0.15 * s, gain: 0.05 + 0.08 * s, pan });
      this._partial({ type: 'sine', freq: base * 2.41, dur: 0.16, gain: 0.025 + 0.035 * s, pan });
    } catch {
      /* ignore */
    }
  }

  rush(pan = 0) {
    if (!this.ctx || this.paused) return;
    try {
      const t = this.ctx.currentTime;
      this._noise({ type: 'bandpass', freq: 420, freqEnd: 2500, glide: 0.22, q: 1.6, dur: 0.34, gain: 0.2, attack: 0.03, pan });
      this._partial({ type: 'sawtooth', freq: 130, freqEnd: 420, glide: 0.24, dur: 0.32, gain: 0.07, attack: 0.02, filter: 'lowpass', fc: 1100, pan });
      this._partial({ type: 'sine', freq: 70, freqEnd: 150, glide: 0.2, dur: 0.26, gain: 0.1, attack: 0.02, pan });
    } catch {
      /* ignore */
    }
  }

  guard(pan = 0, active = true) {
    if (!this.ctx || this.paused) return;
    try {
      if (active) {
        const now = performance.now();
        if (now - this._lastGuard < 120) return;
        this._lastGuard = now;
        this._partial({ type: 'triangle', freq: 150, freqEnd: 110, glide: 0.18, dur: 0.28, gain: 0.1, attack: 0.01, pan });
        this._partial({ type: 'sine', freq: 610, freqEnd: 590, dur: 0.22, gain: 0.035, attack: 0.01, pan });
        this._noise({ type: 'lowpass', freq: 900, q: 0.7, dur: 0.22, gain: 0.05, attack: 0.02, pan });
      }
    } catch {
      /* ignore */
    }
  }

  launch(power = 0.8, pan = 0) {
    if (!this.ctx || this.paused) return;
    try {
      const p = clamp(power, 0.2, 1);
      this._noise({ type: 'bandpass', freq: 480, freqEnd: 2700, glide: 0.16, q: 1.2, dur: 0.18, gain: 0.14 * p, attack: 0.012, pan });
      this._noise({ type: 'bandpass', freq: 2400, freqEnd: 620, glide: 0.34, q: 1.4, dur: 0.42, gain: 0.16 * p, attack: 0.03, pan });
      // rubber rip: fast downward saw sweep
      this._partial({ type: 'sawtooth', freq: 620, freqEnd: 150, glide: 0.22, dur: 0.3, gain: 0.07 * p, filter: 'bandpass', fc: 900, q: 2.4, pan });
      // spin-up whine
      this._partial({ type: 'triangle', freq: 320, freqEnd: 1050, glide: 0.28, dur: 0.34, gain: 0.035 * p, attack: 0.02, pan });
    } catch {
      /* ignore */
    }
  }

  chargeTick(power) {
    if (!this.ctx || this.paused) return;
    try {
      this._partial({ type: 'sine', freq: 420 + power * 520, dur: 0.05, gain: 0.035, pan: 0 });
    } catch {
      /* ignore */
    }
  }

  finish() {
    if (!this.ctx) return;
    try {
      // slow-motion power-down sweep
      this._noise({ type: 'lowpass', freq: 1800, freqEnd: 160, glide: 1.1, dur: 1.25, gain: 0.16, attack: 0.03 });
      this._partial({ type: 'sine', freq: 520, freqEnd: 90, glide: 1.0, dur: 1.15, gain: 0.11, attack: 0.04 });
      this._partial({ type: 'sawtooth', freq: 240, freqEnd: 48, glide: 1.05, dur: 1.2, gain: 0.05, attack: 0.05, filter: 'lowpass', fc: 600 });
    } catch {
      /* ignore */
    }
  }

  /** Original victory fanfare — D major pentatonic run over a warm swell. */
  victory() {
    if (!this.ctx) return;
    try {
      const ctx = this.ctx;
      const t0 = ctx.currentTime + 0.04;
      const echo = ctx.createDelay(0.6);
      echo.delayTime.value = 0.24;
      const fb = ctx.createGain();
      fb.gain.value = 0.28;
      const wet = ctx.createGain();
      wet.gain.value = 0.35;
      echo.connect(fb);
      fb.connect(echo);
      echo.connect(wet);
      wet.connect(this.sfxBus);

      const notes = [
        [0.0, 293.66, 0.34],
        [0.11, 369.99, 0.34],
        [0.22, 440.0, 0.36],
        [0.33, 493.88, 0.36],
        [0.46, 587.33, 0.5],
        [0.62, 739.99, 0.5],
        [0.78, 880.0, 0.55],
        [1.02, 1174.66, 1.3],
      ];
      for (const [dt, freq, dur] of notes) {
        const t = t0 + dt;
        const lead = this._partial({
          type: 'sawtooth', freq, dur: dur + 0.25, gain: 0.085, attack: 0.012, t,
          filter: 'lowpass', fc: 2600, q: 0.7,
        });
        lead.g.gain.setValueAtTime(0.0001, t + dur);
        lead.g.gain.exponentialRampToValueAtTime(0.0001, t + dur + 0.28);
        this._partial({ type: 'triangle', freq, dur: dur + 0.2, gain: 0.07, attack: 0.01, t, detune: 4 });
        this._partial({ type: 'square', freq: freq / 2, dur: dur + 0.1, gain: 0.022, attack: 0.02, t, filter: 'lowpass', fc: 800 });
        try {
          // feed echo via a dedicated node (partials route to sfxBus already)
          const dOsc = ctx.createOscillator();
          dOsc.type = 'triangle';
          dOsc.frequency.value = freq;
          const dg = ctx.createGain();
          dg.gain.setValueAtTime(0.0001, t);
          dg.gain.linearRampToValueAtTime(0.05, t + 0.012);
          dg.gain.exponentialRampToValueAtTime(0.0001, t + dur + 0.2);
          dOsc.connect(dg);
          dg.connect(echo);
          dOsc.start(t);
          dOsc.stop(t + dur + 0.3);
        } catch {}
      }
      // bass swell
      for (const [f, g] of [[73.42, 0.12], [110.0, 0.09], [146.83, 0.06]]) {
        this._partial({ type: 'triangle', freq: f, dur: 2.3, gain: g, attack: 0.15, t: t0 });
      }
      // The echo feedback loop never ends on its own; tear the whole send graph
      // down after the last note's tail so rematches don't stack delay networks.
      const teardownMs = Math.max(1200, (t0 + 3.2 - ctx.currentTime) * 1000);
      this._defer(() => {
        for (const n of [echo, fb, wet]) {
          try {
            n.disconnect();
          } catch {
            /* already disconnected */
          }
        }
      }, teardownMs);
    } catch {
      /* ignore */
    }
  }

  /** Original defeat motif — soft, descending A-minor phrase with a low pad. */
  defeat() {
    if (!this.ctx) return;
    try {
      const t0 = this.ctx.currentTime + 0.05;
      const notes = [
        [0.0, 440.0, 0.6],
        [0.26, 349.23, 0.6],
        [0.52, 293.66, 0.75],
        [0.86, 220.0, 1.4],
      ];
      for (const [dt, freq, dur] of notes) {
        const t = t0 + dt;
        this._partial({ type: 'triangle', freq, dur: dur + 0.3, gain: 0.1, attack: 0.02, t, filter: 'lowpass', fc: 1400 });
        this._partial({ type: 'sine', freq: freq / 2, dur: dur + 0.3, gain: 0.06, attack: 0.04, t });
      }
      for (const [f, g] of [[55.0, 0.11], [82.41, 0.07], [130.81, 0.045]]) {
        this._partial({ type: 'triangle', freq: f, dur: 2.6, gain: g, attack: 0.2, t: t0 });
      }
      this._noise({ type: 'lowpass', freq: 600, freqEnd: 180, glide: 1.8, dur: 2.0, gain: 0.05, attack: 0.3, t: t0 });
    } catch {
      /* ignore */
    }
  }

  /* ------------------------------------------------------------------ */
  /* UI sounds                                                           */
  /* ------------------------------------------------------------------ */

  uiTick() {
    if (!this.ctx || this.paused) return;
    try {
      this._partial({ type: 'triangle', freq: 880, dur: 0.06, gain: 0.07 });
      this._partial({ type: 'sine', freq: 1320, dur: 0.05, gain: 0.04 });
    } catch {}
  }

  uiConfirm() {
    if (!this.ctx) return;
    try {
      const ctx = this.ctx;
      const t = ctx.currentTime;
      for (const [f, d] of [[587.33, 0], [880.0, 0.07], [1174.66, 0.14]]) {
        this._partial({ type: 'triangle', freq: f, dur: 0.24, gain: 0.09, attack: 0.006, t: t + d });
        this._partial({ type: 'sine', freq: f * 2, dur: 0.18, gain: 0.03, attack: 0.005, t: t + d });
      }
    } catch {}
  }

  uiBack() {
    if (!this.ctx) return;
    try {
      const t = this.ctx.currentTime;
      this._partial({ type: 'triangle', freq: 520, freqEnd: 330, glide: 0.12, dur: 0.16, gain: 0.07, t });
    } catch {}
  }
}
