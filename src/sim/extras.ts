import type { BuildingKind } from './resort';

/**
 * What can be added to something that already stands: wings and fittings bought on a building's card,
 * the way a hut serves its guests, and things laid out on a run. The tables are here; what each
 * does is worked out where it matters (the books, the visitors, the picture).
 */

// ───────────────────────────── added to a building ─────────────────────────────

export type ExtraId = 'terrace' | 'umbrella' | 'porch' | 'dorm' | 'spa' | 'carpark' | 'conference' | 'solar';

export interface Extra {
  id: ExtraId;
  name: string;
  /** for the card: what it is */
  blurb: string;
  /** for a row or a button: what it does, in a few words */
  short: string;
  kinds: BuildingKind[];
  /** what it costs: a share of the building's own price, plus a flat sum */
  share: number;
  flat: number;
  /** wages it adds on a day the building is open: a share of the building's own, plus a flat sum */
  wageShare: number;
  wages: number;
}

/** Two fifths more seats on a bigger terrace; a fifth more under glass. */
export const TERRACE_SEATS = 0.4;
export const PORCH_SEATS = 0.2;
/** What a drink at the umbrella bar adds to a guest's bill, as a share. */
export const UMBRELLA_SPEND = 0.12;
/** Beds a dormitory wing adds under a hut's roof. */
export const DORM_WING_BEDS = 30;
/** A spa wing: what it adds to the price of a room and to how well the house fills. */
export const SPA_RATE = 0.12;
export const SPA_FILL = 0.08;
/** Day visitors' cars a hotel's garage takes besides its own guests', by the size of the house. */
export const GARAGE_PLACES: Partial<Record<BuildingKind, number>> = { hotel: 150, grand: 300 };
/** Conference rooms fill beds when the tourists are away: in summer by this much, in winter a little. */
export const CONFERENCE_SUMMER = 0.6;
export const CONFERENCE_WINTER = 0.06;
/** Solar roofs: euros of power a day for each square metre of the building's footprint radius squared, under a clear summer sky; a winter sun gives half. */
export const SOLAR_YIELD = 3.3;
export const SOLAR_COST = 160;

export const EXTRAS: Record<ExtraId, Extra> = {
  terrace: {
    id: 'terrace',
    name: 'Bigger sun terrace',
    blurb: 'Another two rows of benches and a windbreak of glass. Two fifths more seats, and waiters to match.',
    short: 'two fifths more seats',
    kinds: ['kiosk', 'hut', 'restaurant'],
    share: 0.15,
    flat: 0,
    wageShare: 0.15,
    wages: 0,
  },
  umbrella: {
    id: 'umbrella',
    name: 'Umbrella bar',
    blurb: 'A round bar under a big umbrella on the terrace, with music from four. Guests take a drink with their lunch and another before they ski down, and the evenings have somewhere to begin.',
    short: 'guests spend 12 % more and leave happier',
    kinds: ['hut', 'restaurant'],
    share: 0,
    flat: 38_000,
    wageShare: 0,
    wages: 160,
  },
  porch: {
    id: 'porch',
    name: 'Glazed porch',
    blurb: 'A winter garden along the front: a fifth more seats, in the warm with the view. On a cold or stormy day people thaw out in it.',
    short: 'a fifth more seats, warm in bad weather',
    kinds: ['hut', 'restaurant'],
    share: 0.12,
    flat: 0,
    wageShare: 0.06,
    wages: 0,
  },
  dorm: {
    id: 'dorm',
    name: 'Dormitory wing',
    blurb: 'A wing of bunk rooms with a drying room. Thirty more beds under the roof for walkers and ski tourers, away from the road.',
    short: '30 more beds under the roof',
    kinds: ['hut', 'restaurant'],
    share: 0.28,
    flat: 0,
    wageShare: 0,
    wages: 90,
  },
  spa: {
    id: 'spa',
    name: 'Spa wing',
    blurb: 'A pool hall, saunas and a quiet room looking at the mountain. Rooms fetch an eighth more and the house fills a little better, whatever the weather.',
    short: 'rooms fetch 12 % more, house fills 8 % better',
    kinds: ['guesthouse', 'hotel', 'grand'],
    share: 0.2,
    flat: 0,
    wageShare: 0.12,
    wages: 0,
  },
  carpark: {
    id: 'carpark',
    name: 'Garage',
    blurb: 'A garage under the house, with a deck let to day visitors. Their cars stand under cover a step from the village, and pay whatever parking costs.',
    short: 'parking places for day visitors',
    kinds: ['hotel', 'grand'],
    share: 0.22,
    flat: 0,
    wageShare: 0,
    wages: 60,
  },
  conference: {
    id: 'conference',
    name: 'Conference rooms',
    blurb: 'Meeting rooms and a hall. Firms book the house for seminars in the weeks the tourists stay away: in summer the beds fill half as well again.',
    short: 'fills beds out of season',
    kinds: ['hotel', 'grand'],
    share: 0.12,
    flat: 0,
    wageShare: 0,
    wages: 110,
  },
  solar: {
    id: 'solar',
    name: 'Solar roof',
    blurb: 'Dark panels on the roof that sits in the sun all day. They earn every clear day of the year, most in summer; under cloud little, in a snowstorm nothing.',
    short: 'power to sell on every clear day',
    kinds: ['kiosk', 'hut', 'restaurant', 'chalets', 'guesthouse', 'hotel', 'grand', 'apres', 'spa', 'patrol', 'garage', 'workshop', 'tickets', 'staff', 'supply'],
    share: 0,
    flat: 0,
    wageShare: 0,
    wages: 0,
  },
};
export const EXTRA_ORDER: ExtraId[] = ['terrace', 'porch', 'umbrella', 'dorm', 'spa', 'carpark', 'conference', 'solar'];

