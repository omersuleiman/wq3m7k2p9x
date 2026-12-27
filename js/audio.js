// audio.js — everything you hear is made in the browser at the moment it happens.
// No sampled hits, no loops for combat. Voices are the only recorded files.

export class AudioEngine {
  constructor() {
    this.ctx = null;
    this.ready = false;
    this.voices = new Map();
  }

  async init() {
    const AC = window.AudioContext || window.webkitAudioContext;
    this.ctx = new AC({ latencyHint: 'interactive' });
    const ctx = this.ctx;

    this.master = ctx.createGain();
    this.master.gain.value = 0.9;
    this.master.connect(ctx.destination);

    this.ambBus = ctx.createGain();
    this.ambBus.gain.value = 0.55;
    this.ambBus.connect(this.master);

    this.fxBus = ctx.createGain();
    this.fxBus.gain.value = 1.0;
    this.fxBus.connect(this.master);

    this.voiceBus = ctx.createGain();
    this.voiceBus.gain.value = 1.0;
    this.voiceBus.connect(this.master);

    this.noise = this._noiseBuffer(2.0);
    this.setListener(0, 0, Math.PI / 2);
    if (ctx.state === 'suspended') { try { await ctx.resume(); } catch (e) {} }
    this.ready = true;
  }

  _noiseBuffer(seconds) {
    const ctx = this.ctx;
    const len = Math.floor(ctx.sampleRate * seconds);
    const buf = ctx.createBuffer(1, len, ctx.sampleRate);
    const d = buf.getChannelData(0);
    for (let i = 0; i < len; i++) d[i] = Math.random() * 2 - 1;
    return buf;
  }

  now() { return this.ctx.currentTime; }

  setListener(x, y, angle) {
    const l = this.ctx.listener;
    const fx = Math.cos(angle), fy = Math.sin(angle);
    if (l.positionX) {
      l.positionX.value = x; l.positionY.value = y; l.positionZ.value = 0;
      l.forwardX.value = fx; l.forwardY.value = fy; l.forwardZ.value = 0;
      l.upX.value = 0; l.upY.value = 0; l.upZ.value = 1;
    } else {
      l.setPosition(x, y, 0);
      l.setOrientation(fx, fy, 0, 0, 0, 1);
    }
  }

  _panner(x, y, model) {
    const p = this.ctx.createPanner();
    p.panningModel = model || 'equalpower';
    p.distanceModel = 'inverse';
    p.refDistance = 1.6;
    p.maxDistance = 70;
    p.rolloffFactor = 1.05;
    if (p.positionX) { p.positionX.value = x; p.positionY.value = y; p.positionZ.value = 0; }
    else p.setPosition(x, y, 0);
    return p;
  }

  // ---------- voices ----------
  async loadVoices(manifest, onProgress) {
    const ids = Object.keys(manifest);
    let done = 0;
    await Promise.all(ids.map(async (id) => {
      try {
        const res = await fetch(manifest[id].file);
        const buf = await res.arrayBuffer();
        const audio = await this.ctx.decodeAudioData(buf);
        this.voices.set(id, audio);
      } catch (e) {
        console.warn('voice failed', id, e);
      }
      done++;
      if (onProgress) onProgress(done / ids.length);
    }));
    return this.voices.size;
  }

  voiceDuration(id) {
    const b = this.voices.get(id);
    return b ? b.duration : 0;
  }

  // Plays one line. Resolves when the line has finished (or immediately if missing).
  playVoice(id, pos, opts) {
    const buf = this.voices.get(id);
    const o = opts || {};
    if (!buf) return Promise.resolve();
    const ctx = this.ctx;
    const t = ctx.currentTime + (o.delay || 0);
    const src = ctx.createBufferSource();
    src.buffer = buf;
    const g = ctx.createGain();
    g.gain.value = o.gain == null ? 1.0 : o.gain;
    if (pos) {
      const p = this._panner(pos.x, pos.y, 'HRTF');
      p.refDistance = 2.2;
      p.rolloffFactor = 0.85;
      src.connect(g).connect(p).connect(this.voiceBus);
    } else {
      src.connect(g).connect(this.voiceBus);
    }
    src.start(t);
    this._duck(true);
    const dur = buf.duration + (o.delay || 0);
    return new Promise((resolve) => {
      let finished = false;
      const finish = () => {
        if (finished) return;
        finished = true;
        this._duck(false);
        resolve();
      };
      src.onended = finish;
      setTimeout(finish, Math.round(dur * 1000) + 150);
    });
  }

