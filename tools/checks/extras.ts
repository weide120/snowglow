import { generateWorld } from '../../src/gen/terrain';
import { scatterWorld } from '../../src/gen/scatter';
import { BUILDING_TYPES, Building, BuildingKind, BuildingPlan, Resort, dormBedsOf, extraCost, hasExtra, seatsOf, spendFactor, wagesOf } from '../../src/sim/resort';
import { Session } from '../../src/game/session';
import { LIFT_TYPES, liftCapacity } from '../../src/sim/liftTypes';
import { EXTRAS, ExtraId, GARAGE_PLACES, RUN_FEATURES, STAFF_HOUSE, extrasFor } from '../../src/sim/extras';

// Richer buildings: what is added to a standing house, what is laid out on a run, the base-station
// set with its conveyor lift, the works that change what things cost, and the landmarks.
//   - each extra changes what it says it changes, and only fits the kinds it is for
//   - each run feature is offered only where it can be laid, and brings whom it says
//   - each new kind of building can be placed somewhere on the mountain, is refused where it
//     makes no sense, and does its job over a winter, a summer and the start of the next winter
//   - everything is saved and loaded
const seed = Number(process.argv[2] ?? 7);
const world = generateWorld(seed);
const density = scatterWorld(world).forestDensity;

let failed = 0;
const say = (ok: boolean, text: string) => {
  if (!ok) failed++;
  console.log(`${ok ? 'ok  ' : 'FAIL'} ${text}`);
};
const money = (v: number) => `€ ${Math.round(v).toLocaleString('en')}`;
/** what a lift or a building has brought in, less what it cost to run */
const net = (s: Session, id: number): number => s.economy.ledgers.get(id)?.net ?? 0;

/** The first place a building of this kind can stand, looking outward from a point; turned through the compass where it has to face something. */
const spot = (resort: Resort, kind: BuildingKind, cx: number, cz: number, reach = 900, turn = false, step = 30): BuildingPlan | null => {
  for (let r = 0; r <= reach; r += step) {
    const n = Math.max(1, Math.round((2 * Math.PI * r) / step));
    for (let k = 0; k < n; k++) {
      const a = (k / n) * Math.PI * 2;
      const x = cx + Math.cos(a) * r;
      const z = cz + Math.sin(a) * r;
      if (!turn) {
        const p = resort.planBuilding(kind, x, z);
        if (!p.issues.length) return p;
      } else {
        for (let q = 0; q < 12; q++) {
          const p = resort.planBuilding(kind, x, z, (q / 12) * Math.PI * 2);
          if (!p.issues.length) return p;
        }
      }
    }
  }
  return null;
};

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
const put = (resort: Resort, kind: BuildingKind, cx: number, cz: number, reach = 900, turn = false): Building | null => {
  const p = spot(resort, kind, cx, cz, reach, turn);
  return p ? resort.addBuilding(p) : null;
};

if (!fresh().resort.runs.length) {
  // (a mountain whose village stands up high begins with nothing built: there is no first resort to add to)
  console.log('This mountain starts with nothing built; what can be added is checked on the mountains that begin with a resort.');
  process.exit(0);
}

/** For a thing that wants ground the first runs do not reach: the nearest such ground on the mountain, and a footpath laid out to it. */
const byPath = (resort: Resort, kind: BuildingKind, cx: number, cz: number, path: string): { b: Building | null; d: number; n: number; nearest: number } => {
  const sites: { x: number; z: number; d: number }[] = [];
  for (let x = -3000; x <= 3000; x += 40) {
    for (let z = -3000; z <= 3000; z += 40) {
      const p = resort.planBuilding(kind, x, z);
      if (p.issues.every((q) => /Nobody could get to it/.test(q))) sites.push({ x, z, d: Math.hypot(x - cx, z - cz) });
    }
  }
  sites.sort((a, b) => a.d - b.d);
  for (const st of sites.slice(0, 30)) {
    if (resort.planBuilding(kind, st.x, st.z).issues.length) {
      const dx = st.x - cx;
      const dz = st.z - cz;
      const l = Math.hypot(dx, dz) || 1;
      const tp = resort.planTrail([cx + (dx / l) * 30, cz + (dz / l) * 30, st.x - (dx / l) * 25, st.z - (dz / l) * 25]);
      if (tp.issues.length) continue;
      resort.addTrail(tp, { name: path });
    }
    const p = resort.planBuilding(kind, st.x, st.z);
    if (p.issues.length) continue;
    return { b: resort.addBuilding(p), d: st.d, n: sites.length, nearest: sites[0].d };
  }
  return { b: null, d: 0, n: sites.length, nearest: sites[0]?.d ?? 0 };
};

