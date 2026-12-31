import { realBySeed } from '../gen/real';
import type { Character } from '../sim/trades';
import { AUTUMN_FIRST, Clock, ClockSave, EVENING_CLOSE, EVENING_OPEN, EVENING_OVER, OPEN_HOUR, SECONDS_PER_HOUR, SUMMER_FIRST, YEAR_DAYS, carryDay, isWeekend, sunsetHour } from '../sim/clock';
import { Economy, EconomySave, GROOMER_AREA, TRACK_PASS, sumOf } from '../sim/economy';
import { GoalDef, Goals, GoalsSave, SeasonReport } from '../sim/goals';
import { Grooming } from '../sim/grooming';
import { LIFT_TYPES, PACE_ORDER, liftCapacity, onSnow } from '../sim/liftTypes';
import { DayStats, GuestState, People } from '../sim/people';
import { AvPath, AvSave, BLAST_AGAIN, BLAST_HOUR, BLAST_REACH, BLAST_SHOTS, blastRound, BUILDING_REPAIR, CAUGHT_COST, CLEARED_HOUR, CLEAR_COST_PER_M, DANGER_WORDS, SHOT_COST, SIZE_WORDS, TOWER_REPAIR } from '../sim/avalanche';
import { BUILDING_TYPES, BUS_MOST, Building, CANNON_TARGET, FULL_CARS, HELICOPTER_AFTER, HELICOPTER_COST, LIGHT_POWER_PER_M, DORM_BEDS, PARKING_FEES, PER_CAR, PER_CAR_SHARED, RUN_STEP, Resort, SLED_COST, SNOW_COST, SNOW_MIN, TRANSPORT, runsInParts, sectionName , Run, RunUse } from '../sim/resort';
import { SKI, XC } from '../sim/network';
import { AHEAD_COME, AHEAD_SHARE, CLAIMS, COACH_COMES, Management, ManagementSave, POWER_SHARE, RAIL_COMES, skiersByDate, walkersByDate } from '../sim/management';
import { Council, CouncilSave } from '../sim/council';
import { DEPOT_SNOW, IGLOO_BUILDS, IGLOO_MELTS, IGLOO_REBUILD, LOCKER_FEE, LOCKER_SHARE, MEETING_LESSONS, RESERVOIR_COST, RESERVOIR_RATE, TIMED_RUN } from '../sim/extras';
import { SPELL_WORDS, WINTER_WORDS, Weather, WeatherSave, standFactor } from '../sim/weather';
import { Village, VillageSave, hamletLink, villageLinks } from '../sim/village';

/** A bike pass is this many walkers' tickets; and what a day's bike hire costs, EUR. */
export const BIKE_PASS = 2;
export const BIKE_HIRE = 32;

/** After night skiing the snowcats start late: this much of a night's work gets done. */
export const LATE_SHIFT = 0.8;

export type NewsTone = '' | 'good' | 'warn' | 'bad';

/** One thing the rules changed this morning, and the switch that undoes it for today. */
export interface MorningChange {
  kind: 'run' | 'lift';
  id: number;
  name: string;
  text: string;
  /** what the thing is set to for today if the owner undoes it, and what the button says */
  to: string;
  label: string;
  undone?: boolean;
}

/**
 * When the cannons may make snow (on nights cold enough): from the cold of late October to the
 * end of April, as most resorts do; only from December; or at any time of year.
 */
export type Snowmaking = 'autumn' | 'winter' | 'cold';
export const SNOWMAKING: Snowmaking[] = ['autumn', 'winter', 'cold'];
export const SNOWMAKING_NAMES: Record<Snowmaking, string> = { autumn: 'late Oct to April', winter: 'Dec to April', cold: 'any cold night' };

export interface SessionSave {
  clock: ClockSave;
  rating: number;
  days: DayStats[];
  economy?: EconomySave;
  weather?: WeatherSave;
  /** how good each run's surface was, in the order of the runs */
  surfaces?: number[];
  goals?: GoalsSave;
  avalanche?: AvSave & { hours?: number };
  village?: VillageSave;
  manage?: ManagementSave;
  council?: CouncilSave;
  /** when the cannons may make snow, where that is not the usual */
  guns?: Snowmaking;
  /** how many of today's visitors came to ski */
  skiers?: number;
}

/** An avalanche that came down: for whoever draws it. */
export interface SlideEvent {
  path: AvPath;
  /** 1 small .. 4 very large */
  size: number;
  /** set off by the blasting team */
  blasted: boolean;
  /** it reached something of the resort's */
  hit: boolean;
  /** the day and fraction until which its snow lies where it stopped */
  lies: number;
}

/** The running game: the clock and everything that moves with it. */
/** How often a lift on automatic pace is looked at, and the queues (in seconds to carry off) that send it up a step or straight to full. */
const PACE_LOOK = 60;
const PACE_UP = 150;
const PACE_FULL = 360;

/** A lift's stretches as one letter each: r(unning), w(ind), c(losed). */
const partsKey = (l: import('../sim/resort').Lift): string => l.sections.map((s) => s.status[0]).join('');

export class Session {
  readonly clock = new Clock();
  readonly people: People;
  readonly economy: Economy;
  readonly grooming: Grooming;
  readonly weather: Weather;
  readonly goals: Goals;
  /** the villagers and what they build beside the resort */
  readonly village: Village;
  /** the calendar, passes, power, insurance and contracts */
  readonly manage: Management;
  /** the village council: off unless the owner calls it */
  readonly council: Council;
  /** called when a goal is reached, after its news line */
  onGoal: (g: GoalDef) => void = () => {};
  /** called with the report when a season ends */
  onSeason: (r: SeasonReport) => void = () => {};
  /** called when an avalanche comes down */
  onSlide: (e: SlideEvent) => void = () => {};
  /** hours gone by since the avalanche paths were last looked at */
  private slideHours = 0;
  /** the day the team last shot something */
  private blastedDay = -1;
  /** the day on which a later round that brought nothing down was last told */
  private heldDay = -1;
  /** runs shut by avalanches, as last announced: roped off for the danger (the path's name), or buried ('') */
  private roped = new Map<number, string>();
  private goalsAt = 0;
  /** the half hour of the clock the weather was last applied for */
  private weatherSlot = -1;
  private snowDay = 0;
  private snowHour = -1;
  /** the day whose morning the snow depots have been looked at */
  private depotDay = 0;
  private outlookDay = 0;
  /** where announcements go */
  news: (text: string, tone?: NewsTone) => void = () => {};
  /** lifts shut for inspection after an incident: back to automatic in the morning */
  private inspection = new Set<number>();
  private groomedDay = 0;
  private wasWinter = true;
  /** while the morning is replayed after loading, nothing is charged or earned twice */
  private replaying = false;
  readonly resort: Resort;
  private status = new Map<number, string>();
  /** the same for each lift's stretches, one letter each */
  private parts = new Map<number, string>();
  /** lifts whose pace follows the queue: when they are next looked at, and how many quiet looks each has had */
  private paceAt = 0;
  private quiet = new Map<number, number>();
  private networkStale = false;
  private hurtAt = 0;
  private rescued = 0;
  private rescuedFrom = '';
  private rescueAt = 0;

