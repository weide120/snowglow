import { generateWorld, shapeOf } from '../../src/gen/terrain';
import { scatterWorld } from '../../src/gen/scatter';
import { extractRoute, routeField, smoothPath } from '../../src/gen/route';
import { BUILDING_TYPES, Resort } from '../../src/sim/resort';
import { Session } from '../../src/game/session';
import { GuestState } from '../../src/sim/people';
import { CAR_PARK_PLACES, VILLAGE_PARKING, buyPrice, hamletReached, parkingPlaces } from '../../src/sim/village';

// The village beside the resort.
// 1. With visitors coming, villagers build businesses of their own: on free ground, clear of the
//    resort's pistes and stations. They cost the resort nothing; their beds send skiers.
// 2. Their tables are used: people on the way home stop there, and the money is not the resort's.
// 3. Parking: beyond what the car parks hold, day visitors drive on; a car park more lets them in.
// 4. A poor stretch closes the youngest business; it opens again when trade is back.
// 5. Buying one out makes it the resort's own.
// 6. Saved and loaded, all of it stands as it stood.
// 7. On the mountain with the village on top: people walk over to the square for a look round,
//    and a family opens an inn up there.
const seed = Number(process.argv[2] ?? 7);
let failed = 0;
const say = (ok: boolean, text: string): void => {
  if (!ok) failed++;
  console.log(`${ok ? 'ok  ' : 'FAIL'} ${text}`);
};