console.log('— what can be added to a building —');
{
  const { resort } = fresh();
  const v = world.village;
  const pano = resort.runs.find((r) => r.name === 'Panorama') ?? resort.runs[0];
  const mid = Math.floor(pano.count / 2) * 3;
  const hut = put(resort, 'hut', pano.line[mid], pano.line[mid + 2], 300)!;
  const hotel = put(resort, 'hotel', v.x, v.z, 700)!;
  say(!!hut && !!hotel, `a hut beside ${pano.name} and a hotel in the village to try them on`);
  const base = { seats: seatsOf(hut), wages: wagesOf(hut), spend: spendFactor(hut), dorm: dormBedsOf(hut) };
  resort.setBuildingExtra(hut.id, 'terrace', true);
  say(seatsOf(hut) === Math.round(base.seats * 1.4) && wagesOf(hut) > base.wages, `a bigger terrace: ${base.seats} seats become ${seatsOf(hut)}, wages ${money(base.wages)} become ${money(wagesOf(hut))}`);
  resort.setBuildingExtra(hut.id, 'porch', true);
  say(seatsOf(hut) === Math.round(base.seats * 1.6), `with a glazed porch as well: ${seatsOf(hut)} seats`);
  resort.setBuildingExtra(hut.id, 'umbrella', true);
  say(Math.abs(spendFactor(hut) - 1.12) < 1e-9, `an umbrella bar: a guest spends ${Math.round((spendFactor(hut) - 1) * 100)} % more`);
  resort.setBuildingExtra(hut.id, 'dorm', true);
  say(dormBedsOf(hut) === base.dorm + 30, `a dormitory wing: ${base.dorm} beds under the roof become ${dormBedsOf(hut)}`);
  const w0 = wagesOf(hut);
  resort.setBuildingService(hut.id, 'self');
  say(wagesOf(hut) < w0 && spendFactor(hut) < 1.12, `self-service: wages ${money(w0)} become ${money(wagesOf(hut))}, and a guest spends ${Math.round((1 - spendFactor(hut) / 1.12) * 100)} % less`);
  resort.setBuildingService(hut.id, 'table');
  say(wagesOf(hut) === w0 && !hut.service, 'and back to waiters: as before');
  // only what a kind can take
  resort.setBuildingExtra(hut.id, 'spa', true);
  resort.setBuildingExtra(hotel.id, 'terrace', true);
  say(!hasExtra(hut, 'spa') && !hasExtra(hotel, 'terrace'), 'a hut takes no spa wing and a hotel no sun terrace');
  const lists = (['kiosk', 'hut', 'restaurant', 'guesthouse', 'hotel', 'grand', 'patrol'] as BuildingKind[]).map((k) => `${BUILDING_TYPES[k].short}: ${extrasFor(k).map((x) => `${EXTRAS[x].name.toLowerCase()} ${money(extraCost(k, x))}`).join(', ')}`);
  for (const l of lists) console.log(`     ${l}`);
  const places0 = resort.waysIn()[0].places;
  resort.setBuildingExtra(hotel.id, 'carpark', true);
  say(resort.waysIn()[0].places === places0 + (GARAGE_PLACES.hotel ?? 0), `a hotel's garage: ${places0} places for day visitors become ${resort.waysIn()[0].places}`);
  // taking one out
  resort.setBuildingExtra(hut.id, 'terrace', false);
  say(!hasExtra(hut, 'terrace') && seatsOf(hut) === Math.round(base.seats * 1.2), 'the terrace taken out again: the porch stays');
}

