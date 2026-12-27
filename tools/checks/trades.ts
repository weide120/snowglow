import { generateWorld } from '../../src/gen/terrain';
import { scatterWorld } from '../../src/gen/scatter';
import { houseParts } from '../../src/gen/houses';
import { Resort } from '../../src/sim/resort';
import { Session } from '../../src/game/session';
import { Village, hamletReached } from '../../src/sim/village';
import { Character, TRADES, TRADE_KINDS, TRADE_LADDER, Trade, tradeEffects } from '../../src/sim/trades';

// The village's old houses and the trades taken up in them:
// 1. The houses are a list the simulation knows: none on the first lift or the first runs, none
//    overlapping, shapes of several kinds, and the same list every time for a mountain.
// 2. Which trade opens follows what the resort has become: a family resort, an experts' mountain
//    and a resort of beds get different first trades.
// 3. In a winter on the starter mountain trades open one after another in houses of their own,
//    and what each does reaches the books and the visitors.
// 4. Saved and loaded, the trades are as they were; a poor stretch shuts the youngest.
const seed = Number(process.argv[2] ?? 7);
const world = generateWorld(seed);
const forest = scatterWorld(world).forestDensity;

let failed = 0;
const say = (ok: boolean, text: string): void => {
  if (!ok) failed++;
  console.log(`${ok ? 'ok  ' : 'FAIL'} ${text}`);
};

console.log('— the old houses —');
{
  const hs = world.houses;
  const again = scatterWorld(generateWorld(seed));
  void again;
  const w2 = generateWorld(seed);
  scatterWorld(w2);
  say(hs.length >= 12 && hs.length === w2.houses.length && hs.every((h, i) => Math.hypot(h.x - w2.houses[i].x, h.z - w2.houses[i].z) < 0.01 && h.plan === w2.houses[i].plan && h.floors === w2.houses[i].floors), `${hs.length} houses, the same ones when the mountain is made again`);
  say(world.obstacles.length === hs.length, `the resort may build over none of them (${world.obstacles.length} places kept)`);
  let overlap = 0;
  for (let i = 0; i < hs.length; i++) for (let j = i + 1; j < hs.length; j++) if (Math.hypot(hs[i].x - hs[j].x, hs[i].z - hs[j].z) < hs[i].r + hs[j].r - 0.01) overlap++;
  say(overlap === 0, `${overlap} pairs of houses stand in each other's ground`);
  const homes = hs.filter((h) => h.role === 'house' || h.role === 'farm');
  const plans = new Set(homes.map((h) => h.plan));
  const storeys = new Set(homes.map((h) => h.floors + 1));
  const roofs = new Set(homes.map((h) => (h.hip > 0.99 ? 'hipped' : h.hip > 0 ? 'clipped gable' : 'gable')));
  const tally = (f: (h: (typeof hs)[number]) => string): string => {
    const m = new Map<string, number>();
    for (const h of homes) m.set(f(h), (m.get(f(h)) ?? 0) + 1);
    return [...m].sort((a, b) => b[1] - a[1]).map(([k, n]) => `${n} ${k}`).join(', ');
  };
  say(plans.size >= 2 && storeys.size >= 2 && roofs.size >= 2, `plans: ${tally((h) => h.plan)}; storeys: ${tally((h) => String(h.floors + 1))}; roofs: ${tally((h) => (h.hip > 0.99 ? 'hipped' : h.hip > 0 ? 'clipped gable' : 'gable'))}; ${homes.filter((h) => h.stone).length} with a stone ground floor, ${homes.filter((h) => h.barn).length} with a barn, ${homes.filter((h) => h.balcony).length} with balconies`);
  // every house's parts fit in the ground it was given, and its door is in its front wall
  let out = 0;
  let badDoor = 0;
  for (const h of homes) {
    const p = houseParts(h);
    for (const k of p.blocks) for (const [x, z] of [[k.x0, k.z0], [k.x1, k.z0], [k.x0, k.z1], [k.x1, k.z1]]) if (Math.hypot(x, z) * 1.45 > h.r + 2.2) out++;
    const wall = p.blocks.find((k) => Math.abs(k.z1 - p.doorZ) < 0.01 && p.doorX - 0.8 > k.x0 && p.doorX + 0.8 < k.x1);
    if (!wall) badDoor++;
    else if (Math.abs(p.shopX - p.doorX) < 0.95 + p.shopW / 2 || p.shopX - p.shopW / 2 < wall.x0 || p.shopX + p.shopW / 2 > wall.x1) badDoor++;
  }
  say(out === 0 && badDoor === 0, `${out} corners of a house outside its own ground; ${badDoor} doors or shop windows that do not fit their wall`);
}

