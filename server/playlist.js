import { runYtDlp } from './ytdlp.js';
import { isPlayableEntry, toTrack } from './youtube.js';

const MAX_TRACKS = 50;
const BROWSER_HEADERS = {
  'User-Agent':
    'Mozilla/5.0 (Linux; Android 14; Pixel 7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/126.0 Mobile Safari/537.36',
  'Accept-Language': 'en-US,en;q=0.9',
  Accept: 'text/html,application/xhtml+xml',
};

export class PlaylistError extends Error {
  constructor(code, message, status = 422) {
    super(message);
    this.code = code;
    this.status = status;
  }
}

function unreadable() {
  return new PlaylistError(
    'PLAYLIST_UNREADABLE',
    'Could not read this playlist. Check that it is public, then try again.',
  );
}

function parseTarget(raw) {
  let url;
  try {
    url = new URL(String(raw || '').trim());
  } catch {
    throw new PlaylistError('BAD_PLAYLIST_URL', 'Paste a YouTube, YouTube Music or Spotify playlist link.', 400);
  }
  if (url.protocol !== 'https:' && url.protocol !== 'http:') {
    throw new PlaylistError('BAD_PLAYLIST_URL', 'Paste a YouTube, YouTube Music or Spotify playlist link.', 400);
  }
  const host = url.hostname.toLowerCase().replace(/^www\./, '');
  if (['youtube.com', 'm.youtube.com', 'music.youtube.com', 'youtu.be'].includes(host)) {
    const list = url.searchParams.get('list');
    if (!list) {
      throw new PlaylistError('BAD_PLAYLIST_URL', 'That YouTube link has no playlist in it. Copy the playlist link.', 400);
    }
    return { source: 'youtube', url: `https://www.youtube.com/playlist?list=${encodeURIComponent(list)}` };
  }
  if (host === 'open.spotify.com' || host === 'spotify.link') {
    return { source: 'spotify', url };
  }
  throw new PlaylistError('BAD_PLAYLIST_URL', 'Paste a YouTube, YouTube Music or Spotify playlist link.', 400);
}

async function readYouTubePlaylist(url) {
  let stdout;
  try {
    stdout = await runYtDlp(
      [
        url,
        '--flat-playlist',
        '--dump-single-json',
        '--no-warnings',
        '--playlist-end',
        String(MAX_TRACKS),
        '--socket-timeout',
        '15',
      ],
      { timeout: 75000, maxBuffer: 60 * 1024 * 1024 },
    );
  } catch (error) {
    if (error?.code === 'YTDLP_TIMEOUT') {
      throw new PlaylistError('PLAYLIST_TIMEOUT', 'YouTube took too long to read this playlist. Try again.', 504);
    }
    throw unreadable();
  }

  let info;
  try {
    info = JSON.parse(stdout);
  } catch {
    throw unreadable();
  }
  const entries = Array.isArray(info?.entries) ? info.entries : [];
  const seen = new Set();
  const tracks = [];
  for (const entry of entries) {
    if (!isPlayableEntry(entry)) continue;
    const track = toTrack(entry, { addedAt: Date.now() });
    if (seen.has(track.id)) continue;
    seen.add(track.id);
    tracks.push(track);
    if (tracks.length >= MAX_TRACKS) break;
  }
  if (tracks.length === 0) {
    throw new PlaylistError('PLAYLIST_EMPTY', 'This playlist has no playable songs.', 422);
  }
  return {
    source: 'youtube',
    title: String(info?.title || 'YouTube playlist').trim().slice(0, 180),
    tracks,
  };
}

async function resolveSpotifyPlaylistId(url) {
  let target = url;
  if (target.hostname.toLowerCase() === 'spotify.link') {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 12000);
    try {
      const response = await fetch(target.href, {
        headers: BROWSER_HEADERS,
        redirect: 'manual',
        signal: controller.signal,
      });
      const location = response.headers.get('location');
      response.body?.cancel?.().catch(() => {});
      if (!location) throw unreadable();
      target = new URL(location, target.href);
    } catch {
      throw unreadable();
    } finally {
      clearTimeout(timer);
    }
  }
  const host = target.hostname.toLowerCase().replace(/^www\./, '');
  if (host !== 'open.spotify.com') throw unreadable();
  const match = target.pathname.match(/\/playlist\/([A-Za-z0-9]+)/);
  if (!match) throw unreadable();
  return match[1];
}

async function readSpotifyPlaylist(url) {
  const id = await resolveSpotifyPlaylistId(url);
  const embedUrl = `https://open.spotify.com/embed/playlist/${id}`;
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 15000);
  let html;
  try {
    const response = await fetch(embedUrl, {
      headers: BROWSER_HEADERS,
      redirect: 'follow',
      signal: controller.signal,
    });
    if (!response.ok) throw unreadable();
    html = await response.text();
  } catch (error) {
    if (error instanceof PlaylistError) throw error;
    throw unreadable();
  } finally {
    clearTimeout(timer);
  }

  let data;
  const match = html.match(/<script id="__NEXT_DATA__" type="application\/json">([\s\S]*?)<\/script>/);
  if (!match) throw unreadable();
  try {
    data = JSON.parse(match[1]);
  } catch {
    throw unreadable();
  }
  const entity = data?.props?.pageProps?.state?.data?.entity;
  const trackList = Array.isArray(entity?.trackList) ? entity.trackList : [];
  const entries = [];
  for (const item of trackList) {
    if (!item || !item.title) continue;
    if (item.entityType && item.entityType !== 'track') continue;
    const title = String(item.title).trim();
    const artist = String(item.subtitle || '')
      .split(',')[0]
      .trim();
    if (!title) continue;
    entries.push({
      title: title.slice(0, 180),
      artist: artist.slice(0, 160),
      query: `${title} ${artist}`.trim().slice(0, 200),
    });
    if (entries.length >= MAX_TRACKS) break;
  }
  if (entries.length === 0) {
    throw new PlaylistError('PLAYLIST_EMPTY', 'No songs were found in this playlist.', 422);
  }
  return {
    source: 'spotify',
    title: String(entity?.name || entity?.title || 'Spotify playlist').trim().slice(0, 180),
    entries,
  };
}

export async function getPlaylist(rawUrl) {
  const target = parseTarget(rawUrl);
  if (target.source === 'spotify') return readSpotifyPlaylist(target.url);
  return readYouTubePlaylist(target.url);
}
