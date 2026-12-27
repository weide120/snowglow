import { RUN_STEP, Run } from './resort';

const m = (v: number): string => `${Math.round(v).toLocaleString('en')} m`;

/** A stretch of a run by where it lies: "the top 715 m", "the lowest 300 m", "220 m of it, 620 m from the top". */
const stretch = (r: Run, at: number, len: number): string =>
  len >= r.length - RUN_STEP ? 'all of it' : at < 40 ? `the top ${m(len)}` : at + len > r.length - 40 ? `the lowest ${m(len)}` : `${m(len)} of it, ${m(at)} from the top`;

export interface SnowNow {
  /** the share of the run with the snow to be skied, 0..1 */
  share: number;
  /** how many stretches have too little */
  gaps: number;
  /** where the snow is too thin, for a sentence ("too little snow on …"); '' when all of it has the snow */
  where: string;
  /** the same in two or three words, for a row: "at the top", "at its foot", "part-way down", "everywhere" */
  at: string;
  /** metres of it with too little, all stretches together */
  bare: number;
}

/**
 * Where a run has too little snow to be skied, as the snow lies now. The card, the list of what is
 * open and the map all say it in these words, so that none of them tells of this morning's snow
 * while another tells of this afternoon's.
 */
export function snowNow(r: Run): SnowNow {
  // (before the first look at the snow: what the morning found)
  if (r.coverNow === undefined) return { share: r.cover, gaps: r.cover < 0.999 ? 1 : 0, where: r.cover < 0.999 ? 'part of it' : '', at: '', bare: (1 - r.cover) * r.length };
  const gaps = r.gaps ?? 0;
  const at0 = r.gapAt ?? 0;
  const len = Math.min(r.length, r.gapLength ?? 0);
  const where = gaps === 0 ? '' : stretch(r, at0, len) + (gaps > 1 ? ` and ${gaps - 1} more ${gaps === 2 ? 'stretch' : 'stretches'}` : '');
  const at = gaps === 0 ? '' : len >= r.length - RUN_STEP ? 'everywhere' : at0 < 40 ? 'at the top' : at0 + len > r.length - 40 ? 'at its foot' : 'part-way down';
  return { share: r.coverNow, gaps, where, at, bare: r.bareLength ?? 0 };
}

/** Where a run is roped off for lack of snow: "the top 715 m", "the lowest 300 m", "3 stretches, 900 m in all"; '' when nothing is. */
export function ropedWord(r: Run): string {
  const spans = r.roped ?? [];
  if (!spans.length) return r.shutLength > 0 ? m(r.shutLength) : '';
  if (spans.length === 1) return stretch(r, spans[0][0], spans[0][1] - spans[0][0]);
  return `${spans.length} stretches, ${m(spans.reduce((a, s) => a + s[1] - s[0], 0))} in all`;
}

/** Snow has gone from part of an open run since the ropes were last looked at: metres that are neither roped off nor walked. */
export function goneSince(r: Run): number {
  if (r.use !== 'ski' || r.closed || r.rule !== 'auto' || r.coverNow === undefined) return 0;
  const left = (r.bareLength ?? 0) - r.shutLength - r.walked;
  return left > RUN_STEP * 1.5 && r.shutLength < r.length * 0.85 ? left : 0;
}
