// Car audio, generated on the device (no recordings).
// The engine works like a sampled one in a racing game: loops of individual cylinder
// firings are rendered through exhaust resonances at several engine speeds, on and off
// the throttle, then crossfaded and pitch-shifted to follow the revs.

const clamp = (v, a, b) => (v < a ? a : v > b ? b : v);

export const LOOP_RPM = [950, 1700, 2700, 3900, 5200, 6500, 7700];

export function synthEngine(rate, rpm, load) {
  let seed = Math.round(rpm * 7 + load * 991) + 17;
  const rnd = () => (seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0) / 4294967296;
  const cycle = (120 / rpm) * rate;              // samples per four-stroke cycle
  const cycles = Math.max(4, Math.round((rate * 0.9) / cycle));
  const n = Math.round(cycles * cycle);          // whole cycles, so the loop is seamless
  const x = new Float32Array(n), noise = new Float32Array(n);
  const cyl = [1, 0.9, 0.97, 1.07, 0.88, 1.04, 0.94, 1.1];
  const rough = clamp(1.25 - rpm / 7000, 0.25, 1); // lumpier at low revs
  const decay = rate * clamp(3.6 / rpm, 0.00055, 0.0026), rise = rate * 0.00028;
  for (let c = 0; c < cycles; c++) for (let k = 0; k < 8; k++) {
    const amp = (1 + (cyl[k] - 1) * 1.9 * rough) * (1 + (rnd() - 0.5) * 0.22 * rough);
    const at = (c + (k + (rnd() - 0.5) * 0.07 * rough) / 8) * cycle + cycle;
    const len = Math.ceil(decay * 7), i0 = Math.ceil(at);
    for (let j = 0; j < len; j++) {
      const t = i0 + j - at, e = (1 - Math.exp(-t / rise)) * Math.exp(-t / decay);
      const i = (i0 + j) % n;
      x[i] += amp * e;
      noise[i] += (rnd() * 2 - 1) * amp * e;     // combustion / flow turbulence
    }
  }
  let mean = 0; for (let i = 0; i < n; i++) mean += x[i] / n;
  for (let i = 0; i < n; i++) x[i] = x[i] - mean + noise[i] * (0.18 + 0.3 * load);
  // exhaust, silencer and bodywork resonances: [Hz, Q, gain]
  const res = [[88, 2.2, 1.0], [172, 2.8, 0.95], [315, 3.2, 0.8], [560, 3.6, 0.4 + 0.45 * load], [980, 4, 0.18 + 0.5 * load], [1750, 4.5, 0.06 + 0.4 * load], [2900, 5, 0.02 + 0.22 * load]];
  const out = new Float32Array(n);
  for (let i = 0; i < n; i++) out[i] = x[i] * (0.1 + 0.2 * load);
  for (const [f, q, g] of res) {
    const w = (2 * Math.PI * f) / rate, al = Math.sin(w) / (2 * q), a0 = 1 + al, b0 = al / a0, a1 = (-2 * Math.cos(w)) / a0, a2 = (1 - al) / a0;
    let x1 = 0, x2 = 0, y1 = 0, y2 = 0;
    for (let pass = 0; pass < 2; pass++) for (let i = 0; i < n; i++) { // first pass settles the filter
      const y = b0 * (x[i] - x2) - a1 * y1 - a2 * y2;
      x2 = x1; x1 = x[i]; y2 = y1; y1 = y;
      if (pass) out[i] += y * g * 2.4;
    }
  }
  let rms = 0; for (let i = 0; i < n; i++) rms += (out[i] * out[i]) / n;
  const drive = (1.1 + load * 0.9) / Math.sqrt(rms) * 0.55;
  rms = 0; for (let i = 0; i < n; i++) { out[i] = Math.tanh(out[i] * drive); rms += (out[i] * out[i]) / n; }
  const norm = 0.24 / Math.sqrt(rms); let m = 0;
  for (let i = 0; i < n; i++) { out[i] *= norm; m += out[i] / n; }
  for (let i = 0; i < n; i++) out[i] -= m;
  return out;
}

