// Makes the Mac app and a zip of it: builds the game, puts it with the window's
// code into a folder of their own, and packs that with the browser engine.
//   node desktop/pack.mjs             for both kinds of Mac (Apple chips and Intel)
//   node desktop/pack.mjs arm64       for Apple chips only, at about half the size
// The app is not signed with a developer's certificate: a Mac that got it from elsewhere asks for
// its owner's leave once, in System Settings under Privacy & Security, before it opens it.
import { packager } from '@electron/packager';
import { execFileSync } from 'node:child_process';
import { cpSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const here = dirname(fileURLToPath(import.meta.url));
const repo = join(here, '..');
const out = join(repo, 'release');
const stage = join(out, 'stage');
const arch = process.argv[2] ?? 'universal';
const json = (file) => JSON.parse(readFileSync(file, 'utf8'));
const { name, version } = json(join(repo, 'package.json'));

execFileSync('pnpm', ['build'], { cwd: repo, stdio: 'inherit' });

rmSync(stage, { recursive: true, force: true });
mkdirSync(stage, { recursive: true });
cpSync(join(repo, 'dist'), join(stage, 'dist'), { recursive: true });
cpSync(join(here, 'main.js'), join(stage, 'main.js'));
writeFileSync(join(stage, 'package.json'), JSON.stringify({ name, productName: 'Snowglow', version, type: 'module', main: 'main.js' }, null, 2));

const [folder] = await packager({
  dir: stage,
  out,
  name: 'Snowglow',
  platform: 'darwin',
  arch,
  electronVersion: json(join(repo, 'node_modules', 'electron', 'package.json')).version,
  icon: join(here, 'icon.icns'),
  appBundleId: 'game.snowglow.desktop',
  appCategoryType: 'public.app-category.simulation-games',
  asar: true,
  prune: false,
  overwrite: true,
});
rmSync(stage, { recursive: true, force: true });

const bundle = join(folder, 'Snowglow.app');
// The browser engine's licence texts are laid beside the app, and only the app is handed on:
// they go inside it (the game's own credits, dist/credits.txt, say where they are).
const resources = join(bundle, 'Contents', 'Resources');
cpSync(join(folder, 'LICENSE'), join(resources, 'LICENSE.electron.txt'));
cpSync(join(folder, 'LICENSES.chromium.html'), join(resources, 'LICENSES.chromium.html'));
// Signed as a whole, though by nobody: without this a Mac that received the app from elsewhere
// calls it damaged and will not open it at all.
execFileSync('codesign', ['--force', '--deep', '--sign', '-', bundle], { stdio: 'inherit' });
execFileSync('codesign', ['--verify', '--deep', '--strict', bundle], { stdio: 'inherit' });
const zip = join(out, `Snowglow-${version}-mac${arch === 'universal' ? '' : `-${arch}`}.zip`);
rmSync(zip, { force: true });
execFileSync('ditto', ['-c', '-k', '--keepParent', bundle, zip]);
console.log(`\n${bundle}\n${zip}`);
