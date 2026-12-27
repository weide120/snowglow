/**
 * Background music, composed as it plays: nothing is downloaded and no two days sound the same.
 *
 * A small band of synthesised voices (a soft pad, a bass, a plucked string, high bells and a
 * flute, horn or accordion that carries a tune, and a little percussion) plays eight-bar
 * sections. What they play is set by a mood, and the mood follows the game: the hour, the weather
 * (snowfall, rain, storm, and a darker tone under cloud) and the season. A fine day picks up as
 * it goes: slow at first light, the calm piece through the early morning, a lighter one with a
 * pulse from mid-morning, a dance beat with the accordion in the afternoon, then the horn at
 * dusk. Summer begins with a waltz and strikes up a polka before noon. The key moves up a fourth
 * every day. Events cut in over the top: a fanfare for a goal, a swell at the turn of a season, a
 * dark drone when an avalanche comes down, an alphorn call when the lifts open.
 */
export type MoodId = 'dawn' | 'day' | 'midday' | 'afternoon' | 'dusk' | 'night' | 'snow' | 'rain' | 'storm' | 'summer' | 'fest';
export type MusicCue = 'goal' | 'season' | 'slide' | 'open' | 'close';

export interface MusicScene {
  hour: number;
  day: number;
  summer: boolean;
  night: boolean;
  /** 0 calm .. 1 storm */
  wind: number;
  /** falling where the view is, 0..1 */
  rain: number;
  snow: number;
  /** cloud cover, 0..1 */
  cloud: number;
}

export interface MusicLevels {
  peak: number;
  rms: number;
  /** notes played, by voice */
  notes: Record<string, number>;
  /** share of the tune's and the bells' notes that lie in the scale of the mood */
  inScale: number;
  /** share of the energy below about 180 Hz and above about 2.5 kHz */
  low: number;
  high: number;
  /** the loudest and the quietest second, as RMS */
  loudest: number;
  quietest: number;
}

export interface Music {
  readonly on: boolean;
  setOn(on: boolean): void;
  update(dt: number, s: MusicScene): void;
  /** Play something for an event. False when the music is not playing, so that a plain chime can stand in. */
  cue(name: MusicCue): boolean;
  /** for checks: what is playing */
  readonly state: { ctx: string; mood: string; wanted: string; key: number; section: number; notes: number };
  /** for checks: render `seconds` of a mood off-line and measure it */
  measure(mood: MoodId, seconds: number, cue?: MusicCue): Promise<MusicLevels>;
}

const MODES = {
  ionian: [0, 2, 4, 5, 7, 9, 11],
  lydian: [0, 2, 4, 6, 7, 9, 11],
  dorian: [0, 2, 3, 5, 7, 9, 10],
  mixolydian: [0, 2, 4, 5, 7, 9, 10],
  aeolian: [0, 2, 3, 5, 7, 8, 10],
};

interface MoodDef {
  mode: keyof typeof MODES;
  /** played on the relative minor of the day's key */
  minor: boolean;
  bpm: number;
  beats: number;
  /** bars a chord lasts */
  hold: number;
  /** chord roots as steps of the scale, a few ways round */
  progs: number[][];
  /** how loud, 0..1 */
  pad: number;
  bass: number;
  /** how busy the plucked string is, 0..1 */
  pluck: number;
  bells: number;
  /** how often a section has a tune */
  lead: number;
  /** brightness of the pad, Hz */
  cutoff: number;
  seventh: boolean;
  voice: 'flute' | 'horn' | 'reed';
  /** percussion, and a bass and chords that move with it: a light pulse, a dance beat, or a polka's oom-pah */
  beat?: 'pulse' | 'dance' | 'polka';
}

