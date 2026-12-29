import { Session, SNOWMAKING, Snowmaking } from '../game/session';
import type { StateLine, StateSpot } from '../render/states';
import { Area, areasOf } from '../sim/areas';
import { Economy } from '../sim/economy';
import { GROOMER_AREA } from '../sim/economy';
import { GROOM_MARKS, groomDue } from '../sim/grooming';
import { PACES, onSnow } from '../sim/liftTypes';
import { BUILDING_TYPES, Building, CANNON_TARGET, DEPOT_AT, GUNS_TO, Lift, LiftMode, OPEN_AT, PATH_CLEAR, TRACK_SNOW, PLANS_MOST, RUN_STEP, Resort, Run, SKI_UNTIL, SNOW_MIN, WALK_ACROSS } from '../sim/resort';
import { goneSince, ropedWord, snowNow } from '../sim/runwords';
import { HudPanel, Tone } from './hud';
import { folds, mmss, setHtml } from './panels';
import { onEscape } from './windows';

const esc = (t: string) => t.replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' })[c]!);
const pct = (v: number): string => `${Math.round(v * 100)}%`;
const metres = (v: number): string => `${Math.round(v)} m`;
const plural = (n: number, one: string, many = `${one}s`): string => `${n} ${n === 1 ? one : many}`;

/** Is this run skied today: open as a ski run, not roped off, and with snow on more than half of it? */
export const skiedToday = (r: Run): boolean => r.use === 'ski' && !r.closed && r.shutLength < r.length * 0.85 && r.walked < r.length * 0.5;

/**
 * What a thing is today, in one of six kinds, each with its colour in the list and on the map:
 * open, a path, at rest by a rule, wanting the owner's eye, stopped, or shut by the owner's hand.
 */
export type StateKey = 'on' | 'path' | 'rule' | 'need' | 'stop' | 'hand';
export const STATE_HEX: Record<StateKey, string> = { on: '#4fd18b', path: '#52c7d9', rule: '#aab4c2', need: '#ffc15e', stop: '#ff7a6b', hand: '#5d6675' };
export interface State {
  key: StateKey;
  /** a few words for a row */
  short: string;
  /** the whole of it, for the row's tooltip */
  text: string;
  tone: Tone;
  /** a run the snow has not opened yet */
  waits?: boolean;
}

export function runState(r: Run, resort: Resort, held = ''): State {
  const today = r.back ? ' today' : '';
  if (held) return { key: 'rule', short: 'race today', text: 'shut for today’s race', tone: '' };
  if (r.closed) return { key: 'hand', short: `shut${today}`, text: r.back ? 'shut by you, for today only' : 'shut by you', tone: '' };
  if (r.use === 'ski') {
    const sn = snowNow(r);
    if (r.shutLength >= r.length * 0.85) return { key: 'stop', short: `roped off · bare ${sn.at || 'in part'}`, text: `roped off from top to bottom: too little snow on ${sn.where || 'part of it'}, and nothing joins it past that${sn.share > 0.05 ? `, so the ${pct(sn.share)} of it with snow cannot be reached` : ''}`, tone: 'bad' };
    if (r.shutLength > 0) return { key: 'need', short: `${metres(r.shutLength)} roped off`, text: `skied in part · ${ropedWord(r)} roped off: too little snow on ${sn.where || 'it'}`, tone: 'warn' };
    // (snow that has gone since the ropes were last looked at: people are still sent down it)
    if (goneSince(r) > 0) return { key: 'need', short: `snow gone ${sn.at}`, text: `a ski run · ${pct(sn.share)} of it has the snow now: too little on ${sn.where}. It is closed at the next full hour`, tone: 'warn' };
    const walked = r.walked > 0 ? ` · ${metres(r.walked)} walked` : '';
    if (r.rule === 'ski') return { key: r.walked > r.length * 0.3 ? 'need' : 'on', short: `skied${walked}`, text: `a ski run, kept open by you${today ? ' for today' : ''}${r.walked > 0 ? ` · ${metres(r.walked)} bare and walked with the skis carried` : ''}`, tone: r.walked > r.length * 0.3 ? 'warn' : '' };
    return { key: 'on', short: `skied${walked}${r.making ? ' · making snow' : ''}`, text: `a ski run · ${sn.share >= 0.999 ? 'all' : pct(sn.share)} of it has the snow to ski${walked}`, tone: '' };
  }
  if (r.use === 'path') {
    const what = r.summerUse === 'bike' ? 'bike trail' : r.summerUse === 'both' ? 'walkers and bikes' : 'footpath';
    const rolled = r.white >= PATH_CLEAR;
    return { key: 'path', short: rolled ? `${what} · track rolled` : what, text: rolled ? `${what} · a track rolled in the snow` : r.rule === 'path' ? `${what}, by your word` : `${what} · the snow has gone`, tone: '' };
  }
  if (r.use === 'track') return { key: 'on', short: 'tracks set', text: 'a cross-country track · tracks set this morning', tone: '' };
  if (r.trail && r.track) return { key: 'rule', short: `waits · ${pct(r.trackReady ?? 0)} has ${TRACK_SNOW} cm`, text: `too little snow for tracks · ${pct(r.trackReady ?? 0)} of it has the ${TRACK_SNOW} cm they are set at`, tone: '' };
  if (r.trail) return { key: 'rule', short: 'under snow', text: `under the snow · ${pct(r.white)} of it white; it opens when it is clear`, tone: '' };
  if (r.summerUse === 'rest' && r.white < PATH_CLEAR) return { key: 'rule', short: 'rested', text: 'rested: cows graze it', tone: '' };
  const ready = r.ready ?? r.cover;
  return { key: 'rule', short: `waits · ${pct(ready)} has ${resort.rules.openAt} cm${r.making ? ' · making snow' : ''}`, text: `waiting for snow · ${pct(ready)} of it has the ${resort.rules.openAt} cm it opens at, ${pct(r.white)} of it is white`, tone: '', waits: true };
}

export function liftState(l: Lift): State {
  if (l.mode === 'closed') return { key: 'hand', short: l.back ? 'off today' : 'off', text: l.back ? 'switched off by you, for today only' : 'switched off by you', tone: '' };
  if (l.status === 'wind') return { key: 'stop', short: 'stopped by wind', text: 'stopped by the wind', tone: 'bad' };
  if (l.mode === 'auto' && l.resting) return { key: 'rule', short: 'rests today', text: 'rests today: it runs at weekends and in holiday weeks', tone: '' };
  if (l.mode === 'auto' && l.idle) return { key: 'rule', short: 'standing by', text: 'standing by at no cost: nothing open leads to it or from it', tone: '' };
  if (l.status === 'closed') return { key: 'stop', short: 'closed', text: 'closed', tone: 'warn' };
  if (l.idle) return { key: 'need', short: 'runs · nobody to carry', text: 'running by your word, though nothing open leads to it or from it', tone: 'warn' };
  const part = l.sections.length > 1 && l.sections.some((s) => s.status !== 'running');
  return { key: 'on', short: part ? 'running in part' : 'running', text: `${part ? 'running in part' : 'running'}${l.mode === 'open' ? (l.back ? ' by your word, for today' : ' by your word, whatever the wind') : ''}`, tone: '' };
}

