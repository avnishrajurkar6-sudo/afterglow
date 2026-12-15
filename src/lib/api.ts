import { fuzzyScore } from './search';
import type {
  BackendState,
  LyricsResult,
  PlaylistEntry,
  PlaylistImportResponse,
  SearchResults,
  Track,
} from '../types';

export class ApiClientError extends Error {
  code: string;
  status: number;
  offline: boolean;

  constructor(message: string, code: string, status = 0, offline = false) {
    super(message);
    this.name = 'ApiClientError';
    this.code = code;
    this.status = status;
    this.offline = offline;
  }
}

/* ------------------------------------------------------------------ */
/* Serverless: there is no backend. Health is always "online".         */
/* ------------------------------------------------------------------ */

export async function checkHealth(): Promise<BackendState> {
  return { status: 'online', version: 'serverless', checkedAt: Date.now() };
}

/* ------------------------------------------------------------------ */
/* Lyrics via LRCLIB (free, no key, CORS-open)                         */
/* ------------------------------------------------------------------ */

function pickBestLyrics(items: Array<Record<string, unknown>>, duration: number): Record<string, unknown> | null {
  if (!Array.isArray(items) || items.length === 0) return null;
  const withDuration = items.filter((item) => typeof item.duration === 'number');
  if (duration > 0 && withDuration.length > 0) {
    const sorted = [...withDuration].sort(
      (a, b) => Math.abs(Number(a.duration) - duration) - Math.abs(Number(b.duration) - duration),
    );
    return sorted[0] ?? null;
  }
  return items[0] ?? null;
}

export async function apiLyrics(params: {
  title: string;
  artist: string;
  duration: number;
}): Promise<LyricsResult | null> {
  const title = params.title.trim();
  if (!title) return null;
  const artist = params.artist.trim();
  const duration = Math.round(params.duration || 0);

  const tryGet = async (): Promise<LyricsResult | null> => {
    const q = new URLSearchParams();
    q.set('track_name', title);
    if (artist) q.set('artist_name', artist);
    if (duration > 0) q.set('duration', String(duration));
    try {
      const res = await fetch(`https://lrclib.net/api/get?${q.toString()}`, {
        headers: { Accept: 'application/json' },
        cache: 'no-store',
      });
      if (!res.ok) return null;
      const data = (await res.json()) as Record<string, unknown>;
      if (!data || (!data.syncedLyrics && !data.plainLyrics)) return null;
      return {
        trackName: String(data.trackName || title),
        artistName: String(data.artistName || artist || ''),
        syncedLyrics: (data.syncedLyrics as string | null) ?? null,
        plainLyrics: (data.plainLyrics as string | null) ?? null,
      };
    } catch {
      return null;
    }
  };

  const direct = await tryGet();
  if (direct) return direct;

  // Fall back to search.
  try {
    const q = new URLSearchParams({ q: `${title} ${artist}`.trim() });
    const res = await fetch(`https://lrclib.net/api/search?${q.toString()}`, {
      headers: { Accept: 'application/json' },
      cache: 'no-store',
    });
    if (!res.ok) return null;
    const items = (await res.json()) as Array<Record<string, unknown>>;
    const best = pickBestLyrics(items, duration);
    if (!best) return null;
    if (!best.syncedLyrics && !best.plainLyrics) return null;
    return {
      trackName: String(best.trackName || title),
      artistName: String(best.artistName || artist || ''),
      syncedLyrics: (best.syncedLyrics as string | null) ?? null,
      plainLyrics: (best.plainLyrics as string | null) ?? null,
    };
  } catch {
    return null;
  }
}

/* ------------------------------------------------------------------ */
/* JioSaavn (primary source: direct audio URLs)                        */
/* ------------------------------------------------------------------ */

const JIOSAAVN_BASE = 'https://jiosaavn-api-vercel.vercel.app';

