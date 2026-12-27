import { generateWorld } from '../../src/gen/terrain';
import { scatterWorld } from '../../src/gen/scatter';
import { Building, BuildingKind, GUNS_TO, OPEN_AT, PLANS_MOST, RULES_USUAL, Resort } from '../../src/sim/resort';
import { Session } from '../../src/game/session';
import { areasOf } from '../../src/sim/areas';
import { dayInfo } from '../../src/sim/management';

// What opens and shuts by itself, and the owner's hand on it.
//   - the standing rules: how much snow opens a run, how deep the cannons lay, on which evenings
//     the lights go on, a hut nobody can get to, a lift that runs on busy days only
//   - a switch thrown for today only goes back the next morning
//   - the morning line: what the rules changed at seven, and its undo
//   - plans: every switch kept under a name and put back with one call
//   - areas: each lift with the runs and houses it serves
//   - all of it saved and loaded
const seed = Number(process.argv[2] ?? 7);
const world = generateWorld(seed);
const density = scatterWorld(world).forestDensity;

let failed = 0;
const say = (ok: boolean, text: string) => {
  if (!ok) failed++;
  console.log(`${ok ? 'ok  ' : 'FAIL'} ${text}`);
};
const note = (text: string) => console.log(`     ${text}`);

const fresh = () => {
  const resort = new Resort(world, density);
  resort.buildStarter();
  const s = new Session(resort, seed);
  s.fitFleet();
  s.clock.speed = 1;
  return { resort, s };
};
const play = (s: Session, n: number): void => {
  let d = 0;
  while (d < n) if (s.step(1).newDay) d++;
};
const until = (s: Session, hour: number): void => {
  while (s.clock.hour < hour) s.step(1);
};
/** to the next morning, a little past seven */
const morning = (s: Session): void => {
  play(s, 1);
  until(s, 7.2);
};
/** the same depth of snow everywhere (the weather stands still while a check sets it by hand) */
const snow = (s: Session, cm: number | ((alt: number) => number)): void => {
  s.weather.frozen = true;
  for (let i = 0; i < s.weather.depth.length; i++) s.weather.depth[i] = typeof cm === 'number' ? cm : cm(800 + i * 100);
};
const put = (resort: Resort, kind: BuildingKind, cx: number, cz: number, reach = 600): Building | null => {
  for (let r = 0; r <= reach; r += 30) {
    const n = Math.max(1, Math.round((2 * Math.PI * r) / 30));
    for (let k = 0; k < n; k++) {
      const a = (k / n) * Math.PI * 2;
      const p = resort.planBuilding(kind, cx + Math.cos(a) * r, cz + Math.sin(a) * r);
      if (!p.issues.length) return resort.addBuilding(p);
    }
  }
  return null;
};

console.log('— how much snow opens a run —');
{
  const { resort, s } = fresh();
  until(s, 8);
  say(JSON.stringify(resort.rules) === JSON.stringify(RULES_USUAL) && OPEN_AT[0] === 8, `a new resort has the usual rules: ${JSON.stringify(resort.rules)}`);
  // twelve centimetres everywhere: enough to ski, not enough for an owner who asks for fifteen
  snow(s, 12);
  for (const r of resort.runs) resort.setRunClosed(r.id, false);
  morning(s);
  say(resort.runs.every((r) => r.use === 'ski'), `12 cm everywhere: every run is skied (${resort.runs.map((r) => `${r.name} ${r.use}`).join(', ')})`);
  resort.setRules({ openAt: 15 });
  morning(s);
  say(resort.runs.every((r) => r.use === 'ski'), 'asked for 15 cm from now on: what is open stays open (it holds on while it can be skied)');
  // a morning without snow, then twelve centimetres again
  snow(s, 0);
  morning(s);
  say(resort.runs.every((r) => r.use !== 'ski'), 'the snow gone: nothing is skied');
  snow(s, 12);
  morning(s);
  say(resort.runs.every((r) => r.use !== 'ski' && (r.ready ?? 0) < 0.01 && r.cover > 0.99), `12 cm again: it can be skied, but nothing opens (${Math.round(resort.runs[0].cover * 100)} % has the snow to ski, ${Math.round((resort.runs[0].ready ?? 0) * 100)} % the snow asked for)`);
  snow(s, 16);
  morning(s);
  say(resort.runs.every((r) => r.use === 'ski'), '16 cm: every run opens');
  resort.setRules({ openAt: 9 });
  say(resort.rules.openAt === 15, 'a depth that is not one of the steps is not taken');
}