  constructor(resort: Resort, seed: number) {
    this.resort = resort;
    this.people = new People(resort, this.clock, seed);
    this.economy = new Economy(resort, this.clock);
    this.grooming = new Grooming(resort, this.economy);
    const place = realBySeed(seed);
    this.weather = new Weather(this.clock, place?.weather ?? seed, resort.world.village.y, resort.wind, place ? { firn: place.firn, ...place.climate } : undefined);
    this.goals = new Goals(resort, this.economy);
    this.village = new Village(resort, seed);
    this.village.onTrades = () => this.applyTrades();
    this.manage = new Management(resort, this.clock, this.economy, this.people, seed);
    this.manage.news = (text, tone) => this.news(text, tone);
    this.council = new Council(resort, this.clock, this.economy, this.manage, this.village, seed);
    // (a run shut for a race is not a switch of the owner's: a plan leaves it be)
    resort.planHold = (r) => !!this.manage.race && this.manage.race.runId === r.id;
    // (the kind of day it is, for the lifts that run on busy days only)
    resort.setBusyDay(this.manage.today.kind !== 'weekday');
    this.council.news = (text, tone) => this.news(text, tone);
    this.economy.news = (text, tone) => this.news(text, tone);
    const p = this.people;
    const eco = this.economy;
    p.onArrive = (g) => {
      // those the railway or a tour operator sends pay less for the pass; a car pays to stand, where the owner asks it
      const tr = this.resort.transport;
      const tk = this.manage.tickets;
      const deal = g.came === 'rail' ? 1 - tk.rail : g.came === 'coach' ? 1 - tk.coach : 1;
      const fee = PARKING_FEES[tr.fee] ?? 0;
      if (g.came === 'car' && !g.evening && fee > 0) {
        // (a full car parks free where that is the rule, and more people then share one)
        if (!this.replaying) eco.earn('parking', tr.fullFree ? (fee * (1 - FULL_CARS)) / PER_CAR_SHARED : fee / PER_CAR);
        g.mood -= fee >= 12 ? 2.5 : fee >= 8 ? 1 : 0;
        if (fee >= 8 && Math.random() < (fee >= 12 ? 0.3 : 0.08)) p.think(g, 'parkfee', `€ ${fee}`);
      }
      if (g.kind === XC) {
        // the cross-country track: its own pass, and nothing to do with the lifts
        if (!this.replaying) eco.sell('track', 'track', TRACK_PASS * deal);
        return;
      }
      if (g.kind !== SKI) {
        // someone on foot: a walker's ticket for the lifts, and no more
        // (someone with a bike buys the bike pass: the lift ticket and the trails, at twice the walker's)
        const pass = g.bike ? BIKE_PASS : 1;
        g.limit = eco.sampleLimit(Math.random, true) * pass;
        if (!this.replaying) eco.sell(g.bike ? 'bike' : 'foot', g.bike ? 'bike' : 'summer', eco.summerToday * deal * pass, eco.summerPrice * (1 + Math.max(0, eco.surcharge)) * pass - eco.summerToday * deal * pass);
        // and three in ten of them hire the bike, where the resort's rental is open
        if (g.bike && eco.hiresBikes && Math.random() < 0.3 && !this.replaying) {
          eco.earn('bike', BIKE_HIRE);
          eco.pay('shops', BIKE_HIRE * 0.3);
        }
        const r = (eco.summerFelt * deal * pass) / g.limit;
        if (r < 0.7) {
          g.mood += 3;
          if (Math.random() < 0.15) p.think(g, 'value', 'lift ticket');
        } else if (r > 0.93) {
          g.mood -= 4;
          if (Math.random() < 0.3) p.think(g, 'dear', 'lift ticket');
        }
        return;
      }
      if (g.evening) {
        // an evening ticket costs what the owner has made it; those staying in the resort's beds already hold a pass,
        // and so does everyone where the day pass is good for the evening
        g.limit = eco.sampleLimit(Math.random);
        const all = p.eveningExpected + p.eveningLodgers;
        const lodger = all > 0 && Math.random() < p.eveningLodgers / all;
        if (!lodger && !this.replaying && eco.eveningPrice > 0) eco.sell('evening', 'evening', eco.eveningPrice);
        g.mood += 4;
        if (Math.random() < 0.25) p.think(g, 'lights', '');
        return;
      }
      // the pass, bought at the till: cheaper for those who come after midday
      g.limit = eco.sampleLimit(Math.random);
      // (a season pass or a locals' pass is paid for already; the afternoon ticket is what the owner has made it)
      const holder = p.passFree > 0 && g.came !== 'rail' && g.came !== 'coach' && Math.random() < p.passFree / Math.max(1, p.expectedSki);
      // which ticket it is, by who they are; and of what they can have, the cheapest: discounts do not add up
      const late = this.clock.hour > 12.25 ? eco.afternoon : 1;
      let kind = late < 1 ? 'afternoon' : 'day';
      let part = late;
      if (holder) kind = 'holder';
      else if (g.skill === 0 && tk.beginner > 0 && p.nurseryGate[g.gate] && Math.random() < p.beginnerTake) {
        // a ticket for the nursery lifts alone
        kind = 'beginner';
        part = Math.min(late, tk.beginner);
        g.nursery = true;
      } else if (g.came === 'rail' || g.came === 'coach') {
        kind = g.came;
        part = Math.min(late, deal);
      } else if (g.came === 'bed') {
        kind = 'lodger';
        part = Math.min(late, 1 - tk.lodgers);
      } else if (tk.ahead > 0 && Math.random() < p.aheadShare) {
        kind = 'ahead';
        part = Math.min(late, 1 - tk.ahead);
      }
      const price = holder ? 0 : eco.priceToday * part;
      if (!this.replaying) eco.sell(kind, 'passes', price, holder ? 0 : eco.priceFull - price);
      const ratio = holder ? 0.6 : (eco.priceFelt * part) / g.limit;
      if (ratio < 0.7) {
        g.mood += 3;
        if (Math.random() < 0.15) p.think(g, 'value', '');
      } else if (ratio > 0.93) {
        g.mood -= 4;
        if (Math.random() < 0.3) p.think(g, 'dear', '');
      }
      // (a villager's sports shop takes four hires in ten from the resort's own rental)
      if (eco.trading('rental') && Math.random() < (this.resort.buildings.some((b) => b.kind === 'shop' && b.open) ? 0.18 : 0.3) && !this.replaying) {
        eco.earn('rental', 16);
        eco.pay('shops', 5.5);
      }
      // a hall at the foot of the lift: no queue at a hatch, and somewhere to leave shoes and bags
      const way = p.ways[g.gate];
      const hall = way && !g.evening ? this.ticketHallAt(way.x, way.z) : -1;
      if (hall >= 0) {
        g.mood += 1.5;
        if (!this.replaying && Math.random() < LOCKER_SHARE) {
          eco.earn('extras', LOCKER_FEE);
          eco.book(hall, LOCKER_FEE);
        }
      }
      // (where the classes have a place to gather, the school is found and sells more)
      const meeting = this.resort.firstOpen('meeting');
      const meet = meeting ? 1 + MEETING_LESSONS : 1;
      if (eco.trading('school') && Math.random() < (g.skill === 0 ? 0.45 : g.skill === 1 ? 0.1 : 0) * meet) {
        g.lesson = true;
        g.mood += 5;
        if (Math.random() < 0.3) p.think(g, 'lesson', '');
        if (!this.replaying) {
          eco.earn('school', 28);
          eco.pay('shops', 17);
          // (the share of the lessons that the meeting place sold is put against its name)
          if (meeting) eco.book(meeting.id, (28 - 17) * (1 - 1 / meet));
        }
      }
    };
    p.onUpgrade = () => {
      // from the beginners' ticket to the day pass: the difference, at the nearest till
      const tk = this.manage.tickets;
      if (!this.replaying && tk.beginner > 0) eco.sell('upgrade', 'passes', eco.priceToday * (1 - tk.beginner));
    };
    p.onMeal = (g, b) => {
      if (this.replaying) return p.mealPrice(b);
      const paid = eco.meal(b);
      // (someone on foot who rode up for the view: counted at the table they chose)
      if (g.gazer && !b.owner) eco.looked(b, paid);
      return paid;
    };
    // the rink, the baths, a platform: paid at the till by whoever walks up, and by nobody else
    p.inSeason = (b) => (b.kind === 'reservoir' ? !eco.frost && !eco.white(b) : eco.inSeason(b));
    p.onVisit = (_g, b) => eco.visit(b, !this.replaying);
    p.onSupper = (_g, b) => {
      if (!this.replaying) eco.supper(b);
    };
    // a timed run on a race course: paid at the start hut, and booked to the run
    p.onTimed = (_g, run) => {
      if (this.replaying) return;
      eco.earn('extras', TIMED_RUN);
      eco.book(run.id, TIMED_RUN);
      this.timedToday.set(run.id, (this.timedToday.get(run.id) ?? 0) + 1);
    };
    for (const l of resort.lifts) {
      this.status.set(l.id, l.status);
      this.parts.set(l.id, partsKey(l));
    }
    resort.on((e) => {
      // (what a run is today, and whom a lift carries, decide where each kind of visitor can go at all)
      // (a lift run at another pace changes its rides' times and nothing else: the network is not drawn again for it)
      if (e.kind === 'lifts' && e.pace) this.paceStale = true;
      else if (e.kind === 'runs' || e.kind === 'lifts' || e.kind === 'buildings' || e.kind === 'uses') this.networkStale = true;
      if (e.kind === 'buildings') this.halls = null;
      if (e.kind === 'status' || e.kind === 'lifts') this.reportLifts();
      if (e.kind === 'status') this.people.doorsStale = true;
    });
    this.people.onHurt = (_g, minutes, slow, where) => {
      if (this.replaying) return;
      // (with a doctor in the village the light cases never see the valley hospital)
      eco.pay('incident', (slow ? HELICOPTER_COST : SLED_COST) * (1 - eco.trade.accidents));
      this.manage.claim(slow ? CLAIMS.helicopter : CLAIMS.sled);
      if (!slow) return;
      // word of someone left lying in the snow gets round
      this.people.rating = Math.max(0, this.people.rating - 0.3);
      if (this.clock.time > this.hurtAt) {
        this.hurtAt = this.clock.time + 240;
        this.news(`A skier hurt on ${where} lay ${Math.round(Math.min(minutes, HELICOPTER_AFTER + 6))} minutes in the snow until the helicopter came. A rescue station nearer by would have had the patrol there in time`, 'bad');
      }
    };
    this.people.onRescue = (g) => {
      this.rescued++;
      this.rescuedFrom = g.thought.replace('I could not get down from ', '');
      if (!this.replaying) {
        eco.pay('incident', 400);
        this.manage.claim(CLAIMS.stranded);
      }
    };
    this.settle();
  }

  /** Lifts that stopped or started since last told. */
  private reportLifts(): void {
    const seen = new Set<number>();
    for (const l of this.resort.lifts) {
      seen.add(l.id);
      const was = this.status.get(l.id);
      const key = partsKey(l);
      const wasKey = this.parts.get(l.id);
      this.status.set(l.id, l.status);
      this.parts.set(l.id, key);
      if (was === undefined) continue;
      // a gondola in sections: say which stretch, unless all of it stopped or started together
      const n = l.sections.length;
      const together = /^(.)\1*$/.test(key) && /^(.)\1*$/.test(wasKey ?? '');
      if (runsInParts(l) && wasKey !== undefined && wasKey.length === key.length && !together) {
        for (let k = 0; k < n; k++) {
          if (key[k] === wasKey[k]) continue;
          const rest = l.sections.filter((s) => s.status === 'running').length;
          const others = rest === 0 ? '' : rest === n - 1 && n === 2 ? `. The ${sectionName(1 - k, n)} runs on` : `. The rest of the line runs on`;
          if (key[k] === 'w') this.news(`The ${sectionName(k, n)} of ${l.name} stopped: gusts of ${Math.round(l.sections[k].windNow)} km/h on it${others}`, 'bad');
          else if (key[k] === 'r' && wasKey[k] === 'w') this.news(`The ${sectionName(k, n)} of ${l.name} is running again`, 'good');
        }
        continue;
      }
      if (was === l.status) continue;
      if (l.status === 'wind') this.news(`${l.name} stopped: gusts of ${Math.round(l.windNow)} km/h on the line`, 'bad');
      else if (l.status === 'running' && was === 'wind') this.news(`${l.name} is running again`, 'good');
    }
    for (const id of [...this.status.keys()]) {
      if (seen.has(id)) continue;
      this.status.delete(id);
      this.parts.delete(id);
      this.quiet.delete(id);
    }
  }

  /**
   * Lifts whose pace follows the queue: those set so, and on a day when nothing is skied every
   * chairlift and gondola (unless the rule says "as set"). Up a step when the people waiting would
   * take more than about two and a half minutes to carry off, straight to full past six; down a
   * step when what it carries would fit on the next pace with room to spare, four looks running.
   */
  private autoPace(): void {
    // (a lift with a pace of its own is back at it within the minute, the day something is skied again)
    this.resort.holdPace();
    for (const l of this.resort.lifts) {
      if (!this.resort.byQueue(l)) {
        this.quiet.delete(l.id);
        continue;
      }
      const lr = this.people.lifts.get(l.id);
      if (!lr || l.status !== 'running' || lr.pace < 0.5) {
        this.quiet.delete(l.id);
        continue;
      }
      const t = LIFT_TYPES[l.type];
      const k = PACE_ORDER.indexOf(l.paceNow);
      const clear = lr.queued / Math.max(0.01, lr.flow);
      if (clear > PACE_UP && k > 0) {
        this.resort.stepPace(l.id, clear > PACE_FULL ? 'full' : PACE_ORDER[k - 1]);
        this.quiet.delete(l.id);
        continue;
      }
      const lower = PACE_ORDER[k + 1];
      // (what the busier side carries: people on foot ride down as well as up)
      const carried = lr.busiest * liftCapacity(t, l.paceNow);
      if (lower && clear < 30 && carried < 0.6 * liftCapacity(t, lower)) {
        const looks = (this.quiet.get(l.id) ?? 0) + 1;
        if (looks >= 4) {
          this.resort.stepPace(l.id, lower);
          this.quiet.delete(l.id);
        } else this.quiet.set(l.id, looks);
      } else this.quiet.delete(l.id);
    }
  }