/** The extras a building of this kind can take, in the order the card lists them. */
export const extrasFor = (kind: BuildingKind): ExtraId[] => EXTRA_ORDER.filter((id) => EXTRAS[id].kinds.includes(kind));

/** How a hut serves: at the table (as built), or from a counter with trays. */
export type Service = 'table' | 'self';
export const SELF_SERVICE = {
  /** how much shorter a lunch is, as a share of its time: the tables turn over faster */
  time: 0.7,
  /** the crew it takes, and what a guest spends, against table service */
  wages: 0.78,
  spend: 0.9,
  /** refitting the kitchen and the room either way, as a share of the building's price */
  refit: 0.06,
};
/** Kinds whose service can be chosen. */
export const SERVED: BuildingKind[] = ['hut', 'restaurant'];

// ───────────────────────────── laid out on a run ─────────────────────────────

export type RunFeatureId = 'park' | 'kids' | 'race' | 'sled';

export interface RunFeature {
  id: RunFeatureId;
  name: string;
  blurb: string;
  short: string;
  cost: number;
  /** shapers, gate-keepers, lanterns: EUR on a winter day */
  perDay: number;
  /** the grades it can be laid on: 0 green .. 3 black */
  grades: number[];
  /** how long the run has to be, m */
  minLength: number;
  /** more visitors of each ability, as a share: beginners, easy-going, good, experts */
  skiers: [number, number, number, number];
}

export const RUN_FEATURES: Record<RunFeatureId, RunFeature> = {
  park: {
    id: 'park',
    name: 'Snow park',
    blurb: 'Kickers, boxes and rails down one side, shaped every night. It brings the good and the young, who lap it all day; a few more of them get hurt.',
    short: 'more good skiers; more falls on it',
    cost: 38_000,
    perDay: 160,
    grades: [1, 2],
    minLength: 250,
    skiers: [0, 0.02, 0.08, 0.04],
  },
  kids: {
    id: 'kids',
    name: 'Children\u2019s fun slope',
    blurb: 'Waves, a tunnel, arches and painted animals to ski round. Beginners and families come for it, and the little ones want to go again.',
    short: 'more beginners, who enjoy it more',
    cost: 16_000,
    perDay: 50,
    grades: [0],
    minLength: 120,
    skiers: [0.1, 0.02, 0, 0],
  },
  race: {
    id: 'race',
    name: 'Race course',
    blurb: 'Gates, a start hut and a finish with a clock. Good skiers pay to race the clock, and a course is what a race needs when one is to be held here.',
    short: 'timed runs at \u20ac 3; a few more good skiers',
    cost: 28_000,
    perDay: 70,
    grades: [1, 2, 3],
    minLength: 350,
    skiers: [0, 0, 0.04, 0.03],
  },
  sled: {
    id: 'sled',
    name: 'Evening toboggan run',
    blurb: 'Lanterns down the side and sledges for hire at the top. After the lifts stop for skiers, guests from the beds ride up once more and sledge down in the dark.',
    short: 'evening takings from your guests; fills beds',
    cost: 24_000,
    perDay: 60,
    grades: [0, 1],
    minLength: 500,
    skiers: [0, 0, 0, 0],
  },
};
export const RUN_FEATURE_ORDER: RunFeatureId[] = ['park', 'kids', 'race', 'sled'];
/** What a timed run costs the skier, and how often a good skier on a course takes one. */
export const TIMED_RUN = 3;
export const TIMED_SHARE = 0.2;
/** How much likelier a fall is in a park. */
export const PARK_FALLS = 1.4;
/** An evening on the toboggan run: the ride up and the sledge. */
export const SLED_FARE = 9;
/** How much fuller an evening toboggan run keeps the beds. */
export const SLED_DRAW = 0.04;
/** The same thing a second time brings half as much again, a third time nothing; and no class of visitor grows by more than this through such things. */
export const BOOST_CAP = 0.25;

// ───────────────────────────── works that change what things cost ─────────────────────────────

/** A reservoir: what the cannons' snow costs with one, and how much faster they make it. */
export const RESERVOIR_COST = 0.6;
export const RESERVOIR_RATE = 1.25;
/** A snow depot: centimetres of last winter's snow spread on the stretches of run within its reach, when the frost comes back (or when the owner's rule says). */
export const DEPOT_SNOW = 25;
export const DEPOT_REACH = 800;
/** What keeping the heap covered costs on a summer day. */
export const DEPOT_SUMMER = 45;
/** A staff house: what wages come to with one. */
export const STAFF_HOUSE = 0.93;
/** A supply depot: what is left of the cost of bringing goods up by each means. */
export const DEPOT_SUPPLY: Record<string, number> = { road: 1, lift: 0.5, snowcat: 0.65, helicopter: 0.75 };
/** A ticket hall: the share of those who start beside it that take a locker, and what one costs. */
export const LOCKER_SHARE = 0.17;
export const LOCKER_FEE = 4;
/** How far from a way in or the foot of a lift a ticket hall, a meeting place or a children's area counts as being there, m. */
export const BASE_NEAR = 160;
/** A ski-school meeting place: how many more lessons are sold. */
export const MEETING_LESSONS = 0.3;
/** An igloo village: the snow it needs to stand, cm, and to be built again; what building it again costs. */
export const IGLOO_MELTS = 30;
export const IGLOO_BUILDS = 60;
export const IGLOO_REBUILD = 9_000;
