/** A name for the mountain a seed makes: always the same for the same number, invented, alpine in sound. */
const FRONT = ['Piz', 'Monte', 'Cima', 'Punta', 'Sass'];
const STEM = ['Val', 'Cor', 'Lun', 'Sur', 'Mor', 'Ner', 'Bel', 'Cam', 'Tor', 'Mur', 'Fal', 'Gri', 'Lav', 'Ros', 'Sel', 'Tam'];
const TAIL = ['etta', 'ina', 'aira', 'uns', 'ella', 'atsch', 'ora', 'ins', 'era', 'ial'];
const FIRST = ['Gams', 'Falken', 'Rot', 'Hoch', 'Stein', 'Adler', 'Sonn', 'Schnee', 'Eis', 'Kar', 'Wetter', 'Grau', 'Silber', 'Mittag', 'Abend', 'Zirben'];
const LAST = ['horn', 'kogel', 'stock', 'spitze', 'kopf', 'wand', 'grat', 'zinne'];

export function mountainName(seed: number): string {
  // a small integer hash, so neighbouring numbers get unrelated names
  let h = (Math.floor(Math.abs(seed)) + 0x9e3779b9) >>> 0;
  const next = (n: number) => {
    h ^= h << 13;
    h >>>= 0;
    h ^= h >>> 17;
    h ^= h << 5;
    h >>>= 0;
    return h % n;
  };
  next(7);
  if (next(2) === 0) return `${FRONT[next(FRONT.length)]} ${STEM[next(STEM.length)]}${TAIL[next(TAIL.length)]}`;
  return `${FIRST[next(FIRST.length)]}${LAST[next(LAST.length)]}`;
}