export class AudioSys {
  constructor() {
    this.ctx = null;
    this.muted = false;
    this.ready = false;
    this.voices = [];
    this.lastBackfire = 0;
  }

  init(aiCount, copCount = 0) {
    if (this.ready) return;
    const AC = window.AudioContext || window.webkitAudioContext;
    const ctx = (this.ctx = new AC());
    this.master = ctx.createGain();
    this.master.gain.value = 0.85;
    const comp = ctx.createDynamicsCompressor();
    comp.threshold.value = -16;
    comp.knee.value = 10;
    comp.ratio.value = 4;
    comp.attack.value = 0.005;
    comp.release.value = 0.2;
    this.master.connect(comp);
    comp.connect(ctx.destination);

    this.white = this.makeNoise(3, 'white');
    this.brown = this.makeNoise(3, 'brown');
    // short outdoor reflections (rock faces, trees)
    const ir = ctx.createBuffer(2, ctx.sampleRate * 1.1, ctx.sampleRate);
    for (let c = 0; c < 2; c++) { const d = ir.getChannelData(c); for (let i = 0; i < d.length; i++) { const t = i / ctx.sampleRate; d[i] = t < 0.018 ? 0 : (Math.random() * 2 - 1) * Math.exp(-t * 6.5); } }
    const rev = ctx.createConvolver(); rev.buffer = ir;
    this.echo = this.gain(0.16); this.echo.connect(rev); rev.connect(this.master);

    this.buildEngine();
    this.buildTyres();
    this.buildAmbience();
    for (let i = 0; i < aiCount + copCount; i++) this.voices.push(this.buildRemoteEngine());
    this.sirens = Array.from({ length: copCount }, (_, i) => this.buildSiren(i));
    this.ready = true;
  }

  resume() { if (this.ctx && this.ctx.state !== 'running') this.ctx.resume(); }
  suspend() { if (this.ctx && this.ctx.state === 'running') this.ctx.suspend(); }

  toggleMute() {
    this.muted = !this.muted;
    if (this.master) this.master.gain.setTargetAtTime(this.muted ? 0 : 0.85, this.ctx.currentTime, 0.05);
    return this.muted;
  }

  // ---------- helpers ----------
  makeNoise(seconds, type) {
    const ctx = this.ctx;
    const len = Math.floor(ctx.sampleRate * seconds);
    const buf = ctx.createBuffer(1, len, ctx.sampleRate);
    const d = buf.getChannelData(0);
    let last = 0;
    for (let i = 0; i < len; i++) {
      const w = Math.random() * 2 - 1;
      if (type === 'brown') {
        last = (last + 0.02 * w) / 1.02;
        d[i] = last * 3.5;
      } else d[i] = w;
    }
    return buf;
  }

  noiseSrc(buf) {
    const s = this.ctx.createBufferSource();
    s.buffer = buf || this.white;
    s.loop = true;
    s.loopStart = Math.random();
    s.start(0, Math.random() * 2);
    return s;
  }

  osc(type, f) {
    const o = this.ctx.createOscillator();
    o.type = type;
    o.frequency.value = f;
    o.start();
    return o;
  }

  gain(v) {
    const g = this.ctx.createGain();
    g.gain.value = v;
    return g;
  }

  filter(type, f, q = 1) {
    const b = this.ctx.createBiquadFilter();
    b.type = type;
    b.frequency.value = f;
    b.Q.value = q;
    return b;
  }

