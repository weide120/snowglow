/**
 * Sound made on the spot, with nothing to download: wind that follows the weather, rain, a bird
 * or a cowbell in summer, and a few small sounds for the hands (a tick, a thud when something is
 * built, a chime for a goal). It starts with the first click or key, as browsers require.
 */
export interface SoundScene {
  /** 0 calm .. 1 storm */
  wind: number;
  /** rain falling where the view is, 0..1 */
  rain: number;
  /** snow falling where the view is, 0..1 */
  snow: number;
  /** how far out the view is, 0 among the trees .. 1 the whole mountain */
  far: number;
  summer: boolean;
  night: boolean;
}

export type SoundName = 'tick' | 'build' | 'goal' | 'season' | 'undo' | 'slide' | 'blast';

export interface Sound {
  readonly on: boolean;
  setOn(on: boolean): void;
  update(dt: number, s: SoundScene): void;
  play(name: SoundName): void;
  /** for checks: what the layers are set to */
  readonly levels: { state: string; wind: number; rain: number; master: number };
}

const KEY = 'alpenglow.sound';

export function createSound(): Sound {
  let on = true;
  try {
    on = localStorage.getItem(KEY) !== '0';
  } catch {
    /* private windows: sound simply starts on */
  }
  let ctx: AudioContext | null = null;
  let master: GainNode;
  let windGain: GainNode;
  let windBand: BiquadFilterNode;
  let gustGain: GainNode;
  let rainGain: GainNode;
  let nextCall = 4;
  let pink: AudioBuffer | null = null;
  const levels = { state: 'not started', wind: 0, rain: 0, master: 0 };

  const noise = (c: AudioContext, seconds: number, pink: boolean): AudioBuffer => {
    const buf = c.createBuffer(1, Math.floor(c.sampleRate * seconds), c.sampleRate);
    const d = buf.getChannelData(0);
    let b0 = 0;
    let b1 = 0;
    let b2 = 0;
    for (let i = 0; i < d.length; i++) {
      const w = Math.random() * 2 - 1;
      if (pink) {
        // a cheap pink filter: three leaky sums
        b0 = 0.997 * b0 + w * 0.03;
        b1 = 0.985 * b1 + w * 0.09;
        b2 = 0.95 * b2 + w * 0.17;
        d[i] = (b0 + b1 + b2 + w * 0.05) * 0.9;
      } else d[i] = w;
    }
    return buf;
  };

  const start = () => {
    if (ctx || !on) return;
    const AC = window.AudioContext ?? (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
    if (!AC) return;
    try {
      ctx = new AC();
    } catch {
      return;
    }
    const c = ctx;
    master = c.createGain();
    master.gain.value = 0;
    master.connect(c.destination);
    master.gain.linearRampToValueAtTime(0.6, c.currentTime + 2.5);

    // wind: pink noise through a band that wanders, and a thinner whistle on top for the gusts
    const pinkSrc = c.createBufferSource();
    pink = noise(c, 5, true);
    pinkSrc.buffer = pink;
    pinkSrc.loop = true;
    windBand = c.createBiquadFilter();
    windBand.type = 'bandpass';
    windBand.frequency.value = 380;
    windBand.Q.value = 0.55;
    windGain = c.createGain();
    windGain.gain.value = 0;
    pinkSrc.connect(windBand).connect(windGain).connect(master);
    const whistle = c.createBiquadFilter();
    whistle.type = 'bandpass';
    whistle.frequency.value = 1150;
    whistle.Q.value = 5;
    gustGain = c.createGain();
    gustGain.gain.value = 0;
    pinkSrc.connect(whistle).connect(gustGain).connect(master);
    // slow swells, so the wind breathes instead of hissing
    const lfo = c.createOscillator();
    lfo.frequency.value = 0.11;
    const lfoDepth = c.createGain();
    lfoDepth.gain.value = 130;
    lfo.connect(lfoDepth).connect(windBand.frequency);
    lfo.start();
    pinkSrc.start();

    // rain: bright noise
    const whiteSrc = c.createBufferSource();
    whiteSrc.buffer = noise(c, 3, false);
    whiteSrc.loop = true;
    const hi = c.createBiquadFilter();
    hi.type = 'highpass';
    hi.frequency.value = 2400;
    const lo = c.createBiquadFilter();
    lo.type = 'lowpass';
    lo.frequency.value = 9000;
    rainGain = c.createGain();
    rainGain.gain.value = 0;
    whiteSrc.connect(hi).connect(lo).connect(rainGain).connect(master);
    whiteSrc.start();
  };

  /** One short voice: a tone that glides and dies away. */
  const tone = (type: OscillatorType, f0: number, f1: number, at: number, len: number, gain: number, attack = 0.005) => {
    if (!ctx) return;
    const c = ctx;
    const o = c.createOscillator();
    o.type = type;
    const t = c.currentTime + at;
    o.frequency.setValueAtTime(f0, t);
    if (f1 !== f0) o.frequency.exponentialRampToValueAtTime(Math.max(20, f1), t + len);
    const g = c.createGain();
    g.gain.setValueAtTime(0.0001, t);
    g.gain.linearRampToValueAtTime(gain, t + attack);
    g.gain.exponentialRampToValueAtTime(0.0001, t + len);
    o.connect(g).connect(master);
    o.start(t);
    o.stop(t + len + 0.05);
  };

  /** A roll of thunder from the mountain: low noise that swells, opens and dies away. */
  const rumble = (at: number, len: number, gain: number) => {
    if (!ctx || !pink) return;
    const c = ctx;
    const t = c.currentTime + at;
    const src = c.createBufferSource();
    src.buffer = pink;
    src.loop = true;
    const lp = c.createBiquadFilter();
    lp.type = 'lowpass';
    lp.frequency.setValueAtTime(70, t);
    lp.frequency.linearRampToValueAtTime(380, t + len * 0.35);
    lp.frequency.linearRampToValueAtTime(70, t + len);
    const g = c.createGain();
    g.gain.setValueAtTime(0.0001, t);
    g.gain.linearRampToValueAtTime(gain, t + len * 0.22);
    g.gain.exponentialRampToValueAtTime(0.0001, t + len);
    src.connect(lp).connect(g).connect(master);
    src.start(t, Math.random() * 3);
    src.stop(t + len + 0.1);
  };

  const bird = () => {
    const base = 2600 + Math.random() * 1700;
    const n = 2 + Math.floor(Math.random() * 3);
    for (let i = 0; i < n; i++) tone('sine', base * (1 + Math.random() * 0.12), base * (0.82 + Math.random() * 0.3), i * 0.13, 0.09, 0.018);
  };
  const bell = () => {
    // a cow somewhere below: two dull partials, struck a couple of times
    const f = 620 + Math.random() * 260;
    const n = 1 + Math.floor(Math.random() * 3);
    for (let i = 0; i < n; i++) {
      const at = i * (0.22 + Math.random() * 0.12);
      tone('triangle', f, f, at, 0.5, 0.02, 0.002);
      tone('sine', f * 2.76, f * 2.76, at, 0.28, 0.009, 0.002);
    }
  };

  const play = (name: SoundName) => {
    if (!on) return;
    start();
    if (!ctx || ctx.state !== 'running') return;
    if (name === 'tick') tone('sine', 1500, 1100, 0, 0.045, 0.035, 0.002);
    else if (name === 'undo') tone('sine', 700, 420, 0, 0.14, 0.04);
    else if (name === 'build') {
      tone('sine', 150, 52, 0, 0.26, 0.22, 0.004);
      tone('triangle', 420, 240, 0.01, 0.09, 0.05, 0.002);
    } else if (name === 'goal') [523.25, 659.25, 783.99, 1046.5].forEach((f, i) => tone('triangle', f, f, i * 0.11, 0.7, 0.07, 0.01));
    else if (name === 'season') [392, 493.88, 587.33].forEach((f, i) => tone('sine', f, f, i * 0.05, 1.6, 0.05, 0.08));
    else if (name === 'slide') {
      // the crack as the slab lets go, then the roar
      tone('triangle', 190, 60, 0, 0.35, 0.16, 0.003);
      rumble(0.1, 7.5, 0.5);
    } else if (name === 'blast') {
      tone('sine', 120, 38, 0, 0.5, 0.3, 0.002);
      tone('square', 900, 200, 0, 0.06, 0.04, 0.001);
      rumble(0.25, 5.5, 0.34);
    }
  };

  // browsers allow sound only after a gesture
  const wake = () => {
    if (!on) return;
    start();
    if (ctx && ctx.state === 'suspended') void ctx.resume();
  };
  addEventListener('pointerdown', wake, { passive: true });
  addEventListener('keydown', wake);
  document.addEventListener('visibilitychange', () => {
    if (!ctx) return;
    if (document.visibilityState === 'hidden') void ctx.suspend();
    else if (on) void ctx.resume();
  });

  return {
    get on() {
      return on;
    },
    levels,
    setOn(v) {
      on = v;
      try {
        localStorage.setItem(KEY, v ? '1' : '0');
      } catch {
        /* not kept, then */
      }
      if (v) wake();
      else if (ctx) void ctx.suspend();
    },
    play,
    update(dt, s) {
      levels.state = ctx ? ctx.state : 'not started';
      if (!ctx || ctx.state !== 'running') return;
      const t = ctx.currentTime;
      // from far out the wind is what there is to hear; among the trees it is quieter unless it blows
      const wind = 0.035 + s.far * 0.05 + s.wind * s.wind * 0.42 + s.wind * 0.08 + s.snow * 0.03;
      const rain = s.rain * (0.13 - s.far * 0.06);
      windGain.gain.setTargetAtTime(wind, t, 0.8);
      gustGain.gain.setTargetAtTime(Math.max(0, s.wind - 0.35) * 0.09, t, 1.2);
      windBand.frequency.setTargetAtTime(340 + s.wind * 520, t, 1.5);
      rainGain.gain.setTargetAtTime(rain, t, 0.6);
      levels.wind = wind;
      levels.rain = rain;
      levels.master = master.gain.value;
      // summer days have a few voices of their own, when it is calm and dry
      nextCall -= dt;
      if (nextCall <= 0) {
        nextCall = 3 + Math.random() * 7;
        if (s.summer && !s.night && s.rain < 0.05 && s.wind < 0.45 && s.far < 0.75) (Math.random() < 0.7 ? bird : bell)();
      }
    },
  };
}