export function houseState(b: Building, eco: Economy): State {
  const t = BUILDING_TYPES[b.kind];
  if (!b.open) return { key: 'hand', short: 'shut', text: 'shut by you', tone: '' };
  if (!eco.inSeason(b)) {
    const why = b.kind === 'igloo' ? 'melted: built again when snow lies here and it freezes' : b.kind === 'rink' ? 'a meadow until it freezes' : t.season === 'winter' ? 'out of season until snow lies here' : 'out of season until the snow has gone';
    return { key: 'rule', short: b.kind === 'igloo' ? 'melted' : 'out of season', text: why, tone: '' };
  }
  if (b.idle) {
    return eco.standsBy(b)
      ? { key: 'rule', short: 'standing by', text: 'standing by: nobody can get to it today, so nobody is paid to mind it', tone: '' }
      : { key: 'need', short: 'staffed · out of reach', text: 'staffed, though nobody can get to it today', tone: 'warn' };
  }
  return { key: 'on', short: 'open', text: 'open', tone: '' };
}

/** Does anything want the owner's eye: the tone of the figure in the top bar. */
export function openingTone(session: Session, resort: Resort, held: (r: Run) => string): Tone {
  if (session.skiingStopped) return 'bad';
  const tones = [...resort.runs.map((r) => runState(r, resort, held(r)).tone), ...resort.lifts.map((l) => liftState(l).tone), ...resort.buildings.filter((b) => !b.owner && b.kind !== 'parking').map((b) => houseState(b, session.economy).tone)];
  return tones.includes('bad') ? 'bad' : tones.includes('warn') ? 'warn' : '';
}

/** The lines and discs of the map of what is open and shut. */
export function stateLines(resort: Resort, eco: Economy, held: (r: Run) => string): { lines: StateLine[]; spots: StateSpot[] } {
  const lines: StateLine[] = [];
  for (const r of [...resort.runs, ...resort.trails]) {
    const st = runState(r, resort, r.trail ? '' : held(r));
    // (a long run is drawn from every few of its points)
    const stride = Math.max(1, Math.ceil(r.count / 70));
    const pts: number[] = [];
    const at: number[] = [];
    for (let i = 0; i < r.count; i += stride) at.push(i);
    if (at[at.length - 1] !== r.count - 1) at.push(r.count - 1);
    for (const i of at) pts.push(r.line[i * 3], r.line[i * 3 + 1], r.line[i * 3 + 2]);
    // (as wide as the run and a little over, so its own colour of difficulty does not show beside the colour of its state)
    const line: StateLine = { pts, width: r.trail ? 8 : r.width + 6, tint: STATE_HEX[st.key] };
    // a run skied in part: red where the ropes are, and amber where the snow has gone since they were looked at
    const span = (a: number, b: number, tint: string) => {
      const from = at.findIndex((i) => i * RUN_STEP >= a - RUN_STEP);
      let to = at.length - 1;
      while (to > 0 && at[to] * RUN_STEP > b + RUN_STEP) to--;
      return { from: Math.max(0, from), to, tint };
    };
    if (!r.trail && r.use === 'ski' && !r.closed && r.shutLength > 0 && r.shutLength < r.length * 0.85) {
      line.tint = STATE_HEX.on;
      line.parts = (r.roped ?? []).map((s) => span(s[0], s[1], STATE_HEX.stop));
    } else if (!r.trail && goneSince(r) > 0) {
      line.tint = STATE_HEX.on;
      line.parts = [span(r.gapAt ?? 0, (r.gapAt ?? 0) + (r.gapLength ?? 0), STATE_HEX.need)];
    }
    lines.push(line);
  }
  for (const l of resort.lifts) {
    const st = liftState(l);
    lines.push({ pts: l.stations.flatMap((s) => [s.x, s.y, s.z]), width: 5, tint: STATE_HEX[st.key], lift: true });
  }
  const spots = resort.buildings.filter((b) => !b.owner && b.kind !== 'parking').map((b) => ({ x: b.x, z: b.z, tint: STATE_HEX[houseState(b, eco).key] }));
  return { lines, spots };
}

const SEASON_SHORT: Record<Snowmaking, string> = { autumn: 'Oct–Apr', winter: 'Dec–Apr', cold: 'Any cold night' };

/** The words on a switch: the same four everywhere. */
const PILL: Record<string, string> = { auto: 'By rule', open: 'Open', path: 'Path', shut: 'Shut', mixed: 'Mixed' };
const PIN = '<svg class="pin" viewBox="0 0 12 12" width="11" height="11" aria-hidden="true"><path d="M4.200 1h3.600l-.500 3.300 2 2.200H2.700l2-2.200zM6 6.500V11" fill="currentColor" stroke="currentColor" stroke-width="1.100" stroke-linecap="round" stroke-linejoin="round"/></svg>';
const CARET = '<svg class="caret" viewBox="0 0 10 10" width="10" height="10" aria-hidden="true"><path d="M3 1.500l4 3.500-4 3.500" fill="none" stroke="currentColor" stroke-width="1.600" stroke-linecap="round" stroke-linejoin="round"/></svg>';

const runPill = (r: Run): string => (r.closed ? 'shut' : r.rule === 'auto' ? 'auto' : r.rule === 'ski' || r.trail ? 'open' : 'path');
const liftPill = (l: Lift): string => (l.mode === 'closed' ? 'shut' : l.mode);
const housePill = (b: Building): string => (b.open ? 'auto' : 'shut');

const seg = (kind: string, value: string, options: [string, string][]): string =>
  `<div class="seg small" data-sub="${kind}">${options.map(([v, label]) => `<button data-v="${v}"${v === value ? ' class="on"' : ''}>${label}</button>`).join('')}</div>`;

const HOW = `
  <p><b>By rule</b> is how everything starts, and it is meant to be left alone: each morning at seven the rules look at the mountain and set every run, trail, lift and house for the day. A change you make here counts at once.</p>
  <p><b>A run</b> opens as a ski run on the morning all of it, edge to edge, has the snow you ask for, so nobody skis on grass. A stretch that loses its snow later is roped off within the hour while the lifts run (whoever is above it still comes down), and the run stays a ski run until less than ${pct(SKI_UNTIL)} of it has ${SNOW_MIN} cm. When the snow has gone it is a path. <b>Open</b>: a ski run whatever lies on it, and the bare part is walked with the skis carried. <b>Path</b>: nobody skis it; under snow a track is rolled for walkers.</p>
  <p><b>A lift</b> by rule stops for wind over its limit, and stands by at no cost on a day when nothing that is open leads to it or away from it. <b>Open</b>: it runs whatever the wind and whoever comes.</p>
  <p><b>A house</b> by rule opens in its season: a beach, a rope course and a via ferrata when the snow has gone from where they stand, a snow garden when snow lies on it, a rink when it freezes. Out of season nobody is paid to mind it.</p>
  <p><b>For today only</b>: tick it in a switch’s menu and the switch goes back by itself at seven tomorrow. <b>Plans</b> keep every switch as it stands under a name; one click puts them all back.</p>`;

