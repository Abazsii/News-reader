// Feedek letöltése, új cikkek mentése (teljes szöveggel, ahol lehet), régi cikkek takarítása.
// Kimenet: data/index.json (cikklista), data/a/<id>.json (cikk tartalma), data/status.json (feedek állapota)
import fs from 'node:fs/promises';
import path from 'node:path';
import crypto from 'node:crypto';
import { fileURLToPath } from 'node:url';
import Parser from 'rss-parser';
import { JSDOM, VirtualConsole } from 'jsdom';
import { Readability } from '@mozilla/readability';
import sanitizeHtml from 'sanitize-html';
import { loadConfig } from './config.mjs';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const DATA = path.join(ROOT, 'data');
const ART = path.join(DATA, 'a');
const UA = 'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36';
const FULLTEXT_MIN = 1200;      // ennél rövidebb feed-tartalomnál megpróbáljuk letölteni a teljes cikket
const MAX_FULLTEXT_PER_RUN = 60; // egy futásban legfeljebb ennyi cikkoldalt töltünk le
const vc = new VirtualConsole();

const readJson = async (p, d) => { try { return JSON.parse(await fs.readFile(p, 'utf8')); } catch { return d; } };
const idOf = link => 'i-' + crypto.createHash('sha1').update(link).digest('hex').slice(0, 12);
const textOf = html => sanitizeHtml(html || '', { allowedTags: [], allowedAttributes: {} }).replace(/\s+/g, ' ').trim();
const decode = s => new JSDOM('<!doctype html><p></p>', { virtualConsole: vc }).window.document.createRange().createContextualFragment(s || '').textContent;

const HEADERS = { 'User-Agent': UA, 'Accept': 'application/rss+xml, application/atom+xml, application/xml;q=0.9, text/xml;q=0.9, text/html;q=0.8, */*;q=0.5', 'Accept-Language': 'hu-HU,hu;q=0.9,en;q=0.8', 'Cache-Control': 'no-cache' };
async function fetchText(url, ms = 20000) {
  const r = await fetch(url, { headers: HEADERS, redirect: 'follow', signal: AbortSignal.timeout(ms) });
  if (!r.ok) throw new Error('HTTP ' + r.status);
  return { text: await r.text(), url: r.url };
}
async function fetchBuf(url) {
  const r = await fetch(url, { headers: { 'User-Agent': UA }, redirect: 'follow', signal: AbortSignal.timeout(30000) });
  if (!r.ok) throw new Error('HTTP ' + r.status);
  return Buffer.from(await r.arrayBuffer());
}
// Ha egy oldal tilt (403/429), más címváltozatokkal is megpróbáljuk (www, záró perjel, /feed)
const variants = u => { const x = new URL(u), out = [u]; const h = x.hostname.startsWith('www.') ? x.hostname.slice(4) : 'www.' + x.hostname;
  out.push(u.replace(x.hostname, h)); out.push(u.endsWith('/') ? u.slice(0, -1) : u + '/'); return [...new Set(out)]; };
async function fetchFeed(url) {
  let last;
  for (const v of variants(url)) { try { return await fetchText(v); } catch (e) { last = e; if (!/HTTP (403|429|5\d\d)|aborted|fetch failed/i.test(e.message)) break; await new Promise(r => setTimeout(r, 1500)); } }
  throw last;
}

function clean(html, base) {
  const out = sanitizeHtml(html || '', {
    allowedTags: ['p', 'br', 'a', 'b', 'strong', 'i', 'em', 'u', 'blockquote', 'ul', 'ol', 'li', 'h2', 'h3', 'h4', 'h5', 'pre', 'code', 'img', 'figure', 'figcaption', 'table', 'thead', 'tbody', 'tr', 'th', 'td', 'hr', 'sup', 'sub'],
    allowedAttributes: { a: ['href'], img: ['src', 'alt'] },
    allowedSchemes: ['https', 'http'],
    transformTags: {
      h1: 'h2',
      a: (t, a) => ({ tagName: 'a', attribs: { href: abs(a.href, base), target: '_blank', rel: 'noopener' } }),
      img: (t, a) => ({ tagName: 'img', attribs: { src: abs(a.src || a['data-src'], base), alt: a.alt || '', loading: 'lazy' } })
    },
    allowedSchemesAppliedToAttributes: ['href', 'src'],
    exclusiveFilter: f => f.tag === 'img' && !(f.attribs.src || '').startsWith('https://')
  });
  return out.replace(/<p>\s*<\/p>/g, '').trim();
}
const abs = (u, base) => { try { return u ? new URL(u, base).href : ''; } catch { return ''; } };