{
  const world = generateWorld(seed);
  const forest = scatterWorld(world).forestDensity;
  const resort = new Resort(world, forest);
  resort.buildStarter();
  const s = new Session(resort, seed);
  s.fitFleet();
  const news: string[] = [];
  s.news = (t) => news.push(t);
  const eco = s.economy;
  const p = s.people;
  s.clock.speed = 1;
  console.log(`seed ${seed} (${shapeOf(seed)}): road ${Math.round(world.road.length / 2) * 6} m, parking for ${parkingPlaces(resort)} day visitors`);

  // --- 1: twelve days of an ordinary winter
  const cashByDay: number[] = [];
  let strollers = 0;
  let lastDay = 0;
  while (!(s.clock.day === 13 && s.clock.hour >= 7)) {
    s.step(2);
    if (s.clock.day !== lastDay) {
      lastDay = s.clock.day;
      cashByDay.push(eco.cash);
    }
    for (const g of p.guests) if (g.state === GuestState.Eat && g.hut?.owner && g.goingHome) strollers++;
  }
  const venues = s.village.venues;
  const visitors = p.history.slice(-12).map((d) => d.visitors);
  console.log(`     visitors by day: ${visitors.join(', ')}`);
  {
    const fetched = p.history.slice(-12).reduce((a, d) => a + d.rescued, 0);
    const doors = p.net.edges.filter((e) => e.kind === 'eat' && e.hut?.owner);
    const shutIn = doors.filter((e) => !p.net.edges.some((x) => x.kind === 'walk' && x.from === e.from)).length;
    say(fetched === 0 && shutIn === 0, `nobody had to be fetched in the twelve days (${fetched}); whoever finds a villager's tables full can walk away again (${doors.length} doors, ${shutIn} without a way out)`);
  }
  for (const line of news.filter((t) => /family|has opened|closed its doors|open again|car parks were full/.test(t))) console.log(`     > ${line}`);
  say(venues.length >= 1, `${venues.length} businesses of the villagers' own after twelve days: ${venues.map((b) => `${b.name} (${BUILDING_TYPES[b.kind].short}${(b.site ?? 0) > 0 ? `, ${b.site} days to go` : b.open ? '' : ', shut'})`).join(', ') || 'none'}`);
  let bad = 0;
  for (const b of venues) {
    const t = BUILDING_TYPES[b.kind];
    const k = Math.round((b.z + world.size / 2) / world.cell) * world.grid + Math.round((b.x + world.size / 2) / world.cell);
    if (world.pisteCover[k] > 0) bad++;
    for (const l of resort.lifts) for (const st of l.stations) if (Math.hypot(st.x - b.x, st.z - b.z) < t.radius + 40) bad++;
    for (const o of resort.buildings) if (o !== b && Math.hypot(o.x - b.x, o.z - b.z) < (BUILDING_TYPES[o.kind].radius + t.radius) * 0.8) bad++;
    const d = Math.hypot(b.x - world.village.x, b.z - world.village.z);
    if (d > 420) bad++;
    console.log(`     ${b.name}: ${Math.round(d)} m from the middle of the village, ground ${Math.round(world.slopeAt(b.x, b.z) * 100)} %`);
  }
  say(bad === 0, `none on a piste, by a station, on another house or out of the village (${bad})`);
  const beds = venues.filter((b) => b.open && BUILDING_TYPES[b.kind].role === 'beds');
  if (beds.length) say(eco.villageBeds > 0 && eco.lodged >= eco.villageBeds, `${eco.villageBeds} slept in the villagers' beds last night, of ${eco.lodged} who slept here in all`);
  const bedIncome = eco.days.reduce((a, d) => a + (d.inc.beds ?? 0), 0);
  const upkeepOf = venues.reduce((a, b) => a + (eco.ledgers.get(b.id)?.net ?? 0), 0);
  say(bedIncome === 0 && upkeepOf === 0, `the resort took € ${Math.round(bedIncome)} for beds and booked € ${Math.round(upkeepOf)} against the villagers' houses`);

  // --- 2: a day with the snack bar open
  const tables = venues.filter((b) => b.open && BUILDING_TYPES[b.kind].role === 'food');
  if (tables.length) {
    const foodBefore = eco.days.reduce((a, d) => a + (d.inc.food ?? 0), 0);
    let served = 0;
    let most = 0;
    while (!(s.clock.day === 13 && s.clock.hour >= 18.5)) {
      s.step(2);
      let n = 0;
      for (const b of tables) n += p.eating.get(b.id) ?? 0;
      most = Math.max(most, n);
      served = tables.reduce((a, b) => a + (eco.sales.get(b.id)?.n ?? 0), 0);
    }
    const foodAfter = eco.days.reduce((a, d) => a + (d.inc.food ?? 0), 0) + (eco.today.inc.food ?? 0);
    say(served > 0, `${tables.map((b) => b.name).join(', ')}: ${served} served on day 13, up to ${most} at the tables at once; the villagers took € ${Math.round(eco.villageTook)}`);
    say(foodAfter === foodBefore, `none of it in the resort's till (food income € ${Math.round(foodBefore)} before, € ${Math.round(foodAfter)} after)`);
  } else console.log('     no villager\'s table open yet: nothing to watch');
  console.log(`     seen eating at a villager's table on the way home during the twelve days: ${strollers} sightings`);

  // --- 3: parking
  const day0 = s.clock.day;
  while (s.clock.day === day0) s.step(2);
  // a crowd that the car parks cannot take: as if the resort were three times as well known
  const realPlaces = parkingPlaces(resort);
  say(realPlaces === VILLAGE_PARKING, `the village parks ${realPlaces} day visitors`);
  const keepPark = Object.getOwnPropertyDescriptor(Object.getPrototypeOf(p), 'expected')!;
  let boost = 1;
  Object.defineProperty(p, 'expected', { get: () => keepPark.get!.call(p) * boost, configurable: true });
  boost = 4;
  const d1 = s.clock.day;
  while (s.clock.day === d1) s.step(2);
  const full = p.history[p.history.length - 1];
  const fullNews = news.filter((t) => /car parks were full/.test(t)).pop();
  say((full.turned ?? 0) > 20 && Math.round(full.cars ?? 0) <= realPlaces, `a day with four times the callers: ${Math.round(full.cars ?? 0)} parked of ${realPlaces} places, ${Math.round(full.turned ?? 0)} drove on, ${full.visitors} visitors in all (${eco.lodged} of them slept here)`);
  say(!!fullNews, `said so: ${fullNews ?? 'NOTHING'}`);
  // a car park by the road
  let park: ReturnType<Resort['planBuilding']> | null = null;
  for (let q = 0; q < world.road.length && !park; q += 10) {
    const rx = world.road[q];
    const rz = world.road[q + 1];
    if (Math.hypot(rx - world.village.x, rz - world.village.z) > 700) continue;
    for (const off of [50, -50, 70, -70]) {
      const nx = world.road[Math.min(world.road.length - 2, q + 2)] - rx;
      const nz = world.road[Math.min(world.road.length - 1, q + 3)] - rz;
      const l = Math.hypot(nx, nz) || 1;
      const pl = resort.planBuilding('parking', rx - (nz / l) * off, rz + (nx / l) * off);
      if (!pl.issues.length) {
        park = pl;
        break;
      }
    }
  }
  if (world.road.length && park) {
    resort.addBuilding(park);
    say(parkingPlaces(resort) === VILLAGE_PARKING + CAR_PARK_PLACES, `a car park by the road: now ${parkingPlaces(resort)} places`);
    const d2 = s.clock.day;
    while (s.clock.day === d2) s.step(2);
    const more = p.history[p.history.length - 1];
    say((more.turned ?? 0) < (full.turned ?? 0) / 2, `the next such day: ${Math.round(more.cars ?? 0)} parked, ${Math.round(more.turned ?? 0)} drove on, ${more.visitors} visitors`);
  } else say(false, world.road.length ? 'no place for a car park by the road near the village' : 'this map has no road');
  boost = 1;

  // --- 4: a poor stretch
  // (the villagers are told of the days directly: a winter is too short to wait for it)
  const openBefore = s.village.venues.filter((b) => b.open).length;
  const told: string[] = [];
  let dayN = s.clock.day;
  for (let q = 0; q < 14; q++) s.village.endDay({ day: dayN++, visitors: 30, winter: true, rental: false, say: (t) => told.push(t) });
  const openAfter = s.village.venues.filter((b) => b.open).length;
  const done = told.filter((t) => /has opened/.test(t)).length;
  if (openBefore >= 2) say(told.some((t) => /closed its doors/.test(t)) && openAfter === openBefore + done - 1, `thirty visitors a day for a fortnight: ${openBefore} open before${done ? `, ${done} more finished building` : ''}, ${openAfter} after. ${told.find((t) => /closed its doors/.test(t)) ?? ''}`);
  else console.log(`     only ${openBefore} open: nothing to close (the last one always stays)`);
  const told2: string[] = [];
  for (let q = 0; q < 8; q++) s.village.endDay({ day: dayN++, visitors: 700, winter: true, rental: false, say: (t) => told2.push(t) });
  const openAgain = s.village.venues.filter((b) => b.open).length;
  if (openBefore >= 2) say(told2.some((t) => /open again/.test(t)) && openAgain >= openBefore, `seven hundred a day again: ${openAgain} open. ${told2.find((t) => /open again/.test(t)) ?? ''}`);
  for (const t of told2.filter((x) => /family/.test(x))) console.log(`     > ${t}`);

  // --- 5: buying one out
  const forSale = s.village.venues.find((b) => buyPrice(b) > 0);
  if (forSale) {
    const price = buyPrice(forSale);
    const n0 = s.village.venues.length;
    resort.buyOut(forSale.id, price);
    eco.build(price);
    say(!forSale.owner && s.village.venues.length === n0 - 1 && forSale.cost === price && forSale.open, `${forSale.name} bought for € ${price}: the resort's own now, open, booked at what was paid`);
  } else console.log('     nothing for sale');

  // --- 6: saved and loaded
  const save = JSON.parse(JSON.stringify({ resort: resort.serialize(), session: s.serialize() }));
  const resort2 = new Resort(generateWorld(seed), forest);
  resort2.restore(save.resort);
  const s2 = new Session(resort2, seed);
  s2.restore(save.session);
  const a = s.village.venues.map((b) => `${b.name}|${b.kind}|${b.open}|${b.site ?? 0}|${b.family}|${Math.round(b.x)},${Math.round(b.z)}`).join(';');
  const b2 = s2.village.venues.map((b) => `${b.name}|${b.kind}|${b.open}|${b.site ?? 0}|${b.family}|${Math.round(b.x)},${Math.round(b.z)}`).join(';');
  say(a === b2 && s2.village.recent.join() === s.village.recent.join(), `saved and loaded: ${s2.village.venues.length} villagers' businesses as they stood, the trade remembered`);
  if (forSale) say(!resort2.buildings.find((x) => x.id === forSale.id)?.owner && resort2.buildings.find((x) => x.id === forSale.id)?.cost === forSale.cost, 'and the one bought is still the resort\'s, at its price');
}