  _duck(speaking) {
    const t = this.now();
    const target = speaking ? 0.3 : 0.55;
    this.ambBus.gain.cancelScheduledValues(t);
    this.ambBus.gain.setTargetAtTime(target, t, 0.12);
  }

  // ---------- ambience ----------
  startAmbience(landmarks) {
    const ctx = this.ctx;
    const t = this.now();

    const wind = ctx.createBufferSource();
    wind.buffer = this.noise; wind.loop = true;
    const wf = ctx.createBiquadFilter(); wf.type = 'lowpass'; wf.frequency.value = 420; wf.Q.value = 0.6;
    const wg = ctx.createGain(); wg.gain.value = 0.10;
    const lfo = ctx.createOscillator(); lfo.frequency.value = 0.07;
    const lfoG = ctx.createGain(); lfoG.gain.value = 0.05;
    lfo.connect(lfoG).connect(wg.gain);
    wind.connect(wf).connect(wg).connect(this.ambBus);
    wind.start(t); lfo.start(t);

    const water = ctx.createBufferSource();
    water.buffer = this.noise; water.loop = true;
    const bp = ctx.createBiquadFilter(); bp.type = 'bandpass'; bp.frequency.value = 1100; bp.Q.value = 0.9;
    const wgain = ctx.createGain(); wgain.gain.value = 0.5;
    const wp = this._panner(landmarks.water.x, landmarks.water.y, 'equalpower');
    wp.refDistance = 1.2; wp.rolloffFactor = 1.4;
    const wlfo = ctx.createOscillator(); wlfo.frequency.value = 0.6;
    const wlfoG = ctx.createGain(); wlfoG.gain.value = 0.18;
    wlfo.connect(wlfoG).connect(wgain.gain);
    water.connect(bp).connect(wgain).connect(wp).connect(this.ambBus);
    water.start(t); wlfo.start(t);
    this.waterGain = wgain;

    // the sword's hum: the one sound that never stops, and the way through
    const hum = ctx.createGain(); hum.gain.value = 0.0;
    const hp = this._panner(landmarks.sword.x, landmarks.sword.y, 'HRTF');
    hp.refDistance = 3.0; hp.rolloffFactor = 0.55; hp.maxDistance = 200;
    const o1 = ctx.createOscillator(); o1.type = 'sine'; o1.frequency.value = 196;
    const o2 = ctx.createOscillator(); o2.type = 'sine'; o2.frequency.value = 293.7;
    const o2g = ctx.createGain(); o2g.gain.value = 0.35;
    const trem = ctx.createOscillator(); trem.frequency.value = 0.8;
    const tremG = ctx.createGain(); tremG.gain.value = 0.18;
    trem.connect(tremG).connect(hum.gain);
    o1.connect(hum); o2.connect(o2g).connect(hum);
    hum.connect(hp).connect(this.ambBus);
    o1.start(t); o2.start(t); trem.start(t);
    this.hum = hum;

    // where he is pointing: a quiet pair of tones that pans with his heading
    const face = ctx.createGain();
    face.gain.value = 0.05;
    const fp = ctx.createStereoPanner ? ctx.createStereoPanner() : null;
    const fo = ctx.createOscillator(); fo.type = 'sine'; fo.frequency.value = 330;
    const fo2 = ctx.createOscillator(); fo2.type = 'sine'; fo2.frequency.value = 220;
    const g2 = ctx.createGain(); g2.gain.value = 0.5;
    if (fp) { fo.connect(face); fo2.connect(g2).connect(face); face.connect(fp).connect(this.ambBus); }
    else { fo.connect(face); fo2.connect(g2).connect(face); face.connect(this.ambBus); }
    fo.start(t); fo2.start(t);
    this.facingGain = face; this.facingPan = fp; this.facingOsc = fo;

    this.torches = [landmarks.torchA, landmarks.torchB];
    this._crackleLoop();
  }