const MOODS: Record<MoodId, MoodDef> = {
  // first light: slow, wide, a flute now and then
  dawn: { mode: 'ionian', minor: false, bpm: 60, beats: 4, hold: 2, progs: [[0, 3, 0, 4], [0, 5, 3, 4]], pad: 0.8, bass: 0.5, pluck: 0.18, bells: 0.22, lead: 0.45, cutoff: 900, seventh: true, voice: 'flute' },
  // a fine winter's day: the raised fourth gives it the lift of high places
  day: { mode: 'lydian', minor: false, bpm: 76, beats: 4, hold: 2, progs: [[0, 1, 5, 4], [0, 4, 1, 0], [0, 5, 1, 4]], pad: 0.7, bass: 0.7, pluck: 0.55, bells: 0.1, lead: 0.6, cutoff: 1500, seventh: false, voice: 'flute' },
  // from mid-morning: the same high air, but it has picked its feet up
  midday: { mode: 'lydian', minor: false, bpm: 96, beats: 4, hold: 2, progs: [[0, 4, 1, 4], [0, 5, 1, 4], [0, 1, 5, 4], [5, 1, 0, 4]], pad: 0.5, bass: 0.8, pluck: 0.6, bells: 0.08, lead: 0.75, cutoff: 1700, seventh: false, voice: 'flute', beat: 'pulse' },
  // the afternoon: everyone is out, the terraces are full, and somebody has brought an accordion
  afternoon: { mode: 'mixolydian', minor: false, bpm: 112, beats: 4, hold: 1, progs: [[0, 0, 6, 3, 0, 0, 6, 3], [0, 6, 3, 0, 0, 6, 3, 0], [0, 3, 6, 3, 0, 3, 6, 0], [0, 0, 3, 3, 6, 6, 3, 0]], pad: 0.75, bass: 0.9, pluck: 0.8, bells: 0.04, lead: 0.85, cutoff: 1900, seventh: false, voice: 'reed', beat: 'dance' },
  // alpenglow: warm sevenths and a horn
  dusk: { mode: 'ionian', minor: false, bpm: 66, beats: 4, hold: 2, progs: [[0, 2, 3, 4], [0, 5, 3, 4], [3, 4, 2, 5]], pad: 0.9, bass: 0.7, pluck: 0.3, bells: 0.12, lead: 0.55, cutoff: 1350, seventh: true, voice: 'horn' },
  // night: the same notes from their minor side, very little moving
  night: { mode: 'aeolian', minor: true, bpm: 54, beats: 4, hold: 2, progs: [[0, 5, 2, 6], [0, 3, 0, 4], [0, 5, 3, 0]], pad: 0.85, bass: 0.5, pluck: 0.08, bells: 0.3, lead: 0.12, cutoff: 850, seventh: true, voice: 'flute' },
  // snowfall: muffled, with bells coming down like the flakes
  snow: { mode: 'ionian', minor: false, bpm: 63, beats: 4, hold: 2, progs: [[0, 5, 3, 1], [0, 2, 3, 0]], pad: 0.8, bass: 0.4, pluck: 0.14, bells: 0.55, lead: 0.2, cutoff: 900, seventh: true, voice: 'flute' },
  // rain: drops on the string
  rain: { mode: 'dorian', minor: true, bpm: 69, beats: 4, hold: 2, progs: [[0, 3, 6, 0], [0, 6, 3, 0]], pad: 0.7, bass: 0.6, pluck: 0.5, bells: 0.08, lead: 0.25, cutoff: 1050, seventh: true, voice: 'horn' },
  // storm: dark and low, nothing playful
  storm: { mode: 'aeolian', minor: true, bpm: 58, beats: 4, hold: 2, progs: [[0, 5, 3, 4], [0, 0, 5, 4]], pad: 1, bass: 1, pluck: 0, bells: 0.05, lead: 0, cutoff: 640, seventh: false, voice: 'horn' },
  // summer's morning: three in a bar, the way they dance it up here
  summer: { mode: 'ionian', minor: false, bpm: 100, beats: 3, hold: 2, progs: [[0, 4, 4, 0], [0, 3, 4, 0], [0, 0, 4, 0]], pad: 0.5, bass: 0.8, pluck: 0.8, bells: 0.06, lead: 0.7, cutoff: 1500, seventh: false, voice: 'flute' },
  // a summer's day: the band on the terrace strikes up a polka
  fest: { mode: 'ionian', minor: false, bpm: 120, beats: 4, hold: 1, progs: [[0, 0, 4, 4, 4, 4, 0, 0], [0, 3, 4, 0, 0, 3, 4, 0], [0, 0, 3, 3, 4, 4, 0, 0], [0, 5, 3, 4, 0, 5, 4, 0]], pad: 0.7, bass: 1, pluck: 0.9, bells: 0.03, lead: 0.9, cutoff: 1800, seventh: false, voice: 'reed', beat: 'polka' },
};

// rhythms of a bar, in eighths; the second list ends on a long note and closes a phrase
const CELLS4 = [[2, 2, 4], [4, 2, 2], [3, 1, 4], [2, 2, 2, 2], [6, 2], [4, 4], [1, 1, 2, 4], [2, 6]];
const ENDS4 = [[2, 2, 4], [3, 1, 4], [4, 4], [8], [2, 6]];
// for the quick pieces: more eighths, still a long note to close on
const CELLS_QUICK = [[1, 1, 2, 2, 2], [2, 1, 1, 2, 2], [2, 2, 1, 1, 2], [1, 1, 1, 1, 2, 2], [3, 1, 2, 2], [2, 2, 2, 2], [3, 1, 1, 1, 2], [2, 2, 4]];
const ENDS_QUICK = [[2, 2, 4], [1, 1, 2, 4], [2, 1, 1, 4], [3, 1, 4], [1, 1, 1, 1, 4]];
const CELLS3 = [[2, 2, 2], [4, 2], [3, 1, 2], [1, 1, 1, 1, 2], [2, 4]];
const ENDS3 = [[2, 4], [6], [4, 2]];
const ARP_BUSY = [[1, 0, 1, 1, 0, 1, 1, 0], [1, 1, 0, 1, 1, 0, 1, 0], [1, 0, 1, 0, 1, 1, 0, 1]];
const ARP_EASY = [[1, 0, 0, 1, 0, 0, 1, 0], [1, 0, 1, 0, 0, 1, 0, 0], [1, 0, 0, 1, 0, 1, 0, 0]];
const ARP_SPARSE = [[1, 0, 0, 0, 0, 1, 0, 0], [1, 0, 0, 0, 0, 0, 0, 0], [0, 0, 1, 0, 0, 0, 1, 0]];
const ARP_SHAPES = [[0, 2, 1, 3, 2, 4, 3, 1], [0, 1, 2, 3, 4, 3, 2, 1], [0, 2, 4, 2, 1, 3, 4, 3]];

const hz = (m: number) => 440 * Math.pow(2, (m - 69) / 12);
/** the note of the same name in the octave that starts at `lo` */
const fold = (m: number, lo: number) => lo + ((((m - lo) % 12) + 12) % 12);

/**
 * The band, on any audio context: a live one to listen to, an off-line one to measure. `heard`
 * is told every note as it is written down (for the checks).
 */