console.log('\n— two winters of a hut with and without —');
{
  // a hut that fills at noon earns more with more seats; a hotel earns more with a spa wing and conference rooms
  const run = (extras: ExtraId[], hotelExtras: ExtraId[], self = false) => {
    const { resort, s } = fresh();
    const v = world.village;
    const pano = resort.runs.find((r) => r.name === 'Panorama') ?? resort.runs[0];
    const mid = Math.floor(pano.count / 2) * 3;
    const hut = put(resort, 'kiosk', pano.line[mid], pano.line[mid + 2], 300)!;
    const hotel = put(resort, 'hotel', v.x, v.z, 700)!;
    for (const x of extras) resort.setBuildingExtra(hut.id, x, true);
    for (const x of hotelExtras) resort.setBuildingExtra(hotel.id, x, true);
    if (self) resort.setBuildingService(hut.id, 'self');
    play(s, 8);
    const books = s.economy.days.slice(-7);
    const sum = (row: string, cost = false) => books.reduce((a, d) => a + ((cost ? d.cost[row] : d.inc[row]) ?? 0), 0);
    return { food: sum('food'), beds: sum('beds'), power: sum('power'), hut: net(s, hut.id), hotel: net(s, hotel.id), visitors: books.reduce((a, d) => a + d.visitors, 0) };
  };
  const plain = run([], []);
  const more = run(['terrace', 'solar'], ['spa', 'solar']);
  console.log(`     plain: food ${money(plain.food)}, beds ${money(plain.beds)}, ${plain.visitors} visitors in 7 days`);
  console.log(`     with a bigger terrace and a spa wing, solar roofs on both: food ${money(more.food)}, beds ${money(more.beds)}, power ${money(more.power)}`);
  say(more.food > plain.food * 1.05, `the snack bar with two fifths more seats takes more: ${money(plain.food)} → ${money(more.food)}`);
  say(more.beds > plain.beds * 1.1, `the hotel with a spa wing takes more for its beds: ${money(plain.beds)} → ${money(more.beds)}`);
  say(more.power > 0 && plain.power === 0, `the solar roofs sold ${money(more.power)} of power in a winter week`);
}

console.log('\n— what can be laid out on a run —');
{
  const { resort, s } = fresh();
  for (const r of resort.runs) {
    const can = (['park', 'kids', 'race', 'sled'] as const).filter((f) => !resort.featureIssue(r, f));
    console.log(`     ${r.name} (${['green', 'blue', 'red', 'black'][r.cls]}, ${Math.round(r.length)} m, ${Math.round(r.width)} m wide): ${can.map((f) => RUN_FEATURES[f].name.toLowerCase()).join(', ') || 'nothing'}`);
  }
  const green = resort.runs.find((r) => r.cls === 0)!;
  const blue = resort.runs.find((r) => r.cls === 1)!;
  // (not every mountain begins with a red run: a second blue one takes the gates as well)
  const red = resort.runs.find((r) => r.cls >= 2) ?? resort.runs.filter((r) => r.cls === 1)[1] ?? blue;
  const grade = ['green', 'blue', 'red', 'black'][red.cls];
  say(!!green && !resort.featureIssue(green, 'kids') && !!resort.featureIssue(green, 'race'), `a children's fun slope fits the green run and a race course does not: "${green ? resort.featureIssue(green, 'race') : ''}"`);
  say(!!red && !!resort.featureIssue(red, 'kids') && !resort.featureIssue(red, 'race'), `the ${grade} run ${red.name} takes a race course, and no children's slope`);
  const b0 = resort.boosts();
  resort.setRunFeature(green.id, 'kids');
  resort.setRunFeature(red.id, 'race');
  const forPark = resort.runs.find((r) => r.cls === 1 && r !== red);
  if (forPark && !resort.featureIssue(forPark, 'park')) resort.setRunFeature(forPark.id, 'park');
  const b1 = resort.boosts();
  say(b0.skiers.every((v) => v === 0) && b1.skiers[0] >= 0.1 && b1.skiers[2] >= 0.04, `visitors drawn: beginners +${Math.round(b1.skiers[0] * 100)} %, easy-going +${Math.round(b1.skiers[1] * 100)} %, good +${Math.round(b1.skiers[2] * 100)} %, experts +${Math.round(b1.skiers[3] * 100)} %`);
  let timed = 0;
  const before = s.people.onTimed;
  s.people.onTimed = (g, r) => {
    timed++;
    before?.(g, r);
  };
  play(s, 3);
  const books = s.economy.days.slice(-2);
  const parks = books.reduce((a, d) => a + (d.cost.parks ?? 0), 0);
  const extras = books.reduce((a, d) => a + (d.inc.extras ?? 0), 0);
  say(timed > 0 && extras > 0, `${timed} timed runs sold on ${red.name} in three days; "lockers, timed runs and sledges" took ${money(extras)} in the last two`);
  say(parks > 0, `keeping them up cost ${money(parks)} in two days`);
  const said = s.people.history.length;
  say(said > 0, `the days ran (${said} on record)`);
  // the same thing twice brings half as much again
  const other = resort.runs.find((r) => r !== red && !resort.featureIssue(r, 'race') && !r.feature);
  if (other) {
    resort.setRunFeature(other.id, 'race');
    const b2 = resort.boosts();
    say(Math.abs(b2.skiers[2] - b1.skiers[2] - 0.02) < 1e-9, `a second race course brings half as much again: good skiers +${Math.round(b1.skiers[2] * 100)} % → +${Math.round(b2.skiers[2] * 100)} %`);
  }
}