console.log('\n— the cannons, to a depth —');
{
  const made = (to: number, lying: number): { cm: number; cost: number; depth: number } => {
    const { resort, s } = fresh();
    until(s, 8);
    resort.setRules({ gunsTo: to });
    const r = [...resort.runs].sort((a, b) => b.length - a.length)[0];
    resort.setRunCannons(r.id, { fitted: true });
    snow(s, lying);
    // a cold night
    s.weather.frozen = false;
    for (let k = 0; k < 3; k++) play(s, 1);
    const cost = s.economy.days.slice(-3).reduce((a, d) => a + (d.cost.snow ?? 0), 0);
    return { cm: r.made, cost, depth: resort.gunDepth(r, (x, z) => resort.snow.depthAt(s.weather, x, z)) };
  };
  const full = made(0, 60);
  const to30 = made(30, 60);
  const thin = made(30, 5);
  note(`three nights with 60 cm lying: the full base, ${full.cm.toFixed(0)} cm made for € ${Math.round(full.cost)}; to 30 cm, ${to30.cm.toFixed(0)} cm for € ${Math.round(to30.cost)}`);
  say(full.cm > 3 && to30.cm < 0.5 && to30.cost < full.cost * 0.1, 'with enough lying the cannons stay silent where the owner has set a depth, and lay their base where not');
  say(thin.cm > 3, `with 5 cm lying they run to make it up: ${thin.cm.toFixed(0)} cm made, ${thin.depth.toFixed(0)} cm lying where they stand`);
  say(GUNS_TO.includes(30) && GUNS_TO[0] === 0, 'the steps are the full base, 30 and 50 cm');
}

console.log('\n— the lights by the kind of day —');
{
  const lit = (rule: 'all' | 'busy'): { weekday: boolean; busy: boolean } => {
    const { resort, s } = fresh();
    until(s, 8);
    snow(s, 80);
    const r = [...resort.runs].sort((a, b) => a.length - b.length)[0];
    resort.setRunLights(r.id, { fitted: true });
    resort.setRules({ lightDays: rule });
    const out = { weekday: false, busy: false };
    let seen = 0;
    while (seen < 3) {
      const kind = dayInfo(s.clock.day).kind;
      until(s, 19);
      if (kind === 'weekday' && !(seen & 1)) {
        out.weekday = s.people.evening;
        seen |= 1;
      } else if (kind !== 'weekday' && !(seen & 2)) {
        out.busy = s.people.evening;
        seen |= 2;
      }
      play(s, 1);
    }
    return out;
  };
  const all = lit('all');
  const busy = lit('busy');
  say(all.weekday && all.busy, 'every evening: lit on a weekday and at a weekend');
  say(!busy.weekday && busy.busy, 'at weekends and in holiday weeks only: a weekday evening stays dark, a busy one is lit');
}

console.log('\n— a hut nobody can get to —');
{
  const { resort, s } = fresh();
  until(s, 8);
  snow(s, 80);
  const chair = resort.lifts.find((l) => l.type !== 'drag' && l.type !== 'carpet')!;
  const hut = put(resort, 'hut', chair.top.x, chair.top.z);
  say(!!hut, hut ? `a hut by the top of ${chair.name}: ${hut.name}` : 'no hut could be placed by the top station');
  if (hut) {
    play(s, 2);
    const paid = s.economy.days[s.economy.days.length - 1].cost.hutcost ?? 0;
    say(!hut.idle && paid > 50, `the lift runs: the hut can be got to, and its crew is paid (€ ${Math.round(paid)} a day)`);
    until(s, 14);
    resort.setLiftMode(chair.id, 'closed');
    s.step(1);
    say(hut.idle === true && s.economy.standsBy(hut), 'the lift shut at two in the afternoon: nobody can get to it, and it stands shut');
    play(s, 1);
    const late = s.economy.days[s.economy.days.length - 1].cost.hutcost ?? 0;
    say(late > 50, `its crew was up that morning and is paid for the day (€ ${Math.round(late)})`);
    play(s, 1);
    const none = s.economy.days[s.economy.days.length - 1].cost.hutcost ?? 0;
    say(none === 0, `the day after, cut off from morning to night, nobody is paid to mind it (€ ${Math.round(none)})`);
    resort.setRules({ houses: 'always' });
    play(s, 1);
    const kept = s.economy.days[s.economy.days.length - 1].cost.hutcost ?? 0;
    say(hut.idle === true && !s.economy.standsBy(hut) && kept > 50, `staffed all the same where the rule is set so (€ ${Math.round(kept)})`);
    resort.setLiftMode(chair.id, 'auto');
    s.step(1);
    say(!hut.idle, 'the lift runs again: it can be got to');
  }
}