  /** Advance by a frame of real time. Returns the skiing seconds that passed. */
  step(real: number): { dt: number; newDay: boolean } {
    if (this.seasonSeen !== this.clock.winter) this.turnSeason();
    if (this.networkStale) this.redraw();
    else if (this.paceStale) {
      this.paceStale = false;
      this.people.repace();
    }
    const eco = this.economy;
    const p = this.people;
    const w = this.weather;
    eco.skiing = this.resort.skiing;
    eco.frost = this.clock.winter;
    if (!eco.snowAt) eco.snowAt = (x, z) => this.resort.snow.depthAt(this.weather, x, z);
    if (!p.snowKnown) this.checkSnow(false);
    if (this.depotDay !== this.clock.day && this.clock.hour >= 7) {
      this.depotDay = this.clock.day;
      this.depotMorning();
    }
    const hourNow = Math.floor(this.clock.hour);
    if (hourNow !== this.snowHour) {
      this.snowHour = hourNow;
      if (this.clock.open && !this.replaying) {
        // snow that has come during the day: a run that was not skied this morning is skied from now
        if (this.resort.runs.some((r) => r.use !== 'ski' && r.rule === 'auto')) {
          this.tellUses(this.decide(true, true));
          if (this.networkStale) this.redraw();
          if (!p.snowKnown) this.checkSnow(false);
        }
        // and at every open run: what has lost its snow is closed within the hour, what has it again reopens
        if (this.resort.runs.some((r) => r.use === 'ski')) this.checkSnow(true, false, true);
      }
    }
    // what the money side tells the visitors, and the other way round
    eco.rating = p.rating;
    // (nobody comes to a resort that cannot be driven to: a mountain without a valley village needs its car park first)
    // (and the calendar: a Saturday in the February holidays is not a Tuesday in January)
    // (and the time of year: walkers come in May and in October, but not as they do in July; and skiers, where
    // there is snow for them outside the winter, not as they do in January)
    const comers = eco.marketingPull * this.weatherPull * this.manage.visitorsFactor * this.council.visitorsFactor * (this.resort.hasArrival ? 1 : 0);
    // (where a pass bought ahead is cheaper, a share of them book: more of those buy, and bad weather keeps fewer of them at home)
    const tk = this.manage.tickets;
    let buy = eco.acceptance();
    p.aheadShare = 0;
    if (tk.ahead > 0) {
      const share = AHEAD_SHARE[tk.ahead] ?? 0;
      const wp = Math.max(0.3, Math.min(1, this.weatherPull));
      const booked = eco.acceptance(eco.priceFelt * (1 - tk.ahead)) * share * ((wp + AHEAD_COME * (1 - wp)) / wp);
      buy = buy * (1 - share) + booked;
      p.aheadShare = buy > 0 ? booked / buy : 0;
    }
    p.pull = buy * skiersByDate(this.clock.day) * comers;
    p.walkPull = eco.summerAcceptance() * walkersByDate(this.clock.day) * comers;
    // those who hold a pass come on top, and pay nothing at the till
    const regulars = this.manage.regulars(this.weatherPull);
    p.regulars = p.pull > 0 ? regulars.extra : 0;
    p.passFree = p.pull > 0 ? regulars.free : 0;
    // those who slept in the village come up with the first lifts; those who slept on the mountain start from their door
    if (this.aboveSeen !== eco.above) {
      this.aboveSeen = eco.above;
      p.setOrigins(eco.above);
    }
    p.overnight = Math.max(0, eco.lodged - eco.above.reduce((a, o) => a + o.n, 0));
    // day visitors come by car, and a car needs somewhere to stand
    p.parking = p.parkingPlaces();
    // a fee keeps some of them away (fewer where a full car parks free); the bus from the valley, the train and the coaches bring people who need no place
    const tr = this.resort.transport;
    const fee = PARKING_FEES[tr.fee] ?? 0;
    const putOff = 0.012 * fee * (tr.fullFree ? 0.6 : 1);
    p.carPull = 1 - putOff;
    const day = p.expected;
    const arrives = this.resort.hasArrival ? 1 : 0;
    // (some of those a parking fee puts off take the bus instead)
    p.carFree.bus = tr.valleyBus ? arrives * Math.min(TRANSPORT.valleyBus.brings, day * (TRANSPORT.valleyBus.share + putOff * 0.4)) : 0;
    // (the railway and the tour operators send more, the more is taken off the pass for theirs)
    p.carFree.rail = tr.rail ? arrives * Math.min(TRANSPORT.rail.brings, day * TRANSPORT.rail.share) * (RAIL_COMES[tk.rail] ?? 1) : 0;
    p.carFree.coach = tr.coaches && isWeekend(this.clock.day) ? arrives * Math.min(TRANSPORT.coaches.brings, day * TRANSPORT.coaches.share) * (COACH_COMES[tk.coach] ?? 1) : 0;
    eco.today.visitors = p.today.visitors;
    const before = this.clock.hour;
    const tick = this.clock.step(real);
    if (tick.dt > 0) {
      // the sky moves on, and the snowpack with it
      let passed = this.clock.hour - before;
      if (passed < 0) passed += 24;
      w.sample();
      if (!this.replaying) w.step(passed);
      // a race day: what the loudspeakers said since the last look at the clock
      if (!this.replaying) this.manage.raceNews(before, this.clock.hour);
      if (!w.frozen) this.resort.setWind(w.wind);
      // the avalanche paths load and settle with the weather, and may let go
      if (!this.replaying && this.clock.winter) {
        this.slideHours += passed;
        const round = blastRound(before, this.clock.hour);
        if (round >= 0) this.blast(round === 0);
        if (this.slideHours >= 0.5) {
          const hours = this.slideHours;
          this.slideHours = 0;
          this.slides(hours);
        }
      }
      const slot = Math.floor(this.clock.hour * 2);
      if (slot !== this.weatherSlot) {
        this.weatherSlot = slot;
        this.applyWeather(0.5);
        if (this.resort.avalanches.repairs.length) this.keepShut();
      }
      if (before < 7 && this.clock.hour >= 7) this.morning();
      if (before < 17.2 && this.clock.hour >= 17.2) this.evening();
      // night skiing: the lights go on once the day's last skiers are down, and off at nine
      if (before < EVENING_OPEN - 0.15 && this.clock.hour >= EVENING_OPEN - 0.15) this.lightsOn();
      if (p.evening && before < EVENING_OVER && this.clock.hour >= EVENING_OVER) this.lightsOff();
      if (p.evening && this.clock.hour >= EVENING_OPEN && this.clock.hour < EVENING_CLOSE && !this.replaying) eco.pay('lights', this.resort.litLength * LIGHT_POWER_PER_M * (1 - POWER_SHARE.lights + POWER_SHARE.lights * eco.power) * (tick.dt / SECONDS_PER_HOUR));
      p.step(tick.dt);
      if (this.clock.time >= this.paceAt || this.clock.time < this.paceAt - PACE_LOOK) {
        this.paceAt = this.clock.time + PACE_LOOK;
        this.autoPace();
      }
      const hours = tick.dt / SECONDS_PER_HOUR;
      for (const lr of p.lifts.values()) {
        if (lr.pace > 0.5 && !this.replaying) eco.liftRan(lr.lift, hours);
        this.overTheLimit(lr.lift, hours);
      }
      // the snowcats go out once the last skiers are down: after night skiing that is late, and they get through less
      const catsAt = p.evening ? EVENING_OVER - 0.05 : 19;
      if (before < catsAt && this.clock.hour >= catsAt && this.groomedDay !== this.clock.day && this.resort.skiing) {
        this.groomedDay = this.clock.day;
        const plan = this.grooming.night(p.evening ? LATE_SHIFT : 1);
        if (plan.wanted > plan.capacity + 0.5) this.news(`The snowcats could not finish: ${Math.round(plan.wanted - plan.capacity)} hectares left ungroomed tonight`, 'warn');
      }
      if (before < 7 && this.clock.hour >= 7) this.repaired();
      if (before < 7 && this.clock.hour >= 7 && !this.replaying) this.manage.morning();
      // lifts shut after an incident reopen in the morning
      if (before < 7 && this.clock.hour >= 7 && this.inspection.size) {
        for (const id of this.inspection) this.resort.setLiftMode(id, 'auto');
        this.inspection.clear();
      }
    }
    if (this.rescued && this.clock.time > this.rescueAt) {
      this.rescueAt = this.clock.time + 90;
      this.news(`The ski patrol fetched ${this.rescued === 1 ? 'a visitor' : `${this.rescued} visitors`} from ${this.rescuedFrom}: nothing they can ski leads down`, 'bad');
      this.rescued = 0;
    }
    // goals are looked at about once a second: nothing here is urgent
    this.goalsAt -= real;
    if (this.goalsAt <= 0 && !this.replaying) {
      this.goalsAt = 1;
      for (const g of this.goals.check(this.clock.day, p.today.visitors)) {
        this.news(g.reward > 0 ? `Goal reached: ${g.title}. The tourism board sends €\u00a0${g.reward.toLocaleString('en')}` : `Goal reached: ${g.title}`, 'good');
        this.onGoal(g);
      }
    }
    if (tick.newDay) {
      // (the patrol does not watch over a run that is shut)
      let km = 0;
      for (const r of this.resort.runs) if (!r.closed) km += r.length / 1000;
      // what each lift did today: the day's passes are booked to them by their rides, a long climb counting
      // for more than a short one, but by its square root, so that a nursery lift full of beginners earns its keep too
      const carried = new Map<number, number>();
      for (const l of this.resort.lifts) {
        const lr = p.lifts.get(l.id);
        if (lr && lr.ridesToday > 0) carried.set(l.id, lr.ridesToday * Math.sqrt(Math.max(30, l.top.y - l.base.y)));
      }
      const endedWinter = this.wasWinter;
      // those the weather kept away today (its pull was set this morning and still stands)
      const pull = Math.max(0.3, Math.min(1, this.weatherPull));
      // the day's sky, for what depends on it: tables with a view, the sunset, a night in a hut
      eco.sky = { sun: this.sunN ? this.sunSum / this.sunN : 0.5, sunset: this.sunsetSky };
      this.sunSum = 0;
      this.sunN = 0;
      this.sunsetSky = 0;
      // the insurer, the sponsor and the race are settled while the day's book is open
      const rides = new Map<number, number>();
      for (const l of this.resort.lifts) rides.set(l.id, p.lifts.get(l.id)?.ridesToday ?? 0);
      const raced = this.manage.race;
      this.manage.endDay(this.wasWinter, rides, p.today.visitors);
      if (raced) {
        // the valley had a race: the inns were full, and one of its own may have stood on the podium
        const own = raced.local;
        this.council.remember('innkeepers', 2, 'race day filled their tables');
        if (own && own.total !== null && own.place <= 3) this.council.remember('young', 3, 'the valley’s own racer on the podium');
      }
      // the council's day: the rent for the meadows, and what the village saw of the resort
      this.council.endDay({ visitors: p.today.visitors, through: this.throughVillage(), turned: p.today.turned ?? 0, winter: this.wasWinter });
      // a skiing day or a walking day, for what the day cost and took: by who came (by the calendar when nobody did)
      const skiDay = p.today.visitors > 0 ? (p.today.skiers ?? 0) * 2 >= p.today.visitors : this.wasWinter;
      // who rode up on foot to see the village on the mountain: counted on its square, and what their tickets brought
      eco.pilgrims = { n: p.sawOnFoot, income: p.sawOnFoot * eco.summerToday };
      eco.endDay(p.today.visitors, skiDay, km, p.today.visitors * (1 / pull - 1), carried, p.today.skiers ?? 0);
      // the car parks were full: worth saying, with what would help
      const turned = Math.round(p.today.turned ?? 0);
      if (turned >= 20 && !this.replaying) {
        const at = p.today.fullAt ?? 0;
        const hh = `${Math.floor(at)}:${String(Math.floor((at % 1) * 60)).padStart(2, '0')}`;
        this.news(`The car parks were full by ${hh}: about ${Math.round(turned / 10) * 10} people drove on. ${this.resort.world.road.length ? 'Another car park by the road' : 'More parking'}, or more beds in the village, would let them stay`, 'warn');
      }
      // too few ski buses for those who needed one
      if (p.busWaitedLong >= 20 && !this.replaying) {
        const n = this.resort.transport.buses;
        this.news(`${Math.round(p.busWaitedLong / 10) * 10} people stood more than seven minutes at a ski bus stop today. ${n < BUS_MOST ? `Another bus on the line shortens the wait (${n} ${n === 1 ? 'runs' : 'run'} now)` : `${BUS_MOST} buses are all the road takes: a lift from the car park itself would spare them the ride`} (Running the resort, Getting here)`, 'warn');
      }
      this.tendIgloos();
      this.timedYesterday = this.timedToday;
      this.timedToday = new Map();
      this.village.endDay({ day: this.clock.day - 1, visitors: p.today.visitors, through: this.throughVillage(), winter: this.wasWinter, rental: eco.rental, character: this.character(), say: (text, tone) => this.news(text, tone ?? '') });
      // the first time a place fills for the sunset, or a hut's beds are slept in, it is worth a line
      for (const b of this.resort.buildings) {
        const stayed = eco.sunsets.get(b.id);
        if (stayed && !this.told.has(`sunset${b.id}`)) {
          this.told.add(`sunset${b.id}`);
          this.news(`${stayed.n} guests stayed up at ${b.name} for the sunset and rode down after it. They left € ${Math.round(stayed.income).toLocaleString('en')}`, 'good');
        }
        const slept = DORM_BEDS[b.kind] && b.supply !== 'road' ? eco.nights.get(b.id) : undefined;
        if (slept && slept.n >= 6 && !this.told.has(`beds${b.id}`)) {
          this.told.add(`beds${b.id}`);
          this.news(`${slept.n} ${this.wasWinter ? 'ski tourers' : 'walkers'} slept at ${b.name} last night, and set off from its door this morning`, 'good');
        }
      }
      this.wasWinter = this.clock.winter;
      this.people.endDay();
      this.manage.startDay();
      this.council.startDay();
      const d = this.people.history[this.people.history.length - 1];
      const book = eco.days[eco.days.length - 1];
      // the accounts go by the year, December to November; at the end of April they are read out as they stand
      const season = this.goals.dayEnded(book, d, Math.floor((this.clock.day - 2) / YEAR_DAYS) + 1, (this.clock.day - 1) % YEAR_DAYS === 0, skiDay);
      const half = !season && endedWinter !== this.clock.winter ? this.goals.running : null;
      const told = season ?? half;
      if (told) {
        const onSkis = Math.round(told.skiers ?? 0);
        const afoot = Math.max(0, told.visitors - onSkis);
        const who = !afoot ? `${onSkis.toLocaleString('en')} came to ski` : !onSkis ? `${afoot.toLocaleString('en')} came on foot or with a bike` : `${onSkis.toLocaleString('en')} came to ski and ${afoot.toLocaleString('en')} on foot or with a bike`;
        const result = `${told.profit >= 0 ? 'Profit' : 'Loss'} € ${Math.round(Math.abs(told.profit)).toLocaleString('en')}`;
        this.news(
          season
            ? season.visitors
              ? `Year ${season.year} is over: ${who}, and they left ${moodWord(season.mood)}. ${result}`
              : `Year ${season.year} is over: nobody came. ${result}`
            : told.visitors
              ? `December to April of year ${told.year}: ${who}, and they left ${moodWord(told.mood)}. ${result} so far this year`
              : `December to April of year ${told.year}: nobody came. ${result} so far this year`,
          told.profit >= 0 ? 'good' : 'warn',
        );
        this.onSeason(told);
      }
      const result = book ? sumOf(book.inc) - (book.inc.grants ?? 0) - sumOf(book.cost) : 0;
      const money = book ? `. ${result >= 0 ? 'Profit' : 'Loss'} € ${Math.round(Math.abs(result)).toLocaleString('en')}` : '';
      if (d && d.visitors) this.news(`Yesterday: ${d.visitors.toLocaleString('en')} visitors, who left ${moodWord(d.mood)}${money}`, result < 0 ? 'warn' : d.mood >= 70 ? 'good' : d.mood >= 50 ? '' : 'warn');
      else if (book && result < -1) this.news(`Yesterday: no visitors. Loss € ${Math.round(-result).toLocaleString('en')}`, 'warn');
    }
    return tick;
  }

