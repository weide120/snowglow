import { SaveEntry, SaveFile, Store, dropSave, fileNameOf, getSave, listSaves, putSave, readSave } from '../game/savefile';

export interface SavesHooks {
  /** the resort as it stands now, under this name */
  pack(name: string): SaveFile;
  seed: number;
  mountain: string;
  /** a name to offer for a new copy */
  suggest: string;
  /** where copies are kept; null when the browser gives no storage */
  store: Store | null;
  /** put a save in place of the resort being played; the game restarts on that save's mountain */
  load(file: SaveFile): void;
  euro(n: number): string;
  onClose?(): void;
}

const esc = (s: string): string => s.replace(/[&<>"']/g, (c) => `&#${c.charCodeAt(0)};`);

const kept = (iso: string): string => {
  const d = new Date(iso);
  if (isNaN(d.getTime())) return '';
  return `kept ${d.toLocaleDateString(undefined, { day: 'numeric', month: 'short' })}, ${d.toLocaleTimeString(undefined, { hour: '2-digit', minute: '2-digit' })}`;
};

const about = (f: Omit<SaveFile, 'data'>, euro: (n: number) => string): string =>
  [`${f.mountain} (No. ${f.seed})`, f.summary.when, euro(f.summary.bank), `${f.summary.lifts} lift${f.summary.lifts === 1 ? '' : 's'}, ${f.summary.runs} run${f.summary.runs === 1 ? '' : 's'}`, kept(f.savedAt)].filter(Boolean).join(' · ');

/** Hand a save to the browser as a file to keep. */
function download(f: SaveFile): void {
  const url = URL.createObjectURL(new Blob([JSON.stringify(f)], { type: 'application/json' }));
  const a = document.createElement('a');
  a.href = url;
  a.download = fileNameOf(f);
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 4000);
}

/**
 * Saved games: named copies kept in the browser, and files that can be carried elsewhere.
 * The resort being played is kept by the game itself; this window is for the extra copies.
 */
export function showSaves(o: SavesHooks): void {
  const el = document.createElement('div');
  el.className = 'modal saves';
  el.setAttribute('role', 'dialog');
  el.setAttribute('aria-modal', 'true');
  let msg = '';
  let tone = '';
  /** a save waiting for the owner's yes */
  let asking: SaveFile | null = null;
  let armed = '';
  let armedAt = 0;

  const draw = () => {
    if (asking) {
      const f = asking;
      const here = f.seed === o.seed;
      el.innerHTML = `<div>
        <h2>Load “${esc(f.name)}”?</h2>
        <p>${esc(about(f, o.euro))}.</p>
        <p>${
          here
            ? `It takes the place of the resort you are playing now. That one is kept first, as a copy named “${esc(o.mountain)} before loading”${o.store ? '' : ' (if the browser allows it)'}.`
            : `It is on another mountain, ${esc(f.mountain)}. The resort you are playing now stays as it is and waits under its own number, ${o.seed}.`
        }</p>
        <footer><button class="primary" data-a="yes">Load it</button><button data-a="no">Not now</button></footer>
      </div>`;
      (el.querySelector('[data-a="yes"]') as HTMLElement).focus();
      return;
    }
    const list: SaveEntry[] = o.store ? listSaves(o.store) : [];
    const was = (el.querySelector('#save-name') as HTMLInputElement | null)?.value;
    el.innerHTML = `<div>
      <button class="close" data-a="go" aria-label="Close">×</button>
      <h2>Saved games</h2>
      <p>The game keeps this resort by itself as you play, in this browser. Here you can keep more copies under names of your own, and write a resort to a file: a file can be carried to another browser or computer and loaded there. None of this needs a connection.</p>
      <h3>This resort</h3>
      <div class="save-new"><input id="save-name" type="text" maxlength="60" aria-label="Name of the copy" value="${esc(was ?? o.suggest)}" /><button class="primary" data-a="keep"${o.store ? '' : ' disabled'}>Keep a copy</button><button data-a="file">Save to a file</button></div>
      <p class="save-msg${tone ? ` ${tone}` : ''}" role="status">${esc(msg)}</p>
      <h3>Copies in this browser</h3>
      ${
        list.length
          ? `<ul class="save-list">${list
              .map(
                (e) =>
                  `<li><div><b>${esc(e.name)}</b><span>${esc(about(e, o.euro))}</span></div><button data-load="${e.id}">Load</button><button data-out="${e.id}" title="Write this copy to a file">To a file</button><button data-drop="${e.id}">${armed === e.id ? 'Really delete?' : 'Delete'}</button></li>`,
              )
              .join('')}</ul>`
          : `<p class="save-none">${o.store ? 'None yet.' : 'This browser gives the game no storage, so copies cannot be kept here. Files still work.'}</p>`
      }
      <footer><button data-a="open">Load from a file…</button><button data-a="go">Back to the mountain</button></footer>
      <input type="file" id="save-pick" accept=".json,application/json" hidden />
    </div>`;
  };

  const say = (text: string, t = '') => {
    msg = text;
    tone = t;
    draw();
  };
  const close = () => {
    el.remove();
    removeEventListener('keydown', onKey, true);
    o.onClose?.();
  };
  const onKey = (e: KeyboardEvent) => {
    if (e.key !== 'Escape') return;
    e.stopPropagation();
    if (asking) {
      asking = null;
      draw();
    } else close();
  };
  const nameNow = (): string => ((el.querySelector('#save-name') as HTMLInputElement | null)?.value ?? '').trim() || o.suggest;

  el.addEventListener('click', (e) => {
    const t = (e.target as HTMLElement).closest('button') as HTMLButtonElement | null;
    if (!t) {
      if (e.target === el && !asking) close();
      return;
    }
    const a = t.dataset.a;
    if (a === 'go') close();
    else if (a === 'no') {
      asking = null;
      draw();
    } else if (a === 'yes' && asking) {
      const f = asking;
      // the resort being played is kept before it is replaced
      if (f.seed === o.seed && o.store) {
        try {
          putSave(o.store, o.pack(`${o.mountain} before loading`));
        } catch {
          asking = null;
          say('The browser has no room to keep the resort you are playing before it is replaced. Save it to a file first, or delete a copy.', 'bad');
          return;
        }
      }
      o.load(f);
    } else if (a === 'keep' && o.store) {
      const f = o.pack(nameNow());
      try {
        putSave(o.store, f);
        say(`Kept as “${f.name}”.`, 'good');
      } catch {
        say('The browser has no room left for another copy (a site gets about 5 MB). Delete a copy, or save to a file instead.', 'bad');
      }
    } else if (a === 'file') {
      const f = o.pack(nameNow());
      download(f);
      say(`Written to the file “${fileNameOf(f)}”. Look for it where your browser puts downloads.`, 'good');
    } else if (a === 'open') (el.querySelector('#save-pick') as HTMLInputElement).click();
    else if (t.dataset.load && o.store) {
      const f = getSave(o.store, t.dataset.load);
      if (!f) say('That copy could not be read.', 'bad');
      else {
        asking = f;
        draw();
      }
    } else if (t.dataset.out && o.store) {
      const f = getSave(o.store, t.dataset.out);
      if (!f) say('That copy could not be read.', 'bad');
      else {
        download(f);
        say(`Written to the file “${fileNameOf(f)}”.`, 'good');
      }
    } else if (t.dataset.drop && o.store) {
      const id = t.dataset.drop;
      if (armed === id && performance.now() < armedAt) {
        dropSave(o.store, id);
        armed = '';
        say('Deleted.');
      } else {
        armed = id;
        armedAt = performance.now() + 4000;
        draw();
        setTimeout(() => {
          if (armed === id && performance.now() >= armedAt && el.isConnected && !asking) {
            armed = '';
            draw();
          }
        }, 4100);
      }
    }
  });
  el.addEventListener('change', (e) => {
    const input = e.target as HTMLInputElement;
    if (input.id !== 'save-pick' || !input.files?.length) return;
    const file = input.files[0];
    if (file.size > 30e6) {
      say('That file is far too big to be a save.', 'bad');
      return;
    }
    file
      .text()
      .then((text) => {
        const r = readSave(text);
        if ('error' in r) say(r.error, 'bad');
        else {
          asking = r.file;
          draw();
        }
      })
      .catch(() => say('That file could not be read.', 'bad'));
  });
  addEventListener('keydown', onKey, true);
  draw();
  document.body.appendChild(el);
  (el.querySelector('#save-name') as HTMLElement | null)?.focus();
}