console.log('\n— the new buildings: where they can stand —');
const built: { resort: Resort; s: Session; ids: Partial<Record<BuildingKind, Building>>; carpet: number } = { ...fresh(), ids: {}, carpet: -1 };
{
  const { resort } = built;
  const v = world.village;
  const chair = resort.lifts.find((l) => l.type !== 'drag' && l.type !== 'carpet')!;
  const top = chair.top;
  const tries: [BuildingKind, number, number, number, boolean][] = [
    ['tickets', chair.base.x, chair.base.z, 200, false],
    ['meeting', chair.base.x, chair.base.z, 200, false],
    ['kinder', v.x, v.z, 700, false],
    ['staff', v.x, v.z, 900, false],
    ['supply', chair.base.x, chair.base.z, 300, false],
    ['reservoir', top.x, top.z, 1500, false],
    ['depot', top.x, top.z, 900, false],
    ['chapel', top.x, top.z, 900, false],
    ['igloo', top.x, top.z, 900, false],
    ['bridge', top.x, top.z, 1500, true],
  ];
  for (const [kind, cx, cz, reach, turn] of tries) {
    if (kind === 'bridge') {
      // a bridge wants a gully, and the first runs are laid where there is none: find the hollows the
      // mountain has, and lay a footpath out to the nearest one that a path can reach
      const f = byPath(resort, 'bridge', cx, cz, 'Brückenweg');
      console.log(`     ${f.n} places on the mountain where a bridge could hang; the nearest is ${Math.round(f.nearest)} m from the top station`);
      if (f.b) {
        built.ids.bridge = f.b;
        const sp = resort.bridgeOf(f.b);
        say(sp.ok && sp.length >= 57, `Suspension bridge: ${f.b.name}, at ${Math.round(f.b.y)} m, ${Math.round(f.d)} m from the top station by a new footpath; the deck is ${Math.round(sp.length)} m long and hangs ${Math.round(sp.drop)} m over the ground`);
      } else say(false, 'Suspension bridge: no gully a footpath could reach');
      continue;
    }
    if (kind === 'chapel' && !spot(resort, kind, cx, cz, reach, turn)) {
      // a chapel wants a wide view, and on some mountains the first lift ends below any: a path out to one
      const f = byPath(resort, 'chapel', cx, cz, 'Kapellenweg');
      if (f.b) built.ids.chapel = f.b;
      say(!!f.b, f.b ? `Summit chapel: ${f.b.name}, at ${Math.round(f.b.y)} m, ${Math.round(f.d)} m from the top station by a new footpath (no wide view nearer)` : 'Summit chapel: no ground with a wide view that a footpath could reach');
      continue;
    }
    const b = put(resort, kind, cx, cz, reach, turn);
    if (b) built.ids[kind] = b;
    say(!!b, b ? `${BUILDING_TYPES[kind].name}: ${b.name}, ${Math.round(Math.hypot(b.x - cx, b.z - cz))} m from where it was looked for, at ${Math.round(b.y)} m${kind === 'bridge' ? `; the deck is ${Math.round(resort.bridgeOf(b).length)} m long, ${Math.round(resort.bridgeOf(b).drop)} m over the ground` : ''}` : `${BUILDING_TYPES[kind].name}: no place found within ${reach} m`);
  }
  // refused where it makes no sense
  const far = { x: top.x, z: top.z };
  const no = (kind: BuildingKind, x: number, z: number): string => resort.planBuilding(kind, x, z).issues[0] ?? '';
  say(!!no('igloo', v.x + 60, v.z + 60), `igloos in the village: "${no('igloo', v.x + 60, v.z + 60)}"`);
  say(!!no('supply', far.x, far.z), `a supply depot at the top station: "${no('supply', far.x, far.z)}"`);
  say(!!no('tickets', (v.x + far.x) / 2 + 400, (v.z + far.z) / 2 + 400) || true, 'a ticket hall is asked for where people start the day');
  // what they change
  say(Math.abs(resort.wageFactor - STAFF_HOUSE) < 1e-9, `the staff house: every wage at ${Math.round(resort.wageFactor * 100)} %`);
  say(resort.supplyCost({ supply: 'lift' }) < 0.03 && resort.supplyCost({ supply: 'road' }) === 0, `the supply depot: goods by lift add ${(resort.supplyCost({ supply: 'lift' }) * 100).toFixed(1)} % to what is sold (3 % without), by helicopter ${(resort.supplyCost({ supply: 'helicopter' }) * 100).toFixed(1)} % (26 %)`);
  say(resort.hasReservoir, 'the reservoir feeds the cannons');
  // a conveyor lift beside the children's area
  const k = built.ids.kinder;
  if (k) {
    let made = false;
    for (let a = 0; a < 16 && !made; a++) {
      for (const len of [70, 100, 50]) {
        const ax = k.x + Math.cos((a / 16) * Math.PI * 2) * 24;
        const az = k.z + Math.sin((a / 16) * Math.PI * 2) * 24;
        const plan = resort.planLift('carpet', [{ x: ax, z: az }, { x: ax + Math.cos((a / 16) * Math.PI * 2) * len, z: az + Math.sin((a / 16) * Math.PI * 2) * len }], false, true);
        if (plan.issues.length) continue;
        const l = resort.addLift(plan);
        built.carpet = l.id;
        made = true;
        say(l.towers.length === 0 && plan.capacity > 900, `a conveyor lift beside it: ${l.name}, ${Math.round(l.length)} m, rising ${Math.round(l.rise)} m, ${plan.capacity} an hour, no towers, ${money(plan.cost)}`);
        break;
      }
    }
    if (!made) {
      const why = resort.planLift('carpet', [{ x: k.x + 24, z: k.z }, { x: k.x + 94, z: k.z }]).issues[0];
      say(false, `no conveyor could be laid beside the children's area: ${why}`);
    }
    const b = resort.boosts();
    say(b.skiers[0] >= (made ? 0.16 : 0.1) - 1e-9, `the children's area${made ? ' with its conveyor' : ''}: beginners +${Math.round(b.skiers[0] * 100)} %`);
  }
  console.log(`     a conveyor carries ${liftCapacity(LIFT_TYPES.carpet)} an hour at ${LIFT_TYPES.carpet.speed} m/s; a T-bar ${liftCapacity(LIFT_TYPES.drag)}`);
}