interface JioSong {
  id: string;
  name: string;
  duration: number;
  image?: Array<{ quality: string; url: string }>;
  artists?: { primary?: Array<{ name: string }> };
  downloadUrl?: Array<{ quality: string; url: string }>;
}

function jioThumb(song: JioSong): string | undefined {
  const imgs = Array.isArray(song.image) ? song.image : [];
  const pick = imgs.find((i) => i.quality === '500x500') || imgs[imgs.length - 1];
  return pick?.url;
}

function jioStreamUrl(song: JioSong): string | undefined {
  const urls = Array.isArray(song.downloadUrl) ? song.downloadUrl : [];
  const pick = urls.find((u) => u.quality === '320kbps') || urls.find((u) => u.quality === '160kbps') || urls[urls.length - 1];
  return pick?.url;
}

function jioArtist(song: JioSong): string {
  const names = song.artists?.primary?.map((a) => a.name).filter(Boolean) ?? [];
  return names.join(', ') || 'JioSaavn';
}

function jioToTrack(song: JioSong, query: string): Track | null {
  if (!song?.id || !song?.name) return null;
  const streamUrl = jioStreamUrl(song);
  if (!streamUrl) return null;
  return {
    id: `saavn:${song.id}`,
    source: 'jiosaavn',
    title: String(song.name).trim().slice(0, 220),
    artist: jioArtist(song).slice(0, 160),
    duration: Number.isFinite(song.duration) ? Math.round(song.duration) : 0,
    thumbnail: jioThumb(song),
    streamUrl,
    addedAt: Date.now(),
    query: query ? String(query).slice(0, 120) : undefined,
  };
}

async function searchJioSaavn(query: string, limit: number): Promise<Track[]> {
  const clean = query.trim().slice(0, 120);
  if (!clean) return [];
  const count = Math.min(Math.max(limit, 1), 20);
  try {
    const res = await fetch(
      `${JIOSAAVN_BASE}/api/search/songs?query=${encodeURIComponent(clean)}&limit=${count}`,
      { headers: { Accept: 'application/json' }, cache: 'no-store' },
    );
    if (!res.ok) return [];
    const data = (await res.json()) as { success?: boolean; data?: { results?: JioSong[] } };
    const results = data?.data?.results ?? [];
    const seen = new Set<string>();
    const tracks: Track[] = [];
    for (const song of results) {
      const track = jioToTrack(song, clean);
      if (!track || seen.has(track.id)) continue;
      seen.add(track.id);
      tracks.push(track);
      if (tracks.length >= count) break;
    }
    return tracks;
  } catch {
    return [];
  }
}

/* ------------------------------------------------------------------ */
/* iTunes (metadata + 30s previews, CORS-open)                        */
/* ------------------------------------------------------------------ */

interface ITunesTrack {
  trackId: number;
  trackName: string;
  artistName: string;
  trackTimeMillis?: number;
  artworkUrl100?: string;
  previewUrl?: string;
}

async function searchITunes(query: string, limit: number): Promise<Track[]> {
  const clean = query.trim().slice(0, 120);
  if (!clean) return [];
  const count = Math.min(Math.max(limit, 1), 20);
  try {
    const res = await fetch(
      `https://itunes.apple.com/search?term=${encodeURIComponent(clean)}&entity=song&limit=${count}`,
      { cache: 'no-store' },
    );
    if (!res.ok) return [];
    const data = (await res.json()) as { results?: ITunesTrack[] };
    const results = data?.results ?? [];
    const seen = new Set<string>();
    const tracks: Track[] = [];
    for (const t of results) {
      if (!t.previewUrl) continue;
      const id = `itunes:${t.trackId}`;
      if (seen.has(id)) continue;
      seen.add(id);
      tracks.push({
        id,
        source: 'itunes',
        title: String(t.trackName || 'Untitled').trim().slice(0, 220),
        artist: String(t.artistName || 'iTunes').trim().slice(0, 160),
        duration: t.trackTimeMillis ? Math.round(t.trackTimeMillis / 1000) : 0,
        thumbnail: t.artworkUrl100?.replace('100x100', '300x300'),
        streamUrl: t.previewUrl,
        addedAt: Date.now(),
        query: clean,
      });
      if (tracks.length >= count) break;
    }
    return tracks;
  } catch {
    return [];
  }
}

