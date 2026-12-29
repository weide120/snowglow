import { readFileSync, readdirSync } from 'fs';
import { dirname, join } from 'path';
import { fileURLToPath } from 'url';

// The frosted glass behind the panels. A style sheet names the blur twice, in Safari's older form and
// in the standard one. The build keeps both only when Safari's comes first: the other way round it
// drops the standard form, and the glass is gone in every browser but Safari (so it was, in the
// first published version). Every blur here is written as the pair, in that order.
const dir = join(dirname(fileURLToPath(import.meta.url)), '../../src/ui');
let failed = 0;
for (const file of readdirSync(dir).filter((f) => f.endsWith('.css'))) {
  const text = readFileSync(join(dir, file), 'utf8');
  const all = (text.match(/(?<!-)backdrop-filter:/g) ?? []).length;
  const prefixed = (text.match(/-webkit-backdrop-filter:/g) ?? []).length;
  const paired = (text.match(/-webkit-backdrop-filter: ([^;]+); backdrop-filter: \1;/g) ?? []).length;
  const ok = all === paired && prefixed === paired;
  if (!ok) failed++;
  console.log(`${ok ? 'ok  ' : 'FAIL'} ${file}: ${paired} blurs written as Safari's form, then the standard one${ok ? '' : ` (${all} standard, ${prefixed} of Safari's)`}`);
}
if (failed) process.exit(1);
