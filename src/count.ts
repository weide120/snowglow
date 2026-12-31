/**
 * The play counter: that the game is played, and for how long, without a word on who plays it.
 *
 * Sent when a mountain has come up, every five minutes while it is played, and on leaving: a number
 * made by chance for this visit (kept in memory only, so that no two visits can be tied together),
 * the whole minutes played, and which build of the game it is. The other end adds the day, the
 * country and the place it came from, and does not keep the address: all of it is in
 * tools/count/worker.js. Nothing about the resort is sent, no cookie goes with it, and nothing is
 * stored in the browser but the player's own word on the switch in the ··· menu.
 *
 * It counts at the game's own two addresses and nowhere else: a copy served from another place, the
 * Mac app and the workshop send nothing.
 */

const TO = 'https://count.snowglow.foo/';
const PLACES = ['snowglow.foo', 'html-classic.itch.zone'];
/** the switch, once the player has touched it: 'on' or 'off' */
const KEY = 'alpenglow.count';
/** seconds between two messages */
const EVERY = 5 * 60;
/** seconds without a key, a click or a turn of the wheel after which nobody is taken to be playing */
export const IDLE = 10 * 60;

/** Seconds played: those with the window in view and somebody at it. Fed with the time that has passed. */
export class PlayTime {
  seconds = 0;
  private idle = 0;
  /** the player did something */
  touch(): void {
    this.idle = 0;
  }
  pass(dt: number, inView: boolean): void {
    // (a computer that slept wakes with hours in one step: nobody played them)
    if (!inView || !(dt > 0) || dt > 60) return;
    this.idle += dt;
    if (this.idle <= IDLE) this.seconds += dt;
  }
  get minutes(): number {
    return Math.floor(this.seconds / 60);
  }
}

/** Is it on? The player's word, or else on, unless the browser asks on their behalf not to be followed. */
export function wanted(word: string | null, asksNot: boolean): boolean {
  return word === 'on' || (word !== 'off' && !asksNot);
}

export interface PlayCounter {
  readonly on: boolean;
  setOn(on: boolean): void;
}

/** Begin counting this visit. Null where the game does not count at all. */
export function countPlay(): PlayCounter | null {
  if (!import.meta.env.PROD || location.protocol !== 'https:' || !PLACES.includes(location.hostname)) return null;
  let word: string | null = null;
  try {
    word = localStorage.getItem(KEY);
  } catch {
    /* no storage: the switch holds for this visit */
  }
  const nav = navigator as Navigator & { globalPrivacyControl?: boolean };
  let on = wanted(word, nav.globalPrivacyControl === true || nav.doNotTrack === '1');

  const visit = Array.from(crypto.getRandomValues(new Uint8Array(12)), (b) => b.toString(16).padStart(2, '0')).join('');
  // the build's own fingerprint, out of the name of the file this runs from
  const build = /index-([\w-]{1,20})\.js/.exec(import.meta.url)?.[1] ?? 'unknown';
  const time = new PlayTime();
  let said = -1;
  const say = (): void => {
    if (!on || time.minutes === said) return;
    said = time.minutes;
    // (plain text, so that the browser need not ask first; the answer is of no interest)
    fetch(TO, { method: 'POST', mode: 'no-cors', credentials: 'omit', referrerPolicy: 'strict-origin', keepalive: true, body: JSON.stringify({ visit, minutes: said, build }) }).catch(() => {});
  };

  let last = performance.now();
  let next = EVERY;
  const pass = (): void => {
    const now = performance.now();
    time.pass((now - last) / 1000, document.visibilityState === 'visible');
    last = now;
  };
  for (const e of ['pointerdown', 'pointermove', 'wheel', 'keydown']) addEventListener(e, () => time.touch(), { passive: true, capture: true });
  setInterval(() => {
    pass();
    if (time.seconds < next) return;
    next = time.seconds + EVERY;
    say();
  }, 5000);
  const leave = (): void => {
    pass();
    say();
  };
  addEventListener('pagehide', leave);
  document.addEventListener('visibilitychange', () => {
    // (what has passed since the last look was in view until now, or out of view until now)
    if (document.visibilityState === 'hidden') {
      time.pass((performance.now() - last) / 1000, true);
      last = performance.now();
      say();
    } else last = performance.now();
  });
  say();

  return {
    get on() {
      return on;
    },
    setOn(to) {
      on = to;
      try {
        localStorage.setItem(KEY, to ? 'on' : 'off');
      } catch {
        /* then it holds for this visit */
      }
      if (to) say();
    },
  };
}