/* ------------------------------------------------------------------ */
/* Audius (full streams, CORS-open, decentralized)                     */
/* ------------------------------------------------------------------ */

interface AudiusTrack {
  id: string;
  title: string;
  user?: { name?: string };
  duration?: number;
  artwork?: { '480x480'?: string; '150x150'?: string };
  stream?: { url?: string };
}

async function searchAudius(query: string, limit: number): Promise<Track[]> {
  const clean = query.trim().slice(0, 120);
  if (!clean) return [];
  const count = Math.min(Math.max(limit, 1), 20);
  try {
    const res = await fetch(
      `https://discoveryprovider.audius.co/v1/tracks/search?query=${encodeURIComponent(clean)}&limit=${count}`,
      { headers: { Accept: 'application/json' }, cache: 'no-store' },
    );
    if (!res.ok) return [];
    const data = (await res.json()) as { data?: AudiusTrack[] };
    const results = data?.data ?? [];
    const seen = new Set<string>();
    const tracks: Track[] = [];
    for (const t of results) {
      if (!t?.id || !t?.title) continue;
      const streamUrl = `https://discoveryprovider.audius.co/v1/tracks/${t.id}/stream`;
      const id = `audius:${t.id}`;
      if (seen.has(id)) continue;
      seen.add(id);
      tracks.push({
        id,
        source: 'audius',
        title: String(t.title).trim().slice(0, 220),
        artist: String(t.user?.name || 'Audius').trim().slice(0, 160),
        duration: Number.isFinite(t.duration) ? Math.round(t.duration as number) : 0,
        thumbnail: t.artwork?.['480x480'] || t.artwork?.['150x150'],
        streamUrl,
        addedAt: Date.now(),
        query: clean,
      });
      if (tracks.length >= count) break;
    }
    return tracks;
  } catch {
    return [];
  }
}

/* ------------------------------------------------------------------ */
/* Deezer (popularity-ranked)                                          */
/* ------------------------------------------------------------------ */

interface DeezerTrack {
  id: number;
  title: string;
  artist?: { name?: string };
  duration?: number;
  preview?: string;
  rank?: number;
  album?: { cover_medium?: string; cover_big?: string };
}

async function searchDeezer(query: string, limit: number): Promise<Track[]> {
  const clean = query.trim().slice(0, 120);
  if (!clean) return [];
  const count = Math.min(Math.max(limit, 1), 25);
  try {
    const res = await fetch(
      `https://api.deezer.com/search?q=${encodeURIComponent(clean)}&limit=${count}`,
      { cache: 'no-store' },
    );
    if (!res.ok) return [];
    const data = (await res.json()) as { data?: DeezerTrack[] };
    const results = data?.data ?? [];
    const seen = new Set<string>();
    const tracks: Track[] = [];
    for (const t of results) {
      if (!t?.preview) continue;
      const id = `deezer:${t.id}`;
      if (seen.has(id)) continue;
      seen.add(id);
      tracks.push({
        id,
        source: 'deezer',
        title: String(t.title || 'Untitled').trim().slice(0, 220),
        artist: String(t.artist?.name || 'Deezer').trim().slice(0, 160),
        duration: Number.isFinite(t.duration) ? Math.round(t.duration as number) : 0,
        thumbnail: t.album?.cover_big || t.album?.cover_medium,
        streamUrl: t.preview,
        addedAt: Date.now(),
        query: clean,
        popularity: typeof t.rank === 'number' ? t.rank : 0,
      });
      if (tracks.length >= count) break;
    }
    return tracks;
  } catch {
    return [];
  }
}