  _crackleLoop() {
    const schedule = () => {
      const t = this.now();
      for (const p of this.torches) {
        if (Math.random() < 0.5) continue;
        const src = this.ctx.createBufferSource();
        src.buffer = this.noise;
        const hp = this.ctx.createBiquadFilter(); hp.type = 'highpass'; hp.frequency.value = 1800;
        const g = this.ctx.createGain();
        const a = 0.02 + Math.random() * 0.05;
        g.gain.setValueAtTime(0.0001, t);
        g.gain.exponentialRampToValueAtTime(a, t + 0.01);
        g.gain.exponentialRampToValueAtTime(0.0001, t + 0.08);
        const pn = this._panner(p.x, p.y, 'equalpower');
        pn.refDistance = 1.0; pn.rolloffFactor = 1.6;
        src.connect(hp).connect(g).connect(pn).connect(this.ambBus);
        src.start(t, Math.random() * 1.5, 0.12);
      }
      this._crackleTimer = setTimeout(schedule, 260 + Math.random() * 500);
    };
    schedule();
  }

  // angle: 0 = east, PI/2 = north. North is higher and centred; east is right.
  setFacing(angle) {
    if (!this.facingPan) return;
    const p = Math.cos(angle);            // +1 east, -1 west
    const n = Math.sin(angle);            // +1 north, -1 south
    const now = this.now();
    this.facingPan.pan.setTargetAtTime(Math.max(-0.9, Math.min(0.9, p * 0.9)), now, 0.08);
    this.facingOsc.frequency.setTargetAtTime(300 + 90 * n, now, 0.12);
  }

  setHum(level) {
    if (!this.hum) return;
    const t = this.now();
    this.hum.gain.setTargetAtTime(0.02 + 0.5 * level, t, 0.2);
  }

  // ---------- the player's own body ----------
  step(surface, speed) {
    const ctx = this.ctx, t = this.now();
    const src = ctx.createBufferSource(); src.buffer = this.noise;
    const bp = ctx.createBiquadFilter(); bp.type = 'bandpass';
    const base = surface === 'wood' ? 780 : surface === 'marble' ? 2500 : 1500;
    bp.frequency.value = base * (0.85 + Math.random() * 0.35);
    bp.Q.value = 1.1;
    const g = ctx.createGain();
    const amp = 0.05 + 0.18 * Math.min(1, speed / 2.2);
    g.gain.setValueAtTime(0.0001, t);
    g.gain.exponentialRampToValueAtTime(amp, t + 0.006);
    g.gain.exponentialRampToValueAtTime(0.0001, t + 0.10);
    src.connect(bp).connect(g).connect(this.fxBus);
    src.start(t, Math.random() * 1.5, 0.12);
  }

  bump(kind) {
    const ctx = this.ctx, t = this.now();
    const o = ctx.createOscillator(); o.type = 'triangle';
    const f = kind === 'post' ? 320 : kind === 'bell' ? 620 : 120;
    o.frequency.setValueAtTime(f, t);
    o.frequency.exponentialRampToValueAtTime(f * 0.6, t + 0.09);
    const g = ctx.createGain();
    g.gain.setValueAtTime(0.0001, t);
    g.gain.exponentialRampToValueAtTime(kind === 'post' ? 0.25 : 0.16, t + 0.005);
    g.gain.exponentialRampToValueAtTime(0.0001, t + 0.14);
    o.connect(g).connect(this.fxBus);
    o.start(t); o.stop(t + 0.2);
  }

