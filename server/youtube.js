import { runYtDlp } from './ytdlp.js';

const VIDEO_ID = /^[A-Za-z0-9_-]{11}$/;

const TRACK_TTL = 15 * 60 * 1000;
const AUDIO_TTL = 25 * 60 * 1000;
const RADIO_TTL = 10 * 60 * 1000;
const SEARCH_TTL = 5 * 60 * 1000;
const MAX_CACHE = 120;

const trackCache = new Map();
const audioCache = new Map();
const radioCache = new Map();
const searchCache = new Map();

export function isValidVideoId(id) {
  return typeof id === 'string' && VIDEO_ID.test(id);
}

function cacheSet(map, key, value, ttl) {
  map.delete(key);
  map.set(key, { value, at: Date.now(), ttl });
  while (map.size > MAX_CACHE) {
    const oldest = map.keys().next().value;
    map.delete(oldest);
  }
}

function cacheGet(map, key, { allowStale = false } = {}) {
  const entry = map.get(key);
  if (!entry) return null;
  if (!allowStale && Date.now() - entry.at > entry.ttl) return null;
  return entry.value;
}

function cleanArtist(value) {
  const name = String(value || '').replace(/\s+-\s+Topic$/i, '').trim();
  return name || 'YouTube';
}

function thumbFor(id) {
  return `https://i.ytimg.com/vi/${id}/hqdefault.jpg`;
}

function num(value) {
  const n = Number(value);
  return Number.isFinite(n) && n > 0 ? Math.round(n) : 0;
}

export function toTrack(entry, { query, addedAt = Date.now() } = {}) {
  const id = String(entry.id || '');
  const track = {
    id: `yt:${id}`,
    source: 'youtube',
    videoId: id,
    title: String(entry.title || 'Untitled').trim().slice(0, 220),
    artist: cleanArtist(entry.channel || entry.uploader || entry.artist || entry.creator),
    duration: num(entry.duration),
    thumbnail: thumbFor(id),
    addedAt,
  };
  if (query) track.query = String(query).slice(0, 120);
  return track;
}

export function isPlayableEntry(entry) {
  if (!entry || !isValidVideoId(String(entry.id || ''))) return false;
  if (!entry.title) return false;
  if (entry.live_status === 'is_live' || entry.live_status === 'is_upcoming') return false;
  const duration = Number(entry.duration);
  // Live radio and multi-hour mixes make a bad "song" queue entry.
  return Number.isFinite(duration) && duration >= 8 && duration <= 2.5 * 60 * 60;
}

const NON_SONG_TITLE = /\b(mix|mixes|playlist|compilation|jukebox|nonstop|non-stop|full album|full movie|podcast|interview|tutorial|reaction)\b|\b\d+\s*hours?\b/i;