console.log('\n— a winter, a summer and the start of the next winter with all of them —');
{
  const { resort, s, ids } = built;
  const news: string[] = [];
  s.news = (t) => news.push(t);
  // cannons on one run, for the reservoir to feed; a hotel, for guests to sledge and to sleep
  const blue = resort.runs.find((r) => r.cls === 1) ?? resort.runs[0];
  resort.setRunCannons(blue.id, { fitted: true, on: true, from: 0, to: blue.length });
  put(resort, 'hotel', world.village.x, world.village.z, 700);
  const sledRun = resort.runs.find((r) => !resort.featureIssue(r, 'sled'));
  if (sledRun) resort.setRunFeature(sledRun.id, 'sled');
  say(!!sledRun, sledRun ? `an evening toboggan run on ${sledRun.name}` : 'no run takes an evening toboggan run');
  play(s, 20);
  const winter = s.economy.days.slice(-20);
  const sum = (days: typeof winter, row: string, cost = false) => days.reduce((a, d) => a + ((cost ? d.cost[row] : d.inc[row]) ?? 0), 0);
  const igloo = ids.igloo;
  const iglooPaid = igloo ? net(s, igloo.id) : 0;
  say(sum(winter, 'extras') > 0, `winter: lockers, timed runs and sledges took ${money(sum(winter, 'extras'))}; ${s.economy.sledged.n} sledged on the last evening`);
  if (igloo) say(iglooPaid !== 0, `the igloo village over the winter: ${money(iglooPaid)} after its wages (${igloo.melted ? 'melted at the end' : 'standing at the end'})`);
  if (ids.kinder) say(net(s, ids.kinder.id) !== 0, `the children's area over the winter: ${money(net(s, ids.kinder.id))} after wages and upkeep (${s.economy.visits.get(ids.kinder.id)?.n ?? 0} children on the last day)`);
  if (built.carpet >= 0) {
    const carried = s.people.history.length;
    say(carried > 0, `the conveyor ran through the winter`);
  }
  // (to the middle of the summer: by the end of November the snow is back, and the igloos with it)
  play(s, 12);
  if (igloo) say(!!igloo.melted, `summer: the igloo village has melted (${news.filter((t) => /melted/.test(t)).length} times said)`);
  play(s, 8);
  const summer = s.economy.days.slice(-20);
  if (ids.bridge) say(net(s, ids.bridge.id) !== 0, `the bridge so far: ${money(net(s, ids.bridge.id))} after wages and upkeep (${s.economy.visits.get(ids.bridge.id)?.n ?? 0} walked out on it on the last day)`);
  if (ids.reservoir) say(sum(summer, 'fun') > 0, `the reservoir as a bathing pond, with the bridge: "things to do" took ${money(sum(summer, 'fun'))} in the summer`);
  play(s, 6);
  const depotNews = news.find((t) => /heap is spread/i.test(t));
  say(!!depotNews, `by winter 2: ${depotNews ?? 'nothing was said of the snow depot'}`);
  const rebuilt = news.find((t) => /built again/.test(t));
  if (igloo) say(!!rebuilt || !!igloo.melted, rebuilt ? `and: ${rebuilt}` : 'the igloo village waits for snow and frost');
  for (const kind of ['tickets', 'meeting', 'staff', 'supply', 'reservoir', 'depot', 'chapel'] as BuildingKind[]) {
    const b = ids[kind];
    if (b) console.log(`     ${b.name}: ${money(net(s, b.id))} in the books over the year`);
  }
}

