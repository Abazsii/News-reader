// Szabályok kiértékelése (ugyanaz a logika, mint a felületen).
export const fold = s => String(s ?? '').normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase().trim();

// r: { keyword, action, match, field, folder, feed_id }  item: { feed_id, title, summary, author }
export function ruleHit(r, item, folder) {
  if (r.feed_id && r.feed_id !== item.feed_id) return null;
  if (r.folder && fold(r.folder) !== fold(folder)) return null;
  const t = fold(r.field === 'title' ? item.title : r.field === 'author' ? item.author : `${item.title} ${item.summary || ''}`);
  const ks = String(r.keyword || '').split(',').map(k => k.trim()).filter(Boolean);
  if (!ks.length) return null;
  const has = k => t.includes(fold(k));
  const m = r.match || 'any';
  if (m === 'all') return ks.every(has) ? ks.join(' + ') : null;
  if (m === 'none') return ks.some(has) ? null : 'nincs: ' + ks.join(', ');
  return ks.find(has) || null;
}

// Egy cikkre illő szabályok: { muted, tags: [{keyword, action}] }
export function evaluate(rules, item, folder) {
  const out = { muted: false, tags: [] };
  for (const r of rules) {
    const k = ruleHit(r, item, folder); if (k === null) continue;
    if (r.action === 'mute') out.muted = true;
    else if (!out.tags.some(t => t.keyword === k)) out.tags.push({ keyword: k, action: r.action });
  }
  return out;
}
