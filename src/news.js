const FEEDS = [
  'https://www.theverge.com/rss/index.xml',
  'https://techcrunch.com/feed/',
  'https://blog.google/technology/ai/rss/',
  'https://openai.com/news/rss.xml',
  'https://arstechnica.com/feed/'
];

function strip(s) {
  return String(s || '')
    .replace(/<!\[CDATA\[|\]\]>/g, '')
    .replace(/<[^>]+>/g, ' ')
    .replace(/&amp;/g, '&').replace(/&quot;/g, '"').replace(/&#39;/g, "'").replace(/&lt;/g, '<').replace(/&gt;/g, '>')
    .replace(/\s+/g, ' ').trim();
}

function parseFeed(xml) {
  const items = [];
  const blocks = [...xml.matchAll(/<item[\s>][\s\S]*?<\/item>/g), ...xml.matchAll(/<entry[\s>][\s\S]*?<\/entry>/g)];
  for (const b of blocks) {
    const raw = b[0];
    const title = strip((raw.match(/<title[^>]*>([\s\S]*?)<\/title>/) || [])[1]);
    let link = strip((raw.match(/<link[^>]*>([\s\S]*?)<\/link>/) || [])[1]);
    if (!link) { const m = raw.match(/<link[^>]*href="([^"]+)"/); if (m) link = m[1]; }
    const desc = strip((raw.match(/<(?:description|summary|content)[^>]*>([\s\S]*?)<\/(?:description|summary|content)>/) || [])[1]).slice(0, 600);
    const date = strip((raw.match(/<(?:pubDate|published|updated)[^>]*>([\s\S]*?)<\/(?:pubDate|published|updated)>/) || [])[1]);
    if (title && link) items.push({ title, link, desc, date });
  }
  return items;
}

export async function fetchNews(limit = 6) {
  const all = [];
  for (const f of FEEDS) {
    try {
      const ctl = new AbortController();
      const t = setTimeout(() => ctl.abort(), 12000);
      const r = await fetch(f, { headers: { 'User-Agent': 'PilotBot/1.0' }, signal: ctl.signal });
      clearTimeout(t);
      if (!r.ok) continue;
      const xml = await r.text();
      all.push(...parseFeed(xml).slice(0, 4));
    } catch (e) { console.log('[news] feed fail', f, e.message); }
  }
  const seen = new Set();
  const out = [];
  for (const it of all) {
    if (seen.has(it.link)) continue;
    seen.add(it.link);
    out.push(it);
  }
  return out.slice(0, limit);
}