/** Search results must be songs: no channels, shorts, mixes or random long videos. */
function isSongEntry(entry) {
  if (!isPlayableEntry(entry)) return false;
  if (entry.ie_key && entry.ie_key !== 'Youtube') return false;
  const url = `${entry.url || ''} ${entry.webpage_url || ''}`;
  if (/\/shorts\//i.test(url)) return false;
  const duration = Number(entry.duration);
  if (duration <= 65 || duration > 20 * 60) return false;
  const title = String(entry.title || '');
  if (/#shorts?\b/i.test(title)) return false;
  if (NON_SONG_TITLE.test(title)) return false;
  return true;
}

/** Search YouTube with yt-dlp. Returns clean track objects for the app. */
export async function searchYouTube(query, limit = 12) {
  const cleanQuery = String(query || '').trim().slice(0, 120);
  if (!cleanQuery) return [];

  const count = Math.min(Math.max(Number(limit) || 12, 1), 20);
  const cacheKey = `${count}:${cleanQuery.toLowerCase()}`;
  const cached = cacheGet(searchCache, cacheKey);
  if (cached) return cached;

  const fetchCount = Math.min(count + 6, 25);
  const stdout = await runYtDlp(
    [
      `ytsearch${fetchCount}:${cleanQuery}`,
      '--flat-playlist',
      '--dump-json',
      '--no-warnings',
      '--no-playlist',
      '--socket-timeout',
      '12',
    ],
    { timeout: 38000, maxBuffer: 30 * 1024 * 1024 },
  );

  const seen = new Set();
  const tracks = [];
  for (const line of stdout.split(/\r?\n/)) {
    if (!line.trim()) continue;
    let entry;
    try {
      entry = JSON.parse(line);
    } catch {
      continue;
    }
    if (!isSongEntry(entry) || seen.has(entry.id)) continue;
    seen.add(entry.id);
    tracks.push(toTrack(entry, { query: cleanQuery, addedAt: Date.now() }));
    if (tracks.length >= count) break;
  }

  cacheSet(searchCache, cacheKey, tracks, SEARCH_TTL);
  return tracks;
}

/** Public playlists from YouTube search. Auto-mixes, radio and shorts are dropped. */
export async function searchPlaylists(query, limit = 6) {
  const cleanQuery = String(query || '').trim().slice(0, 120);
  if (!cleanQuery) return [];
  const count = Math.min(Math.max(Number(limit) || 6, 1), 10);
  const cacheKey = `playlists:${count}:${cleanQuery.toLowerCase()}`;
  const cached = cacheGet(searchCache, cacheKey);
  if (cached) return cached;

  const searchUrl = `https://www.youtube.com/results?search_query=${encodeURIComponent(cleanQuery)}&sp=EgIQAw%253D%253D`;
  let stdout = '';
  try {
    stdout = await runYtDlp(
      [
        searchUrl,
        '--flat-playlist',
        '--dump-json',
        '--no-warnings',
        '--playlist-end',
        String(count + 4),
        '--socket-timeout',
        '12',
      ],
      { timeout: 38000, maxBuffer: 30 * 1024 * 1024 },
    );
  } catch {
    cacheSet(searchCache, cacheKey, [], SEARCH_TTL);
    return [];
  }

  const seen = new Set();
  const playlists = [];
  for (const line of stdout.split(/\r?\n/)) {
    if (!line.trim()) continue;
    let entry;
    try {
      entry = JSON.parse(line);
    } catch {
      continue;
    }
    const id = String(entry.id || '');
    const url = String(entry.url || entry.webpage_url || '');
    const title = String(entry.title || '').trim();
    if (!id || !title || entry.ie_key !== 'YoutubeTab') continue;
    if (!/playlist\?list=/.test(url)) continue;
    if (id.startsWith('RD')) continue;
    if (NON_SONG_TITLE.test(title) || /\bradio\b/i.test(title)) continue;
    const total = Number(entry.playlist_count || entry.n_entries || 0);
    if (!Number.isFinite(total) || total < 2) continue;
    if (seen.has(id)) continue;
    seen.add(id);
    const thumbs = Array.isArray(entry.thumbnails) ? entry.thumbnails : [];
    const thumbnail = thumbs.length ? thumbs[thumbs.length - 1].url : '';
    playlists.push({
      id,
      title: title.slice(0, 180),
      channel: cleanArtist(entry.channel || entry.uploader || 'YouTube'),
      count: Math.round(total),
      thumbnail,
      url: `https://www.youtube.com/playlist?list=${encodeURIComponent(id)}`,
    });
    if (playlists.length >= count) break;
  }

  cacheSet(searchCache, cacheKey, playlists, SEARCH_TTL);
  return playlists;
}

/** Full metadata for one YouTube video. */
export async function getVideoInfo(id) {
  if (!isValidVideoId(id)) {
    const error = new Error('That is not a valid YouTube video id.');
    error.code = 'BAD_ID';
    throw error;
  }
  const cached = cacheGet(trackCache, id);
  if (cached) return cached;

  const stdout = await runYtDlp(
    [
      '-J',
      '--no-warnings',
      '--no-playlist',
      '--skip-download',
      '--socket-timeout',
      '15',
      `https://www.youtube.com/watch?v=${id}`,
    ],
    { timeout: 38000, maxBuffer: 40 * 1024 * 1024 },
  );

  let info;
  try {
    info = JSON.parse(stdout);
  } catch {
    const error = new Error('YouTube returned data the server could not read.');
    error.code = 'BAD_RESPONSE';
    throw error;
  }
  if (!info || String(info.id || '') !== id) {
    const error = new Error('That video is not available.');
    error.code = 'NOT_FOUND';
    throw error;
  }
  if (info.live_status === 'is_live' || info.live_status === 'is_upcoming') {
    const error = new Error('Live streams cannot be queued as songs.');
    error.code = 'LIVE_STREAM';
    throw error;
  }

  const track = toTrack(info);
  cacheSet(trackCache, id, track, TRACK_TTL);
  return track;
}

/** Resolve a direct audio URL for a video id. */
export async function resolveAudio(id, { force = false } = {}) {
  if (!isValidVideoId(id)) {
    const error = new Error('That is not a valid YouTube video id.');
    error.code = 'BAD_ID';
    throw error;
  }
  if (!force) {
    const cached = cacheGet(audioCache, id);
    if (cached) return cached;
  }

  const stdout = await runYtDlp(
    [
      '-f',
      'bestaudio[ext=m4a]/bestaudio',
      '-g',
      '--no-warnings',
      '--no-playlist',
      '--socket-timeout',
      '15',
      `https://www.youtube.com/watch?v=${id}`,
    ],
    { timeout: 38000, maxBuffer: 2 * 1024 * 1024 },
  );

  const url = stdout
    .split(/\r?\n/)
    .map((line) => line.trim())
    .find((line) => line.startsWith('http'));
  if (!url) {
    const error = new Error('No audio stream was found for that video.');
    error.code = 'NO_AUDIO';
    throw error;
  }
  cacheSet(audioCache, id, url, AUDIO_TTL);
  return url;
}

export function invalidateAudio(id) {
  audioCache.delete(id);
}

function cleanTitleForSearch(title) {
  const noise =
    /\b(official|video|audio|lyric|lyrics|visualizer|music|full|song|hd|hq|4k|remaster|remastered|motion|performance|live|feat\.?|ft\.?|with|from|the)\b/gi;
  return String(title || '')
    .replace(/[\(\[]([^)\]]*)[\)\]]/g, ' ')
    .replace(noise, ' ')
    .replace(/[^\p{L}\p{N}\s']/gu, ' ')
    .split(/\s+/)
    .filter(Boolean)
    .slice(0, 4)
    .join(' ');
}

/**
 * A small "radio" seed: find nearby songs for a video, so a brand-new
 * listener gets a queue before they have much history.
 */
export async function getRadio(id, limit = 8) {
  if (!isValidVideoId(id)) {
    const error = new Error('That is not a valid YouTube video id.');
    error.code = 'BAD_ID';
    throw error;
  }
  const count = Math.min(Math.max(Number(limit) || 8, 3), 12);
  const cached = cacheGet(radioCache, id);
  if (cached) return cached.slice(0, count);

  const info = await getVideoInfo(id);
  const words = cleanTitleForSearch(info.title);
  const artist = info.artist && !/^youtube$/i.test(info.artist) ? info.artist : '';
  const mainQuery = [artist, words].filter(Boolean).join(' ').trim() || info.title;

  let found = await searchYouTube(mainQuery, Math.min(count + 5, 16));
  let tracks = found.filter((track) => track.videoId !== id);
  if (tracks.length < 3 && artist) {
    found = await searchYouTube(artist, Math.min(count + 5, 16));
    const seen = new Set(tracks.map((track) => track.videoId));
    for (const track of found) {
      if (track.videoId !== id && !seen.has(track.videoId)) tracks.push(track);
    }
  }

  tracks = tracks.slice(0, count).map((track) => ({
    ...track,
    addedAt: Date.now(),
    query: undefined,
  }));
  // Remove the query key from radio picks; they are a "near this song" shelf.
  tracks = tracks.map(({ query: _query, ...track }) => track);

  cacheSet(radioCache, id, tracks, RADIO_TTL);
  return tracks;
}