/**
 * Which list the window shows. Every run and lift is listed in this one window and nowhere else:
 * by what is open (State), the runs by their snow or by their surface, the lifts by wind and queue.
 * The other windows keep their own figures and send the owner here for the list.
 */
export type OpeningView = 'state' | 'snow' | 'groom' | 'lifts';
let view: OpeningView = 'state';
let viewChanged: (() => void) | null = null;
/** Turn the window to one of its lists (it is opened by whoever asks). */
export function showOpening(v: OpeningView): void {
  view = v;
  viewChanged?.();
}
const VIEWS: [OpeningView, string][] = [['state', 'State'], ['snow', 'Snow'], ['groom', 'Grooming'], ['lifts', 'Wind · queues']];
const GROOM_WORD = (r: Run): string => (!r.groom ? 'Left alone' : r.groomAt >= 1 ? 'Every night' : `Under ${Math.round(r.groomAt * 100)}%`);
const SURFACE_WORD = (s: number, groomed: boolean): string => (s >= 0.85 ? (groomed ? 'corduroy' : 'smooth') : s >= 0.6 ? 'good' : s >= 0.35 ? 'chopped' : 'moguls');

// Esc closes a switch's menu before it closes the window: asked once, of whichever window is up
let escMenu: (() => boolean) | null = null;
let escBound = false;

/**
 * Everything that opens and shuts, on one page. What wants the owner's eye comes first; the
 * rest is folded into the parts of the resort, a lift with the runs and houses it serves, each
 * part with one switch for all of it. Every row is one line: what the thing is today, and one
 * switch that opens a small menu.
 */
