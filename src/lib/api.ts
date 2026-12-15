import type {
  BackendState,
  LyricsResult,
  PlaylistImportResponse,
  PlaylistSummary,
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

interface ApiEnvelope<T> {
  ok: boolean;
  error?: { code?: string; message?: string };
  tracks?: T;
  playlists?: PlaylistSummary[];
}

function resolveApiBase(): string {
  const envBase = (import.meta as { env?: Record<string, string> }).env?.VITE_API_BASE;
  if (typeof envBase === 'string' && envBase.trim()) {
    return envBase.trim().replace(/\/+$/, '');
  }
  try {
    const qp = new URLSearchParams(window.location.search).get('api');
    if (qp && qp.trim()) {
      const value = qp.trim().replace(/\/+$/, '');
      try {
        localStorage.setItem('afterglow_api_base', value);
      } catch {
        // Ignore storage errors.
      }
      return value;
    }
  } catch {
    // Ignore URL parsing errors.
  }
  try {
    const stored = localStorage.getItem('afterglow_api_base');
    if (stored && stored.trim()) return stored.trim().replace(/\/+$/, '');
  } catch {
    // Ignore storage errors.
  }
  return '';
}

export const API_BASE = resolveApiBase();

function apiUrl(path: string): string {
  const normalized = path.startsWith('/') ? path : `/${path}`;
  return API_BASE ? `${API_BASE}${normalized}` : normalized;
}

async function requestJson<T>(path: string, timeoutMs: number): Promise<T> {
  const controller = new AbortController();
  const timer = window.setTimeout(() => controller.abort(), timeoutMs);
  let response: Response;
  try {
    response = await fetch(apiUrl(path), {
      signal: controller.signal,
      headers: { Accept: 'application/json' },
      cache: 'no-store',
    });
  } catch {
    window.clearTimeout(timer);
    throw new ApiClientError('The listening room server did not answer.', 'UNREACHABLE', 0, true);
  }
  window.clearTimeout(timer);

  const contentType = response.headers.get('content-type') || '';
  let data: ApiEnvelope<T> | null = null;
  if (contentType.includes('json')) {
    try {
      data = (await response.json()) as ApiEnvelope<T>;
    } catch {
      data = null;
    }
  }

  if (!response.ok || !data || data.ok === false) {
    if (data?.error?.code) {
      throw new ApiClientError(
        data.error.message || 'The server could not do that.',
        data.error.code,
        response.status,
        false,
      );
    }
    throw new ApiClientError('The listening room server cannot be reached.', 'UNREACHABLE', response.status, true);
  }
  return data as unknown as T;
}

/** Never throws: returns a backend state the UI can show in plain words. */
export async function checkHealth(): Promise<BackendState> {
  const controller = new AbortController();
  const timer = window.setTimeout(() => controller.abort(), 4500);
  try {
    const response = await fetch(apiUrl('/api/health'), {
      signal: controller.signal,
      headers: { Accept: 'application/json' },
      cache: 'no-store',
    });
    window.clearTimeout(timer);
    if (!response.ok) {
      return { status: 'offline', checkedAt: Date.now() };
    }
    const data = (await response.json()) as {
      ok?: boolean;
      ytdlp?: boolean;
      version?: string | null;
      message?: string;
    };
    if (data.ytdlp && data.ok) {
      return { status: 'online', version: data.version, checkedAt: Date.now() };
    }
    return {
      status: 'degraded',
      version: data.version ?? null,
      message: data.message || 'yt-dlp is missing on the server.',
      checkedAt: Date.now(),
    };
  } catch {
    window.clearTimeout(timer);
    return { status: 'offline', checkedAt: Date.now() };
  }
}

export async function apiSearchAll(query: string, limit = 12): Promise<SearchResults> {
  const params = new URLSearchParams({ q: query, limit: String(limit) });
  const data = await requestJson<SearchResults>(`/api/search?${params.toString()}`, 50000);
  return {
    tracks: Array.isArray(data.tracks) ? data.tracks : [],
    playlists: Array.isArray(data.playlists) ? data.playlists : [],
  };
}

export async function apiSearch(query: string, limit = 12): Promise<Track[]> {
  return (await apiSearchAll(query, limit)).tracks;
}

export async function apiPlaylist(rawUrl: string): Promise<PlaylistImportResponse> {
  const params = new URLSearchParams({ url: rawUrl });
  return requestJson<PlaylistImportResponse>(`/api/playlist?${params.toString()}`, 90000);
}

export async function apiLyrics(params: {
  title: string;
  artist: string;
  duration: number;
}): Promise<LyricsResult | null> {
  const query = new URLSearchParams({
    title: params.title,
    artist: params.artist,
    duration: String(Math.round(params.duration || 0)),
  });
  const data = await requestJson<{ lyrics: LyricsResult | null }>(`/api/lyrics?${query.toString()}`, 12000);
  return data.lyrics ?? null;
}

export async function apiRadio(videoId: string): Promise<Track[]> {
  const data = await requestJson<{ tracks: Track[] }>(`/api/radio/${encodeURIComponent(videoId)}`, 50000);
  return data.tracks ?? [];
}

export async function apiTrack(videoId: string): Promise<Track> {
  const data = await requestJson<{ track: Track }>(`/api/track/${encodeURIComponent(videoId)}`, 40000);
  return data.track;
}

export function streamUrlFor(videoId: string): string {
  return apiUrl(`/api/stream/${encodeURIComponent(videoId)}`);
}