console.log('\n— what opens follows the resort —');
{
  const base: Character = { trade: 600, summer: 150, gentle: 0.5, steep: 0.1, beds: 80, selfCatering: 0, school: false, bars: 0, nightRuns: 0, paths: 3, summerThings: 0, hurt: 0.5, buses: 0, rise: 500, lake: true, baths: false, huts: 1 };
  const kinds: [string, Character][] = [
    ['a family mountain (gentle runs, a ski school)', { ...base, gentle: 0.95, steep: 0, school: true, huts: 0 }],
    ['an experts’ mountain (black runs, 1,100 m of height)', { ...base, gentle: 0.15, steep: 0.45, rise: 1100, hurt: 1.2, huts: 0 }],
    ['a resort of beds (400 guests a night, holiday houses)', { ...base, beds: 400, selfCatering: 90, huts: 0 }],
    ['a summer mountain (500 walkers a day, 9 km of paths)', { ...base, summer: 500, paths: 9, summerThings: 3, huts: 0, gentle: 0.3 }],
    ['a resort that runs buses and many huts', { ...base, buses: 3, huts: 4, trade: 2200 }],
  ];
  const firsts: string[] = [];
  // (a mountain whose village stands up on the hill and has no lift to it yet: only the farms down the valley may start anything)
  let unreached = false;
  let offFarm = 0;
  for (const [label, c] of kinds) {
    const r = new Resort(world, forest);
    r.buildStarter();
    const v = new Village(r, seed);
    unreached = !!world.hamlet && !hamletReached(r);
    const order: string[] = [];
    // open the first three it would choose, one after another
    for (let i = 0; i < 3; i++) {
      const next = v.nextTrade(c);
      if (!next) break;
      order.push(TRADES[next.kind].name);
      if (next.house.place !== 'lone') offFarm++;
      v.trades.push({ kind: next.kind, house: next.house.id, family: 'X', name: 'X', since: 1, open: true });
    }
    firsts.push(order[0] ?? '');
    console.log(`     ${label}: ${order.join(', then ')}`);
  }
  if (unreached) say(offFarm === 0, `no lift reaches the village on the mountain yet: only the farms down the valley take up a trade (${offFarm} offered elsewhere)`);
  else say(new Set(firsts).size >= 4, `${new Set(firsts).size} different first trades among ${kinds.length} kinds of resort`);
  // every trade is somebody's best fit somewhere, and does something
  const none = tradeEffects([], { baths: false });
  let idle = 0;
  for (const k of TRADE_KINDS) {
    const fx = tradeEffects([{ kind: k, house: 0, family: '', name: '', since: 1, open: true }], { baths: false });
    if (JSON.stringify(fx) === JSON.stringify(none)) idle++;
  }
  say(idle === 0, `each of the ${TRADE_KINDS.length} trades does something of its own (${idle} do nothing)`);
  const all: Trade[] = TRADE_KINDS.map((k, i) => ({ kind: k, house: i, family: '', name: '', since: 1, open: true }));
  const fx = tradeEffects(all, { baths: false });
  say(fx.lifeWinter <= 0.12 + 1e-9 && fx.lifeSummer <= 0.12 + 1e-9, `all of them together add ${Math.round(fx.lifeWinter * 100)} % to the evening life in winter (capped), ${Math.round(fx.skiers[0] * 100)} % beginners, ${Math.round(fx.skiers[3] * 100)} % experts, ${Math.round(fx.walkers * 100)} % walkers, ${fx.bedsWinter} winter and ${fx.bedsSummer} summer beds`);
  say(tradeEffects(all, { baths: true }).lifeWinter <= fx.lifeWinter && TRADES.pool.fit({ ...base, beds: 600, baths: true }) === 0, 'nobody opens a pool beside the resort’s own baths');
}

