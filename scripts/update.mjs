// Feedek letöltése a Supabase-ben nyilvántartott, legalább egy feliratkozóval bíró feedekről.
// Új cikkek mentése (ahol lehet, teljes szöveggel), feedállapot frissítése, régi cikkek takarítása.
// Környezet: SUPABASE_URL, SUPABASE_SERVICE_ROLE_KEY (GitHub Secret)
import crypto from 'node:crypto';
import Parser from 'rss-parser';
import { JSDOM, VirtualConsole } from 'jsdom';
import { Readability } from '@mozilla/readability';
import sanitizeHtml from 'sanitize-html';
import { createClient } from '@supabase/supabase-js';

const UA = 'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36';
const FULLTEXT_MIN = 1200;       // ennél rövidebb feed-tartalomnál megpróbáljuk letölteni a teljes cikket
const MAX_FULLTEXT_PER_RUN = 80;  // egy futásban legfeljebb ennyi cikkoldalt töltünk le
const vc = new VirtualConsole();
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

// Szabálytalan dátumnál (pl. "Tue, 22 Dec 2026 0:00:00 T") legalább a napot kiolvassuk; ha az sem megy, a letöltés ideje marad
function dateOf(it) {
  const d = new Date(it.isoDate || it.pubDate || NaN); if (!isNaN(d)) return d;
  const m = /\d{1,2} [A-Za-z]{3} \d{4}/.exec(it.pubDate || ''), x = m ? new Date(m[0] + ' 00:00 UTC') : d;
  return isNaN(x) ? new Date() : x;
}

async function pool(list, n, fn) { let i = 0; await Promise.all(Array.from({ length: n }, async () => { while (i < list.length) { const k = i++; await fn(list[k], k); } })); }

const parser = new Parser({ customFields: { item: [['content:encoded', 'contentEncoded'], ['media:content', 'media', { keepArray: true }], ['media:thumbnail', 'thumb'], ['dc:creator', 'creator']] } });

const { SUPABASE_URL, SUPABASE_SERVICE_ROLE_KEY } = process.env;
if (!SUPABASE_URL || !SUPABASE_SERVICE_ROLE_KEY) { console.error('Hiányzik a SUPABASE_URL vagy a SUPABASE_SERVICE_ROLE_KEY.'); process.exit(1); }
const db = createClient(SUPABASE_URL, SUPABASE_SERVICE_ROLE_KEY, { auth: { persistSession: false } });
const must = ({ data, error }, what) => { if (error) throw new Error(`${what}: ${error.message}`); return data; };

const st = must(await db.from('app_state').select('value').eq('key', 'settings').maybeSingle(), 'beállítások');
const set = { keepDays: 14, maxPerFeed: 200, fullText: true, ...(st?.value || {}) };
const subs = must(await db.from('subscriptions').select('feed_id'), 'feliratkozások');
const wanted = [...new Set(subs.map(s => s.feed_id))];
const feeds = wanted.length ? must(await db.from('feeds').select('*').in('id', wanted), 'feedek') : [];
console.log(`${feeds.length} feed letöltése…`);