export function createEngine(ctx: BaseAudioContext, heard?: (voice: string, midi: number, at: number, dur: number) => void) {
  const rnd = Math.random;
  const pick = <T>(a: T[]): T => a[Math.floor(rnd() * a.length)];
  const counts: Record<string, number> = { pad: 0, bass: 0, pluck: 0, bell: 0, lead: 0, drum: 0, cue: 0 };
  const tuneLog: number[] = [];

  // ── the room: a limiter, a hall, an echo ──
  const out = ctx.createGain();
  const comp = ctx.createDynamicsCompressor();
  comp.threshold.value = -16;
  comp.knee.value = 12;
  comp.ratio.value = 3;
  comp.attack.value = 0.02;
  comp.release.value = 0.3;
  comp.connect(out);
  /** the band itself: turned down while an event has the floor */
  const band = ctx.createGain();
  band.connect(comp);
  const cueBus = ctx.createGain();
  cueBus.connect(comp);

  const impulse = (seconds: number): AudioBuffer => {
    const n = Math.floor(ctx.sampleRate * seconds);
    const buf = ctx.createBuffer(2, n, ctx.sampleRate);
    for (let ch = 0; ch < 2; ch++) {
      const d = buf.getChannelData(ch);
      let lp = 0;
      for (let i = 0; i < n; i++) {
        const t = i / n;
        // the tail grows darker as it dies away
        const k = 0.25 + 0.6 * t;
        lp = lp * k + (rnd() * 2 - 1) * (1 - k);
        d[i] = lp * Math.pow(1 - t, 2.6) * (i < 400 ? i / 400 : 1);
      }
    }
    return buf;
  };
  const hall = ctx.createConvolver();
  hall.buffer = impulse(3.2);
  const hallOut = ctx.createGain();
  hallOut.gain.value = 0.85;
  hall.connect(hallOut).connect(comp);
  const echo = ctx.createDelay(2);
  echo.delayTime.value = 0.6;
  const echoBack = ctx.createGain();
  echoBack.gain.value = 0.36;
  const echoDamp = ctx.createBiquadFilter();
  echoDamp.type = 'lowpass';
  echoDamp.frequency.value = 2400;
  echo.connect(echoDamp).connect(echoBack).connect(echo);
  const echoOut = ctx.createGain();
  echoOut.gain.value = 0.5;
  echo.connect(echoOut).connect(band);
  const echoHall = ctx.createGain();
  echoHall.gain.value = 0.3;
  echo.connect(echoHall).connect(hall);

  /** A place for one kind of voice to play into: so much of it dry, so much to the hall, so much to the echo. */
  const desk = (to: AudioNode, dry: number, wet: number, rep = 0): GainNode => {
    const g = ctx.createGain();
    const d = ctx.createGain();
    d.gain.value = dry;
    g.connect(d).connect(to);
    const w = ctx.createGain();
    w.gain.value = wet;
    g.connect(w).connect(hall);
    if (rep > 0) {
      const e = ctx.createGain();
      e.gain.value = rep;
      g.connect(e).connect(echo);
    }
    return g;
  };
  const padTone = ctx.createBiquadFilter();
  padTone.type = 'lowpass';
  padTone.frequency.value = 1000;
  padTone.Q.value = 0.4;
  padTone.connect(desk(band, 0.8, 0.6));
  const bassDesk = desk(band, 1, 0.06);
  const pluckDesk = desk(band, 0.9, 0.35, 0.16);
  const bellDesk = desk(band, 0.8, 0.6, 0.3);
  const leadDesk = desk(band, 0.9, 0.5, 0.12);
  // percussion stays close and dry; the shaker and the brush each have one filter for all their strokes
  const drumDesk = desk(band, 1, 0.07);
  const noise = ctx.createBuffer(1, Math.floor(ctx.sampleRate * 0.6), ctx.sampleRate);
  {
    const d = noise.getChannelData(0);
    for (let i = 0; i < d.length; i++) d[i] = rnd() * 2 - 1;
  }
  const shakeTone = ctx.createBiquadFilter();
  shakeTone.type = 'highpass';
  shakeTone.frequency.value = 6200;
  shakeTone.connect(drumDesk);
  const brushTone = ctx.createBiquadFilter();
  brushTone.type = 'bandpass';
  brushTone.frequency.value = 1900;
  brushTone.Q.value = 0.8;
  brushTone.connect(drumDesk);
  const cueDesk = desk(cueBus, 0.9, 0.6, 0.15);
  const cuePad = ctx.createBiquadFilter();
  cuePad.type = 'lowpass';
  cuePad.frequency.value = 1300;
  cuePad.Q.value = 0.4;
  cuePad.connect(desk(cueBus, 0.8, 0.6));

  const placed = (node: AudioNode, pan: number, to: AudioNode): void => {
    if (pan !== 0 && typeof ctx.createStereoPanner === 'function') {
      const p = ctx.createStereoPanner();
      p.pan.value = pan;
      node.connect(p).connect(to);
    } else node.connect(to);
  };

  // ── the voices ──
  /** A soft held note: two saws a hair apart, the edge taken off by the pad's filter. */
  const pad = (t: number, midi: number, dur: number, level: number, to: AudioNode = padTone, tail = 2.6): void => {
    counts.pad++;
    heard?.('pad', midi, t, dur);
    const g = ctx.createGain();
    const attack = Math.min(2.2, dur * 0.35);
    g.gain.setValueAtTime(0.0001, t);
    g.gain.linearRampToValueAtTime(level, t + attack);
    g.gain.setValueAtTime(level, t + dur);
    g.gain.linearRampToValueAtTime(0.0001, t + dur + tail);
    for (const cents of [-6, 6]) {
      const o = ctx.createOscillator();
      o.type = 'sawtooth';
      o.frequency.value = hz(midi);
      o.detune.value = cents;
      o.connect(g);
      o.start(t);
      o.stop(t + dur + tail + 0.1);
    }
    placed(g, (rnd() - 0.5) * 0.7, to);
  };

  const bass = (t: number, midi: number, dur: number, level: number, to: AudioNode = bassDesk): void => {
    counts.bass++;
    heard?.('bass', midi, t, dur);
    const g = ctx.createGain();
    const attack = Math.min(0.12, dur * 0.2);
    g.gain.setValueAtTime(0.0001, t);
    g.gain.linearRampToValueAtTime(level, t + attack);
    g.gain.linearRampToValueAtTime(level * 0.8, t + Math.max(attack + 0.01, dur - 0.1));
    g.gain.exponentialRampToValueAtTime(0.0001, t + dur + 0.5);
    const o = ctx.createOscillator();
    o.type = 'sine';
    o.frequency.value = hz(midi);
    o.connect(g);
    // an octave up, faintly, so that small speakers still say which note it is
    const o2 = ctx.createOscillator();
    o2.type = 'triangle';
    o2.frequency.value = hz(midi + 12);
    const g2 = ctx.createGain();
    g2.gain.value = 0.34;
    o2.connect(g2).connect(g);
    for (const x of [o, o2]) {
      x.start(t);
      x.stop(t + dur + 0.6);
    }
    g.connect(to);
  };

  /** A plucked string: bright as it is struck, dull as it rings. */
  const pluck = (t: number, midi: number, level: number, ring = 1.2, to: AudioNode = pluckDesk): void => {
    counts.pluck++;
    heard?.('pluck', midi, t, ring);
    const f = hz(midi);
    const g = ctx.createGain();
    g.gain.setValueAtTime(0.0001, t);
    g.gain.linearRampToValueAtTime(level, t + 0.006);
    g.gain.exponentialRampToValueAtTime(0.0001, t + ring);
    const tone = ctx.createBiquadFilter();
    tone.type = 'lowpass';
    tone.frequency.setValueAtTime(Math.min(9000, f * 7), t);
    tone.frequency.exponentialRampToValueAtTime(Math.min(9000, f * 2.6), t + ring * 0.6);
    const o = ctx.createOscillator();
    o.type = 'triangle';
    o.frequency.value = f;
    o.connect(tone);
    const o2 = ctx.createOscillator();
    o2.type = 'sine';
    o2.frequency.value = f * 2;
    const g2 = ctx.createGain();
    g2.gain.value = 0.3;
    o2.connect(g2).connect(tone);
    tone.connect(g);
    for (const x of [o, o2]) {
      x.start(t);
      x.stop(t + ring + 0.05);
    }
    placed(g, (rnd() - 0.5) * 0.9, to);
  };

  /** A small bell: the note and one partial that is not quite in tune with it. */
  const bell = (t: number, midi: number, level: number, to: AudioNode = bellDesk): void => {
    counts.bell++;
    const f = hz(midi);
    const ring = 1.6 + rnd() * 0.9;
    heard?.('bell', midi, t, ring);
    const g = ctx.createGain();
    g.gain.setValueAtTime(0.0001, t);
    g.gain.linearRampToValueAtTime(level, t + 0.004);
    g.gain.exponentialRampToValueAtTime(0.0001, t + ring);
    const o = ctx.createOscillator();
    o.type = 'sine';
    o.frequency.value = f;
    o.connect(g);
    const o2 = ctx.createOscillator();
    o2.type = 'sine';
    o2.frequency.value = f * 2.76;
    const g2 = ctx.createGain();
    g2.gain.setValueAtTime(0.16, t);
    g2.gain.exponentialRampToValueAtTime(0.001, t + ring * 0.35);
    o2.connect(g2).connect(g);
    for (const x of [o, o2]) {
      x.start(t);
      x.stop(t + ring + 0.05);
    }
    placed(g, (rnd() - 0.5) * 1.4, to);
  };

  /** The voice that carries a tune: a flute (sine and a little triangle) or a horn (darker, slower to speak). */
  const lead = (t: number, midi: number, dur: number, level: number, kind: 'flute' | 'horn', to: AudioNode = leadDesk): void => {
    counts.lead++;
    heard?.(kind, midi, t, dur);
    const f = hz(midi);
    const attack = kind === 'horn' ? 0.09 : 0.05;
    const hold = Math.max(attack + 0.02, dur * 0.92);
    const g = ctx.createGain();
    g.gain.setValueAtTime(0.0001, t);
    g.gain.linearRampToValueAtTime(level, t + attack);
    g.gain.linearRampToValueAtTime(level * 0.85, t + hold);
    g.gain.exponentialRampToValueAtTime(0.0001, t + hold + (kind === 'horn' ? 0.45 : 0.3));
    const tone = ctx.createBiquadFilter();
    tone.type = 'lowpass';
    tone.frequency.value = kind === 'horn' ? Math.min(1500, f * 3.2) : Math.min(5000, f * 5);
    const o = ctx.createOscillator();
    o.type = kind === 'horn' ? 'triangle' : 'sine';
    o.frequency.value = f;
    o.connect(tone);
    const o2 = ctx.createOscillator();
    o2.type = kind === 'horn' ? 'sawtooth' : 'triangle';
    o2.frequency.value = f;
    const g2 = ctx.createGain();
    g2.gain.value = kind === 'horn' ? 0.22 : 0.28;
    o2.connect(g2).connect(tone);
    // a held note begins to waver a little, as a player's does
    const lfo = ctx.createOscillator();
    lfo.frequency.value = 4.8;
    const depth = ctx.createGain();
    depth.gain.setValueAtTime(0, t);
    depth.gain.linearRampToValueAtTime(dur > 0.5 ? 9 : 0, t + Math.min(dur, 0.9));
    lfo.connect(depth);
    depth.connect(o.detune);
    depth.connect(o2.detune);
    tone.connect(g);
    const end = t + hold + 0.55;
    for (const x of [o, o2, lfo]) {
      x.start(t);
      x.stop(end);
    }
    g.connect(to);
  };

  /** An accordion: two reeds a few cents apart that beat against each other, and a small one an octave up. */
  const reed = (t: number, midi: number, dur: number, level: number, to: AudioNode = leadDesk): void => {
    counts.lead++;
    heard?.('reed', midi, t, dur);
    const f = hz(midi);
    const hold = Math.max(0.07, dur * 0.88);
    const g = ctx.createGain();
    g.gain.setValueAtTime(0.0001, t);
    g.gain.linearRampToValueAtTime(level, t + 0.03);
    g.gain.linearRampToValueAtTime(level * 0.9, t + hold);
    g.gain.exponentialRampToValueAtTime(0.0001, t + hold + 0.14);
    const tone = ctx.createBiquadFilter();
    tone.type = 'lowpass';
    tone.frequency.value = Math.min(4200, f * 6);
    tone.Q.value = 0.6;
    const voices: [OscillatorType, number, number, number][] = [['sawtooth', 1, -7, 0.5], ['sawtooth', 1, 8, 0.5], ['square', 2, 0, 0.1]];
    for (const [type, times, cents, share] of voices) {
      const o = ctx.createOscillator();
      o.type = type;
      o.frequency.value = f * times;
      o.detune.value = cents;
      const og = ctx.createGain();
      og.gain.value = share;
      o.connect(og).connect(tone);
      o.start(t);
      o.stop(t + hold + 0.2);
    }
    tone.connect(g);
    g.connect(to);
  };

  /** A soft drum on the beat: a low note that falls as it sounds. */
  const kick = (t: number, level: number): void => {
    counts.drum++;
    const o = ctx.createOscillator();
    o.type = 'sine';
    o.frequency.value = 118;
    o.frequency.setValueAtTime(118, t);
    o.frequency.exponentialRampToValueAtTime(46, t + 0.11);
    const g = ctx.createGain();
    g.gain.setValueAtTime(0.0001, t);
    g.gain.linearRampToValueAtTime(level, t + 0.009);
    g.gain.exponentialRampToValueAtTime(0.0001, t + 0.24);
    o.connect(g).connect(drumDesk);
    o.start(t);
    o.stop(t + 0.3);
  };
  /** A stroke of noise: short and high for the shaker, longer and lower for the brush on the back-beat. */
  const stroke = (t: number, level: number, ring: number, to: AudioNode): void => {
    counts.drum++;
    const src = ctx.createBufferSource();
    src.buffer = noise;
    const g = ctx.createGain();
    g.gain.setValueAtTime(0.0001, t);
    g.gain.linearRampToValueAtTime(level, t + 0.003);
    g.gain.exponentialRampToValueAtTime(0.0001, t + ring);
    src.connect(g).connect(to);
    src.start(t, rnd() * 0.3);
    src.stop(t + ring + 0.02);
  };
  const shake = (t: number, level: number): void => stroke(t, level, 0.055, shakeTone);
  const brush = (t: number, level: number): void => stroke(t, level, 0.13, brushTone);

  // ── what they play ──
  let mood: MoodId = 'day';
  let def = MOODS.day;
  let wanted: MoodId = 'day';
  let key = 0;
  let wantedKey = 0;
  let bright = 1;
  /** when the next eighth falls due, and which it is */
  let time = 0;
  let step = 0;
  let section = 0;
  let stepDur = 0.4;
  let barSteps = 8;
  let root = 48;
  let prog: number[] = [0, 4, 5, 3];
  let lastProg = -1;
  let mask: number[] = ARP_EASY[0];
  let shape: number[] = ARP_SHAPES[0];
  let arpAt = 0;
  let tune: ({ m: number; len: number } | null)[] = [];
  let ladder: number[] = [];
  let scalePcs = new Set<number>();

  const scaleTone = (d: number): number => {
    const sc = MODES[def.mode];
    return root + sc[((d % 7) + 7) % 7] + 12 * Math.floor(d / 7);
  };
  /** The chord on a step of the scale: root, third, fifth, seventh. */
  const chord = (deg: number): number[] => [scaleTone(deg), scaleTone(deg + 2), scaleTone(deg + 4), scaleTone(deg + 6)];
  const chordAtBar = (bar: number): number[] => chord(prog[Math.floor(bar / def.hold) % prog.length]);

  /** A tune for the section: a two-bar idea, said again a step away, answered, and brought home. */
  const compose = (): ({ m: number; len: number } | null)[] => {
    const steps = barSteps * 8;
    const outTune: ({ m: number; len: number } | null)[] = new Array(steps).fill(null);
    const lo = def.voice === 'horn' ? 55 : def.voice === 'reed' ? 64 : 65;
    const hi = def.voice === 'horn' ? 77 : def.voice === 'reed' ? 86 : 89;
    const rungs = ladder.filter((m) => m >= lo && m <= hi);
    if (rungs.length < 4) return outTune;
    const mid = Math.floor(rungs.length / 2);
    const quick = def.beat === 'dance' || def.beat === 'polka';
    const cells = def.beats === 3 ? CELLS3 : quick ? CELLS_QUICK : def.beat ? [...CELLS4, ...CELLS_QUICK] : CELLS4;
    const ends = def.beats === 3 ? ENDS3 : quick ? ENDS_QUICK : ENDS4;
    const idea = () => ({ rhythm: [pick(cells), pick(ends)], moves: Array.from({ length: 12 }, () => pick([-2, -1, -1, 0, 1, 1, 2])) });
    const a = idea();
    const b = idea();
    /** the rung nearest `i` whose note belongs to the chord */
    const settle = (i: number, tones: number[]): number => {
      const pcs = tones.slice(0, 3).map((m) => ((m % 12) + 12) % 12);
      for (let d = 0; d < rungs.length; d++) {
        for (const j of [i - d, i + d]) if (j >= 0 && j < rungs.length && pcs.includes(rungs[j] % 12)) return j;
      }
      return i;
    };
    const say = (bar: number, it: typeof a, from: number, home: boolean): void => {
      let i = Math.max(1, Math.min(rungs.length - 2, from));
      let at = bar * barSteps;
      let n = 0;
      for (let k = 0; k < 2; k++) {
        const cell = it.rhythm[k];
        for (let c = 0; c < cell.length; c++) {
          const last = k === 1 && c === cell.length - 1;
          if (n > 0) i = Math.max(0, Math.min(rungs.length - 1, i + it.moves[n % it.moves.length]));
          // drift back toward the middle of the voice
          if (i > mid + 4) i--;
          if (i < mid - 4) i++;
          if (last) i = settle(i, home ? chord(0) : chordAtBar(bar + 1));
          // a breath here and there, never on the first or the last note
          if (last || n === 0 || rnd() > 0.14) outTune[at] = { m: rungs[i], len: cell[c] };
          at += cell[c];
          n++;
        }
      }
    };
    say(0, a, mid, false);
    say(2, a, mid + pick([-1, 1, 2]), false);
    // the quiet moods say it once and leave the rest to the room
    if (def.lead >= 0.3) {
      say(4, b, mid + 2, false);
      say(6, a, mid, true);
    }
    return outTune;
  };

  const newSection = (): void => {
    mood = wanted;
    def = MOODS[mood];
    key = wantedKey;
    stepDur = 60 / def.bpm / 2;
    barSteps = def.beats * 2;
    root = 48 + ((key + (def.minor ? 9 : 0)) % 12);
    let p = Math.floor(rnd() * def.progs.length);
    if (def.progs.length > 1 && p === lastProg) p = (p + 1) % def.progs.length;
    lastProg = p;
    prog = def.progs[p];
    // the five notes of the scale that cannot clash, over three octaves: for the tune and the bells
    const five = def.minor ? [0, 2, 3, 4, 6] : [0, 1, 2, 4, 5];
    ladder = [];
    for (let o = 0; o < 5; o++) for (const d of five) ladder.push(scaleTone(d) + 12 * o);
    scalePcs = new Set(MODES[def.mode].map((s) => (root + s) % 12));
    mask = pick(def.pluck >= 0.5 ? ARP_BUSY : def.pluck >= 0.25 ? ARP_EASY : ARP_SPARSE);
    shape = pick(ARP_SHAPES);
    tune = rnd() < def.lead ? compose() : [];
    padTone.frequency.setTargetAtTime(def.cutoff * bright, time, 1.5);
    // the echo answers a dotted quarter later
    echo.delayTime.setTargetAtTime(Math.min(1.9, stepDur * 3), time, 0.2);
    section++;
  };

  /** two steps of the scale under a note: where the second reed sings */
  const under = (m: number): number => {
    let n = m;
    for (let steps = 0; steps < 2 && n > 24; ) {
      n--;
      if (scalePcs.has(((n % 12) + 12) % 12)) steps++;
    }
    return n;
  };

  /** The moving pieces: a drum, a shaker, a bass that walks between root and fifth, and the chord struck off the beat. */
  const rhythm = (t: number, bar: number, inBar: number, ch: number[]): void => {
    const onBeat = inBar % 2 === 0;
    const strong = inBar % 4 === 0;
    const lowRoot = fold(ch[0], 40);
    const lowFifth = fold(ch[2], 40);
    const strum = (level: number, ring: number): void => {
      [fold(ch[1], 57), fold(ch[2], 57), fold(ch[0], 62)].forEach((m, k) => pluck(t + k * 0.017, m, level, ring));
    };
    if (def.beat === 'pulse') {
      if (strong) kick(t, 0.06);
      if (inBar === 2 || inBar === 6) brush(t, 0.024);
      shake(t, onBeat ? 0.012 : 0.02);
      if (inBar === 0) bass(t, lowRoot, stepDur * 2.6, 0.085 * def.bass);
      if (inBar === 3) bass(t, lowRoot, stepDur * 0.9, 0.06 * def.bass);
      if (inBar === 4) bass(t, lowFifth, stepDur * 1.8, 0.075 * def.bass);
    } else if (def.beat === 'dance') {
      // boom, chick-a, boom, chick-a
      if (onBeat) kick(t, strong ? 0.07 : 0.045);
      if (inBar === 2 || inBar === 6) brush(t, 0.036);
      shake(t, onBeat ? 0.012 : 0.024);
      if (inBar === 0) bass(t, lowRoot, stepDur * 2.4, 0.08 * def.bass);
      if (inBar === 3) bass(t, lowRoot, stepDur * 0.9, 0.055 * def.bass);
      if (inBar === 4) bass(t, lowFifth, stepDur * 1.7, 0.07 * def.bass);
      if (inBar === 2 || inBar === 6) strum(0.064 * def.pluck, 0.5);
      if (inBar === 3 || inBar === 7) strum(0.046 * def.pluck, 0.34);
      // a little roll into the next section
      if (bar === 7 && inBar >= 5) brush(t, 0.016 + 0.007 * (inBar - 5));
    } else {
      // oom on the beat, pah off it
      if (onBeat) {
        kick(t, strong ? 0.06 : 0.04);
        bass(t, strong ? lowRoot : lowFifth, stepDur * 1.2, 0.068 * def.bass);
      } else strum(0.06 * def.pluck, 0.4);
      shake(t, onBeat ? 0.01 : 0.02);
      if (bar === 7 && inBar >= 6) brush(t, 0.026);
    }
  };

  const playStep = (t: number): void => {
    const s = step % (barSteps * 8);
    if (s === 0) newSection();
    const bar = Math.floor(s / barSteps);
    const inBar = s % barSteps;
    const ch = chordAtBar(bar);
    const barLen = barSteps * stepDur;
    if (inBar === 0 && bar % def.hold === 0) {
      // the chord: close together around the A below middle C, the root again underneath
      const notes = [fold(ch[0], 46), fold(ch[0], 55), fold(ch[1], 55), fold(ch[2], 55)];
      if (def.seventh) notes.push(fold(ch[3], 60));
      // where the chords change every bar the pad lets go sooner, so that two of them never smear
      for (const m of notes) pad(t, m, barLen * def.hold, 0.034 * def.pad, padTone, def.hold === 1 ? 1 : 2.6);
      if (def.beats !== 3 && !def.beat) bass(t, fold(ch[0], 40), barLen * def.hold * 0.92, 0.095 * def.bass);
      if (mood === 'storm') bass(t, fold(ch[2], 40), barLen * def.hold * 0.92, 0.045);
      arpAt = 0;
    }
    if (def.beat) rhythm(t, bar, inBar, ch);
    if (def.beats === 3) {
      // one-two-three: the bass on one (root, then fifth), the chord struck lightly on two and three
      if (inBar === 0) bass(t, fold(bar % 2 === 0 ? ch[0] : ch[2], 43), stepDur * 1.6, 0.12 * def.bass);
      if (inBar === 2 || inBar === 4) {
        const strum = [fold(ch[1], 57), fold(ch[2], 57), fold(ch[0], 62)];
        strum.forEach((m, k) => pluck(t + k * 0.012, m, 0.045 * def.pluck * (inBar === 2 ? 1 : 0.85), 0.7));
      }
    } else if (def.pluck > 0 && (!def.beat || def.beat === 'pulse') && mask[inBar % mask.length]) {
      const tones: number[] = [];
      for (let o = 0; o < 3; o++) for (const m of ch.slice(0, 3)) if (fold(m, 57) + 12 * o <= 82) tones.push(fold(m, 57) + 12 * o);
      tones.sort((x, y) => x - y);
      const m = tones[shape[arpAt % shape.length] % tones.length];
      arpAt++;
      pluck(t + (rnd() - 0.5) * 0.012, m, (inBar % 4 === 0 ? 0.11 : 0.08) * (0.8 + rnd() * 0.3), 1.1 + rnd() * 0.5);
    }
    // bells: one here and there; in falling snow they come down in little runs
    const high = ladder.filter((m) => m >= 76 && m <= 98);
    if (high.length) {
      if (rnd() < def.bells * 0.16) {
        const m = pick(high);
        tuneLog.push(m);
        bell(t, m, 0.05 * (0.6 + rnd() * 0.5));
      }
      if (mood === 'snow' && inBar === 0 && rnd() < 0.4) {
        let i = Math.floor(high.length / 2) + Math.floor(rnd() * (high.length / 2));
        for (let k = 0; k < 4 && i >= 0; k++) {
          tuneLog.push(high[i]);
          bell(t + k * stepDur * 1.5, high[i], 0.05 - k * 0.007);
          i -= 1 + Math.floor(rnd() * 2);
        }
      }
    }
    const note = tune[s];
    if (note) {
      tuneLog.push(note.m);
      if (def.voice === 'reed') {
        reed(t, note.m, note.len * stepDur, 0.088);
        // on the longer notes a second reed joins a third below, as they play it here
        if (note.len >= 2) {
          const second = under(note.m);
          tuneLog.push(second);
          reed(t, second, note.len * stepDur, 0.05);
        }
      } else lead(t, note.m, note.len * stepDur, def.voice === 'horn' ? 0.11 : 0.095, def.voice);
    }
    step++;
  };

  // ── events ──
  /** the major chord of the day's key, whatever the mood is playing */
  const home = (): number[] => {
    const r = 48 + (key % 12);
    return [r, r + 4, r + 7];
  };
  const cue = (name: MusicCue, t: number): void => {
    counts.cue++;
    const [r, third, fifth] = home();
    if (name === 'goal') {
      // up the chord and out at the top, with a glow under it
      const run = [fold(r, 60), fold(third, 60), fold(fifth, 60)].sort((a, b) => a - b);
      const notes = [...run, ...run.map((m) => m + 12), run[0] + 24];
      notes.forEach((m, k) => {
        pluck(t + k * 0.1, m, 0.11, 1.4, cueDesk);
        if (k >= 4) bell(t + k * 0.1, m + 12, 0.05, cueDesk);
      });
      for (const m of [fold(r, 48), fold(fifth, 55), fold(third, 60), fold(r + 2, 62)]) pad(t + 0.3, m, 2.2, 0.035, cuePad);
    } else if (name === 'season') {
      // the turn of the year: the chord a fourth up leans into the home chord
      const fourth = [r + 5, r + 9, r + 12];
      for (const m of [fold(fourth[0], 43), fold(fourth[1], 55), fold(fourth[2], 55), fold(fourth[0], 60)]) pad(t, m, 2.4, 0.04, cuePad);
      for (const m of [fold(r, 43), fold(third, 55), fold(fifth, 55), fold(r, 60)]) pad(t + 2.6, m, 3.4, 0.04, cuePad);
      [fold(r, 72), fold(fifth, 72), fold(r, 84), fold(third, 84)].forEach((m, k) => bell(t + 2.7 + k * 0.22, m, 0.055, cueDesk));
    } else if (name === 'slide') {
      // the mountain speaks: a low note with its neighbour a semitone off, and the band falls silent under it
      const low = fold(r + 9, 33);
      bass(t, low, 9, 0.14, cueBus);
      pad(t, low + 12, 7.5, 0.045, cuePad);
      pad(t + 0.6, low + 13, 6.5, 0.03, cuePad);
      pad(t + 1.2, low + 18, 5.5, 0.02, cuePad);
      band.gain.cancelScheduledValues(t);
      band.gain.setTargetAtTime(0.3, t, 0.5);
      band.gain.setTargetAtTime(1, t + 10, 2.5);
    } else if (name === 'open') {
      // an alphorn across the valley: only the notes such a horn has
      const base = fold(r, 43);
      const call: [number, number][] = [[0, 0.5], [7, 0.5], [12, 0.5], [16, 0.5], [19, 1.7], [16, 0.5], [19, 0.5], [24, 2.2]];
      let at = t;
      for (const [semi, len] of call) {
        lead(at, base + semi, len, 0.1, 'horn', cueDesk);
        at += len + 0.04;
      }
    } else {
      // the last lift: the same horn, going home
      const base = fold(r, 43);
      const call: [number, number][] = [[19, 0.6], [16, 0.6], [12, 0.6], [7, 1.2], [12, 2.4]];
      let at = t;
      for (const [semi, len] of call) {
        lead(at, base + semi, len, 0.085, 'horn', cueDesk);
        at += len + 0.05;
      }
    }
  };

  return {
    out,
    counts,
    get mood() {
      return mood;
    },
    get key() {
      return key;
    },
    get section() {
      return section;
    },
    get time() {
      return time;
    },
    /** what to play from the next section on */
    want(m: MoodId, k: number, b: number): void {
      wanted = m;
      wantedKey = ((k % 12) + 12) % 12;
      if (Math.abs(b - bright) > 0.03) {
        bright = b;
        padTone.frequency.setTargetAtTime(def.cutoff * bright, ctx.currentTime, 2);
      }
    },
    begin(at: number): void {
      time = at;
      step = 0;
    },
    /** write the notes down as far as `until` */
    advance(until: number): void {
      // after a long stall there is no catching up: pick the beat up from now
      if (time < ctx.currentTime - 0.15) time = ctx.currentTime + 0.05;
      while (time < until) {
        playStep(time);
        time += stepDur;
      }
    },
    cue,
    /** of the tune's and the bells' notes so far, the share that lies in the scale they were written for */
    inScale(): number {
      if (!tuneLog.length) return 1;
      return tuneLog.filter((m) => scalePcs.has(((m % 12) + 12) % 12)).length / tuneLog.length;
    },
  };
}