  setHeart(level) {
    this._heartLevel = level;
    if (level <= 0.01) {
      if (this._heartTimer) { clearTimeout(this._heartTimer); this._heartTimer = null; }
      return;
    }
    if (this._heartTimer) return;
    const beat = () => {
      const ctx = this.ctx, t = ctx.currentTime;
      const thump = (at, amp) => {
        const o = ctx.createOscillator(); o.type = 'sine';
        o.frequency.setValueAtTime(70, at);
        o.frequency.exponentialRampToValueAtTime(38, at + 0.12);
        const g = ctx.createGain();
        g.gain.setValueAtTime(0.0001, at);
        g.gain.exponentialRampToValueAtTime(amp, at + 0.012);
        g.gain.exponentialRampToValueAtTime(0.0001, at + 0.16);
        o.connect(g).connect(this.fxBus);
        o.start(at); o.stop(at + 0.2);
      };
      thump(t, 0.10 + 0.35 * level);
      thump(t + 0.16, 0.07 + 0.22 * level);
      const gap = 900 - 520 * level;
      this._heartTimer = setTimeout(() => { this._heartTimer = null; this.setHeart(this._heartLevel || 0); }, gap);
    };
    beat();
  }

  // ---------- combat: synthesised fresh every time ----------
  _out(pos, model) {
    const out = this.ctx.createGain();
    if (pos) { const p = this._panner(pos.x, pos.y, model || 'HRTF'); out.connect(p).connect(this.fxBus); }
    else out.connect(this.fxBus);
    return out;
  }

  whiff(pos) {
    const ctx = this.ctx, t = this.now();
    const src = ctx.createBufferSource(); src.buffer = this.noise;
    const bp = ctx.createBiquadFilter(); bp.type = 'bandpass'; bp.Q.value = 1.4;
    const f0 = 2600 + Math.random() * 1200;
    bp.frequency.setValueAtTime(f0, t);
    bp.frequency.exponentialRampToValueAtTime(f0 * 0.35, t + 0.13);
    const g = ctx.createGain();
    g.gain.setValueAtTime(0.0001, t);
    g.gain.exponentialRampToValueAtTime(0.16, t + 0.02);
    g.gain.exponentialRampToValueAtTime(0.0001, t + 0.15);
    src.connect(bp).connect(g).connect(this._out(pos, 'equalpower'));
    src.start(t, Math.random() * 1.5, 0.18);
  }

  // A body taking a hit: thump, slap of cloth, and a short ring. Parameters vary each call.
  hit(pos, strength, kind) {
    const ctx = this.ctx, t = this.now();
    const s = strength == null ? 1 : strength;
    const out = this._out(pos);

    const o = ctx.createOscillator(); o.type = 'sine';
    const f0 = 78 + Math.random() * 45;
    o.frequency.setValueAtTime(f0, t);
    o.frequency.exponentialRampToValueAtTime(f0 * 0.42, t + 0.10 + Math.random() * 0.06);
    const og = ctx.createGain();
    og.gain.setValueAtTime(0.0001, t);
    og.gain.exponentialRampToValueAtTime(0.75 * s, t + 0.006);
    og.gain.exponentialRampToValueAtTime(0.0001, t + 0.16 + Math.random() * 0.12);
    o.connect(og).connect(out);
    o.start(t); o.stop(t + 0.4);

    const n = ctx.createBufferSource(); n.buffer = this.noise;
    const bp = ctx.createBiquadFilter(); bp.type = 'bandpass';
    bp.frequency.value = 500 + Math.random() * 2200; bp.Q.value = 0.7 + Math.random() * 1.2;
    const ng = ctx.createGain();
    ng.gain.setValueAtTime(0.0001, t);
    ng.gain.exponentialRampToValueAtTime(0.5 * s, t + 0.004);
    ng.gain.exponentialRampToValueAtTime(0.0001, t + 0.07 + Math.random() * 0.12);
    n.connect(bp).connect(ng).connect(out);
    n.start(t, Math.random() * 1.5, 0.25);

    const c = ctx.createBufferSource(); c.buffer = this.noise;
    const hp = ctx.createBiquadFilter(); hp.type = 'highpass'; hp.frequency.value = 3200 + Math.random() * 1500;
    const cg = ctx.createGain();
    cg.gain.setValueAtTime(0.0001, t);
    cg.gain.exponentialRampToValueAtTime(0.12 * s, t + 0.008);
    cg.gain.exponentialRampToValueAtTime(0.0001, t + 0.10);
    c.connect(hp).connect(cg).connect(out);
    c.start(t, Math.random() * 1.5, 0.14);

    if (kind === 'blade') {
      const ring = ctx.createOscillator(); ring.type = 'triangle';
      ring.frequency.value = 1400 + Math.random() * 1800;
      const rg = ctx.createGain();
      rg.gain.setValueAtTime(0.0001, t);
      rg.gain.exponentialRampToValueAtTime(0.18 * s, t + 0.004);
      rg.gain.exponentialRampToValueAtTime(0.0001, t + 0.45 + Math.random() * 0.3);
      ring.connect(rg).connect(out);
      ring.start(t); ring.stop(t + 0.9);
    }
  }

