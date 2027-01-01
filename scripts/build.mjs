// A GitHub Pages oldal összeállítása a _site mappába (csak a felület; az adatok a Supabase-ben vannak).
import fs from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const OUT = path.join(ROOT, '_site');
await fs.rm(OUT, { recursive: true, force: true });
await fs.cp(path.join(ROOT, 'web'), OUT, { recursive: true });
await fs.writeFile(path.join(OUT, '.nojekyll'), '');
console.log('Kész: _site');