  // ---------- player engine ----------
  buildEngine() {
    const ctx = this.ctx, e = (this.eng = {});
    e.out = this.gain(0);
    e.lp = this.filter('lowpass', 6000, 0.6);
    e.low = this.filter('lowshelf', 130, 0.7); e.low.gain.value = 3;
    e.lp.connect(e.low); e.low.connect(e.out); e.out.connect(this.master); e.out.connect(this.echo);
    e.loops = LOOP_RPM.map((rpm) => {
      const mk = (load) => {
        const data = synthEngine(ctx.sampleRate, rpm, load), buf = ctx.createBuffer(1, data.length, ctx.sampleRate);
        buf.getChannelData(0).set(data);
        const src = ctx.createBufferSource(), g = this.gain(0);
        src.buffer = buf; src.loop = true; src.connect(g); g.connect(e.lp); src.start(0, Math.random() * buf.duration);
        return { src, g, buf };
      };
      return { rpm, on: mk(1), off: mk(0) };
    });
    // induction roar
    e.nbp = this.filter('bandpass', 500, 1.1); e.ng = this.gain(0);
    this.noiseSrc(this.white).connect(e.nbp); e.nbp.connect(e.ng); e.ng.connect(e.out);
  }

  updateEngine(rpm, throttle, load, dt) {
    if (!this.ready) return;
    const e = this.eng, t = this.ctx.currentTime, thr = clamp(throttle, 0, 1);
    e.thr = (e.thr ?? 0) + (thr - (e.thr ?? 0)) * Math.min(1, dt * 14);
    const L = LOOP_RPM, top = L.length - 1;
    let k = 0; while (k < top - 1 && rpm > L[k + 1]) k++;
    const f = clamp((rpm - L[k]) / (L[k + 1] - L[k]), 0, 1);
    e.loops.forEach((l, i) => {
      const w = i === k ? Math.cos(f * Math.PI / 2) : i === k + 1 ? Math.sin(f * Math.PI / 2) : 0;
      for (const [part, m] of [[l.on, Math.sin(e.thr * Math.PI / 2)], [l.off, Math.cos(e.thr * Math.PI / 2) * 0.75]]) {
        part.g.gain.setTargetAtTime(w * m, t, 0.02);
        if (w > 0) part.src.playbackRate.setTargetAtTime(rpm / l.rpm, t, 0.018);
      }
    });
    e.lp.frequency.setTargetAtTime(1500 + e.thr * 5200 + rpm * 0.35, t, 0.05);
    e.nbp.frequency.setTargetAtTime(280 + rpm * 0.16, t, 0.03);
    e.ng.gain.setTargetAtTime(e.thr * (0.02 + (rpm / 7600) * 0.07), t, 0.05);
    e.out.gain.setTargetAtTime(0.62 + e.thr * 0.45 + (rpm / 7600) * 0.3, t, 0.04);
    if (thr < 0.05 && rpm > 3800 && t - this.lastBackfire > 0.06 && Math.random() < dt * 9) {
      this.lastBackfire = t;
      this.backfire(0.35 + Math.random() * 0.5);
    }
  }

  backfire(v) {
    const ctx = this.ctx, t = ctx.currentTime;
    const s = ctx.createBufferSource();
    s.buffer = this.white;
    const lp = this.filter('lowpass', 900 + Math.random() * 1400, 1);
    const g = this.gain(0);
    g.gain.setValueAtTime(0, t);
    g.gain.linearRampToValueAtTime(0.45 * v, t + 0.004);
    g.gain.exponentialRampToValueAtTime(0.001, t + 0.07 + Math.random() * 0.05);
    s.connect(lp); lp.connect(g); g.connect(this.master); g.connect(this.echo);
    s.start(t, Math.random() * 2, 0.15);
  }