let budget = MAX_FULLTEXT_PER_RUN, total = 0;
// A megőrzési időnél régebbi cikket be sem vesszük: a takarítás azonnal törölné, és fölöslegesen vinné a teljes szövegek keretét
const oldest = Date.now() - set.keepDays * 864e5;
const report = [];
await pool(feeds, 4, async f => {
  const now = new Date().toISOString();
  try {
    let { text, url } = await fetchFeed(f.url);
    if (!/<(rss|feed|rdf:RDF)[\s>]/i.test(text.slice(0, 2000))) {
      const alt = await discover(text, url);
      if (!alt) throw new Error('Nem találtam RSS/Atom feedet ezen a címen');
      ({ text, url } = await fetchText(alt));
    }
    const feed = await parser.parseString(text);
    const items = (feed.items || []).map(it => ({ it, link: it.link || it.guid })).filter(x => x.link).slice(0, set.maxPerFeed);
    const ids = items.map(x => idOf(x.link));
    const have = new Set();
    for (let i = 0; i < ids.length; i += 200) {
      must(await db.from('articles').select('id').in('id', ids.slice(i, i + 200)), 'meglévő cikkek').forEach(r => have.add(r.id));
    }
    const rows = [];
    for (const x of items) {
      const id = idOf(x.link); if (have.has(id) || rows.some(r => r.id === id)) continue;
      const d = dateOf(x.it); if (d < oldest) continue;
      const raw = x.it.contentEncoded || x.it.content || x.it.summary || '';
      let html = clean(raw, x.link), image = firstImage(x.it, raw), full = false, tries = 0;
      if (set.fullText && textOf(html).length < FULLTEXT_MIN && budget > 0) {
        budget--; tries = 1;
        try { const r = await fullText(x.link); if (r && textOf(r.html).length > textOf(html).length) { html = r.html; full = true; image ||= r.image; } } catch { /* fizetős vagy tiltó oldal: marad a feed szövege */ }
      }
      rows.push({
        id, feed_id: f.id, title: decode(x.it.title || '(cím nélkül)').trim().slice(0, 500), link: x.link,
        published_at: (d > new Date() ? new Date() : d).toISOString(),
        author: String(x.it.creator || x.it.author || '').slice(0, 120), summary: textOf(raw || html).slice(0, 300),
        image: image.startsWith('https://') ? image : null, content: html, full_text: full, fulltext_tries: tries, search: textOf(html).slice(0, 4000)
      });
    }
    for (let i = 0; i < rows.length; i += 50) must(await db.from('articles').upsert(rows.slice(i, i + 50), { onConflict: 'id', ignoreDuplicates: true }), 'cikkek mentése');
    must(await db.from('feeds').update({ title: f.title || decode(feed.title || '') || f.url, site: feed.link || f.site, last_fetched: now, last_ok: now, error: null }).eq('id', f.id), 'feed frissítése');
    total += rows.length; report.push(`${f.title || f.url}: +${rows.length}`);
  } catch (e) {
    const msg = String(e.message || e).slice(0, 200);
    await db.from('feeds').update({ last_fetched: now, error: msg }).eq('id', f.id);
    report.push(`${f.title || f.url}: HIBA ${msg}`);
  }
});

// Pótlás: a korábbi futásokból kimaradt friss, rövid cikkek teljes szövegének utólagos letöltése
let filled = 0;
if (set.fullText && budget > 0) {
  const since = new Date(Date.now() - 3 * 864e5).toISOString();
  const todo = must(await db.from('articles').select('id, link, content, image, fulltext_tries').eq('full_text', false).lt('fulltext_tries', 3).gte('created_at', since).order('created_at', { ascending: false }).limit(budget), 'pótlandó cikkek');
  await pool(todo.filter(a => textOf(a.content).length < FULLTEXT_MIN), 4, async a => {
    const patch = { fulltext_tries: a.fulltext_tries + 1 };
    try { const r = await fullText(a.link); if (r && textOf(r.html).length > textOf(a.content).length) { Object.assign(patch, { content: r.html, full_text: true, search: textOf(r.html).slice(0, 4000), image: a.image || (r.image?.startsWith('https://') ? r.image : null) }); filled++; } } catch { /* fizetős vagy tiltó oldal */ }
    await db.from('articles').update(patch).eq('id', a.id);
  });
}

const pruned = must(await db.rpc('prune_articles', { keep_days: set.keepDays }), 'takarítás');
must(await db.from('app_state').upsert({ key: 'last_refresh', value: { at: new Date().toISOString(), new: total, pruned }, updated_at: new Date().toISOString() }), 'állapot');
console.log(`Új cikkek: ${total}, utólag teljes szöveg: ${filled}, törölt régi: ${pruned}. ` + report.join(' | '));
