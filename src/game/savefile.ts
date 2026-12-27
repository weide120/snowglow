import type { SaveData } from '../sim/resort';
import type { SessionSave } from './session';

/**
 * A resort as a file: what the game keeps by itself in the browser, wrapped with enough about it
 * to show in a list and to tell whether it still fits the mountain. A file can be carried to
 * another browser or computer and loaded there; nothing in this needs a connection.
 */
export const FILE_FORMAT = 1;

export type ResortSave = SaveData & { game?: SessionSave };

export interface SaveSummary {
  /** "Winter 2 · January, day 7 of 20" */
  when: string;
  /** days played */
  day: number;
  bank: number;
  lifts: number;
  runs: number;
  buildings: number;
}

export interface SaveFile {
  /** ('alpenglow' in files written before the game was renamed) */
  app: 'snowglow' | 'alpenglow';
  format: number;
  name: string;
  /** when it was written, ISO */
  savedAt: string;
  seed: number;
  mountain: string;
  /** heights of the untouched mountain at a few fixed points, m: a mountain reshaped by a later version does not match */
  shape: number[];
  summary: SaveSummary;
  data: ResortSave;
}

/** A named copy as the list shows it: everything but the resort itself. */
export type SaveEntry = Omit<SaveFile, 'data'> & { id: string; bytes: number };

const SHAPE_N = 9;

/** The mountain's fingerprint: its height at a nine by nine grid of points, to the decimetre. */
export function shapeOf(heights: Float32Array, grid: number): number[] {
  const out: number[] = [];
  for (let j = 0; j < SHAPE_N; j++) {
    for (let i = 0; i < SHAPE_N; i++) {
      const x = Math.round(((i + 0.5) / SHAPE_N) * (grid - 1));
      const z = Math.round(((j + 0.5) / SHAPE_N) * (grid - 1));
      out.push(Math.round(heights[z * grid + x] * 10) / 10);
    }
  }
  return out;
}

/** The same mountain, give or take what two machines' arithmetic may differ by. */
export function sameShape(a: number[], b: number[]): boolean {
  if (!Array.isArray(a) || !Array.isArray(b) || a.length !== b.length || !a.length) return false;
  for (let k = 0; k < a.length; k++) if (!(Math.abs(a[k] - b[k]) <= 1.5)) return false;
  return true;
}

export function packSave(o: { name: string; seed: number; mountain: string; shape: number[]; summary: SaveSummary; data: ResortSave; now?: Date }): SaveFile {
  return { app: 'snowglow', format: FILE_FORMAT, name: o.name.trim().slice(0, 60) || o.mountain, savedAt: (o.now ?? new Date()).toISOString(), seed: o.seed, mountain: o.mountain, shape: o.shape, summary: o.summary, data: o.data };
}

/** Read a file's text. Says in plain words why not when it cannot be used. */
export function readSave(text: string): { file: SaveFile } | { error: string } {
  let raw: unknown;
  try {
    raw = JSON.parse(text);
  } catch {
    return { error: 'That file is not a Snowglow save.' };
  }
  const f = raw as Partial<SaveFile> | null;
  if (!f || typeof f !== 'object' || (f.app !== 'snowglow' && f.app !== 'alpenglow') || typeof f.format !== 'number') return { error: 'That file is not a Snowglow save.' };
  if (f.format > FILE_FORMAT) return { error: 'That save was made by a newer version of the game than this one.' };
  const d = f.data;
  const seedOk = typeof f.seed === 'number' && Number.isInteger(f.seed) && f.seed >= 0 && f.seed <= 99999;
  if (!seedOk || !d || typeof d !== 'object' || d.v !== 1 || d.seed !== f.seed || !Array.isArray(d.runs) || !Array.isArray(d.lifts) || !Array.isArray(d.heights) || !Array.isArray(d.cleared) || !Array.isArray(f.shape)) {
    return { error: 'That save is damaged: part of it is missing.' };
  }
  const s = (f.summary ?? {}) as Partial<SaveSummary>;
  const num = (v: unknown): number => (typeof v === 'number' && isFinite(v) ? v : 0);
  const str = (v: unknown, max: number): string => (typeof v === 'string' ? v.slice(0, max) : '');
  return {
    file: {
      app: 'snowglow',
      format: f.format,
      name: str(f.name, 60) || 'A resort',
      savedAt: str(f.savedAt, 40),
      seed: f.seed as number,
      mountain: str(f.mountain, 60) || `Mountain ${f.seed}`,
      shape: f.shape.map(num),
      summary: { when: str(s.when, 80), day: num(s.day), bank: num(s.bank), lifts: num(s.lifts), runs: num(s.runs), buildings: num(s.buildings) },
      data: d as ResortSave,
    },
  };
}

/** A name fit for a file: letters, digits, spaces and hyphens. */
export function fileNameOf(f: SaveFile): string {
  const clean = (s: string) => s.normalize('NFKD').replace(/[\/\\:]+/g, '-').replace(/[^\w \-]+/g, '').trim().replace(/\s+/g, ' ');
  return `Snowglow - ${clean(f.name) || clean(f.mountain) || 'resort'}.snowglow.json`;
}

// ------------------------------------------------------------------------------------------
// named copies kept in the browser

/** What the copies need of storage: the browser's own, or a stand-in for a check. */
export interface Store {
  getItem(key: string): string | null;
  setItem(key: string, value: string): void;
  removeItem(key: string): void;
}

const INDEX = 'alpenglow.saves.v1';
const ITEM = 'alpenglow.save.v1.';
/** A save on its way in: written before the page is reloaded onto its mountain, read once after. */
export const PENDING = 'alpenglow.load.v1';

export function listSaves(st: Store): SaveEntry[] {
  try {
    const list = JSON.parse(st.getItem(INDEX) ?? '[]') as SaveEntry[];
    return Array.isArray(list) ? list.filter((e) => e && typeof e.id === 'string') : [];
  } catch {
    return [];
  }
}

/** Keep a copy under its name. A copy of the same name on the same mountain is replaced. Throws when storage is full. */
export function putSave(st: Store, file: SaveFile): SaveEntry {
  const list = listSaves(st);
  const old = list.find((e) => e.name === file.name && e.seed === file.seed);
  const id = old?.id ?? `${Date.now().toString(36)}${Math.floor(Math.random() * 1e6).toString(36)}`;
  const text = JSON.stringify(file);
  st.setItem(ITEM + id, text);
  const { data: _data, ...head } = file;
  const entry: SaveEntry = { ...head, id, bytes: text.length };
  const next = [entry, ...list.filter((e) => e.id !== id)];
  try {
    st.setItem(INDEX, JSON.stringify(next));
  } catch (err) {
    if (!old) st.removeItem(ITEM + id);
    throw err;
  }
  return entry;
}

export function getSave(st: Store, id: string): SaveFile | null {
  const text = st.getItem(ITEM + id);
  if (!text) return null;
  const r = readSave(text);
  return 'file' in r ? r.file : null;
}

export function dropSave(st: Store, id: string): void {
  st.removeItem(ITEM + id);
  st.setItem(INDEX, JSON.stringify(listSaves(st).filter((e) => e.id !== id)));
}
