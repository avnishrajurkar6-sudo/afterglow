import type {
  BackendState,
  LyricsResult,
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

export async function checkHealth(): Promise<BackendState> {
  return { status: 'online', version: 'serverless', checkedAt: Date.now() };
}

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

interface AudiusTrack {
  id: string;
  title: string;
  user?: { name?: string };
  duration?: number;
  artwork?: { '480x480'?: string; '150x150'?: string };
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

export async function apiSearchAll(query: string, limit = 12): Promise<SearchResults> {
  const clean = query.trim();
  if (!clean) return { tracks: [], playlists: [] };

  const perSource = Math.max(4, Math.ceil(limit / 2));
  const [saavn, itunes, audius] = await Promise.all([
    searchJioSaavn(clean, limit),
    searchITunes(clean, perSource),
    searchAudius(clean, perSource),
  ]);

  const seen = new Set<string>();
  const merged: Track[] = [];
  const push = (list: Track[]) => {
    for (const t of list) {
      const key = `${t.title.toLowerCase()}::${t.artist.toLowerCase()}`;
      if (seen.has(key)) continue;
      seen.add(key);
      merged.push(t);
      if (merged.length >= limit) return;
    }
  };
  push(saavn);
  push(audius);
  push(itunes);

  return { tracks: merged.slice(0, limit), playlists: [] };
}

export async function apiSearch(query: string, limit = 12): Promise<Track[]> {
  return (await apiSearchAll(query, limit)).tracks;
}

export async function apiRadio(_id: string): Promise<Track[]> {
  return [];
}

export async function apiTrack(_id: string): Promise<Track> {
  throw new ApiClientError('Not available in serverless mode.', 'NOT_AVAILABLE', 404, false);
}

export async function apiPlaylist(_rawUrl: string): Promise<PlaylistImportResponse> {
  throw new ApiClientError('Playlist import needs a server. Paste songs manually.', 'NOT_AVAILABLE', 404, false);
}

export function streamUrlFor(_id: string): string {
  return '';
}