  /**
   * Of today's visitors, those who came past the villagers' doors: everyone who arrived in the
   * village, and of those who parked elsewhere as many as the way to the village is good. On a
   * mountain whose village is up high, everyone, by how well the lifts serve the way up.
   */
  throughVillage(): number {
    const p = this.people;
    const net = p.net;
    if (this.resort.world.arrival !== 'village') return Math.round(p.today.visitors * (net.square >= 0 ? hamletLink(net) : 1));
    const links = villageLinks(net);
    let through = p.today.visitors;
    // (those who slept in the village are among the day's visitors and count in full; so do evening guests)
    links.forEach((link, gi) => (through -= (p.gateCame[gi] ?? 0) * (1 - link)));
    return Math.max(0, Math.round(through));
  }

  /**
   * The first morning of December, and of May. Nothing on the mountain changes hands by the
   * calendar: each run is skied or walked by its own snow and its own rule. What turns is the
   * books (the winter's twenty days are a season of their own) and the avalanche paths.
   */
  private turnSeason(tell = true): void {
    const summer = !this.clock.winter;
    this.seasonSeen = this.clock.winter;
    // a new season's snow is not to be measured against the last one's
    this.snowWas.clear();
    this.snowWarned.clear();
    // last winter's load is gone with last winter's snow
    if (tell) {
      this.resort.avalanches.reset();
      this.roped.clear();
    }
    if (!tell) return;
    if (summer) {
      const skied = this.resort.runs.filter((r) => r.use === 'ski');
      const open = this.resort.lifts.filter((l) => !onSnow(l.type) && l.summer);
      this.news(
        skied.length
          ? `May. ${skied.length === 1 ? `${skied[0].name} still has` : `${skied.length} runs still have`} the snow to be skied, and ${skied.length === 1 ? 'stays' : 'stay'} open by the snow until it goes; the rest are paths as they clear`
          : open.length
            ? `May. The pistes are footpaths as the snow leaves them: ${list(open.map((l) => l.name))} ${open.length === 1 ? 'carries' : 'carry'} walkers up and down, and the huts stay open for them. Few come before June`
            : 'May. No chairlift or gondola carries people without skis, so nobody will come to walk',
        skied.length || open.length ? 'good' : 'warn',
      );
      // the last of the winter's snow is pushed together at each depot and covered
      for (const b of this.resort.buildings) {
        if (b.kind !== 'depot' || b.owner) continue;
        b.heap = true;
        delete b.frosts;
      }
    } else {
      // a heap that has waited for the winter (by the owner's rule, or for frosts that did not come) is spread now
      if (this.resort.rules.depot >= 0) for (const b of this.heaps()) this.spreadHeap(b, 'winter');
      const q = this.weather.quality;
      const cm = Math.round(this.weather.depthAt(this.resort.world.village.y));
      this.news(
        q < 0.6 ? `Winter ${this.clock.year} starts thin: only ${cm} cm in the village. The low runs will need cannons or luck` : q > 1.1 ? `Winter ${this.clock.year} starts deep: ${cm} cm in the village already` : `Winter ${this.clock.year} begins with ${cm} cm of snow in the village`,
        q < 0.6 ? 'warn' : 'good',
      );
    }
  }

  /**
   * The snow depots whose heap lies ready: the resort's own, open. (One that has just been built
   * has its heap, unless it was built in winter: that one is filled when the winter ends.)
   */
  private heaps(): Building[] {
    const out: Building[] = [];
    for (const b of this.resort.buildings) {
      if (b.kind !== 'depot' || b.owner || b.site) continue;
      if (b.heap === undefined) b.heap = !this.clock.winter;
      if (b.heap && b.open) out.push(b);
    }
    return out;
  }

  /**
   * Seven in the morning: a freezing one is counted at each heap, from the end of summer on, and a
   * heap that has seen as many as the owner's rule asks for is spread.
   */
  private depotMorning(): void {
    if (this.replaying) return;
    const part = this.clock.part;
    if (part !== 'autumn' && part !== 'winter') return;
    const need = this.resort.rules.depot;
    for (const b of this.heaps()) {
      if (this.weather.tempAt(b.y) < 0) b.frosts = (b.frosts ?? 0) + 1;
      if (need > 0 && (b.frosts ?? 0) >= need) this.spreadHeap(b, 'frost');
    }
  }

  /** How a depot's heap stands, in a few words: for its card. */
  heapWords(b: Building): string {
    if (b.kind !== 'depot') return '';
    if (b.heap === undefined) b.heap = !this.clock.winter;
    if (!b.heap) return 'spread: the next is built when the winter ends';
    const need = this.resort.rules.depot;
    const seen = b.frosts ?? 0;
    if (need < 0) return 'under cover: waits for your word';
    if (need === 0) return 'under cover: spread when winter begins';
    const part = this.clock.part;
    if (part !== 'autumn' && part !== 'winter') return `under cover: spread after ${need} freezing morning${need === 1 ? '' : 's'} in autumn`;
    return `under cover: ${seen} of ${need} freezing morning${need === 1 ? '' : 's'} so far`;
  }

  /** Spread a depot's heap on the runs round it, and say so. `false` if it has none. */
  spreadHeap(b: Building, why: 'frost' | 'winter' | 'hand'): boolean {
    if (b.kind !== 'depot' || b.owner) return false;
    if (b.heap === undefined) b.heap = !this.clock.winter;
    if (!b.heap) return false;
    const seen = b.frosts ?? 0;
    const got = this.resort.spreadDepot(b, DEPOT_SNOW);
    const lead = why === 'frost' ? `${seen === 1 ? 'A freezing morning' : `${seen} freezing mornings`} at ${b.name}: its heap is spread` : why === 'winter' ? `Winter begins: the heap at ${b.name} is spread` : `The heap at ${b.name} is spread`;
    const where = got.map((c) => (c.whole ? `all of ${c.run.name}` : `${Math.round((c.to - c.from) / 10) * 10} m of ${c.run.name}`));
    const thaw = this.weather.tempAt(b.y) > 3 ? '. It is warm for it: the snow will not lie long' : '';
    this.news(got.length ? `${lead}, ${DEPOT_SNOW} cm on ${list(where)}${thaw}` : `${lead}, and lost: no run within its reach takes it (a run kept as a path is left alone)`, got.length ? 'good' : 'warn');
    this.networkStale = true;
    // (what the snow decides is looked at again at once: a run it has covered is skied from this hour, not the next)
    this.snowHour = -1;
    return true;
  }

  /** How the weather and the season scale arrivals; 1 until the weather says otherwise. */
  weatherPull = 1;

  /** An altitude half-way up the resort, m: what forecasts and the general mood of the day are measured at. */
  get midAltitude(): number {
    let top = this.resort.world.village.y + 300;
    for (const l of this.resort.lifts) top = Math.max(top, l.top.y);
    return (this.resort.world.village.y + top) / 2;
  }

  /** Bring what the weather means for people, lifts and runs up to date. `hours` have passed since the last time. */
  private applyWeather(hours: number): void {
    const w = this.weather;
    const p = this.people;
    const hour = this.clock.hour;
    const mid = this.midAltitude;
    const daylight = Math.max(0, Math.min(1, Math.sin(((hour - 7) / 10) * Math.PI) * 1.6));
    const c = p.conditions;
    c.rainTo = w.rainTo;
    c.rain = c.rainTo > 0 ? w.precip : 0;
    c.cold = Math.max(0, Math.min(1, (-w.tempAt(mid) - 4) / 14));
    c.sunny = (1 - w.cloud) * daylight * (1 - w.fog * 0.5);
    c.clear = w.precip > 0.02 ? 0 : (1 - w.cloud) * (1 - w.fog * 0.6);
    c.murk = Math.max(w.snowfall(mid) > 0 ? Math.min(1, w.precip * 1.1) : 0, w.cloud > 0.96 ? 0.25 : 0, w.fog * 0.5);
    // how fast people chill on each lift: the air up there, the wind on the line, and what shelters them
    for (const lr of p.lifts.values()) {
      const l = lr.lift;
      const felt = w.tempAt((l.base.y + l.top.y) / 2) - l.windNow * 0.09;
      let shelter = LIFT_TYPES[l.type].family === 'cabin' ? 0.1 : onSnow(l.type) ? 0.75 : 1;
      if (l.addons.includes('bubble')) shelter *= 0.35;
      if (l.addons.includes('heated')) shelter *= 0.55;
      lr.chill = Math.max(0, -felt - 6) * 0.00018 * shelter;
    }
    // how much sun the day's open hours had, and how clear the sky is as the sun goes down
    if (this.clock.open && hours > 0) {
      this.sunSum += c.sunny;
      this.sunN++;
    }
    const down = sunsetHour(this.clock.green);
    if (hours > 0 && hour >= down - 0.3 && hour < down + 0.3) {
      this.sunsetSky = c.clear;
      p.sunsetSky = c.clear;
    }
    const night = hour >= 19 || hour < 7;
    for (const r of this.resort.runs) {
      const top = r.line[1];
      const low = r.line[(r.count - 1) * 3 + 1];
      const alt = (top + low) / 2;
      // fresh snow lands on the run; it settles and melts as it does on the mountain
      r.powder = Math.min(r.powder + w.snowfall(alt) * hours, w.freshAt(alt) + 0.01);
      r.slush = Math.max(0, Math.min(1, (w.tempAt(alt) - 2) / 6)) * (r.snow > 0 ? 1 : 0);
      // machine snow: denser than the natural kind, so it lasts longer in a thaw. It lies where the
      // cannons stand, and it is the foot of that stretch that is warmest.
      const warm = r.cannons ? w.tempAt(this.resort.gunLow(r)) : w.tempAt(low);
      if (r.made > 0 && warm > 0) r.made = Math.max(0, r.made - warm * 0.05 * hours - (c.rain > 0 ? w.precip * 0.4 * hours : 0));
      // snow from a depot: packed as hard, and gone as slowly; it is the foot of its stretch that is warmest
      if (r.kept > 0) {
        const foot = w.tempAt(r.line[Math.min(r.count - 1, Math.round(r.keptTo / RUN_STEP)) * 3 + 1]);
        // (a day of autumn or spring stands for two weeks: that much more of it goes in a mild one, so that a heap spread before the frost is soon gone)
        if (foot > 0) r.kept = Math.max(0, r.kept - (foot * 0.05 * hours + (c.rain > 0 ? w.precip * 0.4 * hours : 0)) * standFactor(this.clock.day));
      }
      // (the cannons start with the cold of late October, on runs that are not kept as paths)
      // (and, where the owner has set a depth, only until that much lies where they stand)
      const enough = this.resort.rules.gunsTo > 0 && r.cannons && this.resort.gunDepth(r, (x, z) => this.resort.snow.depthAt(w, x, z)) >= this.resort.rules.gunsTo;
      r.making = night && r.cannons && r.snowOn && r.made < CANNON_TARGET && !enough && warm < -2 && !this.replaying && this.makingSeason && r.rule !== 'path';
      if (r.making) {
        // the colder the night, the more the cannons make
        // (from a reservoir of their own the cannons make more in a night, for less)
        const pond = this.resort.firstOpen('reservoir');
        const cm = Math.min(CANNON_TARGET - r.made, hours * 1.1 * (pond ? RESERVOIR_RATE : 1) * Math.max(0.35, Math.min(1, (-warm - 2) / 6)));
        r.made += cm;
        const snowCost = (this.resort.gunArea(r) / 10_000) * cm * SNOW_COST;
        // (seven tenths of it is power, at this week's price)
        const priced = snowCost * (1 - POWER_SHARE.snow + POWER_SHARE.snow * this.economy.power);
        this.economy.pay('snow', priced * (pond ? RESERVOIR_COST : 1));
        if (pond) this.economy.book(pond.id, priced * (1 - RESERVOIR_COST));
        this.snowMade += cm;
      }
      this.resort.refreshRunSnow(r);
    }
    // what the runs look like now: chopped by the day's skis, thin or bare where the snow is going
    const field = this.resort.snow;
    this.resort.showSnow(this.snowAbout ? (x, z) => field.depthAt(w, x, z) : null);
  }