  // ---------- tyres ----------
  buildTyres() {
    const ty = (this.tyre = {});
    ty.src = this.noiseSrc(this.white);
    ty.b1 = this.filter('bandpass', 1150, 9);
    ty.b2 = this.filter('bandpass', 2300, 12);
    ty.b3 = this.filter('bandpass', 750, 5);
    ty.g = this.gain(0);
    ty.src.connect(ty.b1); ty.src.connect(ty.b2); ty.src.connect(ty.b3);
    ty.b1.connect(ty.g); ty.b2.connect(ty.g); ty.b3.connect(ty.g);
    // squeal tone (tyres "sing" at the grip limit)
    ty.tone = this.osc('triangle', 900);
    ty.tg = this.gain(0);
    ty.tone.connect(ty.tg);
    ty.out = this.gain(1.4);
    ty.g.connect(ty.out); ty.tg.connect(ty.out);
    ty.out.connect(this.master);
  }

  updateTyres(slip, speed) {
    if (!this.ready) return;
    const ty = this.tyre, t = this.ctx.currentTime;
    const s = clamp(slip, 0, 1) * clamp(speed / 4, 0, 1);
    ty.g.gain.setTargetAtTime(s * 0.55, t, 0.05);
    ty.tg.gain.setTargetAtTime(s * s * 0.025, t, 0.05);
    const wob = Math.sin(t * 23) * 60 + Math.random() * 40;
    ty.b1.frequency.setTargetAtTime(1000 + s * 400 + wob, t, 0.05);
    ty.tone.frequency.setTargetAtTime(820 + s * 260 + wob * 0.5, t, 0.05);
  }

  // ---------- wind, road, nitrous ----------
  buildAmbience() {
    const w = (this.wind = {});
    w.src = this.noiseSrc(this.white);
    w.lp = this.filter('lowpass', 600, 0.6);
    w.hp = this.filter('highpass', 120, 0.6);
    w.g = this.gain(0);
    w.src.connect(w.lp); w.lp.connect(w.hp); w.hp.connect(w.g); w.g.connect(this.master);

    const r = (this.road = {});
    r.src = this.noiseSrc(this.brown);
    r.lp = this.filter('lowpass', 160, 0.8);
    r.g = this.gain(0);
    r.src.connect(r.lp); r.lp.connect(r.g); r.g.connect(this.master);

    const n = (this.nos = {});
    n.src = this.noiseSrc(this.white);
    n.bp = this.filter('bandpass', 2600, 0.7);
    n.g = this.gain(0);
    n.src.connect(n.bp); n.bp.connect(n.g); n.g.connect(this.master);
    n.lg = this.gain(0); const nl = this.filter('lowpass', 210, 1.5);
    this.noiseSrc(this.brown).connect(nl); nl.connect(n.lg); n.lg.connect(this.master);
    this.wet = this.gain(0); const wh = this.filter('highpass', 2600, 0.5);
    this.noiseSrc(this.white).connect(wh); wh.connect(this.wet); this.wet.connect(this.master);
  }

  updateAmbience(speed, nitro, offRoad, camInside) {
    if (!this.ready) return;
    const t = this.ctx.currentTime;
    const v = speed / 80;
    this.wind.g.gain.setTargetAtTime(clamp(v * v, 0, 1.2) * (camInside ? 0.18 : 0.32), t, 0.1);
    this.wind.lp.frequency.setTargetAtTime(400 + speed * 18, t, 0.1);
    this.road.g.gain.setTargetAtTime(clamp(speed / 50, 0, 1) * (0.35 + offRoad * 0.6), t, 0.1);
    this.road.lp.frequency.setTargetAtTime(110 + speed * 2 + offRoad * 200, t, 0.1);
    this.nos.g.gain.setTargetAtTime(nitro ? 0.17 : 0, t, 0.06);
    this.nos.lg.gain.setTargetAtTime(nitro ? 1.1 : 0, t, 0.09);
    this.wet.gain.setTargetAtTime(clamp(speed / 70, 0, 1) * 0.05, t, 0.1);
    this.nos.bp.frequency.setTargetAtTime(nitro ? 2200 + Math.random() * 800 : 2600, t, 0.05);
  }

