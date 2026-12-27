import { MoodId, MusicCue, MusicScene, createEngine, moodOf } from '../../src/audio/music';

// The music, without a loudspeaker: the band plays into a stand-in for the browser's audio
// engine that checks every instruction it is given (times, levels, pitches) and writes the notes
// down. What is checked: nothing is asked that a browser would refuse; every note is in the
// scale of its mood; each voice stays in its range; how many notes sound at once.

const SCALES: Record<string, number[]> = { ionian: [0, 2, 4, 5, 7, 9, 11], lydian: [0, 2, 4, 6, 7, 9, 11], dorian: [0, 2, 3, 5, 7, 9, 10], mixolydian: [0, 2, 4, 5, 7, 9, 10], aeolian: [0, 2, 3, 5, 7, 8, 10] };
const MODE: Record<MoodId, [string, boolean]> = { dawn: ['ionian', false], day: ['lydian', false], midday: ['lydian', false], afternoon: ['mixolydian', false], fest: ['ionian', false], dusk: ['ionian', false], night: ['aeolian', true], snow: ['ionian', false], rain: ['dorian', true], storm: ['aeolian', true], summer: ['ionian', false] };
const NAMES = ['C', 'C#', 'D', 'Eb', 'E', 'F', 'F#', 'G', 'Ab', 'A', 'Bb', 'B'];
const name = (m: number) => `${NAMES[((m % 12) + 12) % 12]}${Math.floor(m / 12) - 1}`;

let faults: string[] = [];
const bad = (what: string) => {
  if (faults.length < 12) faults.push(what);
};
const okTime = (t: number, what: string) => {
  if (!Number.isFinite(t) || t < 0) bad(`${what}: time ${t}`);
};

class Param {
  value = 0;
  private last = -1;
  constructor(private what: string) {}
  private at(t: number): void {
    okTime(t, this.what);
    this.last = Math.max(this.last, t);
  }
  setValueAtTime(v: number, t: number) {
    if (!Number.isFinite(v)) bad(`${this.what}: value ${v}`);
    this.at(t);
    return this;
  }
  linearRampToValueAtTime(v: number, t: number) {
    if (!Number.isFinite(v)) bad(`${this.what}: ramp to ${v}`);
    if (t < this.last - 1e-9) bad(`${this.what}: ramp ends at ${t.toFixed(3)}, before the event at ${this.last.toFixed(3)}`);
    this.at(t);
    return this;
  }
  exponentialRampToValueAtTime(v: number, t: number) {
    if (!(v > 0)) bad(`${this.what}: exponential ramp to ${v}`);
    if (t < this.last - 1e-9) bad(`${this.what}: ramp ends at ${t.toFixed(3)}, before the event at ${this.last.toFixed(3)}`);
    this.at(t);
    return this;
  }
  setTargetAtTime(v: number, t: number, k: number) {
    if (!Number.isFinite(v) || !(k > 0)) bad(`${this.what}: target ${v} over ${k}`);
    okTime(t, this.what);
    return this;
  }
  cancelScheduledValues(t: number) {
    okTime(t, this.what);
    return this;
  }
}

let sounding: [number, number][] = [];
class Node {
  gain = new Param('gain');
  frequency = new Param('frequency');
  detune = new Param('detune');
  Q = new Param('Q');
  pan = new Param('pan');
  delayTime = new Param('delay');
  threshold = new Param('threshold');
  knee = new Param('knee');
  ratio = new Param('ratio');
  attack = new Param('attack');
  release = new Param('release');
  type = '';
  buffer: unknown = null;
  protected began = -1;
  connect<T>(to: T): T {
    if (!to) bad('connected to nothing');
    return to;
  }
  start(t: number) {
    okTime(t, 'start');
    this.began = t;
    if (!(this.frequency.value > 0 && this.frequency.value < 11000)) bad(`oscillator at ${this.frequency.value} Hz`);
  }
  stop(t: number) {
    okTime(t, 'stop');
    if (this.began < 0 || t <= this.began) bad(`stops at ${t} having started at ${this.began}`);
    sounding.push([this.began, t]);
  }
}
/** a stretch of recorded noise being played: no pitch of its own */
class Source extends Node {
  start(t: number) {
    okTime(t, 'start');
    this.began = t;
  }
}
const fake = () => {
  const ctx = {
    currentTime: 0,
    sampleRate: 22050,
    destination: new Node(),
    createGain: () => new Node(),
    createOscillator: () => new Node(),
    createBiquadFilter: () => new Node(),
    createConvolver: () => new Node(),
    createDelay: () => new Node(),
    createDynamicsCompressor: () => new Node(),
    createStereoPanner: () => new Node(),
    createBufferSource: () => new Source(),
    createBuffer: (ch: number, n: number) => ({ getChannelData: () => new Float32Array(n), numberOfChannels: ch }),
  };
  return ctx as unknown as BaseAudioContext & { currentTime: number };
};