// --- 7: the village on the mountain
{
  const sseed = Number(process.argv[3] ?? 10019);
  const world = generateWorld(sseed);
  if (!world.hamlet) {
    console.log(`\nseed ${sseed} has no village on the mountain: nothing to check there`);
  } else {
    console.log(`\nseed ${sseed} (${shapeOf(sseed)}): the village on the mountain at ${Math.round(world.hamlet.y)} m`);
    const forest = scatterWorld(world).forestDensity;
    const resort = new Resort(world, forest);
    resort.buildStarter();
    const s = new Session(resort, sseed);
    s.fitFleet();
    const news: string[] = [];
    s.news = (t) => news.push(t);
    s.clock.speed = 1;
    const up = world.uphill;
    let park: ReturnType<Resort['planBuilding']> | null = null;
    for (let ring = 0; ring <= 400 && !park; ring += 40) {
      for (let a = 0; a < 6.28 && !park; a += 0.4) {
        const pl = resort.planBuilding('parking', world.village.x + Math.cos(a) * ring, world.village.z + Math.sin(a) * ring);
        if (!pl.issues.length) park = pl;
      }
    }
    if (!park) say(false, 'no place for a car park');
    else {
      const built = resort.addBuilding(park);
      const top0 = { x: world.hamlet.x - up.x * 250, z: world.hamlet.z - up.z * 250 };
      let lift: ReturnType<Resort['planLift']> | null = null;
      outer: for (const off of [70, 110, 150, 190]) {
        for (let a = 0; a < 6.28; a += 0.3) {
          for (const tr of [0, 40, 80]) {
            for (let ta = 0; ta < 6.28; ta += 0.8) {
              const pl = resort.planLift('gondola', [
                { x: built.x + Math.cos(a) * off, z: built.z + Math.sin(a) * off },
                { x: top0.x + Math.cos(ta) * tr, z: top0.z + Math.sin(ta) * tr },
              ]);
              if (!pl.issues.length) {
                lift = pl;
                break outer;
              }
              if (tr === 0) break;
            }
          }
        }
      }
      if (!lift) say(false, 'no line found for a gondola to the shoulder');
      else {
        const l = resort.addLift(lift);
        const from = { x: l.top.x, z: l.top.z };
        const target = { x: built.x, z: built.z };
        const way = smoothPath(extractRoute(routeField(world.heights, world.grid, world.cell, target, 0.165, null, 70, 0.205), from), 6);
        const plan = resort.planRun(way, 30);
        if (plan.issues.length) say(false, `no run home: ${plan.issues[0]}`);
        else {
          resort.addRun(plan);
          say(hamletReached(resort), `gondola to ${Math.round(Math.hypot(l.top.x - world.hamlet.x, l.top.z - world.hamlet.z))} m from the church; the village counts as reached`);
          const p = s.people;
          let lookers = 0;
          let most = 0;
          let curious = 0;
          let all = 0;
          const seenIds = new Set<number>();
          const sawBy: string[] = [];
          let dayWas = s.clock.day;
          while (!(s.clock.day === 9 && s.clock.hour >= 7)) {
            s.step(2);
            if (s.clock.day !== dayWas) {
              dayWas = s.clock.day;
              sawBy.push(`${p.sawYesterday} of ${p.history[p.history.length - 1].visitors}`);
            }
            let n = 0;
            for (const g of p.guests) {
              if (!seenIds.has(g.id)) {
                seenIds.add(g.id);
                all++;
                if (g.curious) curious++;
              }
              if (g.state === GuestState.Eat && !g.hut) n++;
            }
            most = Math.max(most, n);
            lookers += n;
          }
          const net = p.net;
          say(net.square >= 0, `the square is part of the network (${net.nodes.length} places, ${net.edges.filter((e) => e.kind === 'see').length} look round)`);
          const days = p.history.slice(-8);
          console.log(`     visitors by day: ${days.map((d) => d.visitors).join(', ')}; rescued ${days.reduce((a2, d) => a2 + d.rescued, 0)}`);
          console.log(`     looked round the village, by day: ${sawBy.join(', ')}`);
          say(curious > 0 && p.sawYesterday > 0, `${curious} of ${all} came meaning to see the village; ${p.sawYesterday} looked round it yesterday, up to ${most} on the square at once`);
          {
            const doors = net.edges.filter((e) => e.kind === 'eat' && e.hut?.owner);
            const shutIn = doors.filter((e) => !net.edges.some((x) => x.kind === 'walk' && x.from === e.from)).length;
            say(shutIn === 0, `whoever finds the inn full can walk away again (${doors.length} doors, ${shutIn} without a way out)`);
          }
          const said = [...p.thoughts.values()].filter((t) => t.code === 'village');
          for (const line of news.filter((t) => /family|has opened/.test(t))) console.log(`     > ${line}`);
          const inns = s.village.venues;
          say(inns.length >= 1, `up in the village: ${inns.map((b) => `${b.name} (${BUILDING_TYPES[b.kind].short}${(b.site ?? 0) > 0 ? ', being built' : ''}, ${Math.round(Math.hypot(b.x - world.hamlet!.x, b.z - world.hamlet!.z))} m from the church)`).join(', ') || 'nothing built'}`);
          const inn = inns.find((b) => b.open && BUILDING_TYPES[b.kind].role === 'food');
          if (inn) {
            while (!(s.clock.day === 9 && s.clock.hour >= 15)) s.step(2);
            say((s.economy.sales.get(inn.id)?.n ?? 0) > 0, `${inn.name} served ${s.economy.sales.get(inn.id)?.n ?? 0} by three on day 9`);
          }
          void said;
          say(days.reduce((a2, d) => a2 + d.rescued, 0) === 0, 'nobody had to be fetched from up there');
        }
      }
    }
  }
}

console.log(failed ? `\n${failed} FAILED` : '\nall held');
process.exit(failed ? 1 : 0);