  // ---------- opponents and police ----------
  buildRemoteEngine() {
    const v = {}, loop = this.eng.loops[3];
    v.src = this.ctx.createBufferSource(); v.src.buffer = loop.on.buf; v.src.loop = true;
    v.rpm = loop.rpm;
    v.lp = this.filter('lowpass', 1200, 0.8);
    v.g = this.gain(0);
    v.pan = this.ctx.createStereoPanner ? this.ctx.createStereoPanner() : this.gain(1);
    v.src.connect(v.lp); v.lp.connect(v.g); v.g.connect(v.pan); v.pan.connect(this.master); v.g.connect(this.echo);
    v.src.start(0, Math.random() * loop.on.buf.duration);
    return v;
  }

  silence(i) {
    if (!this.ready) return;
    const t = this.ctx.currentTime, s = this.sirens[i - (this.voices.length - this.sirens.length)];
    this.voices[i]?.g.gain.setTargetAtTime(0, t, 0.1);
    s?.g.gain.setTargetAtTime(0, t, 0.25);
  }

  updateRemote(i, rpm, throttle, dist, pan, radialVel) {
    if (!this.ready || !this.voices[i]) return;
    const v = this.voices[i], t = this.ctx.currentTime;
    v.src.playbackRate.setTargetAtTime((rpm / v.rpm) * this.doppler(radialVel), t, 0.03);
    v.g.gain.setTargetAtTime((0.75 / (1 + Math.pow(dist / 9, 1.5))) * (0.5 + throttle * 0.5), t, 0.05);
    v.lp.frequency.setTargetAtTime(500 + throttle * 1500 + 5000 / (1 + dist / 18), t, 0.05);
    if (v.pan.pan) v.pan.pan.setTargetAtTime(clamp(pan, -0.9, 0.9), t, 0.05);
  }

  // radialVel > 0 means the source is approaching
  doppler(radialVel) { return clamp(343 / (343 - radialVel), 0.7, 1.4); }

  buildSiren(i) {
    const s = { phase: i * 1.7, o: this.osc('sawtooth', 700), g: this.gain(0) };
    const horn = this.filter('bandpass', 1250, 0.9), lp = this.filter('lowpass', 3200, 0.5);
    s.pan = this.ctx.createStereoPanner ? this.ctx.createStereoPanner() : this.gain(1);
    s.o.connect(horn); horn.connect(lp); lp.connect(s.g); s.g.connect(s.pan); s.pan.connect(this.master); s.g.connect(this.echo);
    return s;
  }

  updateSiren(i, dist, pan, radialVel) {
    if (!this.ready || !this.sirens[i]) return;
    const s = this.sirens[i], t = this.ctx.currentTime;
    // slow wail from a distance, quick yelp when close
    const yelp = dist < 28, p = (t * (yelp ? 3.2 : 0.24) + s.phase) % 1;
    const sweep = p < 0.42 ? Math.sin((p / 0.42) * Math.PI / 2) : Math.cos(((p - 0.42) / 0.58) * Math.PI / 2);
    s.o.frequency.setTargetAtTime((610 + 820 * sweep) * this.doppler(radialVel), t, 0.02);
    s.g.gain.setTargetAtTime(0.3 / (1 + Math.pow(dist / 26, 1.35)), t, 0.08);
    if (s.pan.pan) s.pan.pan.setTargetAtTime(clamp(pan, -0.85, 0.85), t, 0.05);
  }