  parry(pos) {
    const ctx = this.ctx, t = this.now();
    const out = this._out(pos);
    for (let i = 0; i < 3; i++) {
      const o = ctx.createOscillator(); o.type = i === 0 ? 'square' : 'triangle';
      o.frequency.value = 2200 + i * 730 + Math.random() * 300;
      const g = ctx.createGain();
      g.gain.setValueAtTime(0.0001, t);
      g.gain.exponentialRampToValueAtTime(0.14, t + 0.003);
      g.gain.exponentialRampToValueAtTime(0.0001, t + 0.28 + Math.random() * 0.2);
      o.connect(g).connect(out);
      o.start(t); o.stop(t + 0.6);
    }
    const n = ctx.createBufferSource(); n.buffer = this.noise;
    const hp = ctx.createBiquadFilter(); hp.type = 'highpass'; hp.frequency.value = 2400;
    const ng = ctx.createGain();
    ng.gain.setValueAtTime(0.0001, t);
    ng.gain.exponentialRampToValueAtTime(0.22, t + 0.004);
    ng.gain.exponentialRampToValueAtTime(0.0001, t + 0.09);
    n.connect(hp).connect(ng).connect(out);
    n.start(t, Math.random() * 1.5, 0.12);
  }

  block(pos) {
    this.hit(pos, 0.45);
    const ctx = this.ctx, t = this.now();
    const o = ctx.createOscillator(); o.type = 'triangle'; o.frequency.value = 180 + Math.random() * 60;
    const g = ctx.createGain();
    g.gain.setValueAtTime(0.0001, t);
    g.gain.exponentialRampToValueAtTime(0.22, t + 0.006);
    g.gain.exponentialRampToValueAtTime(0.0001, t + 0.18);
    o.connect(g).connect(this._out(pos));
    o.start(t); o.stop(t + 0.25);
  }

  snore(pos) {
    const ctx = this.ctx, t = this.now();
    const n = ctx.createBufferSource(); n.buffer = this.noise;
    const bp = ctx.createBiquadFilter(); bp.type = 'bandpass';
    bp.frequency.value = 260 + Math.random() * 90; bp.Q.value = 2.4;
    const g = ctx.createGain();
    const dur = 0.75 + Math.random() * 0.25;
    g.gain.setValueAtTime(0.0001, t);
    g.gain.exponentialRampToValueAtTime(0.14, t + dur * 0.55);
    g.gain.exponentialRampToValueAtTime(0.0001, t + dur);
    const w = ctx.createOscillator(); w.type = 'sine'; w.frequency.value = 780 + Math.random() * 120;
    const wg = ctx.createGain();
    wg.gain.setValueAtTime(0.0001, t);
    wg.gain.exponentialRampToValueAtTime(0.03, t + dur * 0.7);
    wg.gain.exponentialRampToValueAtTime(0.0001, t + dur);
    const out = this._out(pos);
    n.connect(bp).connect(g).connect(out);
    w.connect(wg).connect(out);
    n.start(t, Math.random() * 1.5, dur + 0.05);
    w.start(t); w.stop(t + dur + 0.05);
  }