  /** When the cannons may make snow: the owner's setting. */
  snowmaking: Snowmaking = 'autumn';
  /** May the cannons make snow at this time of year? */
  get makingSeason(): boolean {
    return this.snowmaking === 'cold' || this.clock.winter || (this.snowmaking === 'autumn' && this.snowSeason);
  }

  /** The months in which the weather is told as a winter's (and, unless it is set otherwise, snow is made): from the cold of late October to the end of April. */
  get snowSeason(): boolean {
    return this.clock.winter || (this.clock.part === 'autumn' && this.clock.dayOfYear >= AUTUMN_FIRST + 2);
  }

  /** Does snow lie anywhere the resort reaches, or machine snow on any run? */
  private get snowAbout(): boolean {
    if (this.clock.winter) return true;
    let top = this.resort.world.village.y;
    for (const l of this.resort.lifts) top = Math.max(top, l.top.y);
    for (const r of this.resort.runs) {
      if (r.made > 0.5 || r.kept > 0.5) return true;
      top = Math.max(top, r.line[1]);
    }
    return this.weather.depthAt(top) >= 1;
  }

  /** Say what each run and trail is today, by the snow that lies on it. `all`: every one of them (the morning's look); else only those that are new or have a new rule. */
  private decide(all: boolean, up = false): { run: Run; was: RunUse; now: RunUse }[] {
    const w = this.weather;
    const field = this.resort.snow;
    return this.resort.decideUses((x, z) => field.depthAt(w, x, z), all, up);
  }

  /** The runs, the lifts or their rules changed: draw the network people move through again. */
  private redraw(): void {
    this.decide(false);
    this.networkStale = false;
    this.paceStale = false;
    this.people.rebuild();
  }
  /** a lift's pace has changed since the rides' times were last reckoned */
  private paceStale = false;
  /** the calendar's season as last seen: the winter's twenty days, or the rest of the year */
  private seasonSeen = true;
  /** centimetres of machine snow laid tonight, summed over the runs: for the morning report */
  private snowMade = 0;

  /**
   * Rope off stretches of run without snow, and say so: at the morning's look (`morning`), and at
   * every full hour while the lifts run (`hourly`), when whoever is above with no other way still
   * comes down. At any other time ropes can only come down.
   */
  private checkSnow(tell: boolean, morning = tell, hourly = false): void {
    const w = this.weather;
    const field = this.resort.snow;
    const change = this.people.applySnow((x, z) => field.depthAt(w, x, z), false, morning, hourly);
    // skiing stops when the snow has gone from every way down: nobody would come to ski
    const was = this.skiingStopped;
    this.skiingStopped = this.resort.runs.some((r) => r.use === 'ski' && r.shutLength > 0) && this.people.skiOffer <= 0;
    if (!tell) return;
    if (this.skiingStopped && !was) {
      const guns = this.resort.runs.some((r) => r.cannons);
      this.news(`Too little snow to ski on: every way down is roped off, and no skiers will come until one opens. ${this.snowHope()}${guns ? '' : ' Snow cannons down one run from top to bottom would keep the resort open through a thaw.'}`, 'bad');
      return;
    }
    if (was && !this.skiingStopped) {
      const open = this.resort.runs.filter((r) => r.use === 'ski' && r.shutLength <= 0).map((r) => r.name);
      this.news(`There is snow to ski on again${open.length ? `: ${list(open.slice(0, 4))} ${open.length === 1 ? 'is' : 'are'} open` : ''}`, 'good');
      return;
    }
    if (this.skiingStopped) return;
    if (change.shut.length && hourly) this.news(`The snow has gone from part of ${list(change.shut)}: closed there from now. Whoever is still above comes down; nobody new is sent.`, 'bad');
    else if (change.shut.length) this.news(`Not enough snow: ${list(change.shut)} ${change.shut.length === 1 ? 'is' : 'are'} shut${w.snowLine > 0 && w.snowLine < 9000 ? ` below about ${Math.round(w.snowLine / 50) * 50} m` : ''}`, 'bad');
    if (change.opened.length) this.news(`${list(change.opened)} ${change.opened.length === 1 ? 'has' : 'have'} snow again and reopened`, 'good');
  }

  private aboveSeen: unknown = null;
  /** things said once: the first sunset at a place, the first night in a hut's beds */
  private told = new Set<string>();
  /** timed runs sold on each race course today */
  timedToday = new Map<number, number>();
  /** and yesterday's, for the cards */
  timedYesterday = new Map<number, number>();

  /** A ticket hall stands open within a short walk of this way in (cached until the buildings change). */
  private halls: Map<string, number> | null = null;
  /** The ticket hall that serves a way in: its id, or -1. */
  private ticketHallAt(x: number, z: number): number {
    if (!this.halls) this.halls = new Map();
    const key = `${Math.round(x)}:${Math.round(z)}`;
    let v = this.halls.get(key);
    if (v === undefined) {
      // (the village as a way in is its whole street; a lift that starts by the way in counts as the same place)
      const r = this.resort;
      const reach = Math.hypot(x - r.world.village.x, z - r.world.village.z) < 1 ? r.world.village.r + 260 : 320;
      v = r.buildings.find((b) => b.kind === 'tickets' && b.open && Math.hypot(b.x - x, b.z - z) <= reach)?.id ?? -1;
      this.halls.set(key, v);
    }
    return v;
  }

  /** Igloos stand while the snow does: a thaw takes them, and they are built again when the cold and the snow are back. */
  private tendIgloos(): void {
    const w = this.weather;
    for (const b of this.resort.buildings) {
      if (b.kind !== 'igloo' || b.owner) continue;
      const depth = this.resort.snow.depthAt(w, b.x, b.z);
      if (!b.melted && depth < IGLOO_MELTS) {
        this.resort.setMelted(b.id, true);
        if (!this.replaying) this.news(`${b.name} has melted: only ${Math.round(depth)} cm of snow is left up there. It is built again when ${IGLOO_BUILDS} cm lie and it freezes`, 'warn');
      } else if (b.melted && depth >= IGLOO_BUILDS && w.tempAt(b.y) < -1) {
        this.resort.setMelted(b.id, false);
        if (!this.replaying) {
          this.economy.pay('upkeep', IGLOO_REBUILD);
          this.economy.book(b.id, -IGLOO_REBUILD);
          this.news(`${b.name} is built again from ${Math.round(depth)} cm of snow, for € ${IGLOO_REBUILD.toLocaleString('en')}. Guests can sleep there tonight`, 'good');
        }
      }
    }
  }
  private sunSum = 0;
  private sunN = 0;
  private sunsetSky = 0;

  /** Skiing has stopped for lack of snow: every way down from the lifts is roped off. */
  skiingStopped = false;
  /** each run's thinnest snow yesterday morning, cm, and the runs already warned about */
  private snowWas = new Map<number, number>();
  private snowWarned = new Set<number>();

  /** When the forecast next brings snow, in a sentence. */
  snowHope(): string {
    const days = this.weather.outlook(5, this.midAltitude);
    const k = days.findIndex((o) => o.snow >= 4);
    if (k < 0) return 'No snow is forecast in the next four days.';
    return `Snow is forecast ${k === 0 ? 'today' : k === 1 ? 'tomorrow' : `in ${k} days`}: about ${Math.round(days[k].snow)} cm half-way up.`;
  }

  /**
   * The morning's look ahead: a run whose thinnest snow is shrinking toward the least it may
   * open with is named a day or two before it has to be roped off, with what would hold it.
   */
  private warnThin(): void {
    const w = this.weather;
    const field = this.resort.snow;
    const depthAt = (x: number, z: number) => field.depthAt(w, x, z);
    const soon: { name: string; text: string; days: number }[] = [];
    for (const r of this.resort.runs) {
      if (r.use !== 'ski') continue;
      const t = this.resort.thinnest(r, depthAt);
      const was = this.snowWas.get(r.id);
      this.snowWas.set(r.id, t.cm);
      if (r.shutLength > 0 || t.cm > SNOW_MIN + 14) {
        this.snowWarned.delete(r.id);
        continue;
      }
      if (was === undefined || this.snowWarned.has(r.id) || this.replaying) continue;
      const loss = was - t.cm;
      if (loss < 0.4) continue;
      const days = (t.cm - SNOW_MIN) / loss;
      if (days > 2.6) continue;
      this.snowWarned.add(r.id);
      const where = t.at > r.length * 0.66 ? 'at its foot' : t.at < r.length * 0.25 ? 'at its top' : 'part-way down';
      const when = days < 1.3 ? 'tomorrow' : `in about ${Math.round(days)} days`;
      const i = Math.round(t.at / RUN_STEP);
      const help = !r.cannons
        ? 'Snow cannons there would hold it.'
        : !r.snowOn
          ? 'Its cannons are switched off.'
          : !this.resort.gunned(r, i)
            ? 'Its cannons do not reach that stretch.'
            : 'The nights are too warm for its cannons.';
      soon.push({ name: r.name, days, text: `${Math.round(t.cm)} cm ${where}, ${loss >= 1 ? `${Math.round(loss)} cm less than yesterday` : 'and shrinking'}. Under ${SNOW_MIN} cm that stretch is roped off: at this rate ${when}. ${help}` });
    }
    if (!soon.length) return;
    soon.sort((a, b) => a.days - b.days);
    const hope = this.snowHope();
    // snow due today comes before the ropes would: no alarm
    if (hope.startsWith('Snow is forecast today')) {
      for (const r of this.resort.runs) this.snowWarned.delete(r.id);
      return;
    }
    if (soon.length === 1) this.news(`${soon[0].name} is running out of snow: ${soon[0].text} ${hope}`, 'warn');
    else this.news(`${list(soon.map((s) => s.name))} are running out of snow. ${soon[0].name}: ${soon[0].text} ${hope}`, 'warn');
  }

  /** A point in time as a day and its fraction: what closures and repairs are counted in. */
  private get stamp(): number {
    return this.clock.day + this.clock.hour / 24;
  }

