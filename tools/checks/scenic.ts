import { generateWorld } from '../../src/gen/terrain';
import { scatterWorld } from '../../src/gen/scatter';
import { BUILDING_TYPES, BuildingKind, Resort } from '../../src/sim/resort';
import { Session } from '../../src/game/session';
import { sumOf } from '../../src/sim/economy';
import { viewWord } from '../../src/sim/scenery';

// What a view is worth. On the starter resort a restaurant and a hotel go up by the top station.
// Five winter days and five summer days are played as they stand, then the same days again with
// the two houses given a grand view open to the west (as if they stood on such ground): what the
// tables, the people who ride up to eat, the sunsets, the beds under the roof and the rooms bring.
// Also: how many of the hotel's guests start the day from its door.
const seed = Number(process.argv[2] ?? 7);
const play = (grand: boolean, summer: boolean): void => {
  const world = generateWorld(seed);
  const resort = new Resort(world, scatterWorld(world).forestDensity);
  resort.buildStarter();
  const top = resort.lifts.reduce((a, b) => (b.top.y > a.top.y ? b : a));
  const put = (kind: BuildingKind): number => {
    for (let r = 40; r < 220; r += 15) {
      for (let a = 0; a < 12; a++) {
        const p = resort.planBuilding(kind, top.top.x + Math.cos(a * 0.524) * r, top.top.z + Math.sin(a * 0.524) * r);
        if (!p.issues.length) return resort.addBuilding(p).id;
      }
    }
    return -1;
  };
  const rid = put('restaurant');
  const hid = put('hotel');
  const s = new Session(resort, seed);
  s.fitFleet();
  if (summer) {
    for (const l of resort.lifts) if (l.type !== 'drag') resort.setLiftSummer(l.id, true);
    s.clock.day = 24;
  }
  s.news = () => {};
  const rest = resort.buildings.find((b) => b.id === rid)!;
  const hotel = resort.buildings.find((b) => b.id === hid)!;
  const was = `${viewWord(rest.view)} (${rest.view.toFixed(2)}, sunset ${rest.sunset.toFixed(2)})`;
  if (grand) for (const b of [rest, hotel]) {
    b.view = 0.8;
    b.sunset = 0.8;
  }
  s.clock.speed = 1;
  const eco = s.economy;
  const first = s.clock.day;
  const sum = { meals: 0, mealIncome: 0, looked: 0, lookedIncome: 0, stayed: 0, stayedIncome: 0, slept: 0, sleptIncome: 0, rooms: 0, roomIncome: 0, visitors: 0, result: 0, fromDoor: 0 };
  let counted = -1;
  while (s.clock.day < first + 5) {
    const day = s.clock.day;
    const sold = eco.sales.get(rid);
    const meals = sold ? { ...sold } : { n: 0, income: 0 };
    // at a quarter past nine: who is on the mountain having started at the hotel's door
    if (s.clock.hour >= 9.25 && counted !== day) {
      counted = day;
      sum.fromDoor += s.people.guests.filter((g) => Math.hypot(g.rx - hotel.x, g.rz - hotel.z) < 700 && g.arrived > 0 && s.clock.time - g.arrived < 1.3 * 480).length;
    }
    const tick = s.step(2);
    if (tick.newDay) {
      sum.meals += meals.n;
      sum.mealIncome += meals.income;
      const a = eco.sights.get(rid);
      const b = eco.sunsets.get(rid);
      const c = eco.nights.get(rid);
      const d = eco.nights.get(hid);
      sum.looked += a?.n ?? 0;
      sum.lookedIncome += a?.income ?? 0;
      sum.stayed += b?.n ?? 0;
      sum.stayedIncome += b?.income ?? 0;
      sum.slept += c?.n ?? 0;
      sum.sleptIncome += c?.income ?? 0;
      sum.rooms += d?.n ?? 0;
      sum.roomIncome += d?.income ?? 0;
      const book = eco.days[eco.days.length - 1];
      sum.visitors += book.visitors;
      sum.result += sumOf(book.inc) - sumOf(book.cost);
    }
  }
  const e = (v: number) => `€ ${Math.round(v).toLocaleString('en')}`;
  console.log(
    `${summer ? 'summer' : 'winter'}, ${grand ? 'as if on a grand view open to the west' : `as they stand: ${was}`}: five days, ${sum.visitors} visitors, result ${e(sum.result)}\n` +
      `   restaurant: ${sum.meals} lunches ${e(sum.mealIncome)}; came up for the view ${sum.looked} ${e(sum.lookedIncome)}; stayed for the sunset ${sum.stayed} ${e(sum.stayedIncome)}; slept under its roof ${sum.slept} ${e(sum.sleptIncome)}\n` +
      `   hotel (${BUILDING_TYPES.hotel.places} beds, ${resort.onMountain(hotel.x, hotel.z) ? 'on the mountain' : 'near a valley station'}): ${sum.rooms} nights ${e(sum.roomIncome)}; guests seen near its door soon after setting off, over the five mornings: ${sum.fromDoor}`,
  );
};
for (const summer of [false, true]) for (const grand of [false, true]) play(grand, summer);