const KEY = 'alpenglow.music';
/** how loud the music is against everything else */
const LEVEL = 0.62;

export function moodOf(s: MusicScene): MoodId {
  if (s.wind > 0.72 || (s.wind > 0.55 && s.rain + s.snow > 0.4)) return 'storm';
  if (s.night) return 'night';
  if (s.rain > 0.12) return 'rain';
  if (s.snow > 0.12) return 'snow';
  if (s.hour < 8.4) return 'dawn';
  if (s.hour >= (s.summer ? 16.6 : 16)) return 'dusk';
  // a fine day picks up as it goes: the calm piece early, a pulse from mid-morning, a dance in the afternoon
  if (s.summer) return s.hour < 11 ? 'summer' : 'fest';
  return s.hour < 10 ? 'day' : s.hour < 13 ? 'midday' : 'afternoon';
}

export function createMusic(): Music {
  let on = true;
  try {
    on = localStorage.getItem(KEY) !== '0';
  } catch {
    /* private windows: it simply starts on */
  }
  let ctx: AudioContext | null = null;
  let engine: ReturnType<typeof createEngine> | null = null;
  /** after an avalanche the music stays dark for a while */
  let shaken = 0;
  let wantedNow: MoodId = 'day';
  const state = { ctx: 'not started', mood: '', wanted: '', key: 0, section: 0, notes: 0 };

  const start = () => {
    if (ctx || !on) return;
    const AC = window.AudioContext ?? (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
    if (!AC) return;
    try {
      ctx = new AC();
    } catch {
      return;
    }
    engine = createEngine(ctx);
    engine.out.gain.value = 0;
    engine.out.connect(ctx.destination);
    engine.out.gain.linearRampToValueAtTime(LEVEL, ctx.currentTime + 4);
    engine.begin(ctx.currentTime + 0.4);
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
    state,
    setOn(v) {
      on = v;
      try {
        localStorage.setItem(KEY, v ? '1' : '0');
      } catch {
        /* not kept, then */
      }
      if (v) {
        wake();
        if (ctx && engine) {
          engine.out.gain.cancelScheduledValues(ctx.currentTime);
          engine.out.gain.setTargetAtTime(LEVEL, ctx.currentTime, 0.6);
        }
      } else if (ctx && engine) {
        // fade, then stop the clock so that nothing is computed while it is off
        const c = ctx;
        engine.out.gain.cancelScheduledValues(c.currentTime);
        engine.out.gain.setTargetAtTime(0, c.currentTime, 0.25);
        setTimeout(() => {
          if (!on) void c.suspend();
        }, 1200);
      }
    },
    update(dt, s) {
      shaken = Math.max(0, shaken - dt);
      wantedNow = shaken > 0 ? 'storm' : moodOf(s);
      state.ctx = ctx ? ctx.state : 'not started';
      state.wanted = wantedNow;
      if (!ctx || !engine || ctx.state !== 'running' || !on) return;
      // a fourth up every day; a little darker under cloud
      engine.want(wantedNow, s.day * 5, 1 - 0.35 * Math.max(0, Math.min(1, s.cloud)));
      engine.advance(ctx.currentTime + 0.4);
      state.mood = engine.mood;
      state.key = engine.key;
      state.section = engine.section;
      state.notes = Object.values(engine.counts).reduce((a, b) => a + b, 0);
    },
    cue(name) {
      if (name === 'slide') shaken = 45;
      if (!on || !ctx || !engine || ctx.state !== 'running') return false;
      // the horn is for fair weather: nobody blows it into a storm or the dark
      if ((name === 'open' || name === 'close') && (wantedNow === 'storm' || wantedNow === 'night' || wantedNow === 'rain')) return false;
      engine.cue(name, ctx.currentTime + 0.06);
      return true;
    },
    async measure(mood, seconds, cueName) {
      const rate = 22050;
      const off = new OfflineAudioContext(2, Math.floor(rate * seconds), rate);
      const e = createEngine(off);
      e.out.gain.value = LEVEL;
      e.out.connect(off.destination);
      e.want(mood, 2, 1);
      e.begin(0.1);
      e.advance(seconds);
      if (cueName) e.cue(cueName, Math.min(4, seconds / 3));
      const buf = await off.startRendering();
      let peak = 0;
      let sum = 0;
      let n = 0;
      let lowSum = 0;
      let highSum = 0;
      // one-pole filters are enough to say whether it booms or hisses
      const kLow = 1 - Math.exp((-2 * Math.PI * 180) / rate);
      const kHigh = 1 - Math.exp((-2 * Math.PI * 2500) / rate);
      const seconds2: number[] = [];
      for (let ch = 0; ch < buf.numberOfChannels; ch++) {
        const d = buf.getChannelData(ch);
        let lp = 0;
        let lp2 = 0;
        for (let i = 0; i < d.length; i++) {
          const v = Math.abs(d[i]);
          if (v > peak) peak = v;
          sum += d[i] * d[i];
          lp += (d[i] - lp) * kLow;
          lp2 += (d[i] - lp2) * kHigh;
          lowSum += lp * lp;
          highSum += (d[i] - lp2) * (d[i] - lp2);
          const sec = Math.floor(i / rate);
          seconds2[sec] = (seconds2[sec] ?? 0) + d[i] * d[i];
          n++;
        }
      }
      // (the first seconds are the pad swelling in, the last may be cut short)
      const body = seconds2.slice(4, -1).map((v) => Math.sqrt(v / (rate * buf.numberOfChannels)));
      return {
        peak,
        rms: Math.sqrt(sum / Math.max(1, n)),
        notes: { ...e.counts },
        inScale: e.inScale(),
        low: lowSum / Math.max(1e-9, sum),
        high: highSum / Math.max(1e-9, sum),
        loudest: body.length ? Math.max(...body) : 0,
        quietest: body.length ? Math.min(...body) : 0,
      };
    },
  };
}