  /** Let the avalanche paths take the last `hours` of weather; deal with any that let go. */
  private slides(hours: number): void {
    const av = this.resort.avalanches;
    if (av.stale) av.refresh(this.resort);
    for (const r of av.step(this.weather, hours, this.clock.day, this.clock.hour)) {
      const out = this.slide(r.path, r.size, false);
      // one that reached nothing is seen and heard, but is no news unless it was a big one above the resort
      if (!out.hit && (r.path.minSize > 4 || r.size < 3)) continue;
      const parts: string[] = [];
      if (out.caught) parts.push(`${out.caught} ${out.caught === 1 ? 'skier was' : 'skiers were'} caught and dug out`);
      if (out.runs.length) parts.push(`${list(out.runs)} ${out.runs.length === 1 ? 'is' : 'are'} buried until the snowcats have cleared ${out.runs.length === 1 ? 'it' : 'them'}`);
      if (out.lifts.length) parts.push(`${list(out.lifts)} lost ${out.towers === 1 ? 'a tower' : `${out.towers} towers`} and ${out.lifts.length === 1 ? 'is' : 'are'} shut for repair`);
      if (out.buildings.length) parts.push(`${list(out.buildings)} ${out.buildings.length === 1 ? 'was' : 'were'} hit and ${out.buildings.length === 1 ? 'is' : 'are'} shut for repair`);
      const cost = out.cost >= 1 ? ` It cost € ${Math.round(out.cost).toLocaleString('en')}.` : '';
      this.news(out.hit ? `A ${SIZE_WORDS[r.size]} avalanche came down ${r.path.name}: ${parts.join('; ')}.${cost}` : `A ${SIZE_WORDS[r.size]} avalanche came down ${r.path.name} and stopped short of ${this.under(r.path)}`, out.hit ? 'bad' : 'warn');
    }
    this.ropes(true);
  }

  /** What lies under a path, in a word or two. */
  under(p: AvPath): string {
    const names = [...p.runs.map((r) => r.run.name), ...p.lifts.map((l) => l.lift.name), ...p.buildings.map((b) => b.building.name)];
    return names.length ? list([...new Set(names)].slice(0, 3)) : 'the resort';
  }

  /**
   * An avalanche comes down a path. Runs it crosses are buried until cleared, skiers on them
   * are caught, towers and houses in the middle of a big one are broken. Returns what it did.
   */
  private slide(p: AvPath, size: number, blasted: boolean): { hit: boolean; caught: number; runs: string[]; lifts: string[]; towers: number; buildings: string[]; cost: number } {
    const resort = this.resort;
    const av = resort.avalanches;
    const eco = this.economy;
    const sw = av.sweep(resort, p, size);
    const hour = this.clock.hour;
    const day = this.clock.day;
    // the team's own slides are small and the snowcats stand by: cleared by ten after the morning round, as long after a later one;
    // one that came by itself in the night is cleared by ten as well; one by day lies until the snowcats have been out
    const shotClear = hour >= 6 && hour < 7 ? day + CLEARED_HOUR / 24 : this.stamp + (CLEARED_HOUR - BLAST_HOUR) / 24;
    const until = blasted ? shotClear : hour < 7 ? day + CLEARED_HOUR / 24 : hour >= 19 ? day + 1 + CLEARED_HOUR / 24 : day + 1 + 7 / 24;
    let cost = 0;
    const runs: string[] = [];
    for (const r of sw.runs) {
      av.bury(r.run, r.from, r.to, p, until);
      cost += (r.to - r.from + 1) * RUN_STEP * CLEAR_COST_PER_M;
      if (!runs.includes(r.run.name)) runs.push(r.run.name);
    }
    // anyone out on the swept snow is caught: by day, on a run that was open
    let caught = 0;
    if (sw.runs.length && !blasted) {
      const hw = av.halfWidth(p, size);
      const last = p.reach[size];
      caught = this.people.avalanche((x, z) => {
        for (let i = 0; i <= last; i++) if ((p.line[i * 3] - x) ** 2 + (p.line[i * 3 + 2] - z) ** 2 <= hw * hw) return true;
        return false;
      }, runs[0]);
    }
    if (caught) {
      cost += caught * CAUGHT_COST;
      this.manage.claim(caught * CLAIMS.avalanche);
      this.people.rating = Math.max(0, this.people.rating - Math.min(4, 1 + caught * 0.5));
    }
    // towers stand up to a small slide, and to the edge of a big one
    const towers = new Map<import('../sim/resort').Lift, number>();
    // (a lift already standing broken has nothing more to lose)
    if (size >= 3) for (const t of sw.towers) if (!av.repairs.some((r) => r.lift === t.lift.id)) towers.set(t.lift, (towers.get(t.lift) ?? 0) + 1);
    let broken = 0;
    for (const [lift, n] of towers) {
      const k = Math.min(2, n);
      broken += k;
      cost += lift.cost * TOWER_REPAIR * k;
      av.repairs.push({ lift: lift.id, until: day + 1 + k + 7 / 24 });
      resort.setLiftMode(lift.id, 'closed');
    }
    const buildings: string[] = [];
    if (size >= 2) {
      for (const b of sw.buildings) {
        if (av.repairs.some((r) => r.building === b.id)) continue;
        // (a villager's house is the villager's to mend)
        if (!b.owner) cost += BUILDING_TYPES[b.kind].cost * BUILDING_REPAIR;
        av.repairs.push({ building: b.id, until: day + 3 + 7 / 24 });
        if (b.open) resort.setBuilding(b.id, { open: false });
        buildings.push(b.name);
      }
    }
    if (cost > 0) eco.pay('avalanche', cost);
    // the buried stretches are shut from this moment: nobody else skis into them
    if (sw.runs.length) this.checkSnow(false);
    // a big one goes through standing forest and leaves its track in it
    if (size >= 3) {
      const start = Math.min(p.reach[size], Math.ceil(Math.sqrt(p.area * 10_000) / 2 / 16));
      resort.flatten(p.line, start, p.reach[size], av.halfWidth(p, size) * 0.7);
    }
    const hit = sw.runs.length > 0 || towers.size > 0 || buildings.length > 0;
    this.onSlide({ path: p, size, blasted, hit, lies: sw.runs.length ? until : day + hour / 24 + 2 });
    return { hit, caught, runs, lifts: [...towers.keys()].map((l) => l.name), towers: broken, buildings, cost };
  }

  /**
   * The blasting team shoots the loaded paths over the resort, the worst first: before the lifts open
   * and on its rounds through the day and night, from the level set on the post's card (the later
   * rounds from "considerable" at the least).
   */
  private blast(dawn: boolean): void {
    const resort = this.resort;
    const av = resort.avalanches;
    const w = this.weather;
    const posts = resort.buildings.filter((b) => b.kind === 'blast' && b.open);
    if (!posts.length) return;
    if (av.stale) av.refresh(resort);
    const left = new Map(posts.map((b) => [b, BLAST_SHOTS]));
    let shots = 0;
    let came = 0;
    let cost = 0;
    const buried: string[] = [];
    const broken: string[] = [];
    const from = dawn ? av.threshold : Math.max(av.threshold, BLAST_AGAIN);
    for (const p of av.threatening(w)) {
      if (av.level(w, p) < from) continue;
      const post = posts.filter((b) => (left.get(b) ?? 0) > 0 && Math.hypot(b.x - p.x, b.z - p.z) <= BLAST_REACH).sort((a, b) => Math.hypot(a.x - p.x, a.z - p.z) - Math.hypot(b.x - p.x, b.z - p.z))[0];
      if (!post) continue;
      left.set(post, (left.get(post) ?? 0) - 1);
      const size = av.size(w, p, true);
      av.released(p, size > 0);
      av.shots++;
      shots++;
      cost += SHOT_COST;
      if (size < 1) continue;
      came++;
      const out = this.slide(p, size, true);
      cost += out.cost;
      for (const r of out.runs) if (!buried.includes(r)) buried.push(r);
      for (const l of [...out.lifts, ...out.buildings]) if (!broken.includes(l)) broken.push(l);
    }
    if (!shots) return;
    if (dawn) this.blastedDay = this.clock.day;
    this.economy.pay('avalanche', shots * SHOT_COST);
    // a later round that brought nothing down is the team's routine: told once a day, so that it is known to be out
    if (!dawn && !came) {
      if (this.heldDay === this.clock.day) {
        this.ropes(true);
        return;
      }
      this.heldDay = this.clock.day;
    }
    const clock = (h: number) => `${Math.floor(h + 1e-6) % 24}:${String(Math.floor(((h + 1e-6) % 1) * 60)).padStart(2, '0')}`;
    let text = `The blasting team ${dawn ? 'shot' : 'went out again and shot'} ${shots === 1 ? 'one slope' : `${shots} slopes`} ${dawn ? 'at dawn' : `at ${clock(this.clock.hour)}`}: ${came === 0 ? 'nothing came down, they hold' : came === 1 ? 'one slide came down' : `${came} slides came down`}`;
    if (buried.length) text += `. ${list(buried)} ${buried.length === 1 ? 'is' : 'are'} buried and ${dawn ? `${buried.length === 1 ? 'opens' : 'open'} at ten` : `cleared by ${clock(this.clock.hour + CLEARED_HOUR - BLAST_HOUR)}`}`;
    if (!dawn && !came) text += '. It goes out every two hours while the snow keeps loading them';
    if (broken.length) text += `. ${list(broken)} ${broken.length === 1 ? 'was' : 'were'} hit and ${broken.length === 1 ? 'is' : 'are'} shut for repair`;
    this.news(`${text}. Cost € ${Math.round(cost).toLocaleString('en')}`, broken.length ? 'bad' : buried.length ? 'warn' : '');
    this.ropes(true);
  }

  /** Put up and take down the ropes across runs that an avalanche has buried or may bury, and say so. */
  private ropes(tell: boolean): void {
    const resort = this.resort;
    const av = resort.avalanches;
    if (av.rope(resort, this.weather, this.stamp)) this.checkSnow(false);
    // in the night nobody is told: the morning says what stands shut, once the team has been out
    if (!tell || this.clock.hour < 6.9 || this.clock.hour >= 21.5) return;
    const now = new Map<number, string>();
    for (const c of av.closures) {
      // buried counts before roped: the rope goes when the slope settles, the snow stays until it is cleared
      if (c.until > 0) now.set(c.run, '');
      else if (!now.has(c.run)) now.set(c.run, av.paths.find((p) => p.id === c.path)?.name ?? '?');
    }
    const shut: string[] = [];
    const settled: string[] = [];
    const cleared: string[] = [];
    let path = '';
    for (const r of resort.runs) {
      const is = now.get(r.id);
      const was = this.roped.get(r.id);
      if (is && was === undefined) {
        shut.push(r.name);
        path = is;
      } else if (is === undefined && was !== undefined) (was === '' ? cleared : settled).push(r.name);
    }
    this.roped = now;
    const shot = this.blastedDay === this.clock.day && this.clock.hour < 8;
    if (shut.length) this.news(`Avalanche danger: ${list(shut)} ${shut.length === 1 ? 'is' : 'are'} shut under ${path}, which may let go at any time${resort.buildings.some((b) => b.kind === 'blast' && b.open) ? '' : '. A blasting team would bring such slopes down before the lifts open'}`, 'bad');
    if (settled.length) this.news(`${list(settled)} ${settled.length === 1 ? 'is' : 'are'} open again: ${shot ? 'the team has shot the slope above' : 'the slope above has settled'}`, 'good');
    if (cleared.length) this.news(`${list(cleared)} ${cleared.length === 1 ? 'is' : 'are'} cleared of avalanche snow and open again`, 'good');
  }

  /** What an avalanche broke stays shut until it is mended, whatever its switch says. */
  private keepShut(): void {
    for (const r of this.resort.avalanches.repairs) {
      if (r.lift !== undefined) {
        if (this.resort.lifts.find((l) => l.id === r.lift)?.mode !== 'closed') this.resort.setLiftMode(r.lift, 'closed');
      } else if (this.resort.buildings.find((b) => b.id === r.building)?.open) this.resort.setBuilding(r.building!, { open: false });
    }
  }

