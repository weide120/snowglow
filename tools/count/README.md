# The play counter

At snowglow.foo and on itch.io the game counts that it was played and for how long. This folder is the whole of the other end.

| File | What it is |
|---|---|
| `worker.js` | The service at `https://count.snowglow.foo`, a Cloudflare Worker. It takes the game's messages and answers all of them alike. |
| `setup.sql` | Its table: one line for each visit, and `by_day`, the same added up by the day. |

**What is kept of a visit:** the day, the whole minutes played, the country, whether it was at snowglow.foo or on itch.io, the build of the game, and a number made by chance that joins the messages of that one visit. **What is not:** the address it came from, the browser, anything about the resort, and anything by which two visits could be told to be one person's.

The game's side is `src/count.ts`. The ··· menu has the switch, "Count my play time". A copy of the game served from anywhere else sends nothing.

`pnpm dlx tsx tools/checks/count.ts` tries both ends together.