  // ---------- one-shots ----------
  crash(intensity) {
    if (!this.ready) return;
    const ctx = this.ctx, t = ctx.currentTime;
    const k = clamp(intensity, 0.05, 1);
    // body thump
    const o = ctx.createOscillator();
    o.type = 'sine';
    o.frequency.setValueAtTime(110, t);
    o.frequency.exponentialRampToValueAtTime(38, t + 0.25);
    const og = this.gain(0);
    og.gain.linearRampToValueAtTime(0.9 * k, t + 0.005);
    og.gain.exponentialRampToValueAtTime(0.001, t + 0.35);
    o.connect(og); og.connect(this.master);
    o.start(t); o.stop(t + 0.4);
    // crunch
    const s = ctx.createBufferSource();
    s.buffer = this.white;
    const lp = this.filter('lowpass', 1800 + k * 3000, 0.8);
    const sg = this.gain(0);
    sg.gain.linearRampToValueAtTime(0.7 * k, t + 0.004);
    sg.gain.exponentialRampToValueAtTime(0.001, t + 0.25 + k * 0.35);
    s.connect(lp); lp.connect(sg); sg.connect(this.master);
    s.start(t, Math.random() * 2, 0.8);
    // metallic ring
    for (let i = 0; i < 3; i++) {
      const m = ctx.createOscillator();
      m.type = 'square';
      m.frequency.value = 380 + Math.random() * 900;
      const bp = this.filter('bandpass', m.frequency.value, 18);
      const mg = this.gain(0);
      mg.gain.linearRampToValueAtTime(0.25 * k, t + 0.003);
      mg.gain.exponentialRampToValueAtTime(0.0005, t + 0.2 + Math.random() * 0.3);
      m.connect(bp); bp.connect(mg); mg.connect(this.master);
      m.start(t); m.stop(t + 0.6);
    }
  }

  scrape(intensity) {
    if (!this.ready) return;
    const ctx = this.ctx, t = ctx.currentTime;
    const s = ctx.createBufferSource();
    s.buffer = this.white;
    const bp = this.filter('bandpass', 1800 + Math.random() * 1500, 3);
    const g = this.gain(0);
    g.gain.linearRampToValueAtTime(0.18 * clamp(intensity, 0, 1), t + 0.01);
    g.gain.exponentialRampToValueAtTime(0.001, t + 0.12);
    s.connect(bp); bp.connect(g); g.connect(this.master);
    s.start(t, Math.random() * 2, 0.2);
  }

  shift(up) {
    if (!this.ready) return;
    const ctx = this.ctx, t = ctx.currentTime;
    if (up) {
      // turbo blow-off valve
      const s = ctx.createBufferSource();
      s.buffer = this.white;
      const hp = this.filter('bandpass', 3800, 1.2);
      hp.frequency.setValueAtTime(4500, t);
      hp.frequency.exponentialRampToValueAtTime(1600, t + 0.35);
      const g = this.gain(0);
      g.gain.linearRampToValueAtTime(0.22, t + 0.01);
      g.gain.exponentialRampToValueAtTime(0.001, t + 0.4);
      s.connect(hp); hp.connect(g); g.connect(this.master);
      s.start(t, Math.random() * 2, 0.5);
    }
    // gearbox clunk
    const o = ctx.createOscillator();
    o.type = 'triangle';
    o.frequency.value = up ? 140 : 180;
    const og = this.gain(0);
    og.gain.linearRampToValueAtTime(0.18, t + 0.003);
    og.gain.exponentialRampToValueAtTime(0.001, t + 0.06);
    o.connect(og); og.connect(this.master);
    o.start(t); o.stop(t + 0.1);
  }

  beep(high) {
    if (!this.ready) return;
    const ctx = this.ctx, t = ctx.currentTime;
    const o = ctx.createOscillator();
    o.type = 'square';
    o.frequency.value = high ? 1320 : 660;
    const g = this.gain(0);
    g.gain.linearRampToValueAtTime(0.18, t + 0.01);
    g.gain.setValueAtTime(0.18, t + (high ? 0.6 : 0.25));
    g.gain.exponentialRampToValueAtTime(0.001, t + (high ? 0.8 : 0.35));
    const lp = this.filter('lowpass', 3000, 1);
    o.connect(lp); lp.connect(g); g.connect(this.master);
    o.start(t); o.stop(t + 1);
  }
}