console.log('\n— a lift on busy days only; today only; the morning line —');
{
  const { resort, s } = fresh();
  until(s, 8);
  snow(s, 80);
  const drag = resort.lifts.find((l) => l.type === 'drag' || l.type === 'carpet') ?? resort.lifts[resort.lifts.length - 1];
  resort.setLiftDays(drag.id, 'busy');
  let okWeek = true;
  let okBusy = true;
  let line = '';
  let undone = false;
  let back = true;
  for (let d = 0; d < 8; d++) {
    morning(s);
    const kind = dayInfo(s.clock.day).kind;
    if (kind === 'weekday') {
      if (drag.status !== 'closed' || !drag.resting) okWeek = false;
      const k = s.morningLine.findIndex((c) => c.kind === 'lift' && c.id === drag.id);
      if (k >= 0 && !undone) {
        line = `${s.morningLine[k].name} ${s.morningLine[k].text} · ${s.morningLine[k].label}`;
        s.undoMorning(k);
        s.step(1);
        undone = drag.status === 'running' && drag.mode === 'open' && drag.back === 'auto';
        // the next morning it is on automatic again
        morning(s);
        d++;
        if (drag.mode !== 'auto' || drag.back) back = false;
      }
    } else if (drag.status !== 'running' || drag.resting) okBusy = false;
  }
  say(okWeek, 'on a weekday it rests');
  say(okBusy, 'at a weekend and in a holiday week it runs');
  say(!!line, `the morning line says so: "${line}"`);
  say(undone, 'undone for today, it runs by the owner\'s word');
  say(back, 'and the next morning it is on automatic again');

  // a run, for today only
  const r = resort.runs[0];
  until(s, 9);
  resort.setToday('run', r.id, 'shut');
  say(r.closed && r.back?.rule === 'auto' && r.back.closed === false, `${r.name} shut for today: it remembers what it was`);
  morning(s);
  say(!r.closed && !r.back && r.rule === 'auto', 'the next morning it is by the snow again');
  resort.setToday('run', r.id, 'shut');
  resort.setRunClosed(r.id, false);
  say(!r.back, 'thrown back by hand the same day, there is nothing left to undo');
  resort.setToday('run', r.id, 'shut');
  resort.setRunRule(r.id, 'ski');
  morning(s);
  say(r.closed && r.rule === 'ski', 'a switch thrown by hand after it stands: the day\'s end does not take it back');
  resort.setRunClosed(r.id, false);
  resort.setRunRule(r.id, 'auto');

  // the snow goes: the line lists the runs, and one is skied all the same
  morning(s);
  snow(s, 0);
  morning(s);
  const off = s.morningLine.filter((c) => c.kind === 'run' && c.to === 'ski');
  say(off.length === resort.runs.length, `the snow gone in a night: the line names ${off.length} runs with "${off[0]?.label}"`);
  const k = s.morningLine.findIndex((c) => c.kind === 'run' && c.id === r.id);
  s.undoMorning(k);
  s.step(1);
  say(r.rule === 'ski' && r.use === 'ski' && r.back?.rule === 'auto' && s.morningLine[k].undone === true, `${r.name} is skied today at the owner's risk`);
  morning(s);
  say(r.rule === 'auto' && r.use !== 'ski', 'and not tomorrow');
}

