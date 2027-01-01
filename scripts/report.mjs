// Napi Excel-riport felhasználónként: az előző 24 óra hírei a saját forrásaiból, mappánként,
// a saját szabályai szerint kiemelve, e-mailben. Minden frissítéskor lefut, de felhasználónként
// csak akkor küld, ha Budapesten elmúlt a beállított óra, és aznap még nem kapott riportot.
// Kézi kényszerítés: REPORT_FORCE=1 (ekkor mindenkinek kimegy). Próba: REPORT_DRY=1 (fájlba ír, nem küld).
// Környezet: SUPABASE_URL, SUPABASE_SERVICE_ROLE_KEY, GMAIL_USER, GMAIL_APP_PASSWORD
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import ExcelJS from 'exceljs';
import nodemailer from 'nodemailer';
import { createClient } from '@supabase/supabase-js';
import { evaluate } from './rules.mjs';

const TZ = 'Europe/Budapest';
const parts = d => Object.fromEntries(new Intl.DateTimeFormat('en-CA', { timeZone: TZ, year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', hourCycle: 'h23' }).formatToParts(d).map(p => [p.type, p.value]));
const now = new Date(), P = parts(now);
const today = `${P.year}-${P.month}-${P.day}`, hour = Number(P.hour);
const huDate = d => d.toLocaleDateString('hu-HU', { timeZone: TZ, year: 'numeric', month: 'long', day: 'numeric' });
const huTime = d => d.toLocaleString('hu-HU', { timeZone: TZ, month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit' });
const esc = s => String(s ?? '').replace(/[&<>"]/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));
const force = /^(1|true)$/i.test(process.env.REPORT_FORCE || '');
const dry = !!process.env.REPORT_DRY;

const { SUPABASE_URL, SUPABASE_SERVICE_ROLE_KEY, GMAIL_USER, GMAIL_APP_PASSWORD } = process.env;
if (!SUPABASE_URL || !SUPABASE_SERVICE_ROLE_KEY) { console.log('Riport: hiányzik a Supabase-kapcsolat, kihagyva.'); process.exit(0); }
if (!dry && (!GMAIL_USER || !GMAIL_APP_PASSWORD)) { console.log('Riport: hiányzó GMAIL_USER / GMAIL_APP_PASSWORD titok, kihagyva.'); process.exit(0); }
const db = createClient(SUPABASE_URL, SUPABASE_SERVICE_ROLE_KEY, { auth: { persistSession: false } });
const must = ({ data, error }, what) => { if (error) throw new Error(`${what}: ${error.message}`); return data; };

const profiles = must(await db.from('profiles').select('*').eq('report_enabled', true), 'profilok');
const sentToday = new Set(must(await db.from('report_log').select('user_id').eq('day', today), 'riportnapló').map(r => r.user_id));
const due = profiles.filter(p => force || (hour >= p.report_hour && !sentToday.has(p.user_id)));
if (!due.length) { console.log(`Riport: most senkinek nem esedékes (Budapest ${hour} óra).`); process.exit(0); }

const since = new Date(now.getTime() - 24 * 3600e3).toISOString();
const tx = dry ? null : nodemailer.createTransport({ service: 'gmail', auth: { user: GMAIL_USER, pass: GMAIL_APP_PASSWORD.replace(/\s+/g, '') } });
const BLUE = 'FF0B63CE', LIGHT = 'FFE8F1FC';

for (const p of due) {
  try {
    const subs = must(await db.from('subscriptions').select('feed_id, folder, title, position, feeds(title, url)').eq('user_id', p.user_id).order('position'), 'feliratkozások');
    const rules = must(await db.from('rules').select('*').eq('user_id', p.user_id), 'szabályok');
    const byFeed = new Map(subs.map(s => [s.feed_id, s]));
    const arts = subs.length ? must(await db.from('articles').select('id, feed_id, title, link, published_at, author, summary').in('feed_id', [...byFeed.keys()]).gte('published_at', since).order('published_at', { ascending: false }).limit(3000), 'cikkek') : [];
    const rows = arts.map(a => { const s = byFeed.get(a.feed_id); return { ...a, feed: s.title || s.feeds?.title || s.feeds?.url || '', folder: s.folder || 'Egyéb', ...evaluate(rules, a, s.folder) }; }).filter(x => !x.muted);
    const folders = [...new Set(subs.map(s => s.folder || 'Egyéb'))];

    const wb = new ExcelJS.Workbook(); wb.creator = 'Hírolvasó'; wb.created = now;
    const sum = wb.addWorksheet('Összesítő');
    sum.columns = [{ width: 30 }, { width: 14 }, { width: 22 }];
    sum.addRow([`Hírolvasó napi riport – ${huDate(now)}`]).font = { bold: true, size: 14 };
    sum.addRow([`Időszak: ${huTime(new Date(since))} – ${huTime(now)} (budapesti idő)`]).font = { color: { argb: 'FF5D6370' } };
    sum.addRow([]);
    const sh = sum.addRow(['Mappa', 'Cikkek', 'Kulcsszavas találat']);
    sh.eachCell(c => { c.font = { bold: true, color: { argb: 'FFFFFFFF' } }; c.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: BLUE } }; });
    for (const f of folders) { const r = rows.filter(x => x.folder === f); sum.addRow([f, r.length, r.filter(x => x.tags.length).length]); }
    sum.addRow(['Összesen', rows.length, rows.filter(x => x.tags.length).length]).font = { bold: true };
    const used = new Set();
    for (const f of folders) {
      const r = rows.filter(x => x.folder === f);
      let name = f.replace(/[\\/*?:[\]]/g, ' ').slice(0, 31) || 'Egyéb'; while (used.has(name)) name = name.slice(0, 29) + '_' + used.size; used.add(name);
      const ws = wb.addWorksheet(name);
      ws.columns = [{ header: 'Időpont', key: 't', width: 14 }, { header: 'Forrás', key: 's', width: 20 }, { header: 'Cím', key: 'c', width: 80 }, { header: 'Kulcsszó', key: 'k', width: 22 }, { header: 'Link', key: 'l', width: 50 }];
      ws.getRow(1).eachCell(c => { c.font = { bold: true, color: { argb: 'FFFFFFFF' } }; c.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: BLUE } }; });
      ws.views = [{ state: 'frozen', ySplit: 1 }];
      ws.autoFilter = { from: 'A1', to: 'E1' };
      for (const x of r) {
        const row = ws.addRow({ t: huTime(new Date(x.published_at)), s: x.feed, c: { text: x.title, hyperlink: x.link }, k: x.tags.map(t => t.keyword).join(', '), l: { text: x.link, hyperlink: x.link } });
        row.getCell('c').font = { color: { argb: BLUE }, underline: true };
        row.getCell('l').font = { color: { argb: 'FF5D6370' } };
        if (x.tags.length) { row.eachCell(c => { c.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: LIGHT } }; }); row.getCell('k').font = { bold: true, color: { argb: BLUE } }; }
      }
      if (!r.length) ws.addRow({ c: 'Ebben a mappában az elmúlt 24 órában nem jelent meg cikk.' });
    }
    const file = path.join(os.tmpdir(), `hirolvaso-${p.user_id}-${today}.xlsx`); // nem kerül a repóba
    await wb.xlsx.writeFile(file);

    const hits = rows.filter(x => x.tags.length);
    const html = `<div style="font-family:Arial,sans-serif;font-size:14px;color:#0b0b10">
<h2 style="color:#0b63ce;margin:0 0 6px">Hírolvasó napi riport – ${esc(huDate(now))}</h2>
<p>Az elmúlt 24 órában <b>${rows.length}</b> cikk jelent meg a forrásaidban, ebből <b>${hits.length}</b> illik a kulcsszavaidra. A teljes lista mappánként a csatolt Excelben van.</p>
<p>${folders.map(f => `${esc(f)}: <b>${rows.filter(x => x.folder === f).length}</b>`).join(' · ')}</p>
${hits.length ? `<h3 style="margin:18px 0 6px">Kulcsszavas találatok</h3><ul style="padding-left:18px">${hits.slice(0, 25).map(x => `<li style="margin:4px 0"><a href="${esc(x.link)}" style="color:#0b63ce">${esc(x.title)}</a> <span style="color:#5d6370">– ${esc(x.feed)}, ${esc(huTime(new Date(x.published_at)))}</span> <span style="background:#e8f1fc;color:#0b63ce;border-radius:4px;padding:0 5px;font-size:12px">${esc(x.tags.map(t => t.keyword).join(', '))}</span></li>`).join('')}</ul>` : ''}
<p style="color:#5d6370;font-size:12px">A riport idejét és címzettjét az olvasó Beállítások menüjében módosíthatod.</p></div>`;

    if (dry) {
      await fs.copyFile(file, path.join(process.cwd(), path.basename(file)));
      await fs.writeFile(path.join(process.cwd(), `riport-${p.user_id}.html`), html);
      console.log(`Próba: egy riport elkészült (${rows.length} cikk), nem küldtem el.`);
    } else {
      await tx.sendMail({ from: `Hírolvasó <${GMAIL_USER}>`, to: p.report_email || p.email, subject: `Hírolvasó napi riport – ${huDate(now)} (${rows.length} cikk)`, html, attachments: [{ filename: `Hirolvaso-riport-${today}.xlsx`, path: file }] });
      must(await db.from('report_log').upsert({ user_id: p.user_id, day: today, sent_at: now.toISOString(), articles: rows.length }), 'riportnapló');
      console.log(`Riport elküldve: ${rows.length} cikk, ${hits.length} kulcsszavas találat.`);
    }
    await fs.rm(file, { force: true });
  } catch (e) {
    console.error('Riporthiba egy felhasználónál:', e.message);
  }
}