  /** Seven o'clock: what the repair crews have finished opens again. */
  private repaired(): void {
    const av = this.resort.avalanches;
    const now = this.stamp;
    const due = av.repairs.filter((r) => r.until <= now);
    if (!due.length) return;
    av.repairs = av.repairs.filter((r) => r.until > now);
    const names: string[] = [];
    for (const r of due) {
      if (r.lift !== undefined) {
        const l = this.resort.lifts.find((x) => x.id === r.lift);
        // (not if another slide has broken it again in the meantime)
        if (l && !av.repairs.some((x) => x.lift === l.id)) {
          this.resort.setLiftMode(l.id, 'auto');
          names.push(l.name);
        }
      } else {
        const b = this.resort.buildings.find((x) => x.id === r.building);
        if (b && !av.repairs.some((x) => x.building === b.id)) {
          this.resort.setBuilding(b.id, { open: true });
          names.push(b.name);
        }
      }
    }
    if (names.length) this.news(`${list(names)} ${names.length === 1 ? 'is' : 'are'} repaired and open again`, 'good');
  }

  /** Seven o'clock: look at the snow, and tell the day's weather. */
  private morning(): void {
    if (this.snowDay === this.clock.day) return;
    this.snowDay = this.clock.day;
    const w = this.weather;
    const mid = this.midAltitude;
    // how the lifts stood last night, to say this morning what the rules changed
    const stood = new Map<number, boolean>();
    for (const l of this.resort.lifts) stood.set(l.id, l.mode === 'auto' && l.status === 'closed');
    // what was switched for a day only goes back; and the kind of day it is, for the lifts that run on busy days only
    this.resort.endToday();
    this.resort.setBusyDay(this.manage.today.kind !== 'weekday');
    // what each run is today, by the snow that lies on it this morning
    const uses = this.decide(true);
    this.tellUses(uses);
    if (this.networkStale) this.redraw();
    this.morningAt = { uses, stood };
    if (!this.resort.skiing && !this.snowSeason) {
      this.sayMorning();
      this.weatherPull = w.appeal(mid);
      const t = w.outlook(1, mid)[0];
      const sky: Record<string, string> = { sun: 'clear skies', part: 'sun and cloud', cloud: 'overcast', snow: 'rain', rain: 'rain', storm: 'thunderstorms', wind: 'strong wind', fog: 'morning mist' };
      this.news(`Today: ${sky[t.icon]}, ${deg(t.high)} in the village`, t.icon === 'storm' || t.icon === 'rain' || t.icon === 'snow' ? 'warn' : t.icon === 'sun' ? 'good' : '');
      return;
    }
    this.checkSnow(true);
    this.sayMorning();
    this.warnThin();
    this.weatherPull = w.appeal(mid);
    // what kind of winter the forecasters expect, said on its first morning
    if (this.clock.winter && this.clock.dayOfSeason === 1 && w.winterKind() !== 'ordinary') this.news(`The forecasters expect ${WINTER_WORDS[w.winterKind()]}`, '');
    // a named spell of weather two days off or nearer is announced once
    w.outlook(3, mid).forEach((o, k) => {
      if (!o.spell || !o.spellStarts || !o.winter || this.told.has(`spell${o.day}`)) return;
      this.told.add(`spell${o.day}`);
      this.news(`${SPELL_WORDS[o.spell]}${k === 0 ? ': it begins today' : k === 1 ? ': from tomorrow' : ': in two days'}`, o.spell === 'foehn' || o.spell === 'warm' ? 'warn' : '');
    });
    const today = w.outlook(1, mid)[0];
    const fresh = w.freshAt(mid);
    const words: Record<string, string> = { sun: 'clear skies', part: 'sun and cloud', cloud: 'overcast', snow: 'snow', rain: 'rain', storm: 'a storm', wind: 'strong wind', fog: 'fog in the valley, sun above' };
    let text = `Today: ${words[today.icon]}, ${deg(today.high)} in the village, gusts to ${Math.round(today.wind / 5) * 5} km/h`;
    if (fresh >= 3) text += `. ${Math.round(fresh)} cm of fresh snow at mid-mountain`;
    if (this.snowMade >= 1) text += `. The cannons ran overnight`;
    this.snowMade = 0;
    this.news(text, today.icon === 'storm' || today.icon === 'rain' ? 'warn' : fresh >= 10 || today.icon === 'sun' ? 'good' : '');
    // the avalanche bulletin, when it matters to this resort
    const av = this.resort.avalanches;
    if (av.stale) av.refresh(this.resort);
    const b = av.bulletin(w);
    if (b.level >= 3) {
      const worst = b.paths[0];
      this.news(`Avalanche danger ${DANGER_WORDS[b.level]} on ${worst.name}, above ${this.under(worst)}${b.paths.filter((p) => av.level(w, p) >= 3).length > 1 ? `, and on ${b.paths.filter((p) => av.level(w, p) >= 3).length - 1} more of the paths over the resort` : ''}`, b.level >= 4 ? 'bad' : 'warn');
    }
  }

  /** The morning's news of what changed with the snow: runs that are skied from today, runs that are paths again, paths under the snow. */
  /**
   * What the rules changed at seven this morning, a line each, with the switch that undoes it
   * for today: a run the snow opened can be kept shut, one it shut can be skied at the owner's
   * risk, a lift that stands by can be run, one that started can be kept still.
   */
  morningLine: MorningChange[] = [];
  private morningAt: { uses: { run: Run; was: RunUse; now: RunUse }[]; stood: Map<number, boolean> } | null = null;
  private sayMorning(): void {
    const at = this.morningAt;
    this.morningAt = null;
    if (!at || this.replaying) return;
    const out: MorningChange[] = [];
    for (const c of at.uses) {
      const r = c.run;
      if (r.closed || r.rule !== 'auto') continue;
      if (c.now === 'ski') out.push({ kind: 'run', id: r.id, name: r.name, text: 'opened as a ski run', to: 'shut', label: 'Keep it shut today' });
      else if (c.was === 'ski') out.push({ kind: 'run', id: r.id, name: r.name, text: c.now === 'path' ? 'too little snow to ski: a path today' : 'too little snow to ski', to: 'ski', label: 'Ski it today anyway' });
      else if (c.now === 'path') out.push({ kind: 'run', id: r.id, name: r.name, text: 'clear of snow: open to walkers', to: 'shut', label: 'Keep it shut today' });
      else if (c.was === 'path' && !(r.summerUse === 'rest')) out.push({ kind: 'run', id: r.id, name: r.name, text: 'under snow: shut to walkers', to: 'path', label: 'Roll a track today' });
    }
    for (const l of this.resort.lifts) {
      if (l.mode !== 'auto' || !at.stood.has(l.id)) continue;
      const stands = l.status === 'closed';
      if (stands === at.stood.get(l.id)) continue;
      if (stands) out.push({ kind: 'lift', id: l.id, name: l.name, text: l.resting ? 'rests: it runs at weekends and in holiday weeks' : 'stands by: nothing open leads to it or from it', to: 'open', label: 'Run it today' });
      else out.push({ kind: 'lift', id: l.id, name: l.name, text: 'runs again', to: 'closed', label: 'Keep it still today' });
    }
    this.morningLine = out;
  }
  /** Undo one of this morning's changes for today: the switch goes back by itself tomorrow morning. */
  undoMorning(k: number): void {
    const c = this.morningLine[k];
    if (!c || c.undone) return;
    this.resort.setToday(c.kind, c.id, c.to);
    c.undone = true;
  }

  private tellUses(changes: { run: Run; was: RunUse; now: RunUse }[]): void {
    if (this.replaying || !changes.length) return;
    const names = (l: Run[]) => (l.length <= 3 ? list(l.map((r) => r.name)) : `${l.length} runs`);
    const are = (l: Run[], one: string, many: string) => (l.length === 1 ? one : many);
    const toSki = changes.filter((c) => c.now === 'ski').map((c) => c.run);
    const offSki = changes.filter((c) => c.was === 'ski').map((c) => c.run);
    const toPath = changes.filter((c) => c.now === 'path' && c.was === 'none').map((c) => c.run);
    const under = changes.filter((c) => c.now === 'none' && c.was === 'path').map((c) => c.run);
    if (toSki.length) this.news(`${names(toSki)} ${are(toSki, 'has', 'have')} the snow to be skied: open as ${are(toSki, 'a ski run', 'ski runs')} from this morning`, 'good');
    if (offSki.length) {
      const paths = offSki.filter((r) => r.use === 'path');
      this.news(`Too little snow left on ${names(offSki)} to ski${paths.length === offSki.length ? `: ${are(offSki, 'it is a path', 'they are paths')} again` : paths.length ? ': paths again where the ground is clear' : `: ${are(offSki, 'it lies', 'they lie')} in patches, neither run nor path`}`, 'warn');
    }
    if (toPath.length) this.news(`The snow has gone from ${names(toPath).replace(' runs', ' paths')}: open to walkers`, 'good');
    if (under.length) this.news(`${names(under).replace(' runs', ' paths')} ${are(under, 'lies', 'lie')} under the snow: shut to walkers unless kept open as ${are(under, 'a winter path', 'winter paths')}`, '');
  }

  /** A quarter to six: if there are floodlit runs and a lift to them, the evening session begins. */
  private lightsOn(quiet = false): void {
    const p = this.people;
    if (!this.resort.skiing || this.resort.litLength < 100 || (this.replaying && !quiet)) return;
    // (where the owner lights the runs at weekends and in holiday weeks only, a weekday evening stays dark)
    if (this.resort.rules.lightDays === 'busy' && !this.resort.busyDay) return;
    // hotel and guesthouse guests like to go out again after supper
    p.eveningLodgers = this.economy.lodged * 0.3;
    p.setEvening(true);
    const lifts = [...p.lifts.values()].filter((lr) => lr.evening && lr.lift.status === 'running');
    if (!lifts.length || p.eveningExpected + p.eveningLodgers < 5) {
      // lights but nothing to ride up, or nobody would come: not tonight
      p.setEvening(false);
      if (this.nightTold !== -1 && !quiet) this.news(lifts.length ? 'No night skiing tonight: hardly anyone would come' : 'No night skiing tonight: no running lift leads to a floodlit run', 'warn');
      this.nightTold = -1;
      return;
    }
    this.clock.late = true;
    if (this.nightTold !== 1 && !quiet) this.news(`Night skiing: ${(this.resort.litLength / 1000).toFixed(1)} km of floodlit run open until nine`, 'good');
    this.nightTold = 1;
  }
  /** what was last said about night skiing: 1 it is on, -1 it could not be, 0 nothing yet */
  private nightTold = 0;

  /** After nine: the lights go out and the night's hurry begins. */
  private lightsOff(): void {
    const p = this.people;
    const came = p.eveningVisitors;
    p.setEvening(false);
    this.clock.late = false;
    this.lastEvening = came;
    if (!this.replaying && came > this.goals.bestEvening) this.goals.bestEvening = came;
  }
  /** how many came to ski under the lights on the last evening there was */
  lastEvening = 0;

  /** After the lifts close: a word about tomorrow if it matters. */
  private evening(): void {
    if (this.outlookDay === this.clock.day || !(this.resort.skiing || this.snowSeason)) return;
    this.outlookDay = this.clock.day;
    const w = this.weather;
    const mid = this.midAltitude;
    const t = w.outlook(2, mid)[1];
    if (!t) return;
    // which lifts tomorrow's wind would stop
    const stopped = this.resort.lifts.filter((l) => l.mode === 'auto' && t.wind * l.exposure > this.resort.windLimit(l)).map((l) => l.name);
    if (stopped.length) this.news(`Tomorrow: gusts to ${Math.round(t.wind / 5) * 5} km/h. ${list(stopped)} will probably have to stop`, 'warn');
    else if (t.snow >= 12) this.news(`Tomorrow: about ${Math.round(t.snow / 5) * 5} cm of new snow`, 'good');
    else if (t.rainTo > this.resort.world.village.y + 150) this.news(`Tomorrow: rain up to ${Math.round(t.rainTo / 100) * 100} m`, 'warn');
    else if (t.high > 6) this.news(`Tomorrow: a thaw, ${deg(t.high)} in the village. The low runs will suffer`, 'warn');
    else if (t.low < -14) this.news(`Tomorrow: bitter cold, ${deg(t.low)} at dawn. Open chairs will be hard going`, 'warn');
  }

