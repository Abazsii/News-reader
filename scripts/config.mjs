// A beállítások betöltése: elsődlegesen a Google Táblázatból (SHEET_URL titok), tartalékként
// a legutóbb mentett data/config.json-ból, végső esetben a repó feeds.json fájljából.
import fs from 'node:fs/promises';
import path from 'node:path';
import ExcelJS from 'exceljs';

const DEF = { keepDays: 14, maxPerFeed: 200, fullText: true, reportHour: 7 };
const readJson = async (p, d) => { try { return JSON.parse(await fs.readFile(p, 'utf8')); } catch { return d; } };
export const fold = s => String(s ?? '').normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase().trim();
export const slug = u => u.replace(/^https?:\/\/(www\.)?/, '').replace(/[^a-zA-Z0-9]+/g, '-').replace(/^-|-$/g, '').slice(0, 50).toLowerCase();

// Bármilyen Google Táblázat-linkből letölthető .xlsx cím
export function xlsxUrl(u) {
  const pub = /\/spreadsheets\/d\/e\/([\w-]+)/.exec(u);
  if (pub) return `https://docs.google.com/spreadsheets/d/e/${pub[1]}/pub?output=xlsx`;
  const id = /\/spreadsheets\/d\/([\w-]+)/.exec(u);
  if (id) return `https://docs.google.com/spreadsheets/d/${id[1]}/export?format=xlsx`;
  return u;
}

const cellText = c => {
  const v = c?.value;
  if (v == null) return '';
  if (typeof v === 'object') return String(v.text ?? v.hyperlink ?? v.result ?? (v.richText ? v.richText.map(r => r.text).join('') : '')).trim();
  return String(v).trim();
};
const sheetByName = (wb, name) => wb.worksheets.find(w => fold(w.name) === fold(name));

const ACT = { kiemeles: 'highlight', nemitas: 'mute', csillag: 'star', kesobb: 'later', 'kesobb olvasom': 'later', olvasott: 'read' };
const MATCH = { barmelyik: 'any', mindegyik: 'all', 'egyik sem': 'none' };
const FIELD = { 'cim + osszefoglalo': 'any', cim: 'title', szerzo: 'author' };

export function parseWorkbook(wb, legacy = []) {
  const byUrl = new Map(legacy.map(f => [f.url, f.id]));
  const feeds = [], seen = new Set();
  const src = sheetByName(wb, 'Források');
  if (!src) throw new Error('Nincs „Források” lap a táblázatban');
  const cols = src.getRow(1).cellCount;
  for (let c = 1; c <= cols; c++) {
    const folder = cellText(src.getRow(1).getCell(c)); if (!folder) continue;
    for (let r = 2; r <= src.rowCount; r++) {
      const raw = cellText(src.getRow(r).getCell(c)); if (!raw) continue;
      const parts = raw.split('|').map(s => s.trim());
      const url = parts.find(p => /^https?:\/\//i.test(p)) || (/^[\w-]+(\.[\w-]+)+(\/\S*)?$/.test(parts.at(-1)) ? 'https://' + parts.at(-1) : null);
      if (!url) { console.warn(`Kihagyva (nincs link): „${raw}” – ${folder}`); continue; }
      const title = parts.length > 1 ? parts.filter(p => p !== url && !/^https?:\/\//i.test(p)).join(' ') : '';
      const id = byUrl.get(url) || slug(url);
      if (seen.has(id)) continue; seen.add(id);
      feeds.push({ id, url, title, folder });
    }
  }
  const rules = [];
  const rs = sheetByName(wb, 'Szabályok');
  if (rs) for (let r = 2; r <= rs.rowCount; r++) {
    const row = rs.getRow(r), kw = cellText(row.getCell(1)); if (!kw) continue;
    const type = ACT[fold(cellText(row.getCell(2)))] || 'highlight';
    const scope = cellText(row.getCell(5));
    const rule = { keyword: kw, type, match: MATCH[fold(cellText(row.getCell(3)))] || 'any', field: FIELD[fold(cellText(row.getCell(4)))] || 'any' };
    if (scope) {
      const f = feeds.find(x => fold(x.title) === fold(scope) || fold(x.url) === fold(scope));
      if (f) rule.feedId = f.id; else rule.folder = scope;
    }
    rules.push(rule);
  }
  const settings = { ...DEF };
  const bs = sheetByName(wb, 'Beállítások');
  if (bs) for (let r = 2; r <= bs.rowCount; r++) {
    const k = fold(cellText(bs.getRow(r).getCell(1))), v = cellText(bs.getRow(r).getCell(2)); if (!k || v === '') continue;
    const n = Number(v.replace(',', '.'));
    if (k.startsWith('megorzes') && n > 0) settings.keepDays = n;
    else if (k.startsWith('riport') && n >= 0 && n <= 23) settings.reportHour = Math.floor(n);
    else if (k.startsWith('teljes szoveg')) settings.fullText = !/^(nem|no|false|0|ki)$/.test(fold(v));
    else if (k.startsWith('feedenkent') && n > 0) settings.maxPerFeed = n;
  }
  return { feeds, rules, settings };
}

export async function loadConfig(root, fetchFn) {
  const data = path.join(root, 'data');
  const legacy = await readJson(path.join(root, 'feeds.json'), { feeds: [], rules: [], settings: {} });
  const sheet = process.env.SHEET_URL;
  if (sheet) {
    try {
      const buf = await fetchFn(xlsxUrl(sheet));
      const wb = new ExcelJS.Workbook(); await wb.xlsx.load(buf);
      const cfg = parseWorkbook(wb, legacy.feeds);
      if (!cfg.feeds.length) throw new Error('A Források lapon nincs egy forrás sem');
      return { ...cfg, source: 'sheet', loadedAt: new Date().toISOString() };
    } catch (e) {
      console.warn('A táblázat beolvasása nem sikerült, a legutóbbi mentett beállításokkal megyek tovább:', e.message);
      const prev = await readJson(path.join(data, 'config.json'), null);
      if (prev?.feeds?.length) return { ...prev, source: 'cache', error: String(e.message).slice(0, 200) };
    }
  }
  return { feeds: legacy.feeds, rules: legacy.rules || [], settings: { ...DEF, ...(legacy.settings || {}) }, source: 'feeds.json', loadedAt: new Date().toISOString() };
}