console.log('\n— a winter and a summer on the starter mountain —');
const resort = new Resort(world, forest);
resort.buildStarter();
const s = new Session(resort, seed);
s.fitFleet();
const news: string[] = [];
s.news = (t) => news.push(t);
s.clock.speed = 1;
{
  let d = 0;
  while (d < 40) if (s.step(1).newDay) d++;
}
for (const line of news.filter((t) => /family has opened|has shut|is open again: the visitors/.test(t))) console.log(`     > ${line}`);
const trades = s.village.trades;
say(s.village.trade >= TRADE_LADDER[0] ? trades.length >= 1 : trades.length === 0, `${trades.length} trades opened by the end of the first summer, with ${Math.round(s.village.trade)} visitors a day in winter${s.village.trade < TRADE_LADDER[0] ? ` (the first waits for ${TRADE_LADDER[0]})` : ''}: ${trades.map((t) => `${t.name} (${TRADES[t.kind].name}, day ${t.since})`).join('; ')}`);
say(new Set(trades.map((t) => t.house)).size === trades.length && trades.every((t) => world.houses[t.house].role === 'house' || world.houses[t.house].role === 'farm'), 'each in an old house of its own, none in the church or the lodge');
say(new Set(trades.map((t) => t.family)).size === trades.length, 'each kept by a different family');
const expectTrades = TRADE_LADDER.filter((v) => s.village.trade >= v).length;
say(trades.filter((t) => t.open).length <= expectTrades + 1, `${trades.filter((t) => t.open).length} open, and the visitors carry ${expectTrades}`);
const fx = s.village.effects();
say(JSON.stringify(s.economy.trade) === JSON.stringify(fx) && JSON.stringify(s.people.trade) === JSON.stringify(fx), `what they do has reached the books and the visitors: ${JSON.stringify(fx)}`);

console.log('\n— saved and loaded; a poor stretch —');
{
  const save = JSON.parse(JSON.stringify({ resort: resort.serialize(), session: s.serialize() }));
  const w2 = generateWorld(seed);
  const f2 = scatterWorld(w2).forestDensity;
  const r2 = new Resort(w2, f2);
  r2.restore(save.resort);
  const s2 = new Session(r2, seed);
  s2.restore(save.session);
  say(JSON.stringify(s2.village.trades) === JSON.stringify(trades) && JSON.stringify(s2.economy.trade) === JSON.stringify(fx), `${s2.village.trades.length} trades loaded as they were saved, and doing the same`);
  // an old save without trades
  const old = JSON.parse(JSON.stringify(save));
  delete old.session.village.trades;
  const r3 = new Resort(generateWorld(seed), forest);
  scatterWorld(r3.world);
  r3.restore(old.resort);
  const s3 = new Session(r3, seed);
  s3.restore(old.session);
  say(s3.village.trades.length === 0 && s3.economy.trade.kitchens === 0, 'an older save loads with no trades');
  // visitors stay away: after eight poor winter days the youngest shuts, and reopens when they return
  const v = s2.village;
  if (v.trades.length >= 2) {
    const told: string[] = [];
    const ch = s2.character();
    const youngest = v.trades.filter((t) => t.open).pop()!;
    for (let d = 0; d < 14; d++) v.endDay({ day: 200 + d, visitors: 30, through: 30, winter: true, rental: false, character: ch, say: (t) => told.push(t) });
    say(!youngest.open && told.some((t) => /has shut/.test(t)), `after two poor weeks ${youngest.name} has shut (${v.trades.filter((t) => t.open).length} of ${v.trades.length} still open)`);
    for (let d = 0; d < 12; d++) v.endDay({ day: 220 + d, visitors: 900, through: 900, winter: true, rental: false, character: ch, say: (t) => told.push(t) });
    say(youngest.open && told.some((t) => /open again/.test(t)), `with the visitors back it is open again`);
  } else console.log('     fewer than two trades: nothing to shut');
}

console.log(failed ? `\n${failed} FAILED` : '\nall held');
if (failed) process.exit(1);
