// Napi Excel-riport az előző 24 óra híreiről, mappánként, e-mailben elküldve.
// Minden frissítéskor lefut, de csak akkor küld, ha Budapesten elmúlt a beállított óra (alapból 7:00),
// és aznap még nem ment ki riport. Kézi kényszerítés: REPORT_FORCE=1.
// Titkok (GitHub Secrets): GMAIL_USER, GMAIL_APP_PASSWORD, REPORT_TO (vesszővel több cím is lehet).
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import ExcelJS from 'exceljs';
import nodemailer from 'nodemailer';
import { evaluate } from './rules.mjs';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const DATA = path.join(ROOT, 'data');
const STATE = path.join(DATA, 'report-state.json');
const TZ = 'Europe/Budapest';
const readJson = async (p, d) => { try { return JSON.parse(await fs.readFile(p, 'utf8')); } catch { return d; } };

const parts = d => Object.fromEntries(new Intl.DateTimeFormat('en-CA', { timeZone: TZ, year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', hourCycle: 'h23' }).formatToParts(d).map(p => [p.type, p.value]));
const now = new Date(), P = parts(now);
const today = `${P.year}-${P.month}-${P.day}`, hour = Number(P.hour);
const huDate = d => d.toLocaleDateString('hu-HU', { timeZone: TZ, year: 'numeric', month: 'long', day: 'numeric' });
const huTime = d => d.toLocaleString('hu-HU', { timeZone: TZ, month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit' });

const cfg = await readJson(path.join(DATA, 'config.json'), null);
const state = await readJson(STATE, {});
const force = process.env.REPORT_FORCE === '1' || process.env.REPORT_FORCE === 'true';
const reportHour = cfg?.settings?.reportHour ?? 7;

if (!cfg) { console.log('Riport: még nincs config.json, kihagyva.'); process.exit(0); }
if (!force && (hour < reportHour || state.lastSent === today)) { console.log(`Riport: most nem esedékes (Budapest ${hour} óra, beállítva: ${reportHour}, utoljára: ${state.lastSent || '–'}).`); process.exit(0); }
const { GMAIL_USER, GMAIL_APP_PASSWORD, REPORT_TO } = process.env;
if (!process.env.REPORT_DRY && (!GMAIL_USER || !GMAIL_APP_PASSWORD || !REPORT_TO)) { console.log('Riport: hiányzó GMAIL_USER / GMAIL_APP_PASSWORD / REPORT_TO titok, kihagyva.'); process.exit(0); }

const index = await readJson(path.join(DATA, 'index.json'), []);
const feeds = new Map(cfg.feeds.map(f => [f.id, f]));
const since = now.getTime() - 24 * 3600e3;
const rows = index
  .filter(i => feeds.has(i.feedId) && Date.parse(i.date) >= since)
  .map(i => { const f = feeds.get(i.feedId); return { ...i, feed: f.title || f.url, folder: f.folder || 'Egyéb', ...evaluate(cfg.rules, i, f.folder) }; })
  .filter(i => !i.muted)
  .sort((a, b) => b.date.localeCompare(a.date));

// Mappák a táblázat sorrendjében
const folders = [...new Set(cfg.feeds.map(f => f.folder || 'Egyéb'))];
const BLUE = 'FF0B63CE', LIGHT = 'FFE8F1FC';
const wb = new ExcelJS.Workbook();
wb.creator = 'Hírolvasó'; wb.created = now;

const sum = wb.addWorksheet('Összesítő');
sum.columns = [{ width: 30 }, { width: 14 }, { width: 22 }];
sum.addRow([`Hírolvasó napi riport – ${huDate(now)}`]).font = { bold: true, size: 14 };
sum.addRow([`Időszak: ${huTime(new Date(since))} – ${huTime(now)} (budapesti idő)`]).font = { color: { argb: 'FF5D6370' } };
sum.addRow([]);
const sh = sum.addRow(['Mappa', 'Cikkek', 'Kulcsszavas találat']);
sh.eachCell(c => { c.font = { bold: true, color: { argb: 'FFFFFFFF' } }; c.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: BLUE } }; });
for (const f of folders) { const r = rows.filter(x => x.folder === f); sum.addRow([f, r.length, r.filter(x => x.tags.length).length]); }
const tot = sum.addRow(['Összesen', rows.length, rows.filter(x => x.tags.length).length]); tot.font = { bold: true };

for (const f of folders) {
  const r = rows.filter(x => x.folder === f);
  const name = f.replace(/[\\/*?:[\]]/g, ' ').slice(0, 31) || 'Egyéb';
  const ws = wb.addWorksheet(name);
  ws.columns = [{ header: 'Időpont', key: 't', width: 14 }, { header: 'Forrás', key: 's', width: 20 }, { header: 'Cím', key: 'c', width: 80 }, { header: 'Kulcsszó', key: 'k', width: 22 }, { header: 'Link', key: 'l', width: 50 }];
  ws.getRow(1).eachCell(c => { c.font = { bold: true, color: { argb: 'FFFFFFFF' } }; c.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: BLUE } }; });
  ws.views = [{ state: 'frozen', ySplit: 1 }];
  ws.autoFilter = { from: 'A1', to: 'E1' };
  for (const x of r) {
    const row = ws.addRow({ t: huTime(new Date(x.date)), s: x.feed, c: { text: x.title, hyperlink: x.link }, k: x.tags.map(t => t.keyword).join(', '), l: { text: x.link, hyperlink: x.link } });
    row.getCell('c').font = { color: { argb: BLUE }, underline: true };
    row.getCell('l').font = { color: { argb: 'FF5D6370' } };
    if (x.tags.length) { row.eachCell(c => { c.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: LIGHT } }; }); row.getCell('k').font = { bold: true, color: { argb: BLUE } }; }
  }
  if (!r.length) ws.addRow({ c: 'Ebben a mappában az elmúlt 24 órában nem jelent meg cikk.' });
}

const file = path.join(os.tmpdir(), `hirolvaso-riport-${today}.xlsx`); // nem kerül a repóba
await wb.xlsx.writeFile(file);

const esc = s => String(s).replace(/[&<>"]/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));
const hits = rows.filter(x => x.tags.length).slice(0, 25);
const html = `<div style="font-family:Arial,sans-serif;font-size:14px;color:#0b0b10">
<h2 style="color:#0b63ce;margin:0 0 6px">Hírolvasó napi riport – ${esc(huDate(now))}</h2>
<p>Az elmúlt 24 órában <b>${rows.length}</b> cikk jelent meg, ebből <b>${rows.filter(x => x.tags.length).length}</b> illik a kulcsszavaidra. A teljes lista mappánként a csatolt Excelben van.</p>
<p>${folders.map(f => `${esc(f)}: <b>${rows.filter(x => x.folder === f).length}</b>`).join(' · ')}</p>
${hits.length ? `<h3 style="margin:18px 0 6px">Kulcsszavas találatok</h3><ul style="padding-left:18px">${hits.map(x => `<li style="margin:4px 0"><a href="${esc(x.link)}" style="color:#0b63ce">${esc(x.title)}</a> <span style="color:#5d6370">– ${esc(x.feed)}, ${esc(huTime(new Date(x.date)))}</span> <span style="background:#e8f1fc;color:#0b63ce;border-radius:4px;padding:0 5px;font-size:12px">${esc(x.tags.map(t => t.keyword).join(', '))}</span></li>`).join('')}</ul>` : ''}
</div>`;

if (process.env.REPORT_DRY) { await fs.copyFile(file, path.join(process.cwd(), path.basename(file))); await fs.writeFile(path.join(process.cwd(), 'riport-email.html'), html); console.log('Próbafutás: a riport elkészült, nem küldtem el.'); process.exit(0); }
const tx = nodemailer.createTransport({ service: 'gmail', auth: { user: GMAIL_USER, pass: GMAIL_APP_PASSWORD.replace(/\s+/g, '') } });
await tx.sendMail({
  from: `Hírolvasó <${GMAIL_USER}>`,
  to: REPORT_TO,
  subject: `Hírolvasó napi riport – ${huDate(now)} (${rows.length} cikk)`,
  html,
  attachments: [{ filename: `Hirolvaso-riport-${today}.xlsx`, path: file }]
});
await fs.rm(file, { force: true });
await fs.writeFile(STATE, JSON.stringify({ lastSent: today, sentAt: now.toISOString(), articles: rows.length }, null, 1));
console.log(`Riport elküldve: ${rows.length} cikk, ${hits.length} kulcsszavas találat.`);