export function openingPanel(
  session: Session,
  resort: Resort,
  hooks: { selectRun(r: Run): void; selectLift(l: Lift): void; selectBuilding(b: Building): void; runHeld(r: Run): string; map?(id?: string): void; window?(id: string): void },
): HudPanel {
  // which parts are unfolded, and whether a switch is thrown for today only: kept while the game is up
  const unfolded = new Set<string>();
  let todayOnly = false;
  return {
    title: 'Open and shut',
    build(root) {
      const eco = session.economy;
      root.classList.add('opening');
      root.innerHTML = `
        <dl class="figs four" data-s="top"></dl>
        <p class="note" data-s="cost" hidden></p>
        <div class="seg small views" data-view>${VIEWS.map(([v, label]) => `<button data-v="${v}">${label}</button>`).join('')}</div>
        <div data-s="flat" hidden></div>
        <div data-s="stateview">
        <div data-s="morning"></div>
        <div class="planbar">
          <span>Plans</span>
          <div class="plans" data-s="plans"></div>
          <button class="chipbtn" data-planedit title="Keep every switch as it stands under a name, or drop a plan">Save…</button>
        </div>
        <div class="planform" data-s="planform" hidden>
          <div class="planrow"><input type="text" maxlength="24" placeholder="A name: Top only, Full winter, Summer" data-planname><button class="chipbtn solid" data-plansave>Save</button></div>
          <div data-s="planlist"></div>
        </div>
        <div data-s="lists"></div>
        <div class="headrow"><h3>The resort, part by part</h3><button class="chipbtn" data-map="state" title="Every run, trail, lift and house on the mountain, in the colour of what it is today (8)">On the map</button></div>
        <div data-s="areas"></div>
        <details class="how" data-fold="open.rules">
          <summary data-s="rulesum">Rules</summary>
          <div class="opts" data-s="rules"></div>
        </details>
        <details class="how" data-fold="open.how">
          <summary>How this works</summary>${HOW}
        </details>
        </div>
        <div class="menu" data-s="menu" hidden></div>`;
      folds(root);
      const $ = (name: string) => root.querySelector(`[data-s="${name}"]`) as HTMLElement;
      const menu = $('menu');
      let menuFor = '';
      let moreMorning = false;

      const own = (): Building[] => resort.buildings.filter((b) => !b.owner && b.kind !== 'parking');
      const held = (r: Run): string => (r.trail ? '' : hooks.runHeld(r));

      // ── the switches ──
      const setRun = (r: Run, v: string, day = todayOnly): void => {
        if (held(r)) return;
        const to = v === 'open' ? (r.trail ? 'path' : 'ski') : v;
        if (day) resort.setToday('run', r.id, to);
        else if (to === 'shut') resort.setRunClosed(r.id, true);
        else {
          resort.setRunClosed(r.id, false);
          resort.setRunRule(r.id, to as 'auto' | 'ski' | 'path');
        }
      };
      const setLift = (l: Lift, v: string, day = todayOnly): void => {
        const to = (v === 'shut' ? 'closed' : v) as LiftMode;
        if (day) resort.setToday('lift', l.id, to);
        else resort.setLiftMode(l.id, to);
      };
      const setHouse = (b: Building, v: string): void => resort.setBuilding(b.id, { open: v !== 'shut' });
      const setShop = (which: string, v: string): void => {
        if (which === 'rental') eco.rentalOpen = v !== 'shut';
        else eco.schoolOpen = v !== 'shut';
      };
      const shops = (): { id: string; name: string; open: boolean; st: State }[] => {
        const out: { id: string; name: string; open: boolean; st: State }[] = [];
        const st = (open: boolean, on: string): State => (!open ? { key: 'hand', short: 'shut', text: 'shut by you', tone: '' } : eco.skiing ? { key: 'on', short: on, text: on, tone: '' } : { key: 'rule', short: 'standing by', text: 'nothing is skied today: nobody is paid to stand in it', tone: '' });
        if (eco.rental) out.push({ id: 'rental', name: 'Ski rental', open: eco.rentalOpen, st: st(eco.rentalOpen, 'hiring out skis') });
        if (eco.school) out.push({ id: 'school', name: 'Ski school', open: eco.schoolOpen, st: st(eco.schoolOpen, 'teaching') });
        return out;
      };
      /** the parts of the resort, with the two shops in the village */
      const parts = (): Area[] => {
        const areas = areasOf(resort);
        if (shops().length && !areas.some((a) => a.key === 'village')) areas.unshift({ key: 'village', name: 'The village', lift: null, runs: [], trails: [], houses: [] });
        return areas;
      };
      const everything = (): Area => ({ key: 'all', name: 'The whole resort', lift: null, runs: resort.runs.slice(), trails: resort.trails.slice(), houses: own() });
      const areaBy = (key: string): Area | undefined => (key === 'all' ? everything() : parts().find((a) => a.key === key));
      const liftsOf = (a: Area): Lift[] => (a.key === 'all' ? resort.lifts.slice() : a.lift ? [a.lift] : []);
      const shopsOf = (a: Area) => (a.key === 'all' || a.key === 'village' ? shops() : []);
      /** the one setting everything in a part has, or 'mixed' */
      const areaPill = (a: Area): string => {
        const main = [...liftsOf(a).map(liftPill), ...a.runs.filter((r) => !held(r)).map(runPill), ...a.trails.map(runPill)];
        const side = [...a.houses.map(housePill), ...shopsOf(a).map((s) => (s.open ? 'auto' : 'shut'))];
        if (!main.length && !side.length) return 'auto';
        const want = main.length ? main[0] : side[0];
        if (main.some((v) => v !== want)) return 'mixed';
        // (a house knows only by rule and shut: beside lifts and runs that are open it counts as with them)
        return side.every((v) => (want === 'shut' ? v === 'shut' : v === 'auto')) ? want : 'mixed';
      };
      const setArea = (a: Area, v: string): void => {
        for (const l of liftsOf(a)) setLift(l, v);
        for (const r of [...a.runs, ...a.trails]) setRun(r, v === 'path' ? 'auto' : v);
        for (const b of a.houses) setHouse(b, v);
        for (const s of shopsOf(a)) setShop(s.id, v);
      };

      // ── the rows ──
      const pill = (target: string, value: string, today = false): string => {
        const hand = value !== 'auto';
        return `<button class="pill" data-pill="${target}"${hand ? ' data-hand' : ''}${target === menuFor ? ' data-up' : ''}>${hand ? PIN : '<i class="a">A</i>'}${PILL[value]}${today ? '<small>today</small>' : ''}</button>`;
      };
      /** a part's switch: the one setting all of it has, or how many of its things are set by hand */
      const partPill = (a: Area): string => {
        const value = areaPill(a);
        if (value !== 'mixed') return pill(`area:${a.key}`, value);
        const n = liftsOf(a).filter((l) => liftPill(l) !== 'auto').length + [...a.runs, ...a.trails].filter((r) => !held(r) && runPill(r) !== 'auto').length + a.houses.filter((b) => !b.open).length + shopsOf(a).filter((s) => !s.open).length;
        return `<button class="pill" data-pill="area:${a.key}" data-some${`area:${a.key}` === menuFor ? ' data-up' : ''}>${PIN}${n} by hand</button>`;
      };
      const row = (go: string, st: State, name: string, control: string, said = st.short): string =>
        `<div class="r" data-tone="${st.tone}" title="${esc(`${name}: ${st.text}`)}"><i style="background:${STATE_HEX[st.key]}"></i><b${go ? ` data-go="${go}"` : ''}>${esc(name)}</b><span>${esc(said)}</span>${control}</div>`;
      const runRow = (r: Run, said?: string): string => {
        const h = held(r);
        return row(`run:${r.id}`, runState(r, resort, h), r.name, h ? '<em class="tag">race</em>' : pill(`run:${r.id}`, runPill(r), !!r.back), said);
      };
      const liftRow = (l: Lift): string => row(`lift:${l.id}`, liftState(l), l.name, pill(`lift:${l.id}`, liftPill(l), !!l.back));
      const houseRow = (b: Building): string => row(`house:${b.id}`, houseState(b, eco), b.name, pill(`house:${b.id}`, housePill(b)));
      const shopRow = (s: { id: string; name: string; open: boolean; st: State }): string => row('', s.st, s.name, pill(`shop:${s.id}`, s.open ? 'auto' : 'shut'));

      /** how a run is groomed: a switch of its own in the list of surfaces */
      const groomValue = (r: Run): string => (!r.groom ? 'off' : String(r.groomAt));
      const groomPill = (target: string, word: string, plain: boolean): string => `<button class="pill" data-pill="${target}"${plain ? '' : ' data-hand'}${target === menuFor ? ' data-up' : ''}>${word}</button>`;
      const setGroom = (runs: Run[], v: string): void => {
        for (const r of runs) resort.setRunGroom(r.id, v !== 'off', v === 'off' ? 1 : Number(v));
      };
      const groomable = (): Run[] => resort.runs.filter((r) => r.rule !== 'path');

      // ── a switch's menu ──
      const option = (v: string, now: string, title: string, about: string): string => `<button class="mo${v === now ? ' on' : ''}" data-set="${v}"><b>${title}</b><span>${about}</span></button>`;
      const dayTick = (): string => `<label class="tick"><input type="checkbox" data-today${todayOnly ? ' checked' : ''}> For today only: back as it was at seven tomorrow</label>`;
      const menuHtml = (): string => {
        const [kind, id] = menuFor.split(':');
        if (kind === 'groom') {
          const r = id === 'all' ? null : resort.runs.find((x) => x.id === Number(id));
          if (id !== 'all' && !r) return '';
          const all = groomable();
          const now = r ? groomValue(r) : all.length && all.every((x) => groomValue(x) === groomValue(all[0])) ? groomValue(all[0]) : '';
          return `<header>${r ? esc(r.name) : 'All runs'}<small>grooming</small></header>
            ${option(String(GROOM_MARKS[0]), now, 'Every night', 'Fresh corduroy each morning')}
            ${GROOM_MARKS.slice(1).map((m) => option(String(m), now, `Under ${Math.round(m * 100)}%`, `Only once the surface has worn under ${Math.round(m * 100)}%, or when fresh snow lies on it`)).join('')}
            ${option('off', now, 'Leave it', 'Costs nothing: strong skiers like the bumps and the powder, beginners suffer')}
            ${r ? `<button class="golink" data-go="run:${r.id}">Its card ›</button>` : ''}`;
        }
        if (kind === 'run') {
          const r = resort.pathById(Number(id));
          if (!r) return '';
          const now = runPill(r);
          const tick = dayTick();
          if (r.trail) {
            return `<header>${esc(r.name)}</header>
              ${option('auto', now, 'By rule', 'Open when it is clear of snow')}
              ${option('open', now, 'Open', 'In snow too: a track is rolled, at a cost by the day')}
              ${option('shut', now, 'Shut', 'Nobody is sent along it')}${tick}
              <button class="golink" data-go="run:${r.id}">Its card ›</button>`;
          }
          const guns = r.cannons ? `<div class="sub"><span>Cannons</span>${seg(`gun:${r.id}`, r.snowOn ? 'on' : 'off', [['on', 'By rule'], ['off', 'Paused']])}</div>` : '';
          const lights = r.lights ? `<div class="sub"><span>Floodlights</span>${seg(`light:${r.id}`, r.lightsOn ? 'on' : 'off', [['on', 'By rule'], ['off', 'Dark']])}</div>` : '';
          return `<header>${esc(r.name)}</header>
            ${option('auto', now, 'By rule', `The snow decides: a ski run when all of it has ${resort.rules.openAt} cm, a path when it has gone`)}
            ${option('open', now, 'Open', 'A ski run whatever lies on it; a bare part is walked')}
            ${option('path', now, 'Path', 'Nobody skis it; under snow a track is rolled')}
            ${option('shut', now, 'Shut', 'Nobody is sent down it')}${tick}${guns}${lights}
            <button class="golink" data-go="run:${r.id}">Its card ›</button>`;
        }
        if (kind === 'lift') {
          const l = resort.lifts.find((x) => x.id === Number(id));
          if (!l) return '';
          const now = liftPill(l);
          const foot = onSnow(l.type) ? '' : `<div class="sub"><span>People on foot</span>${seg(`foot:${l.id}`, l.summer ? 'on' : 'off', [['on', 'Carried'], ['off', 'Skiers only']])}</div>`;
          return `<header>${esc(l.name)}</header>
            ${option('auto', now, 'By rule', 'Stops for wind over its limit; stands by when nothing open leads to it or from it')}
            ${option('open', now, 'Open', 'Runs whatever the wind and whoever comes')}
            ${option('shut', now, 'Shut', 'Switched off')}${dayTick()}
            <div class="sub"><span>By rule it runs</span>${seg(`days:${l.id}`, l.days === 'busy' ? 'busy' : 'all', [['all', 'Every day'], ['busy', 'Busy days']])}</div>${foot}
            <button class="golink" data-go="lift:${l.id}">Its card ›</button>`;
        }
        if (kind === 'house') {
          const b = resort.buildings.find((x) => x.id === Number(id));
          if (!b) return '';
          return `<header>${esc(b.name)} · ${esc(BUILDING_TYPES[b.kind].name)}</header>
            ${option('auto', housePill(b), 'By rule', 'Open in its season, on a day when somebody can get to it')}
            ${option('shut', housePill(b), 'Shut', 'Closed, and nobody is paid to mind it')}
            <button class="golink" data-go="house:${b.id}">Its card ›</button>`;
        }
        if (kind === 'shop') {
          const s = shops().find((x) => x.id === id);
          if (!s) return '';
          return `<header>${s.name}</header>
            ${option('auto', s.open ? 'auto' : 'shut', 'By rule', 'Open on a day when something is skied')}
            ${option('shut', s.open ? 'auto' : 'shut', 'Shut', 'Closed, and nobody is paid to stand in it')}`;
        }
        const a = areaBy(id);
        if (!a) return '';
        const now = areaPill(a);
        const has = [liftsOf(a).length ? plural(liftsOf(a).length, 'lift') : '', a.runs.length ? plural(a.runs.length, 'run') : '', a.trails.length ? plural(a.trails.length, 'trail') : '', a.houses.length + shopsOf(a).length ? plural(a.houses.length + shopsOf(a).length, 'house') : ''].filter(Boolean).join(', ');
        return `<header>${esc(a.name)}<small>${has || 'nothing yet'}</small></header>
          ${option('auto', now, 'All by rule', 'The snow, the wind and the season decide for each')}
          ${option('open', now, 'All open', 'Lifts run whatever the wind, runs are skied whatever lies on them')}
          ${option('shut', now, 'All shut', 'Lifts off, runs and trails shut, houses closed')}${dayTick()}`;
      };
      const closeMenu = (): void => {
        if (!menuFor) return;
        menuFor = '';
        menu.hidden = true;
        update();
      };
      const openMenu = (target: string, at: HTMLElement): void => {
        menuFor = target;
        menu.hidden = false;
        setHtml(menu, menuHtml());
        // under the switch, or over it where there is no room below
        const box = root.getBoundingClientRect();
        const p = at.getBoundingClientRect();
        const w = 256;
        const h = menu.offsetHeight;
        const below = p.bottom - box.top + root.scrollTop + 4;
        const above = p.top - box.top + root.scrollTop - h - 4;
        const room = box.bottom - p.bottom;
        menu.style.top = `${room < h + 8 && above > root.scrollTop ? above : below}px`;
        menu.style.left = `${Math.max(4, Math.min(root.clientWidth - w - 4, p.right - box.left - w))}px`;
        update();
      };

      escMenu = () => {
        if (!menuFor || !root.isConnected) return false;
        closeMenu();
        return true;
      };
      if (!escBound) {
        escBound = true;
        onEscape(1, () => escMenu?.() ?? false);
      }
      root.addEventListener('keydown', (e) => {
        if (e.key === 'Enter' && (e.target as HTMLElement).matches?.('[data-planname]')) (root.querySelector('[data-plansave]') as HTMLElement).click();
      });
      root.addEventListener('change', (e) => {
        const t = e.target as HTMLInputElement;
        if (t.matches('[data-today]')) todayOnly = t.checked;
      });
      root.addEventListener('click', (e) => {
        const t = e.target as HTMLElement;
        // inside a menu
        if (t.closest('.menu')) {
          const set = (t.closest('[data-set]') as HTMLElement | null)?.dataset.set;
          const sub = t.closest('[data-sub]') as HTMLElement | null;
          const subBtn = t.closest('[data-sub] button[data-v]') as HTMLElement | null;
          const go = (t.closest('[data-go]') as HTMLElement | null)?.dataset.go;
          const [kind, id] = menuFor.split(':');
          if (set) {
            if (kind === 'groom') setGroom(id === 'all' ? groomable() : resort.runs.filter((x) => x.id === Number(id)), set);
            else if (kind === 'run') {
              const r = resort.pathById(Number(id));
              if (r) setRun(r, set);
            } else if (kind === 'lift') {
              const l = resort.lifts.find((x) => x.id === Number(id));
              if (l) setLift(l, set);
            } else if (kind === 'house') {
              const b = resort.buildings.find((x) => x.id === Number(id));
              if (b) setHouse(b, set);
            } else if (kind === 'shop') setShop(id, set);
            else {
              const a = areaBy(id);
              if (a) setArea(a, set);
            }
            closeMenu();
          } else if (sub && subBtn) {
            const [what, n] = sub.dataset.sub!.split(':');
            const v = subBtn.dataset.v!;
            if (what === 'gun') resort.setRunCannons(Number(n), { on: v === 'on' });
            else if (what === 'light') resort.setRunLights(Number(n), { on: v === 'on' });
            else if (what === 'foot') resort.setLiftSummer(Number(n), v === 'on');
            else if (what === 'days') resort.setLiftDays(Number(n), v === 'busy' ? 'busy' : 'all');
            update();
          } else if (go) {
            closeMenu();
            open(go);
          }
          return;
        }
        const p = t.closest('[data-pill]') as HTMLElement | null;
        if (p) {
          if (menuFor === p.dataset.pill) closeMenu();
          else openMenu(p.dataset.pill!, p);
          return;
        }
        if (menuFor) closeMenu();
        const undo = t.closest('[data-undo]') as HTMLElement | null;
        if (undo) {
          session.undoMorning(Number(undo.dataset.undo));
          update();
          return;
        }
        if (t.closest('[data-more]')) {
          moreMorning = !moreMorning;
          update();
          return;
        }
        const plan = (t.closest('[data-plan]') as HTMLElement | null)?.dataset.plan;
        if (plan !== undefined) {
          const n = resort.applyPlan(plan);
          session.news(n ? `Plan “${plan}”: ${plural(n, 'switch', 'switches')} changed` : `Plan “${plan}”: everything already stands as it has it`, '');
          update();
          return;
        }
        if (t.closest('[data-planedit]')) {
          const form = $('planform');
          form.hidden = !form.hidden;
          if (!form.hidden) (form.querySelector('[data-planname]') as HTMLInputElement).focus();
          return;
        }
        if (t.closest('[data-plansave]')) {
          const input = root.querySelector('[data-planname]') as HTMLInputElement;
          if (!input.value.trim()) {
            input.focus();
            return;
          }
          if (resort.savePlan(input.value)) {
            input.value = '';
            $('planform').hidden = true;
          } else session.news(`${PLANS_MOST} plans are kept and no more: drop one first`, 'warn');
          update();
          return;
        }
        const replace = (t.closest('[data-planreplace]') as HTMLElement | null)?.dataset.planreplace;
        if (replace !== undefined) {
          resort.savePlan(replace);
          update();
          return;
        }
        const drop = (t.closest('[data-plandrop]') as HTMLElement | null)?.dataset.plandrop;
        if (drop !== undefined) {
          resort.dropPlan(drop);
          update();
          return;
        }
        if (t.closest('[data-map]')) {
          hooks.map?.((t.closest('[data-map]') as HTMLElement).dataset.map || 'state');
          return;
        }
        const turn = (t.closest('[data-view] button[data-v]') as HTMLElement | null)?.dataset.v;
        if (turn) {
          view = turn as OpeningView;
          update();
          return;
        }
        const win = (t.closest('[data-window]') as HTMLElement | null)?.dataset.window;
        if (win) {
          hooks.window?.(win);
          return;
        }
        const rule = t.closest('[data-rule] button[data-v]') as HTMLElement | null;
        if (rule) {
          const k = (rule.closest('[data-rule]') as HTMLElement).dataset.rule!;
          const v = rule.dataset.v!;
          if (k === 'season') session.snowmaking = v as Snowmaking;
          else if (k === 'openAt' || k === 'walkAcross' || k === 'gunsTo' || k === 'depot') resort.setRules({ [k]: Number(v) });
          else resort.setRules({ [k]: v });
          update();
          return;
        }
        const go = (t.closest('[data-go]') as HTMLElement | null)?.dataset.go;
        if (go) {
          open(go);
          return;
        }
        const head = t.closest('[data-area]') as HTMLElement | null;
        if (head) {
          const key = head.dataset.area!;
          if (unfolded.has(key)) unfolded.delete(key);
          else unfolded.add(key);
          update();
        }
      });
      const open = (go: string): void => {
        const [kind, id] = go.split(':');
        if (kind === 'run') {
          const r = resort.pathById(Number(id));
          if (r) hooks.selectRun(r);
        } else if (kind === 'lift') {
          const l = resort.lifts.find((x) => x.id === Number(id));
          if (l) hooks.selectLift(l);
        } else if (kind === 'house') {
          const b = resort.buildings.find((x) => x.id === Number(id));
          if (b) hooks.selectBuilding(b);
        }
      };

      const ruleRow = (key: string, title: string, value: string, options: [string, string][], about: string): string =>
        `<div class="opt"><b>${title}</b><div class="seg small" data-rule="${key}">${options.map(([v, label]) => `<button data-v="${v}"${v === value ? ' class="on"' : ''}>${label}</button>`).join('')}</div><span>${about}</span></div>`;

      /** the runs by their snow, the runs by their surface, or the lifts by wind and queue: one flat list, the worst first */
      const flat = (): string => {
        const none = '<p class="none">Nothing here yet</p>';
        const cm = (v: number): string => (v >= 1 ? `${Math.round(v)} cm` : 'bare');
        if (view === 'snow') {
          const runs = resort.runs.filter((r) => r.rule !== 'path' || r.use === 'ski').sort((a, b) => a.snow - b.snow);
          const making = runs.filter((r) => r.making).length;
          const rows = runs.map((r) => {
            const sn = snowNow(r);
            const said = sn.gaps ? `${cm(r.snow)} · too little ${sn.at}` : `${cm(r.snow)} thinnest · ${cm(r.snowMean)} mean`;
            return runRow(r, `${said}${r.making ? ' · making snow' : r.cannons ? ' · cannons' : ''}`);
          });
          return `<div class="headrow"><h3>Runs, the thinnest snow first</h3><button class="chipbtn" data-map="snow" title="How much snow lies where, on the mountain (3)">On the map</button></div>
            <p class="note">By rule a run opens when all of it has ${resort.rules.openAt} cm; under ${SNOW_MIN} cm a stretch is roped off.${making ? ` Cannons are making snow on ${plural(making, 'run')}.` : ''}</p>
            <div class="rs">${rows.join('') || none}</div>`;
        }
        if (view === 'groom') {
          const plan = session.grooming.plan();
          const short = plan.wanted - plan.capacity;
          const runs = groomable().sort((a, b) => a.surface - b.surface);
          const same = runs.length > 0 && runs.every((r) => groomValue(r) === groomValue(runs[0]));
          const rows = runs.map((r) => {
            const done = plan.runs.find((x) => x.run === r);
            const part = !!done && done.share < 0.99;
            const tonight = r.closed ? 'shut' : !r.groom ? '' : part ? `only ${Math.round(done!.share * 100)}% tonight` : groomDue(r) ? 'tonight' : '';
            const st = runState(r, resort, held(r));
            return row(`run:${r.id}`, part ? { ...st, tone: 'warn' } : st, r.name, groomPill(`groom:${r.id}`, GROOM_WORD(r), r.groom && r.groomAt >= 1), `${Math.round(r.surface * 100)}% ${SURFACE_WORD(r.surface, r.groom)}${tonight ? ` · ${tonight}` : ''}`);
          });
          return `<div class="headrow"><h3>Runs, the most worn first</h3><button class="chipbtn" data-window="ops" title="Buy or sell snowcats: Running the resort">Snowcats</button></div>
            <p class="note" data-tone="${short > 0.5 ? 'warn' : ''}">${eco.groomers} ${eco.groomers === 1 ? 'machine grooms' : 'machines groom'} ${Math.round(eco.groomers * GROOMER_AREA)} ha a night; ${plan.wanted.toFixed(1)} ha are due tonight${short > 0.5 ? `: ${short.toFixed(1)} ha short, and the hardest runs are left half done` : ''}.</p>
            <div class="r all"><i></i><b>All runs</b><span>${same ? '' : 'each as set below'}</span>${groomPill('groom:all', same ? GROOM_WORD(runs[0]) : 'Mixed', same && runs[0].groom && runs[0].groomAt >= 1)}</div>
            <div class="rs">${rows.join('') || none}</div>`;
        }
        const lifts = resort.lifts
          .map((l) => ({ l, lr: session.people.lifts.get(l.id), limit: resort.windLimit(l) }))
          .sort((a, b) => Number(b.l.status === 'wind') - Number(a.l.status === 'wind') || (b.lr?.waitNow ?? 0) - (a.lr?.waitNow ?? 0) || b.l.windNow / b.limit - a.l.windNow / a.limit);
        const rows = lifts.map(({ l, lr, limit }) => {
          const st = liftState(l);
          const wait = lr && lr.queued ? `${lr.queued} waiting ${mmss(lr.waitNow)}` : 'no queue';
          const long = !!lr && lr.waitNow > 300;
          return row(`lift:${l.id}`, long && !st.tone ? { ...st, tone: 'warn' } : st, l.name, pill(`lift:${l.id}`, liftPill(l), !!l.back), `wind ${Math.round(l.windNow)}/${limit} · ${st.key === 'on' ? `${wait}${l.paceNow !== 'full' ? ` · at ${PACES[l.paceNow].name.toLowerCase()}` : ''}` : st.short}`);
        });
        return `<div class="headrow"><h3>Lifts, the longest wait first</h3><button class="chipbtn" data-map="wind" title="Where the wind blows, on the mountain (2)">On the map</button></div>
          <p class="note">Wind is in km/h against the speed that stops the lift. A wait of more than five minutes is marked.</p>
          <div class="rs">${rows.join('') || none}</div>`;
      };

      const update = (): void => {
        const houses = own();
        const all = [...resort.runs, ...resort.trails];
        const skied = resort.runs.filter(skiedToday);
        const paths = all.filter((r) => r.use === 'path' && !r.closed);
        const running = resort.lifts.filter((l) => l.status === 'running');
        // (the two shops count with the houses, here as in the parts below)
        const openHouses = houses.filter((b) => houseState(b, eco).key === 'on').length + shops().filter((s) => s.st.key === 'on').length;
        const allHouses = houses.length + shops().length;
        const nothing = !all.length && !resort.lifts.length && !houses.length;
        setHtml(
          $('top'),
          `<div><dt>Skied</dt><dd>${skied.length}<small>of ${plural(resort.runs.length, 'run')}</small></dd></div>
           <div><dt>Paths</dt><dd>${paths.length}<small>open to walkers</small></dd></div>
           <div><dt>Lifts</dt><dd>${running.length}<small>of ${resort.lifts.length} running</small></dd></div>
           <div><dt>Houses</dt><dd>${openHouses}<small>of ${allHouses} open</small></dd></div>`,
        );
        root.querySelectorAll<HTMLElement>('[data-view] button').forEach((b) => b.classList.toggle('on', b.dataset.v === view));
        $('stateview').hidden = view !== 'state';
        $('flat').hidden = view === 'state';
        if (view !== 'state') setHtml($('flat'), flat());
        const rolled = resort.winterPathCost();
        $('cost').hidden = !(rolled > 0) && !nothing;
        $('cost').textContent = nothing ? 'Nothing is built yet. Each run, trail, lift and house you build appears here with its switch.' : `Tracks rolled in the snow for walkers cost € ${Math.round(rolled)} today.`;

        // this morning's changes, each with its undo for today
        const lines = session.morningLine;
        const shown = moreMorning ? lines : lines.slice(0, 4);
        setHtml(
          $('morning'),
          lines.length
            ? `<div class="morning"><h3>At seven the rules changed ${plural(lines.length, 'thing')}</h3>${shown
                .map((c, k) => `<div class="ml"><b data-go="${c.kind}:${c.id}">${esc(c.name)}</b><span>${esc(c.text)}</span>${c.undone ? '<em>undone for today</em>' : `<button class="chipbtn" data-undo="${k}">${esc(c.label)}</button>`}</div>`)
                .join('')}${lines.length > 4 ? `<button class="golink" data-more>${moreMorning ? 'Show fewer' : `and ${lines.length - 4} more`}</button>` : ''}</div>`
            : '',
        );

        // plans: the one everything stands as is marked
        setHtml(
          $('plans'),
          resort.plans.length ? resort.plans.map((p) => `<button class="chipbtn plan${resort.planStands(p) ? ' on' : ''}" data-plan="${esc(p.name)}" title="Set every switch as “${esc(p.name)}” has it">${esc(p.name)}</button>`).join('') : '<span class="none">none kept yet</span>',
        );
        setHtml(
          $('planlist'),
          resort.plans.map((p) => `<div class="planrow"><b>${esc(p.name)}</b><button class="chipbtn" data-planreplace="${esc(p.name)}" title="Keep the switches as they stand now under this name">Replace</button><button class="chipbtn" data-plandrop="${esc(p.name)}">Drop</button></div>`).join('') +
            `<p class="note">A plan keeps every switch of every run, trail, lift and house as it stands, with the cannons and the lights. ${PLANS_MOST} are kept at most.</p>`,
        );

        // what wants the owner's eye, what waits for snow, what is set by hand
        const need: string[] = [];
        const wait: { html: string; ready: number }[] = [];
        const hand: string[] = [];
        for (const r of all) {
          const st = runState(r, resort, held(r));
          if (st.tone) need.push(runRow(r));
          else if (st.waits) wait.push({ html: runRow(r), ready: r.ready ?? r.cover });
          else if (runPill(r) !== 'auto') hand.push(runRow(r));
          else if (r.cannons && !r.snowOn) hand.push(runRow(r, 'cannons paused'));
          else if (r.lights && !r.lightsOn) hand.push(runRow(r, 'floodlights dark'));
        }
        for (const l of resort.lifts) {
          if (liftState(l).tone) need.push(liftRow(l));
          else if (liftPill(l) !== 'auto') hand.push(liftRow(l));
        }
        for (const b of houses) {
          if (houseState(b, eco).tone) need.push(houseRow(b));
          else if (!b.open) hand.push(houseRow(b));
        }
        for (const s of shops()) if (!s.open) hand.push(shopRow(s));
        wait.sort((a, b) => b.ready - a.ready);
        const fold = (name: string, title: string, rows: string[], wide: boolean): string =>
          rows.length ? `<details class="group" data-group="${name}"${wide || openGroups.has(name) ? ' open' : ''}><summary>${CARET}${title}<em>${rows.length}</em></summary><div class="rs">${rows.join('')}</div></details>` : '';
        setHtml(
          $('lists'),
          (need.length ? `<h3 class="needs">Needs you<em>${need.length}</em></h3><div class="rs">${need.join('')}</div>` : nothing ? '' : '<p class="allwell">Nothing needs you: everything stands as its rule or your hand has it.</p>') +
            fold('wait', 'Waiting for snow', wait.map((w) => w.html), wait.length <= 3) +
            fold('hand', 'Set by hand', hand, hand.length <= 3),
        );

        // the resort, part by part
        const part = (a: Area, whole = false): string => {
          const lifts = liftsOf(a);
          const sh = shopsOf(a);
          const states = [...lifts.map(liftState), ...a.runs.map((r) => runState(r, resort, held(r))), ...a.trails.map((r) => runState(r, resort)), ...a.houses.map((b) => houseState(b, eco)), ...sh.map((s) => s.st)];
          const tone: Tone = states.some((s) => s.tone === 'bad') ? 'bad' : states.some((s) => s.tone === 'warn') ? 'warn' : '';
          const ski = a.runs.filter(skiedToday).length;
          const walk = [...a.runs, ...a.trails].filter((r) => r.use === 'path' && !r.closed).length;
          const up = a.houses.filter((b) => houseState(b, eco).key === 'on').length + sh.filter((s) => s.st.key === 'on').length;
          // (a lift that runs is said by its green dot: the words are kept for when it does not)
          const said = [
            whole ? (lifts.length ? `${lifts.filter((l) => l.status === 'running').length}/${lifts.length} lifts` : '') : a.lift && liftState(a.lift).key !== 'on' ? liftState(a.lift).short : '',
            a.runs.length ? `${ski}/${a.runs.length} skied` : '',
            walk ? plural(walk, 'path') : '',
            a.houses.length + sh.length ? `${up}/${a.houses.length + sh.length} ${a.houses.length + sh.length === 1 ? 'house' : 'houses'}` : '',
          ].filter(Boolean).join(' · ');
          const full = [
            ...lifts.map((l) => `${l.name} ${liftState(l).short}`).slice(0, whole ? 0 : 1),
            whole && lifts.length ? `${lifts.filter((l) => l.status === 'running').length} of ${plural(lifts.length, 'lift')} running` : '',
            a.runs.length ? `${ski} of ${plural(a.runs.length, 'run')} skied` : '',
            walk ? `${plural(walk, 'path')} open to walkers` : '',
            a.houses.length + sh.length ? `${up} of ${plural(a.houses.length + sh.length, 'house')} open` : '',
          ].filter(Boolean).join(', ');
          const key: StateKey = tone === 'bad' ? 'stop' : tone === 'warn' ? 'need' : a.lift ? liftState(a.lift).key : states.some((s) => s.key === 'on' || s.key === 'path') ? 'on' : states.every((s) => s.key === 'hand') && states.length ? 'hand' : 'rule';
          const isOpen = !whole && unfolded.has(a.key);
          const inside = isOpen ? `<div class="rs">${[...(a.lift ? [liftRow(a.lift)] : []), ...a.runs.map((r) => runRow(r)), ...a.trails.map((r) => runRow(r)), ...sh.map(shopRow), ...a.houses.map(houseRow)].join('') || '<p class="none">Nothing here yet</p>'}</div>` : '';
          return `<div class="area${whole ? ' whole' : ''}"${isOpen ? ' data-open' : ''}><div class="ah"${whole ? '' : ` data-area="${a.key}"`} data-tone="${tone}" title="${esc(full)}">${whole ? '<u></u>' : CARET}<i style="background:${STATE_HEX[key]}"></i><b>${esc(a.name)}</b><span>${said || (a.lift ? 'running' : 'nothing built yet')}</span>${partPill(a)}</div>${inside}</div>`;
        };
        setHtml($('areas'), nothing ? '' : part(everything(), true) + parts().map((a) => part(a)).join(''));

        // the standing rules
        const rules = resort.rules;
        $('rulesum').textContent = `Rules: a run opens at ${rules.openAt} cm · ${rules.walkAcross ? `bare stretches walked to ${rules.walkAcross} m` : 'bare stretches roped off'} · lights ${rules.lightDays === 'busy' ? 'on busy days' : 'every evening'}`;
        setHtml(
          $('rules'),
          ruleRow('openAt', 'Snow that opens a run', String(rules.openAt), OPEN_AT.map((v) => [String(v), `${v} cm`]), `By rule a run opens on the morning all of it has this much. ${SNOW_MIN} cm can be skied; more spares the skis and the grass.`) +
            ruleRow('walkAcross', 'A short bare stretch', String(rules.walkAcross), WALK_ACROSS.map((m) => [String(m), m ? `Walk ${m} m` : 'Roped off']), 'Roped off: no run opens until all of it is white. Walked: a short bare place does not keep it shut; skis are carried across.') +
            ruleRow('season', 'Cannons run', session.snowmaking, SNOWMAKING.map((v) => [v, SEASON_SHORT[v]]), `On nights colder than −2°, on runs not set to Path${session.makingSeason ? '' : ': not at this time of year'}.`) +
            ruleRow('gunsTo', 'Cannons stop at', String(rules.gunsTo), GUNS_TO.map((v) => [String(v), v ? `${v} cm` : 'Full base']), `Full base: they lay ${CANNON_TARGET} cm of their own whatever falls. A depth: they stop once that much lies where they stand, and start again when it thins.`) +
            (resort.buildings.some((b) => b.kind === 'depot' && !b.owner)
              ? ruleRow('depot', 'Snow depot spreads', String(rules.depot), DEPOT_AT.map((n) => [String(n), n > 0 ? `${n} frost${n === 1 ? '' : 's'}` : n === 0 ? 'Winter' : 'By hand']), 'Frosts: the heap is spread on the runs round it after so many freezing mornings there, from the end of summer on (and on the first morning of winter if they have not come). Winter: on that morning. By hand: only when you press the button on the depot.')
              : '') +
            ruleRow('lightDays', 'Floodlights', rules.lightDays, [['all', 'Every evening'], ['busy', 'Busy days']], 'Busy days: lit at weekends and in holiday weeks only; a weekday evening stays dark and costs nothing.') +
            ruleRow('houses', 'A hut nobody can reach', rules.houses, [['reached', 'Stands shut'], ['always', 'Staffed']], 'Stands shut: on a day when no open run, path or running lift leads to a hut or bar, nobody is paid to mind it.') +
            ruleRow('quiet', 'Lifts when nothing is skied', rules.quiet, [['queue', 'By the queue'], ['set', 'As set']], 'By the queue: on a day without skiing a chairlift or gondola turns with a third of its chairs and brings out more as people wait. As set: at the pace on its card.'),
        );

        if (menuFor) {
          const html = menuHtml();
          if (!html) closeMenu();
          else setHtml(menu, html);
        }
      };
      viewChanged = () => {
        if (root.isConnected) update();
      };
      // which of the folded lists are open: kept while the window is up
      const openGroups = new Set<string>();
      root.addEventListener(
        'toggle',
        (e) => {
          const d = e.target as HTMLDetailsElement;
          const name = d.dataset?.group;
          if (!name) return;
          if (d.open) openGroups.add(name);
          else openGroups.delete(name);
        },
        true,
      );
      return update;
    },
  };
}