export async function apiSearchAll(query: string, limit = 12): Promise<SearchResults> {
  const clean = query.trim();
  if (!clean) return { tracks: [], playlists: [] };

  const perSource = Math.max(4, Math.ceil(limit / 2));
  const [saavn, itunes, audius, deezer] = await Promise.all([
    searchJioSaavn(clean, limit),
    searchITunes(clean, perSource),
    searchAudius(clean, perSource),
    searchDeezer(clean, limit),
  ]);

  // Fallback for missing words: if too few results, retry with a shorter phrase.
  let extra: Track[] = [];
  const words = clean.split(/\s+/).filter(Boolean);
  if (words.length >= 3) {
    const shorter = words.slice(0, words.length - 1).join(' ');
    const [s2, d2] = await Promise.all([searchJioSaavn(shorter, 6), searchDeezer(shorter, 6)]);
    extra = [...s2, ...d2];
  }

  const seen = new Set<string>();
  const merged: Track[] = [];
  const isDup = (t: Track): boolean => {
    for (const m of merged) {
      const titleSim = fuzzyScore(t.title, m.title);
      const artistSim = fuzzyScore(t.artist, m.artist);
      if (titleSim >= 4 && artistSim >= 1.5) return true;
    }
    return false;
  };
  const push = (list: Track[]) => {
    for (const t of list) {
      const key = `${t.title.toLowerCase()}::${t.artist.toLowerCase()}`;
      if (seen.has(key)) continue;
      if (isDup(t)) continue;
      seen.add(key);
      merged.push(t);
      if (merged.length >= limit * 2) return;
    }
  };
  // Deezer first (popularity-ranked), then others.
  push(deezer);
  push(saavn);
  push(audius);
  push(itunes);
  push(extra);

  return { tracks: merged.slice(0, limit * 2), playlists: [] };
}

export async function apiSearch(query: string, limit = 12): Promise<Track[]> {
  return (await apiSearchAll(query, limit)).tracks;
}

// Back-compat shims for callers that still import these names.
export async function apiRadio(_id: string): Promise<Track[]> {
  // Serverless: derive neighbours by searching the artist/title instead.
  return [];
}

export async function apiTrack(_id: string): Promise<Track> {
  throw new ApiClientError('Not available in serverless mode.', 'NOT_AVAILABLE', 404, false);
}

/* ------------------------------------------------------------------ */
/* CORS proxies for scraping public pages (Spotify / YouTube playlists)  */
/* ------------------------------------------------------------------ */

const CORS_PROXIES = [
  (u: string) => `https://corsproxy.io/?${encodeURIComponent(u)}`,
  (u: string) => `https://api.allorigins.win/raw?url=${encodeURIComponent(u)}`,
];

async function fetchThroughProxy(url: string): Promise<string | null> {
  for (const make of CORS_PROXIES) {
    try {
      const res = await fetch(make(url), { cache: 'no-store' });
      if (res.ok) {
        const text = await res.text();
        if (text && text.length > 200) return text;
      }
    } catch {
      // try next proxy
    }
  }
  return null;
}

function extractSpotifyPlaylistId(rawUrl: string): string | null {
  const m = rawUrl.match(/playlist\/([A-Za-z0-9]+)/);
  return m ? m[1] : null;
}

function extractYouTubePlaylistId(rawUrl: string): string | null {
  try {
    const u = new URL(rawUrl);
    if (u.searchParams.get('list')) return u.searchParams.get('list');
    // YouTube Music shares the same list param.
    const v = u.searchParams.get('playlist');
    if (v) return v;
  } catch {
    // fall through
  }
  const m = rawUrl.match(/[?&]list=([A-Za-z0-9_-]+)/);
  if (m) return m[1];
  const m2 = rawUrl.match(/playlist\/([A-Za-z0-9_-]+)/);
  return m2 ? m2[1] : null;
}

