// Procedural (synthesised) car audio – no sample files needed.
// Engine = multi-oscillator V8 model locked to RPM, with distortion, throttle-dependent
// filtering, intake roar and burble. Plus tyre screech, wind, road rumble, nitrous,
// collisions, gear-shift blow-off, backfires and distant opponent engines with doppler.

const clamp = (v, a, b) => (v < a ? a : v > b ? b : v);

export class AudioSys {
  constructor() {
    this.ctx = null;
    this.muted = false;
    this.ready = false;
    this.voices = [];
    this.lastBackfire = 0;
  }

  init(aiCount) {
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
    this.distCurve = this.makeDistortion(2.6);

    this.buildEngine();
    this.buildTyres();
    this.buildAmbience();
    for (let i = 0; i < aiCount; i++) this.voices.push(this.buildRemoteEngine());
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

  makeDistortion(k) {
    const n = 2048, c = new Float32Array(n);
    for (let i = 0; i < n; i++) {
      const x = (i / (n - 1)) * 2 - 1;
      c[i] = Math.tanh(k * x) / Math.tanh(k);
    }
    return c;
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
    const ctx = this.ctx;
    const e = (this.eng = {});
    e.mix = this.gain(1);

    // harmonic stack (frequencies set from rpm each frame)
    e.o1 = this.osc('sawtooth', 60);  e.g1 = this.gain(0.32);  // firing frequency
    e.o2 = this.osc('square', 30);    e.g2 = this.gain(0.18);  // half order – V8 lope
    e.o3 = this.osc('sine', 15);      e.g3 = this.gain(0.55);  // crank rumble
    e.o4 = this.osc('triangle', 120); e.g4 = this.gain(0.12);  // 2nd harmonic
    e.o5 = this.osc('sawtooth', 61.3); e.g5 = this.gain(0.14); // detuned bank -> thickness
    [[e.o1, e.g1], [e.o2, e.g2], [e.o3, e.g3], [e.o4, e.g4], [e.o5, e.g5]].forEach(([o, g]) => { o.connect(g); g.connect(e.mix); });

    // amplitude modulation for uneven firing burble
    e.am = this.gain(0.75);
    e.lfo = this.osc('sine', 15);
    e.lfoDepth = this.gain(0.25);
    e.lfo.connect(e.lfoDepth);
    e.lfoDepth.connect(e.am.gain);
    e.mix.connect(e.am);

    e.shaper = ctx.createWaveShaper();
    e.shaper.curve = this.distCurve;
    e.shaper.oversample = '2x';
    e.pre = this.gain(0.9);
    e.am.connect(e.pre);
    e.pre.connect(e.shaper);

    e.lp = this.filter('lowpass', 900, 2.2);
    e.hp = this.filter('highpass', 28, 0.7);
    e.body = this.filter('peaking', 180, 1.2);
    e.body.gain.value = 5;
    e.shaper.connect(e.lp);
    e.lp.connect(e.body);
    e.body.connect(e.hp);

    // intake / induction roar
    e.noise = this.noiseSrc(this.white);
    e.nbp = this.filter('bandpass', 400, 1.4);
    e.ng = this.gain(0);
    e.noise.connect(e.nbp);
    e.nbp.connect(e.ng);

    e.out = this.gain(0.0);
    e.hp.connect(e.out);
    e.ng.connect(e.out);
    e.out.connect(this.master);
  }

  updateEngine(rpm, throttle, load, dt) {
    if (!this.ready) return;
    const e = this.eng, t = this.ctx.currentTime, tc = 0.025;
    const f = (rpm / 60) * 4; // V8 firing frequency
    const jitter = 1 + (Math.random() - 0.5) * 0.012 * (1 - rpm / 8000);
    e.o1.frequency.setTargetAtTime(f * jitter, t, tc);
    e.o5.frequency.setTargetAtTime(f * 1.012, t, tc);
    e.o2.frequency.setTargetAtTime(f * 0.5, t, tc);
    e.o3.frequency.setTargetAtTime(f * 0.25, t, tc);
    e.o4.frequency.setTargetAtTime(f * 2, t, tc);
    e.lfo.frequency.setTargetAtTime(f * 0.25, t, tc);
    e.lfoDepth.gain.setTargetAtTime(0.32 * (1 - rpm / 9000), t, 0.05);

    const thr = clamp(throttle, 0, 1);
    e.lp.frequency.setTargetAtTime(350 + thr * 2400 + rpm * 0.32 + load * 400, t, 0.04);
    e.pre.gain.setTargetAtTime(0.55 + thr * 0.9, t, 0.04);
    e.nbp.frequency.setTargetAtTime(f * 3.2, t, tc);
    e.ng.gain.setTargetAtTime(thr * (0.05 + rpm / 7600 * 0.12), t, 0.05);
    e.out.gain.setTargetAtTime(0.22 + thr * 0.22 + (rpm / 7600) * 0.12, t, 0.04);

    // decel crackle / backfire on overrun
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
    s.connect(lp); lp.connect(g); g.connect(this.master);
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
  }

  updateAmbience(speed, nitro, offRoad, camInside) {
    if (!this.ready) return;
    const t = this.ctx.currentTime;
    const v = speed / 80;
    this.wind.g.gain.setTargetAtTime(clamp(v * v, 0, 1.2) * (camInside ? 0.18 : 0.32), t, 0.1);
    this.wind.lp.frequency.setTargetAtTime(400 + speed * 18, t, 0.1);
    this.road.g.gain.setTargetAtTime(clamp(speed / 50, 0, 1) * (0.35 + offRoad * 0.6), t, 0.1);
    this.road.lp.frequency.setTargetAtTime(110 + speed * 2 + offRoad * 200, t, 0.1);
    this.nos.g.gain.setTargetAtTime(nitro ? 0.22 : 0, t, 0.06);
    this.nos.bp.frequency.setTargetAtTime(nitro ? 2200 + Math.random() * 800 : 2600, t, 0.05);
  }

  // ---------- opponent engines ----------
  buildRemoteEngine() {
    const v = {};
    v.o1 = this.osc('sawtooth', 60);
    v.o2 = this.osc('square', 30);
    v.g2 = this.gain(0.45);
    v.lp = this.filter('lowpass', 1200, 1.5);
    v.g = this.gain(0);
    v.pan = this.ctx.createStereoPanner ? this.ctx.createStereoPanner() : null;
    v.o1.connect(v.lp); v.o2.connect(v.g2); v.g2.connect(v.lp);
    v.lp.connect(v.g);
    if (v.pan) { v.g.connect(v.pan); v.pan.connect(this.master); } else v.g.connect(this.master);
    return v;
  }

  updateRemote(i, rpm, throttle, dist, pan, radialVel) {
    if (!this.ready || !this.voices[i]) return;
    const v = this.voices[i], t = this.ctx.currentTime;
    const doppler = clamp(343 / (343 - radialVel), 0.7, 1.4);
    const f = (rpm / 60) * 4 * doppler;
    v.o1.frequency.setTargetAtTime(f, t, 0.03);
    v.o2.frequency.setTargetAtTime(f * 0.5, t, 0.03);
    const g = (0.22 / (1 + Math.pow(dist / 10, 1.6))) * (0.45 + throttle * 0.55);
    v.g.gain.setTargetAtTime(g, t, 0.05);
    v.lp.frequency.setTargetAtTime(500 + throttle * 1500 + 3000 / (1 + dist / 20), t, 0.05);
    if (v.pan) v.pan.pan.setTargetAtTime(clamp(pan, -0.9, 0.9), t, 0.05);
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