console.log('\n— plans —');
{
  const { resort, s } = fresh();
  until(s, 8);
  const [a, b] = resort.runs;
  const lift = resort.lifts[0];
  say(!!resort.savePlan('  Full   winter ') && resort.plans[0].name === 'Full winter', `everything as it stands kept as "${resort.plans[0]?.name}"`);
  resort.setRunClosed(a.id, true);
  resort.setRunRule(b.id, 'path');
  resort.setLiftMode(lift.id, 'closed');
  resort.setLiftDays(resort.lifts[resort.lifts.length - 1].id, 'busy');
  say(!resort.planStands(resort.plans[0]), 'with three switches thrown the plan no longer stands');
  resort.savePlan('Top only');
  say(resort.plans.length === 2 && resort.planStands(resort.plans[1]), 'the new state kept as "Top only"');
  const n = resort.applyPlan('Full winter');
  say(n === 4 && !a.closed && b.rule === 'auto' && lift.mode === 'auto' && !resort.lifts[resort.lifts.length - 1].days && resort.planStands(resort.plans[0]), `"Full winter" put back: ${n} things changed, and it stands`);
  say(resort.applyPlan('Top only') === 4 && a.closed && b.rule === 'path' && lift.mode === 'closed', '"Top only" again: as it was kept');
  resort.savePlan('top ONLY');
  say(resort.plans.length === 2, 'a plan kept under a name already there replaces it');
  // a run a race holds shut is not the owner's switch: a plan neither lifts the shut nor keeps it
  resort.applyPlan('Full winter');
  resort.planHold = (r) => r.id === b.id;
  resort.setRunClosed(b.id, true);
  say(resort.planStands(resort.plans[0]), 'a run shut for a race does not make the plan stand any less');
  resort.applyPlan('Full winter');
  say(b.closed, 'and putting the plan back does not open it');
  resort.planHold = () => false;
  resort.setRunClosed(b.id, false);
  resort.applyPlan('Top only');
  for (let k = 0; k < 10; k++) resort.savePlan(`Plan ${k}`);
  say(resort.plans.length === PLANS_MOST, `${PLANS_MOST} plans are kept and no more`);
  resort.dropPlan('Plan 0');
  say(resort.plans.length === PLANS_MOST - 1 && !resort.plans.some((p) => p.name === 'Plan 0'), 'one dropped');
  // saved and loaded, with rules, a day-only switch and a lift on busy days
  resort.setRules({ openAt: 25, gunsTo: 50, lightDays: 'busy', houses: 'always', walkAcross: 40 });
  resort.applyPlan('Full winter');
  resort.setToday('run', a.id, 'shut');
  resort.setToday('lift', lift.id, 'open');
  resort.setLiftDays(lift.id, 'busy');
  const data = JSON.parse(JSON.stringify({ ...resort.serialize(), game: s.serialize() }));
  const r2 = new Resort(world, density);
  r2.restore(data);
  const s2 = new Session(r2, seed);
  s2.restore(data.game);
  const a2 = r2.runs.find((x) => x.id === a.id)!;
  const l2 = r2.lifts.find((x) => x.id === lift.id)!;
  say(JSON.stringify(r2.rules) === JSON.stringify(resort.rules), `the rules come back: ${JSON.stringify(r2.rules)}`);
  say(JSON.stringify(r2.plans) === JSON.stringify(resort.plans), `and the ${r2.plans.length} plans`);
  say(a2.closed && a2.back?.rule === 'auto' && l2.mode === 'open' && l2.back === 'auto' && l2.days === 'busy', 'a switch thrown for today is still for today only, and the lift keeps its days');
  say(JSON.stringify({ ...r2.serialize(), game: s2.serialize() }) === JSON.stringify(data), 'saved again at once it is the same, byte for byte');
  const old = JSON.parse(JSON.stringify(data));
  delete old.rules;
  delete old.plans;
  const r3 = new Resort(world, density);
  r3.restore(old);
  say(JSON.stringify(r3.rules) === JSON.stringify(RULES_USUAL) && r3.plans.length === 0, 'a save from before has the usual rules and no plans');
}

console.log('\n— areas —');
{
  const { resort, s } = fresh();
  until(s, 8);
  const chair = resort.lifts.find((l) => l.type !== 'drag' && l.type !== 'carpet')!;
  const hut = put(resort, 'hut', chair.top.x, chair.top.z);
  const areas = areasOf(resort);
  for (const a of areas) note(`${a.name}: ${a.lift ? 'lift' : 'no lift'}; runs ${a.runs.map((r) => r.name).join(', ') || '–'}; houses ${a.houses.map((b) => b.name).join(', ') || '–'}`);
  const runs = areas.flatMap((a) => a.runs);
  say(runs.length === resort.runs.length && new Set(runs).size === runs.length, 'every run is in one area and one only');
  say(areas.filter((a) => a.lift).length === resort.lifts.length, 'every lift heads an area');
  const top = areas.find((a) => a.lift === chair)!;
  say(top.runs.length >= 2 && (!hut || top.houses.includes(hut)), `${chair.name} has the runs from its top${hut ? ' and the hut beside it' : ''}`);
  const drag = resort.lifts.find((l) => l.type === 'drag' || l.type === 'carpet');
  if (drag) say(areas.find((a) => a.lift === drag)!.runs.some((r) => r.length < 500), `${drag.name} has the nursery slope`);
  const own = resort.buildings.filter((b) => !b.owner && b.kind !== 'parking');
  say(areas.flatMap((a) => a.houses).length === own.length, `the ${own.length} houses of the resort's own are each in one area`);
}

console.log(failed ? `\n${failed} failed` : '\nall held');
process.exit(failed ? 1 : 0);