/** Public Spotify chart playlists (no login, no API key). */
export const SPOTIFY_CHARTS: Array<{ title: string; url: string }> = [
  { title: 'Top 50 Global', url: 'https://open.spotify.com/playlist/37i9dQZEVXbMDoHDw3fthm' },
  { title: 'Top 50 India', url: 'https://open.spotify.com/playlist/37i9dQZEVXbLZ52XmnySJx' },
  { title: 'Viral 50 Global', url: 'https://open.spotify.com/playlist/37i9dQZEVXbLiRSasKsNU9' },
  { title: "Today's Top Hits", url: 'https://open.spotify.com/playlist/37i9dQZF1DXcBWIGoYBM5M' },
];

function parseSpotifyEntries(html: string): { title: string; entries: Array<{ title: string; artist: string; query: string }> } {
  const entries: Array<{ title: string; artist: string; query: string }> = [];
  let playlistTitle = 'Spotify playlist';
  // __NEXT_DATA__ JSON
  const nextDataMatch = html.match(/<script id="__NEXT_DATA__"[^>]*>([\s\S]*?)<\/script>/);
  if (nextDataMatch) {
    try {
      const json = JSON.parse(nextDataMatch[1]);
      // walk for tracks
      const tracks =
        json?.props?.pageProps?.state?.data?.entity?.tracks?.items ||
        json?.props?.pageProps?.data?.entity?.tracks?.items ||
        [];
      for (const it of tracks) {
        const t = it?.track || it;
        const name = t?.name;
        const artists = (t?.artists || []).map((a: { name?: string }) => a?.name).filter(Boolean).join(', ');
        if (name) {
          entries.push({ title: name, artist: artists || 'Spotify', query: `${name} ${artists}`.trim() });
        }
      }
      const name = json?.props?.pageProps?.state?.data?.entity?.name || json?.props?.pageProps?.data?.entity?.name;
      if (name) playlistTitle = name;
    } catch {
      // fall through to regex
    }
  }
  if (entries.length === 0) {
    // regex fallback: scan for track objects embedded anywhere
    const ogTitle = html.match(/<meta property="og:title" content="([^"]+)"/);
    if (ogTitle) playlistTitle = ogTitle[1];
    const re = /"name":"([^"]{1,120})"[^}]{0,400}"artists":\[\{"name":"([^"]{1,80})"/g;
    let m: RegExpExecArray | null;
    while ((m = re.exec(html)) !== null) {
      const name = m[1];
      const artist = m[2];
      if (name && !entries.some((e) => e.title === name)) {
        entries.push({ title: name, artist: artist || 'Spotify', query: `${name} ${artist}`.trim() });
      }
      if (entries.length > 100) break;
    }
    // looser fallback: any "track" name
    if (entries.length === 0) {
      const re2 = /"track"[^}]*"name":"([^"]{1,120})"/g;
      let m2: RegExpExecArray | null;
      while ((m2 = re2.exec(html)) !== null) {
        const name = m2[1];
        if (name && !entries.some((e) => e.title === name)) {
          entries.push({ title: name, artist: 'Spotify', query: name });
        }
        if (entries.length > 100) break;
      }
    }
  }
  return { title: playlistTitle, entries };
}