const moods: MoodId[] = ['dawn', 'day', 'midday', 'afternoon', 'dusk', 'night', 'snow', 'rain', 'storm', 'summer', 'fest'];
const minutes = Number(process.argv[2] ?? 20);
console.log(`each mood for ${minutes} minutes, in every key:`);
for (const mood of moods) {
  faults = [];
  sounding = [];
  const by = new Map<string, { n: number; lo: number; hi: number; out: number }>();
  let sections = 0;
  let most = 0;
  for (let key = 0; key < 12; key++) {
    sounding = [];
    const ctx = fake();
    const pcs = new Set(SCALES[MODE[mood][0]].map((s) => (key + (MODE[mood][1] ? 9 : 0) + s) % 12));
    const e = createEngine(ctx, (voice, midi) => {
      const v = by.get(voice) ?? { n: 0, lo: 999, hi: -999, out: 0 };
      v.n++;
      v.lo = Math.min(v.lo, midi);
      v.hi = Math.max(v.hi, midi);
      if (!pcs.has(((midi % 12) + 12) % 12)) v.out++;
      by.set(voice, v);
    });
    e.want(mood, key, 1);
    e.begin(0.1);
    const span = (minutes * 60) / 12;
    // as the game does it: a little at a time, the clock moving on
    for (let t = 0; t < span; t += 0.05) {
      ctx.currentTime = t;
      e.advance(t + 0.4);
    }
    sections += e.section;
    // how many oscillators are going at once, at the worst moment
    const edges = sounding.flatMap(([a, b]) => [[a, 1], [b, -1]] as [number, number][]).sort((x, y) => x[0] - y[0] || x[1] - y[1]);
    let now = 0;
    for (const [, d] of edges) {
      now += d;
      most = Math.max(most, now);
    }
  }
  const voices = [...by].map(([v, s]) => `${v} ${Math.round(s.n / minutes)}/min ${name(s.lo)}–${name(s.hi)}${s.out ? ` (${s.out} OUT OF SCALE)` : ''}`).join(' · ');
  console.log(`  ${mood.padEnd(7)} ${voices}`);
  console.log(`          ${sections} sections · at most ${most} oscillators at once${faults.length ? ` · FAULTS: ${faults.join('; ')}` : ' · nothing a browser would refuse'}`);
}

// a day and what it does to the music
console.log('\nthe mood by hour and weather:');
const base: MusicScene = { hour: 12, day: 3, summer: false, night: false, wind: 0.2, rain: 0, snow: 0, cloud: 0.2 };
const cases: [string, Partial<MusicScene>][] = [
  ['7:15, clear', { hour: 7.25 }],
  ['9:00, clear', { hour: 9 }],
  ['11:00, clear', { hour: 11 }],
  ['14:30, clear', { hour: 14.5 }],
  ['11:00, snowing', { hour: 11, snow: 0.5 }],
  ['11:00, rain in the valley', { hour: 11, rain: 0.4 }],
  ['11:00, snowstorm', { hour: 11, snow: 0.6, wind: 0.6 }],
  ['11:00, gale, dry', { hour: 11, wind: 0.8 }],
  ['16:30, clear', { hour: 16.5 }],
  ['21:00', { hour: 21, night: true }],
  ['21:00, snowing', { hour: 21, night: true, snow: 0.5 }],
  ['summer, 9:30', { hour: 9.5, summer: true }],
  ['summer, 11:00', { hour: 11, summer: true }],
  ['summer, 16:15', { hour: 16.25, summer: true }],
  ['summer, 17:00', { hour: 17, summer: true }],
];
for (const [label, s] of cases) console.log(`  ${label.padEnd(28)} ${moodOf({ ...base, ...s })}`);

// one sitting: the moods change under a band that keeps playing, and events cut in
faults = [];
sounding = [];
{
  const ctx = fake();
  const seen: string[] = [];
  const e = createEngine(ctx);
  const plan: [number, MoodId, number][] = [[0, 'dawn', 0], [40, 'day', 0], [70, 'midday', 0], [100, 'afternoon', 0], [130, 'snow', 0], [160, 'storm', 0], [220, 'dusk', 0], [280, 'night', 0], [340, 'night', 5], [380, 'summer', 5], [420, 'fest', 5]];
  const cues: [number, MusicCue][] = [[30, 'open'], [70, 'goal'], [150, 'slide'], [250, 'close'], [345, 'season']];
  e.want('dawn', 0, 1);
  e.begin(0.1);
  let was = '';
  for (let t = 0; t < 460; t += 0.05) {
    ctx.currentTime = t;
    for (const [at, m, k] of plan) if (Math.abs(t - at) < 0.026) e.want(m, k, 1 - (at % 3) * 0.1);
    for (const [at, c] of cues) if (Math.abs(t - at) < 0.026) e.cue(c, t + 0.06);
    e.advance(t + 0.4);
    if (e.mood !== was) {
      was = e.mood;
      seen.push(`${Math.round(t)} s ${e.mood}`);
    }
  }
  console.log(`\none sitting of 460 s, asked for ${plan.map(([at, m]) => `${at} s ${m}`).join(', ')}`);
  console.log(`  played: ${seen.join(', ')}`);
  console.log(`  events ${e.counts.cue} of ${cues.length}${faults.length ? ` · FAULTS: ${faults.join('; ')}` : ' · nothing a browser would refuse'}`);
}