  inhale(pos) {
    const ctx = this.ctx, t = this.now();
    const n = ctx.createBufferSource(); n.buffer = this.noise;
    const bp = ctx.createBiquadFilter(); bp.type = 'bandpass';
    bp.frequency.value = 900 + Math.random() * 500; bp.Q.value = 1.8;
    const g = ctx.createGain();
    const dur = 0.34 + Math.random() * 0.1;
    g.gain.setValueAtTime(0.0001, t);
    g.gain.exponentialRampToValueAtTime(0.22, t + dur * 0.75);
    g.gain.exponentialRampToValueAtTime(0.0001, t + dur);
    n.connect(bp).connect(g).connect(this._out(pos));
    n.start(t, Math.random() * 1.5, dur + 0.05);
  }

  grunt(pos, low) {
    const ctx = this.ctx, t = this.now();
    const o = ctx.createOscillator(); o.type = 'sawtooth';
    const base = low ? 95 : 135;
    o.frequency.setValueAtTime(base + Math.random() * 25, t);
    o.frequency.exponentialRampToValueAtTime(base * 0.7, t + 0.22);
    const lp = ctx.createBiquadFilter(); lp.type = 'lowpass'; lp.frequency.value = 900; lp.Q.value = 3;
    const g = ctx.createGain();
    g.gain.setValueAtTime(0.0001, t);
    g.gain.exponentialRampToValueAtTime(0.3, t + 0.02);
    g.gain.exponentialRampToValueAtTime(0.0001, t + 0.28);
    o.connect(lp).connect(g).connect(this._out(pos));
    o.start(t); o.stop(t + 0.35);
  }

  fall(pos) {
    this.hit(pos, 1.2);
    const ctx = this.ctx, t = this.now() + 0.08;
    const o = ctx.createOscillator(); o.type = 'sine';
    o.frequency.setValueAtTime(64, t);
    o.frequency.exponentialRampToValueAtTime(30, t + 0.5);
    const g = ctx.createGain();
    g.gain.setValueAtTime(0.0001, t);
    g.gain.exponentialRampToValueAtTime(0.5, t + 0.02);
    g.gain.exponentialRampToValueAtTime(0.0001, t + 0.6);
    o.connect(g).connect(this._out(pos));
    o.start(t); o.stop(t + 0.7);
  }

  bell(pos, count) {
    const ctx = this.ctx;
    const n = count || 1;
    for (let k = 0; k < n; k++) {
      const t = this.now() + k * 1.35;
      const partials = [1, 2.0, 2.76, 4.07, 5.43];
      const gains = [0.5, 0.28, 0.18, 0.1, 0.06];
      const out = this.ctx.createGain();
      if (pos) { const p = this._panner(pos.x, pos.y, 'equalpower'); p.refDistance = 2.5; p.rolloffFactor = 0.9; out.connect(p).connect(this.ambBus); }
      else out.connect(this.ambBus);
      for (let i = 0; i < partials.length; i++) {
        const o = ctx.createOscillator(); o.type = 'sine';
        const f = 330 * partials[i] * (1 + (Math.random() - 0.5) * 0.004);
        o.frequency.value = f;
        const g = ctx.createGain();
        const dec = 2.6 / (1 + i * 0.45);
        g.gain.setValueAtTime(0.0001, t);
        g.gain.exponentialRampToValueAtTime(gains[i], t + 0.01);
        g.gain.exponentialRampToValueAtTime(0.0001, t + dec);
        o.connect(g).connect(out);
        o.start(t); o.stop(t + dec + 0.1);
      }
    }
  }

  chime(freq, when) {
    const ctx = this.ctx, t = when || this.now();
    const o = ctx.createOscillator(); o.type = 'sine'; o.frequency.value = freq;
    const g = ctx.createGain();
    g.gain.setValueAtTime(0.0001, t);
    g.gain.exponentialRampToValueAtTime(0.18, t + 0.01);
    g.gain.exponentialRampToValueAtTime(0.0001, t + 0.5);
    o.connect(g).connect(this.fxBus);
    o.start(t); o.stop(t + 0.6);
  }
}
