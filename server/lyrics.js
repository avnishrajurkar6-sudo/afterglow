const LRCLIB_HEADERS = {
  'User-Agent': 'Afterglow/1.0 (private music player)',
  'Lrclib-Client': 'Afterglow/1.0 (private music player)',
  Accept: 'application/json',
};

const CACHE_TTL = 24 * 60 * 60 * 1000;
const MAX_CACHE = 200;
const cache = new Map();

function cleanTitle(title) {
  return String(title || '')
    .replace(/\s*\(.*?\)\s*/g, ' ')
    .replace(/\s*\[.*?\]\s*/g, ' ')
    .replace(/\s*[-~|]\s*(slowed|reverb|cover|remix|edit|nightcore|audio|lyric|official).*$/i, '')
    .replace(/\s+/g, ' ')
    .trim();
}

function normalize(data, fallbackTitle, fallbackArtist) {
  if (!data || (!data.syncedLyrics && !data.plainLyrics)) return null;
  return {
    trackName: data.trackName || fallbackTitle,
    artistName: data.artistName || fallbackArtist,
    syncedLyrics: data.syncedLyrics || null,
    plainLyrics: data.plainLyrics || null,
  };
}

async function fetchJson(url, timeoutMs = 9000) {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    const response = await fetch(url, { headers: LRCLIB_HEADERS, signal: controller.signal });
    if (!response.ok) return null;
    return await response.json();
  } catch {
    return null;
  } finally {
    clearTimeout(timer);
  }
}

export async function getLyrics({ title, artist, duration }) {
  const clean = cleanTitle(title);
  if (!clean) return null;
  const cacheKey = `${String(artist || '').toLowerCase()}::${clean.toLowerCase()}::${Math.round(Number(duration) || 0)}`;
  const hit = cache.get(cacheKey);
  if (hit && Date.now() - hit.at < CACHE_TTL) return hit.value;

  const target = Math.round(Number(duration) || 0);
  const params = new URLSearchParams({ track_name: clean, artist_name: String(artist || '') });
  if (target > 0) params.set('duration', String(target));
  const direct = normalize(await fetchJson(`https://lrclib.net/api/get?${params.toString()}`), title, artist);
  if (direct) {
    cacheSet(cacheKey, direct);
    return direct;
  }

  const search = await fetchJson(
    `https://lrclib.net/api/search?q=${encodeURIComponent(`${clean} ${artist || ''}`.trim())}`,
  );
  if (Array.isArray(search)) {
    const matching = search
      .map((raw) => ({
        item: normalize(raw, title, artist),
        diff: Math.abs((Number(raw?.duration) || target) - target),
      }))
      .filter((entry) => Boolean(entry.item))
      .sort((a, b) => a.diff - b.diff);
    if (matching[0]) {
      cacheSet(cacheKey, matching[0].item);
      return matching[0].item;
    }
  }
  return null;
}

function cacheSet(key, value) {
  cache.set(key, { value, at: Date.now() });
  while (cache.size > MAX_CACHE) {
    const oldest = cache.keys().next().value;
    cache.delete(oldest);
  }
}
