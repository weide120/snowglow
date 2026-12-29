/**
 * Game time. People and lifts move in "skiing seconds"; the calendar runs faster, so that a
 * day on the mountain fits in a sitting: one hour on the clock is eight minutes of skiing.
 * Nights pass quickly.
 */

/** Skiing seconds in one hour of the clock. */
export const SECONDS_PER_HOUR = 480;
/** Lifts load from this hour to this hour. */
export const OPEN_HOUR = 8.5;
export const CLOSE_HOUR = 16.5;
/** The night runs this many times faster than the day, between these hours. */
export const NIGHT_RATE = 14;
/** The hour the sun goes down behind the mountains: half past four in deep winter, half past seven at midsummer (`green`: 0 in deep winter, 1 in high summer). */
export const sunsetHour = (green: number): number => 16.5 + 3 * green;
export const NIGHT_FROM = 18.5;
export const NIGHT_TO = 6.75;
/** Night skiing: the lifts by the floodlit runs load again between these hours, and the night's hurry waits until after. */
export const EVENING_OPEN = 17.75;
export const EVENING_CLOSE = 21;
export const EVENING_OVER = 21.6;

/**
 * Speed settings, as multiples of skiing time: paused, as it happens, normal, fast, very fast,
 * and one for letting days go by (a day in under half a minute, a winter in about nine).
 */
export const SPEEDS = [0, 1, 5, 20, 60, 240];
export const SPEED_NAMES = ['Paused', 'Real time', 'Normal', 'Fast', 'Very fast', 'Days fly by'];

/**
 * The year runs through without a gap, in forty days. Twenty stand for the winter (5 December to
 * 25 April, a week of the year each), three for the spring (to 10 June, two weeks each), twelve
 * for the summer (to 20 September) and five for the autumn (two weeks each, back to December).
 * Nobody declares a season: these are only the parts of the calendar, for the weather and for
 * who thinks of coming.
 */
export const WINTER_DAYS = 20;
export const SPRING_DAYS = 3;
export const SUMMER_DAYS = 12;
export const AUTUMN_DAYS = 5;
export const YEAR_DAYS = WINTER_DAYS + SPRING_DAYS + SUMMER_DAYS + AUTUMN_DAYS;
/** the day of the year (from 0) on which spring, summer and autumn begin */
export const SPRING_FIRST = WINTER_DAYS;
export const SUMMER_FIRST = SPRING_FIRST + SPRING_DAYS;
export const AUTUMN_FIRST = SUMMER_FIRST + SUMMER_DAYS;

export type YearPart = 'winter' | 'spring' | 'summer' | 'autumn';
/** Which part of the calendar a day of the game lies in. */
export function yearPart(day: number): YearPart {
  const doy = (Math.max(1, Math.floor(day)) - 1) % YEAR_DAYS;
  return doy < SPRING_FIRST ? 'winter' : doy < SUMMER_FIRST ? 'spring' : doy < AUTUMN_FIRST ? 'summer' : 'autumn';
}

/** The day of the real year (0..365) a day of the game's calendar stands for. */
export function realDay(day: number): number {
  const doy = (Math.max(1, day) - 1) % YEAR_DAYS;
  if (doy < SPRING_FIRST) return (339 + ((doy + 0.5) / WINTER_DAYS) * 141) % 365;
  if (doy < SUMMER_FIRST) return 115 + ((doy - SPRING_FIRST + 0.5) / SPRING_DAYS) * 46;
  if (doy < AUTUMN_FIRST) return 161 + ((doy - SUMMER_FIRST + 0.5) / SUMMER_DAYS) * 102;
  return 263 + ((doy - AUTUMN_FIRST + 0.5) / AUTUMN_DAYS) * 76;
}
const MONTH_LENGTHS = [31, 28, 31, 30, 31, 30, 31, 31, 30, 31, 30, 31];
const MONTH_SHORT = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
const MONTH_NAMES = ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December'];
/** The month a day of the game lies in (0 January) and the day of that month (from 1). */
function monthOf(day: number): { month: number; date: number } {
  let d = Math.floor(realDay(day));
  for (let m = 0; m < 12; m++) {
    if (d < MONTH_LENGTHS[m]) return { month: m, date: d + 1 };
    d -= MONTH_LENGTHS[m];
  }
  return { month: 11, date: 31 };
}
/** That day as a date: "14 Jun". */
export function realDate(day: number): string {
  const { month, date } = monthOf(day);
  return `${date} ${MONTH_SHORT[month]}`;
}
/**
 * That day in words: "early December", "mid-May", "late September". A day of the game stands for
 * a week or two of the year, so it is given the part of the month, not a date.
 */
