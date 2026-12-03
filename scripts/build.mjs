// A GitHub Pages oldal összeállítása a _site mappába: felület + adatok + beállítások.
import fs from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const OUT = path.join(ROOT, '_site');
await fs.rm(OUT, { recursive: true, force: true });
await fs.cp(path.join(ROOT, 'web'), OUT, { recursive: true });
await fs.cp(path.join(ROOT, 'data'), path.join(OUT, 'data'), { recursive: true }).catch(() => {});
await fs.copyFile(path.join(ROOT, 'feeds.json'), path.join(OUT, 'feeds.json'));
await fs.writeFile(path.join(OUT, '.nojekyll'), '');
console.log('Kész: _site');