function firstImage(it, html) {
  const enc = it.enclosure; if (enc?.url && /^image\//.test(enc.type || 'image/')) return enc.url;
  const m = it.media?.find?.(x => x?.$?.url && (!x.$.medium || x.$.medium === 'image'));
  if (m) return m.$.url;
  if (it.thumb?.$?.url) return it.thumb.$.url;
  const g = /<img[^>]+src=["']([^"']+)/i.exec(html || ''); return g ? g[1] : '';
}

async function fullText(link) {
  const { text, url } = await fetchText(link, 15000);
  const dom = new JSDOM(text, { url, virtualConsole: vc });
  const art = new Readability(dom.window.document).parse();
  if (!art?.content) return null;
  return { html: clean(art.content, url), image: dom.window.document.querySelector('meta[property="og:image"]')?.content || '' };
}

async function discover(html, base) {
  const d = new JSDOM(html, { url: base, virtualConsole: vc }).window.document;
  const l = d.querySelector('link[rel="alternate"][type*="rss"], link[rel="alternate"][type*="atom"]');
  return l ? new URL(l.getAttribute('href'), base).href : null;
}

async function pool(list, n, fn) { let i = 0; await Promise.all(Array.from({ length: n }, async () => { while (i < list.length) { const k = i++; await fn(list[k], k); } })); }

const parser = new Parser({ customFields: { item: [['content:encoded', 'contentEncoded'], ['media:content', 'media', { keepArray: true }], ['media:thumbnail', 'thumb'], ['dc:creator', 'creator']] } });

const cfg = await loadConfig(ROOT, fetchBuf);
const set = cfg.settings;
console.log(`Beállítások forrása: ${cfg.source}, ${cfg.feeds.length} feed, ${cfg.rules.length} szabály`);
await fs.mkdir(ART, { recursive: true });
let index = await readJson(path.join(DATA, 'index.json'), []);
const status = await readJson(path.join(DATA, 'status.json'), { feeds: {} });
const known = new Set(index.map(i => i.id));
const fresh = [];
let budget = MAX_FULLTEXT_PER_RUN;

await pool(cfg.feeds, 4, async f => {
  const st = status.feeds[f.id] || {};
  try {
    let { text, url } = await fetchFeed(st.feedUrl || f.url);
    if (!/<(rss|feed|rdf:RDF)[\s>]/i.test(text.slice(0, 2000))) {
      const alt = await discover(text, url);
      if (!alt) throw new Error('Nem találtam RSS/Atom feedet ezen a címen');
      ({ text, url } = await fetchText(alt)); st.feedUrl = alt;
    }
    const feed = await parser.parseString(text);
    let n = 0;
    for (const it of feed.items || []) {
      const link = it.link || it.guid; if (!link) continue;
      const id = idOf(link); if (known.has(id)) continue; known.add(id);
      const raw = it.contentEncoded || it.content || it.summary || '';
      const date = new Date(it.isoDate || it.pubDate || Date.now());
      fresh.push({ f, it, id, link, raw, date: isNaN(date) ? new Date() : date });
      n++;
    }
    Object.assign(st, { ok: true, error: null, lastFetched: new Date().toISOString(), lastOk: new Date().toISOString(), title: f.title || feed.title || f.url, site: feed.link || '', newCount: n });
  } catch (e) {
    Object.assign(st, { ok: false, error: String(e.message || e).slice(0, 200), lastFetched: new Date().toISOString(), newCount: 0 });
  }
  status.feeds[f.id] = st;
});

await pool(fresh, 4, async x => {
  let html = clean(x.raw, x.link), image = firstImage(x.it, x.raw), full = false;
  const wantFull = (x.f.fullText ?? set.fullText) && textOf(html).length < FULLTEXT_MIN && budget > 0;
  if (wantFull) {
    budget--;
    try { const r = await fullText(x.link); if (r && textOf(r.html).length > textOf(html).length) { html = r.html; full = true; image ||= r.image; } } catch { /* fizetős vagy tiltó oldal: marad a feed szövege */ }
  }
  const summary = textOf(x.raw || html).slice(0, 300);
  await fs.writeFile(path.join(ART, x.id + '.json'), JSON.stringify({ id: x.id, html, full }));
  index.push({ id: x.id, feedId: x.f.id, title: decode(x.it.title || '(cím nélkül)').trim(), link: x.link, date: x.date.toISOString(), author: (x.it.creator || x.it.author || '').toString().slice(0, 120), summary, image: image.startsWith('https://') ? image : '', full });
});

// Takarítás: törölt feedek, keepDays-nél régebbi, feedenként maxPerFeed fölötti cikkek
const ids = new Set(cfg.feeds.map(f => f.id));
const cutoff = Date.now() - set.keepDays * 864e5;
index.sort((a, b) => b.date.localeCompare(a.date));
const per = {};
const keep = index.filter(i => ids.has(i.feedId) && Date.parse(i.date) >= cutoff && (per[i.feedId] = (per[i.feedId] || 0) + 1) <= set.maxPerFeed);
const keepIds = new Set(keep.map(i => i.id));
for (const file of await fs.readdir(ART)) if (!keepIds.has(file.replace(/\.json$/, ''))) await fs.rm(path.join(ART, file));
for (const k of Object.keys(status.feeds)) if (!ids.has(k)) delete status.feeds[k];

// Keresési szöveg a felületnek: cikkenként a tartalom első ~3000 karaktere
const text = {};
for (const i of keep) { try { const a = JSON.parse(await fs.readFile(path.join(ART, i.id + '.json'), 'utf8')); text[i.id] = textOf(a.html).slice(0, 3000); } catch {} }
await fs.writeFile(path.join(DATA, 'text.json'), JSON.stringify(text));
// A felület ebből olvassa a mappákat, forrásokat, szabályokat (a táblázat linkje nem kerül bele)
const pub = { feeds: cfg.feeds.map(f => ({ ...f, title: f.title || status.feeds[f.id]?.title || f.url })), rules: cfg.rules, settings: cfg.settings, source: cfg.source, error: cfg.error || null, loadedAt: cfg.loadedAt };
await fs.writeFile(path.join(DATA, 'config.json'), JSON.stringify(pub, null, 1));

status.lastRefresh = new Date().toISOString();
status.newLast = fresh.length;
await fs.writeFile(path.join(DATA, 'index.json'), JSON.stringify(keep));
await fs.writeFile(path.join(DATA, 'status.json'), JSON.stringify(status, null, 1));
console.log(`Új cikkek: ${fresh.length}, összesen: ${keep.length}. ` + Object.entries(status.feeds).map(([k, v]) => `${k}: ${v.ok ? '+' + v.newCount : 'HIBA ' + v.error}`).join(' | '));
