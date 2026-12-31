// Snowglow's play counter: the whole of what stands behind https://count.snowglow.foo.
//
// The game sends a few words when it has started, every five minutes while it is being played, and
// on leaving (src/count.ts). This keeps one line for each visit: the day, the whole minutes played
// so far, the country Cloudflare reads from the connection, whether it was played at snowglow.foo
// or at itch.io, and which build of the game it was. The address a message came from is not read
// here and not kept. The visit's number is made by chance for that visit and joins its messages,
// nothing else: two visits of one person cannot be told from visits of two.
//
// It answers every message the same way and shows its figures to nobody: they are read in the
// database itself (tools/count/README.md).

const PLACES = {
  'https://snowglow.foo': 'snowglow.foo',
  'https://html-classic.itch.zone': 'itch.io',
};
/** no visit is longer than a day: anything above is not from the game */
const MOST = 24 * 60;

/** What a message says, or null if it is not one the game would send. */
function read(text, origin) {
  const place = Object.hasOwn(PLACES, origin ?? '') ? PLACES[origin] : null;
  if (!place || text.length > 200) return null;
  let said;
  try {
    said = JSON.parse(text);
  } catch {
    return null;
  }
  if (!said || typeof said !== 'object') return null;
  const { visit, minutes, build } = said;
  if (typeof visit !== 'string' || !/^[0-9a-f]{24}$/.test(visit)) return null;
  if (!Number.isInteger(minutes) || minutes < 0 || minutes > MOST) return null;
  if (typeof build !== 'string' || !/^[\w-]{1,20}$/.test(build)) return null;
  return { visit, minutes, build, place };
}

/** The day by the clocks of central Europe, as 2027-01-31. */
const dayOf = (when) => new Intl.DateTimeFormat('en-CA', { timeZone: 'Europe/Berlin', year: 'numeric', month: '2-digit', day: '2-digit' }).format(when);

// (messages can overtake one another: the most minutes said are the visit's)
const KEEP = `INSERT INTO visits (visit, day, minutes, country, place, build) VALUES (?1, ?2, ?3, ?4, ?5, ?6)
ON CONFLICT (visit) DO UPDATE SET minutes = MAX(minutes, excluded.minutes)`;

export default {
  async fetch(request, env) {
    if (request.method !== 'POST') return new Response('Snowglow counts here how often and how long it is played, and not by whom.\n', { status: request.method === 'GET' ? 200 : 405 });
    // (a message that says it is long is not read at all)
    if (Number(request.headers.get('content-length') ?? 0) <= 200) {
      const m = read(await request.text(), request.headers.get('origin'));
      const country = /^[A-Z]{2}$/.test(request.cf?.country ?? '') ? request.cf.country : '??';
      if (m) await env.DB.prepare(KEEP).bind(m.visit, dayOf(new Date()), m.minutes, country, m.place, m.build).run();
    }
    return new Response(null, { status: 204 });
  },
  // (for the check: the service itself may hand out nothing but its handler)
  read,
  dayOf,
};