function parseYouTubePlaylistEntries(html: string): { title: string; entries: Array<{ title: string; artist: string; query: string }> } {
  const entries: Array<{ title: string; artist: string; query: string }> = [];
  let playlistTitle = 'YouTube playlist';
  const titleMatch = html.match(/<title>([^<]+)<\/title>/);
  if (titleMatch) playlistTitle = titleMatch[1].replace(/ - YouTube$/, '').trim();

  // Extract video titles from ytInitialData
  const initMatch = html.match(/ytInitialData\s*=\s*({[\s\S]*?});/);
  if (initMatch) {
    try {
      const json = JSON.parse(initMatch[1]);
      const contents =
        json?.contents?.twoColumnBrowseResultsRenderer?.tabs?.[0]?.tabRenderer?.content?.sectionListRenderer?.contents?.[0]?.itemSectionRenderer?.contents?.[0]?.playlistVideoListRenderer?.contents || [];
      for (const c of contents) {
        const v = c?.playlistVideoRenderer;
        if (!v) continue;
        const title = v?.title?.runs?.[0]?.text || v?.title?.simpleText;
        if (!title) continue;
        // artist often in shortBylineText
        const artist = v?.shortBylineText?.runs?.[0]?.text || '';
        entries.push({ title, artist: artist || 'YouTube', query: `${title} ${artist}`.trim() });
      }
    } catch {
      // fall through
    }
  }
  // fallback regex for video titles
  if (entries.length === 0) {
    const re = /"title":\{"runs":\[\{"text":"([^"]+)"/g;
    let m: RegExpExecArray | null;
    while ((m = re.exec(html)) !== null) {
      const t = m[1];
      if (t && t.length < 200) entries.push({ title: t, artist: 'YouTube', query: t });
      if (entries.length > 80) break;
    }
  }
  return { title: playlistTitle, entries };
}

export async function apiPlaylist(rawUrl: string): Promise<PlaylistImportResponse> {
  const url = rawUrl.trim();
  if (!url) throw new ApiClientError('Paste a playlist link first.', 'BAD_PLAYLIST_URL', 400, false);

  const spId = extractSpotifyPlaylistId(url);
  if (spId) {
    const embedUrl = `https://open.spotify.com/embed/playlist/${spId}`;
    const html = await fetchThroughProxy(embedUrl);
    if (!html) throw new ApiClientError('Could not read this Spotify playlist. Check that it is public.', 'PLAYLIST_UNREADABLE', 404, false);
    const { title, entries } = parseSpotifyEntries(html);
    if (entries.length === 0) {
      // try the full page
      const html2 = await fetchThroughProxy(`https://open.spotify.com/playlist/${spId}`);
      if (html2) {
        const r = parseSpotifyEntries(html2);
        if (r.entries.length > 0) {
          const mapped: PlaylistEntry[] = r.entries.map((e) => ({ title: e.title, artist: e.artist, query: e.query }));
          return { ok: true, source: 'spotify', title: r.title, entries: mapped };
        }
      }
      throw new ApiClientError('No songs were found in this Spotify playlist.', 'PLAYLIST_EMPTY', 404, false);
    }
    const mapped: PlaylistEntry[] = entries.map((e) => ({ title: e.title, artist: e.artist, query: e.query }));
    return { ok: true, source: 'spotify', title, entries: mapped };
  }

  const ytId = extractYouTubePlaylistId(url);
  if (ytId) {
    const pageUrl = `https://www.youtube.com/playlist?list=${ytId}`;
    const html = await fetchThroughProxy(pageUrl);
    if (!html) throw new ApiClientError('Could not read this YouTube playlist. Check that it is public.', 'PLAYLIST_UNREADABLE', 404, false);
    const { title, entries } = parseYouTubePlaylistEntries(html);
    if (entries.length === 0) throw new ApiClientError('No songs were found in this playlist.', 'PLAYLIST_EMPTY', 404, false);
    // Convert to tracks? The PlaylistImport flow expects source youtube with tracks OR spotify with entries.
    // We return spotify-style entries so they get resolved via search into playable tracks.
    const mapped: PlaylistEntry[] = entries.map((e) => ({ title: e.title, artist: e.artist, query: e.query }));
    return { ok: true, source: 'spotify', title, entries: mapped };
  }

  throw new ApiClientError('That does not look like a playlist link.', 'BAD_PLAYLIST_URL', 400, false);
}


export function streamUrlFor(_id: string): string {
  return '';
}