  /**
   * A lift kept running by hand in wind past its limit is a gamble: sooner or later a chair
   * swings into a tower, the line stops with people on it, and the inspector shuts it for the day.
   */
  private overTheLimit(l: import('../sim/resort').Lift, hours: number): void {
    if (l.mode !== 'open' || l.status !== 'running' || this.replaying) return;
    const limit = this.resort.windLimit(l);
    if (l.windNow <= limit) return;
    if (Math.random() > hours * 0.3 * (0.6 + (l.windNow - limit) / 10)) return;
    const lr = this.people.lifts.get(l.id);
    let riders = 0;
    if (lr) {
      for (const list of lr.aboard) {
        for (const g of list) {
          g.mood = Math.max(0, g.mood - 30);
          riders++;
        }
      }
    }
    const fine = 12_000 + riders * 40 + LIFT_TYPES[l.type].staffPerDay * 4;
    this.economy.pay('incident', fine);
    this.manage.claim(CLAIMS.lift);
    this.people.rating = Math.max(0, this.people.rating - 2.5);
    this.inspection.add(l.id);
    this.resort.setLiftMode(l.id, 'closed');
    this.news(`${l.name}: a gust swung a ${LIFT_TYPES[l.type].family === 'cabin' ? 'cabin' : l.type === 'drag' ? 'T-bar' : 'chair'} into a tower with ${riders} people on the line. Shut for inspection until tomorrow; it cost € ${fine.toLocaleString('en')}.`, 'bad');
  }

  /**
   * After loading in the middle of a day: play the morning through quickly so the mountain is
   * as busy as it would be by now.
   */
  warmUp(): void {
    const until = this.clock.hour;
    if (until >= EVENING_OPEN - 0.15 && until < EVENING_OVER - 0.06) this.resumeEvening(until);
    if (until < OPEN_HOUR || until > 17.5) return;
    const speed = this.clock.speed;
    const day = this.clock.day;
    this.clock.hour = OPEN_HOUR - 0.25;
    this.clock.speed = 1;
    const quiet = this.news;
    this.news = () => {};
    this.replaying = true;
    const visitors = this.people.today.visitors;
    const skiers = this.people.today.skiers;
    while (this.clock.hour < until && this.clock.day === day) this.people.step(this.clock.step(1).dt);
    this.replaying = false;
    // the books already hold this morning: only the people were missing
    if (visitors) {
      this.people.today.visitors = visitors;
      this.people.today.skiers = skiers;
    }
    this.news = quiet;
    this.clock.speed = speed;
  }

  /** A trade opened or shut in the village: what the trades do reaches the books and the visitors. */
  private applyTrades(): void {
    const fx = this.village.effects();
    this.economy.trade = fx;
    this.people.trade = fx;
    this.networkStale = true;
    this.onTrades?.();
  }

  /** called when a trade in the village opens or shuts, for whoever draws its sign */
  onTrades: (() => void) | null = null;

  /** What the resort has become, as the villagers see it when they think about what would pay. */
  character(): Character {
    const r = this.resort;
    const eco = this.economy;
    let all = 0;
    let gentle = 0;
    let steep = 0;
    for (const run of r.runs) {
      all += run.length;
      if (run.cls <= 1) gentle += run.length;
      if (run.cls >= 3) steep += run.length;
    }
    let paths = 0;
    for (const run of r.summerPaths()) paths += run.length / 1000;
    const open = r.buildings.filter((b) => b.open && !(b.site ?? 0));
    const days = this.people.history.slice(-5);
    const line = r.busLine();
    let top = r.world.village.y;
    for (const l of r.lifts) top = Math.max(top, l.top.y);
    return {
      trade: this.village.trade,
      summer: this.village.summerTrade,
      gentle: all > 0 ? gentle / all : 0,
      steep: all > 0 ? steep / all : 0,
      beds: eco.lodged,
      selfCatering: open.filter((b) => b.kind === 'chalets').reduce((a, b) => a + BUILDING_TYPES[b.kind].places, 0),
      school: eco.school,
      bars: open.filter((b) => b.kind === 'apres').length,
      nightRuns: r.runs.filter((run) => run.lights).length,
      paths,
      summerThings: open.filter((b) => BUILDING_TYPES[b.kind].season === 'summer' || b.kind === 'coaster' || b.kind === 'zip').length,
      hurt: days.length ? days.reduce((a, d) => a + d.rescued, 0) / days.length : 0,
      buses: (line ? line.buses : 0) + (r.transport.valleyBus ? 1 : 0),
      rise: top - r.world.village.y,
      lake: r.world.lake.rx > 0,
      baths: open.some((b) => b.kind === 'spa' && !b.owner),
      huts: open.filter((b) => !b.owner && BUILDING_TYPES[b.kind].role === 'food').length,
    };
  }

  serialize(): SessionSave {
    // (the money side hears of arrivals a step late: a save taken in between would lose the last to come)
    this.economy.today.visitors = this.people.today.visitors;
    return { clock: this.clock.serialize(), rating: this.people.rating, days: this.people.history.slice(-192), economy: this.economy.serialize(), manage: this.manage.serialize(), council: this.council.serialize(), weather: this.weather.serialize(), village: this.village.serialize(), surfaces: this.resort.runs.map((r) => Math.round(r.surface * 100) / 100), goals: this.goals.serialize(), avalanche: { ...this.resort.avalanches.serialize(), hours: this.slideHours }, ...(this.snowmaking !== 'autumn' ? { guns: this.snowmaking } : {}), ...(this.people.today.skiers ? { skiers: this.people.today.skiers } : {}) };
  }

  restore(s: SessionSave | undefined): void {
    if (!s) return;
    // a game saved when the year had thirty-two days: the days written into it are moved on with the calendar,
    // so that what was three days off is still three days off
    if (s.clock && s.clock.cal !== 2) {
      const was = Math.max(1, Math.floor(s.clock.day));
      const delta = carryDay(was) - was;
      if (delta > 0) s = carrySave(s, was, delta);
    }
    this.clock.restore(s.clock);
    if (typeof s.rating === 'number') this.people.rating = s.rating;
    if (Array.isArray(s.days)) this.people.history = s.days.slice();
    this.people.today.day = this.clock.day;
    this.economy.restore(s.economy);
    this.people.today.visitors = this.economy.today.visitors || 0;
    // (a save from before this was kept: by the calendar, as the day was then reckoned)
    this.people.today.skiers = Math.min(this.people.today.visitors, s.skiers ?? (this.clock.winter ? this.people.today.visitors : 0));
    s.surfaces?.forEach((v, i) => {
      if (this.resort.runs[i]) this.resort.runs[i].surface = v;
    });
    this.wasWinter = this.clock.winter;
    this.seasonSeen = this.clock.winter;
    this.groomedDay = this.clock.hour >= 19 ? this.clock.day : 0;
    this.weather.restore(s.weather);
    this.resort.avalanches.restore(s.avalanche);
    this.slideHours = s.avalanche?.hours ?? 0;
    this.roped.clear();
    for (const c of this.resort.avalanches.closures) {
      if (c.until > 0) this.roped.set(c.run, '');
      else if (!this.roped.has(c.run)) this.roped.set(c.run, this.resort.avalanches.paths.find((p) => p.id === c.path)?.name ?? '?');
    }
    this.village.restore(s.village);
    this.manage.restore(s.manage);
    this.council.restore(s.council);
    this.snowmaking = s.guns && SNOWMAKING.includes(s.guns) ? s.guns : 'autumn';
    // (a resort loaded after seven in the morning has had its depots looked at that day)
    this.depotDay = this.clock.hour >= 7 ? this.clock.day : this.clock.day - 1;
    if (s.goals) this.goals.restore(s.goals);
    else this.goals.adopt();
    this.snowDay = this.clock.hour >= 7 ? this.clock.day : 0;
    this.outlookDay = this.clock.hour >= 17.2 ? this.clock.day : 0;
    this.settle();
  }

  /** Loaded in the middle of an evening under the floodlights: the lights go back on and the evening's skiers come back. */
  private resumeEvening(until: number): void {
    this.lightsOn(true);
    const p = this.people;
    if (!p.evening) return;
    // the snowcats have not been out yet tonight
    this.groomedDay = 0;
    const speed = this.clock.speed;
    const day = this.clock.day;
    const quiet = this.news;
    this.news = () => {};
    this.replaying = true;
    this.clock.hour = Math.min(until, EVENING_OPEN);
    this.clock.speed = 1;
    while (this.clock.hour < until && this.clock.day === day) p.step(this.clock.step(1).dt);
    this.clock.hour = until;
    this.replaying = false;
    this.news = quiet;
    this.clock.speed = speed;
  }

  /** A new resort comes with the snowcats its first runs need: longer starter runs, a bigger fleet. */
  fitFleet(): void {
    this.economy.groomers = Math.max(2, Math.ceil(this.grooming.plan().wanted / GROOMER_AREA - 0.04));
  }

  /** After loading or jumping in time: read the sky and the snow as they now stand, without news. */
  settle(): void {
    if (this.seasonSeen !== this.clock.winter) this.turnSeason(false);
    // each run as the snow has it today, before anyone looks
    this.decide(true);
    this.networkStale = false;
    this.resort.setBusyDay(this.manage.today.kind !== 'weekday');
    this.people.rebuild();
    this.economy.skiing = this.resort.skiing;
    this.weather.sample();
    if (!this.weather.frozen) this.resort.setWind(this.weather.wind);
    this.weatherPull = this.weather.appeal(this.midAltitude);
    this.checkSnow(false);
    this.applyWeather(0);
  }

  /** Start in summer (for looking at it before the calendar gets there). */
  jumpToSummer(): void {
    this.clock.day = SUMMER_FIRST + 1;
    this.wasWinter = false;
    this.weather.step(0);
    this.settle();
    if (this.networkStale) this.redraw();
  }
}

/** the fields of a saved game that hold a day of the calendar */
const DAY_KEYS = new Set(['day', 'until', 'lapses', 'since', 'paidDay', 'leanDay', 'busUntil', 'pledgeBan', 'due', 'on', 'asked', 'opened', 'built']);
/** A saved game with every day of the calendar written into it moved on by `delta` (the clock's own day apart: it is carried over by the clock). */
function carrySave(s: SessionSave, now: number, delta: number): SessionSave {
  const copy = JSON.parse(JSON.stringify(s)) as SessionSave;
  const walk = (o: unknown): void => {
    if (!o || typeof o !== 'object') return;
    if (Array.isArray(o)) {
      for (const v of o) walk(v);
      return;
    }
    const rec = o as Record<string, unknown>;
    for (const k of Object.keys(rec)) {
      const v = rec[k];
      if (typeof v === 'number') {
        // (a day that has been or is to come: a whole number no further off than a few years)
        if (DAY_KEYS.has(k) && Number.isInteger(v) && v >= 1 && v <= now + 160) rec[k] = v + delta;
      } else walk(v);
    }
  };
  const clock = copy.clock;
  walk(copy);
  copy.clock = clock;
  if (copy.clock) copy.clock.day = now;
  return copy;
}

const deg = (t: number) => `${t < -0.5 ? '−' : ''}${Math.abs(Math.round(t))}°`;
const list = (names: string[]) => (names.length <= 2 ? names.join(' and ') : `${names.slice(0, -1).join(', ')} and ${names[names.length - 1]}`);

/** How a crowd felt, from its mean mood. */
export function moodWord(mood: number): string {
  return mood >= 85 ? 'delighted' : mood >= 72 ? 'happy' : mood >= 60 ? 'content' : mood >= 48 ? 'lukewarm' : mood >= 35 ? 'disappointed' : 'angry';
}