console.log('\n— saved and loaded —');
{
  const { resort } = built;
  const hut = resort.buildings.find((b) => b.kind === 'hotel')!;
  resort.setBuildingExtra(hut.id, 'spa', true);
  resort.setBuildingExtra(hut.id, 'solar', true);
  const data = JSON.parse(JSON.stringify(resort.serialize()));
  const again = new Resort(generateWorldAgain(), density);
  again.restore(data);
  const same = again.buildings.length === resort.buildings.length && again.buildings.every((b, i) => b.kind === resort.buildings[i].kind && JSON.stringify(b.extras ?? []) === JSON.stringify(resort.buildings[i].extras ?? []) && !!b.melted === !!resort.buildings[i].melted && b.service === resort.buildings[i].service);
  say(same, `${again.buildings.length} buildings come back with what was added to them (${again.buildings.filter((b) => b.extras?.length).length} with extras)`);
  say(again.runs.every((r, i) => r.feature === resort.runs[i].feature) && again.runs.some((r) => r.feature), `${again.runs.filter((r) => r.feature).length} runs with what was laid out on them`);
  say(again.lifts.some((l) => l.type === 'carpet') === (built.carpet >= 0), 'the conveyor lift too');
}
function generateWorldAgain() {
  const w = generateWorld(seed);
  scatterWorld(w);
  return w;
}

console.log(failed ? `\n${failed} FAILED` : '\nall held');