export function dateWords(day: number, short = false): string {
  const { month, date } = monthOf(day);
  const name = short ? MONTH_SHORT[month] : MONTH_NAMES[month];
  return date <= 10 ? `early ${name}` : date <= 20 ? `mid-${name}` : `late ${name}`;
}
/**
 * How green the valley is, 0 (winter: the grass dead where the snow has gone) to 1 (summer): it comes
 * up through the three days of spring and goes through the five of autumn.
 */
export function greenness(day: number): number {
  const doy = (Math.max(1, Math.floor(day)) - 1) % YEAR_DAYS;
  if (doy < SPRING_FIRST) return 0;
  if (doy < SUMMER_FIRST) return (doy - SPRING_FIRST + 1) / (SPRING_DAYS + 1);
  if (doy < AUTUMN_FIRST) return 1;
  return 1 - (doy - AUTUMN_FIRST + 1) / (AUTUMN_DAYS + 1);
}

/**
 * A day of the calendar as it was when a year had thirty-two days (twenty of winter, twelve of
 * summer, nothing between), as a day of this one: for games saved then.
 */
export function carryDay(old: number): number {
  const d = Math.max(1, Math.floor(old));
  const year = Math.floor((d - 1) / 32);
  const doy = (d - 1) % 32;
  return year * YEAR_DAYS + (doy < 20 ? doy : doy - 20 + SUMMER_FIRST) + 1;
}

export interface ClockSave {
  day: number;
  hour: number;
  /** the calendar the day is counted by: 2 is the year of forty days (none: the old one of thirty-two) */
  cal?: number;
}

/** Saturdays and Sundays: the sixth and seventh day of every week of the game. */
export function isWeekend(day: number): boolean {
  return (((day - 1) % 7) + 7) % 7 >= 5;
}

export class Clock {
  /** days since the resort opened, from 1 */
  day = 1;
  /** hour of the day, 0..24 */
  hour = 7.75;
  /** index into SPEEDS */
  speed = 2;
  /** skiing seconds since the game began */
  time = 0;

  get paused(): boolean {
    return this.speed === 0;
  }
  get year(): number {
    return Math.floor((this.day - 1) / YEAR_DAYS) + 1;
  }
  /** 0-based day within the year: it begins in December, with the winter */
  get dayOfYear(): number {
    return (this.day - 1) % YEAR_DAYS;
  }
  get part(): YearPart {
    return yearPart(this.day);
  }
  /** the twenty days from December to April (a part of the calendar: what is open is the owner's business) */
  get winter(): boolean {
    return this.dayOfYear < WINTER_DAYS;
  }
  /** 1-based day within the winter, or within the rest of the year, and how many days that has */
  get dayOfSeason(): number {
    return this.winter ? this.dayOfYear + 1 : this.dayOfYear - WINTER_DAYS + 1;
  }
  get seasonDays(): number {
    return this.winter ? WINTER_DAYS : YEAR_DAYS - WINTER_DAYS;
  }
  get month(): string {
    return MONTH_NAMES[monthOf(this.day).month];
  }
  /** "early December", "mid-May" */
  get date(): string {
    return dateWords(this.day);
  }
  /** Day of the real year (0..365) the sun should stand for. */
  get sunDay(): number {
    return realDay(this.day);
  }
  /** how green the valley is, 0..1 */
  get green(): number {
    return greenness(this.day);
  }
  get open(): boolean {
    return this.hour >= OPEN_HOUR && this.hour < CLOSE_HOUR;
  }
  /** there is night skiing this evening: the clock keeps the day's pace until it is over */
  late = false;
  get night(): boolean {
    return this.hour >= (this.late ? EVENING_OVER : NIGHT_FROM) || this.hour < NIGHT_TO;
  }
  get label(): string {
    return `${this.date}, year ${this.year} · day ${this.dayOfYear + 1} of ${YEAR_DAYS}`;
  }
  /** the same where there is little room */
  get short(): string {
    return `${dateWords(this.day, true)} · year ${this.year}`;
  }

  /**
   * Advance by a frame of real time. Returns the skiing seconds that passed (what people and
   * lifts move by) and whether a new day began.
   */
  step(realSeconds: number): { dt: number; newDay: boolean } {
    const dt = realSeconds * SPEEDS[this.speed];
    if (dt <= 0) return { dt: 0, newDay: false };
    this.time += dt;
    this.hour += (dt / SECONDS_PER_HOUR) * (this.night ? NIGHT_RATE : 1);
    let newDay = false;
    if (this.hour >= 24) {
      this.hour -= 24;
      this.day++;
      newDay = true;
    }
    return { dt, newDay };
  }

  serialize(): ClockSave {
    return { day: this.day, hour: this.hour, cal: 2 };
  }
  restore(s: ClockSave | undefined): void {
    if (!s) return;
    this.day = Math.max(1, Math.floor(s.day));
    // (a game saved when the year had thirty-two days: the same day of its winter or its summer)
    if (s.cal !== 2) this.day = carryDay(this.day);
    this.hour = Math.min(23.99, Math.max(0, s.hour));
  }
}
