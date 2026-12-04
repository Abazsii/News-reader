// Szabályok kiértékelése (ugyanaz a logika, mint a felületen).
import { fold } from './config.mjs';

export function ruleHit(r, item, feedFolder) {
  if (r.feedId && r.feedId !== item.feedId) return null;
  if (r.folder && fold(r.folder) !== fold(feedFolder)) return null;
  const t = fold(r.field === 'title' ? item.title : r.field === 'author' ? item.author : `${item.title} ${item.summary || ''}`);
  const ks = String(r.keyword || '').split(',').map(k => k.trim()).filter(Boolean);
  if (!ks.length) return null;
  const has = k => t.includes(fold(k));
  const m = r.match || 'any';
  if (m === 'all') return ks.every(has) ? ks.join(' + ') : null;
  if (m === 'none') return ks.some(has) ? null : 'nincs: ' + ks.join(', ');
  return ks.find(has) || null;
}

// Egy cikkre illő szabályok: { muted, tags: [{keyword, type}] }
export function evaluate(rules, item, feedFolder) {
  const out = { muted: false, tags: [] };
  for (const r of rules) {
    const k = ruleHit(r, item, feedFolder); if (k === null) continue;
    if (r.type === 'mute') out.muted = true;
    else if (!out.tags.some(t => t.keyword === k)) out.tags.push({ keyword: k, type: r.type });
  }
  return out;
}
