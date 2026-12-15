import http from 'node:http';
import https from 'node:https';
import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import { fileURLToPath } from 'node:url';
import { Readable } from 'node:stream';
import { pipeline } from 'node:stream/promises';

import { resolveYtDlp } from './ytdlp.js';
import {
  getRadio,
  getVideoInfo,
  invalidateAudio,
  isValidVideoId,
  resolveAudio,
  searchPlaylists,
  searchYouTube,
} from './youtube.js';
import { getPlaylist, PlaylistError } from './playlist.js';
import { getLyrics } from './lyrics.js';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const DIST_DIR = path.resolve(__dirname, '..', 'dist');

const PORT = Number(process.env.PORT) || 8787;
const HOST = process.env.HOST || '0.0.0.0';

const MIME = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.mjs': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.webmanifest': 'application/manifest+json; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.webp': 'image/webp',
  '.ico': 'image/x-icon',
  '.woff2': 'font/woff2',
  '.woff': 'font/woff',
  '.txt': 'text/plain; charset=utf-8',
  '.map': 'application/json; charset=utf-8',
};

class ApiError extends Error {
  constructor(status, code, message) {
    super(message);
    this.status = status;
    this.code = code;
  }
}

function setCommonHeaders(res) {
  res.setHeader('X-Content-Type-Options', 'nosniff');
  res.setHeader('Referrer-Policy', 'strict-origin-when-cross-origin');
}

function setApiHeaders(res) {
  res.setHeader('Access-Control-Allow-Origin', '*');
  res.setHeader('Access-Control-Allow-Methods', 'GET, HEAD, OPTIONS');
  res.setHeader('Access-Control-Allow-Headers', 'Range, Content-Type');
  res.setHeader('Access-Control-Expose-Headers', 'Content-Length, Content-Range, Accept-Ranges, Content-Type');
}

function sendJson(res, status, payload) {
  if (res.headersSent) return;
  const body = JSON.stringify(payload);
  res.statusCode = status;
  res.setHeader('Content-Type', 'application/json; charset=utf-8');
  res.setHeader('Content-Length', Buffer.byteLength(body));
  res.setHeader('Cache-Control', 'no-store');
  setApiHeaders(res);
  res.end(body);
}

function sendApiError(res, status, code, message) {
  sendJson(res, status, { ok: false, error: { code, message } });
}

function translateYtDlpError(error) {
  const code = error?.code;
  if (code === 'YTDLP_MISSING') {
    return new ApiError(
      503,
      'YTDLP_MISSING',
      'yt-dlp is not installed on the server. Install it, then press Try again.',
    );
  }
  if (code === 'YTDLP_TIMEOUT') {
    return new ApiError(504, 'YTDLP_TIMEOUT', 'YouTube took too long to answer. Try again.');
  }
  if (code === 'BAD_ID') return new ApiError(400, 'BAD_ID', error.message);
  if (code === 'LIVE_STREAM') return new ApiError(422, 'LIVE_STREAM', error.message);
  const message = String(error?.message || 'YouTube could not answer that request.');
  if (/sign in|not a bot|confirm you/i.test(message)) {
    return new ApiError(
      502,
      'YOUTUBE_BLOCKED',
      'YouTube asked this machine to sign in. Try again, update yt-dlp, or play a song from this phone.',
    );
  }
  if (/unavailable|private|removed|does not exist/i.test(message)) {
    return new ApiError(404, 'NOT_AVAILABLE', 'That video is not available to play.');
  }
  return new ApiError(502, 'YOUTUBE_FAILED', message || 'YouTube could not answer that request.');
}

function asyncRoute(handler) {
  return (req, res) => {
    Promise.resolve(handler(req, res)).catch((error) => {
      if (res.headersSent) {
        res.destroy();
        return;
      }
      if (error instanceof ApiError) {
        sendApiError(res, error.status, error.code, error.message);
      } else {
        const translated = translateYtDlpError(error);
        sendApiError(res, translated.status, translated.code, translated.message);
      }
    });
  };
}

async function handleHealth(req, res) {
  const info = await resolveYtDlp();
  sendJson(res, 200, {
    ok: Boolean(info),
    ytdlp: Boolean(info),
    version: info?.version ?? null,
    message: info ? 'The listening room is online.' : 'The server is up, but yt-dlp is missing.',
    time: Date.now(),
  });
}

async function handleSearch(req, res, url) {
  const q = String(url.searchParams.get('q') || '').trim();
  if (!q) throw new ApiError(400, 'EMPTY_QUERY', 'Type a song, artist, or search first.');
  if (q.length > 120) throw new ApiError(400, 'QUERY_TOO_LONG', 'Keep the search under 120 characters.');
  const limit = Math.min(Math.max(Number(url.searchParams.get('limit')) || 12, 1), 20);
  try {
    const [tracks, playlists] = await Promise.all([
      searchYouTube(q, limit),
      searchPlaylists(q, Math.min(limit, 6)),
    ]);
    sendJson(res, 200, { ok: true, query: q, tracks, playlists });
  } catch (error) {
    throw translateYtDlpError(error);
  }
}

async function handlePlaylist(req, res, url) {
  const raw = String(url.searchParams.get('url') || '').trim();
  if (!raw) throw new ApiError(400, 'EMPTY_PLAYLIST', 'Paste a playlist link first.');
  if (raw.length > 600) throw new ApiError(400, 'PLAYLIST_URL_TOO_LONG', 'That link is too long. Paste the playlist link itself.');
  try {
    const playlist = await getPlaylist(raw);
    sendJson(res, 200, { ok: true, ...playlist });
  } catch (error) {
    if (error instanceof PlaylistError) throw new ApiError(error.status, error.code, error.message);
    throw translateYtDlpError(error);
  }
}

async function handleLyrics(req, res, url) {
  const title = String(url.searchParams.get('title') || '').trim().slice(0, 220);
  const artist = String(url.searchParams.get('artist') || '').trim().slice(0, 160);
  const duration = Number(url.searchParams.get('duration')) || 0;
  if (!title) {
    sendJson(res, 200, { ok: true, lyrics: null });
    return;
  }
  try {
    const lyrics = await getLyrics({ title, artist, duration });
    sendJson(res, 200, { ok: true, lyrics });
  } catch {
    // Lyrics are optional. Never let them break playback.
    sendJson(res, 200, { ok: true, lyrics: null });
  }
}

async function handleTrack(req, res, id) {
  if (!isValidVideoId(id)) throw new ApiError(400, 'BAD_ID', 'That is not a valid YouTube video id.');
  try {
    const track = await getVideoInfo(id);
    sendJson(res, 200, { ok: true, track });
  } catch (error) {
    throw translateYtDlpError(error);
  }
}

async function handleRadio(req, res, id) {
  if (!isValidVideoId(id)) throw new ApiError(400, 'BAD_ID', 'That is not a valid YouTube video id.');
  try {
    const tracks = await getRadio(id, 10);
    sendJson(res, 200, { ok: true, tracks });
  } catch (error) {
    throw translateYtDlpError(error);
  }
}

const UPSTREAM_HEADERS = {
  'User-Agent':
    'Mozilla/5.0 (Linux; Android 14; Pixel 7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/126.0 Mobile Safari/537.36',
  Accept: '*/*',
  'Accept-Encoding': 'identity',
};

async function fetchUpstreamAudio(audioUrl, req, signal) {
  const headers = { ...UPSTREAM_HEADERS };
  if (req.headers.range) headers.Range = req.headers.range;
  return fetch(audioUrl, {
    method: req.method === 'HEAD' ? 'HEAD' : 'GET',
    headers,
    redirect: 'follow',
    signal,
  });
}

async function handleStream(req, res, id) {
  if (!isValidVideoId(id)) throw new ApiError(400, 'BAD_ID', 'That is not a valid YouTube video id.');

  let audioUrl;
  try {
    audioUrl = await resolveAudio(id);
  } catch (error) {
    throw translateYtDlpError(error);
  }

  const controller = new AbortController();
  const headerTimer = setTimeout(() => controller.abort(), 20000);
  let upstream = null;
  let lastError = null;

  for (let attempt = 0; attempt < 2; attempt += 1) {
    try {
      upstream = await fetchUpstreamAudio(audioUrl, req, controller.signal);
      if ((upstream.status === 403 || upstream.status === 410) && attempt === 0) {
        // Stream URLs expire. Resolve a fresh one and try once more.
        upstream.body?.cancel?.().catch(() => {});
        invalidateAudio(id);
        audioUrl = await resolveAudio(id, { force: true });
        continue;
      }
      break;
    } catch (error) {
      lastError = error;
      break;
    }
  }
  clearTimeout(headerTimer);

  if (!upstream) {
    if (lastError?.name === 'AbortError') {
      throw new ApiError(504, 'STREAM_TIMEOUT', 'The audio stream took too long to start. Try again.');
    }
    throw new ApiError(502, 'STREAM_FAILED', 'The audio stream could not be reached. Try again.');
  }

  if (!upstream.ok) {
    upstream.body?.cancel?.().catch(() => {});
    throw new ApiError(
      502,
      'STREAM_FAILED',
      'YouTube would not send this audio stream. Try another track or update yt-dlp.',
    );
  }

  setCommonHeaders(res);
  setApiHeaders(res);
  res.statusCode = upstream.status;
  res.setHeader('Content-Type', upstream.headers.get('content-type') || 'audio/mp4');
  res.setHeader('Cache-Control', 'no-store');
  res.setHeader('Accept-Ranges', upstream.headers.get('accept-ranges') || 'bytes');
  const contentLength = upstream.headers.get('content-length');
  const contentRange = upstream.headers.get('content-range');
  if (contentLength) res.setHeader('Content-Length', contentLength);
  if (contentRange) res.setHeader('Content-Range', contentRange);
  if (req.method === 'HEAD' || !upstream.body) {
    res.end();
    return;
  }

  const stream = Readable.fromWeb(upstream.body);
  const abort = () => {
    controller.abort();
    stream.destroy();
  };
  req.once('close', abort);
  try {
    await pipeline(stream, res);
  } catch {
    // The listener skipped, seeked, or closed the tab. Nothing to report.
  } finally {
    req.off('close', abort);
  }
}

function serveStatic(req, res, url) {
  if (req.method !== 'GET' && req.method !== 'HEAD') {
    res.statusCode = 405;
    res.setHeader('Allow', 'GET, HEAD');
    res.end('Method not allowed');
    return;
  }

  let pathname;
  try {
    pathname = decodeURIComponent(url.pathname);
  } catch {
    res.statusCode = 400;
    res.end('Bad request');
    return;
  }

  const relative = pathname.replace(/^\/+/, '');
  let filePath = path.resolve(DIST_DIR, relative || 'index.html');
  if (!filePath.startsWith(DIST_DIR + path.sep) && filePath !== DIST_DIR) {
    res.statusCode = 403;
    res.end('Forbidden');
    return;
  }

  let stat = null;
  try {
    stat = fs.statSync(filePath);
  } catch {
    stat = null;
  }

  if (!stat || stat.isDirectory()) {
    if (path.extname(relative)) {
      res.statusCode = 404;
      res.setHeader('Content-Type', 'text/plain; charset=utf-8');
      res.end('Not found');
      return;
    }
    filePath = path.join(DIST_DIR, 'index.html');
    try {
      stat = fs.statSync(filePath);
    } catch {
      res.statusCode = 503;
      res.setHeader('Content-Type', 'text/plain; charset=utf-8');
      res.end('Afterglow is not built yet. Run "npm run build" first, or use "npm run dev".');
      return;
    }
  }

  const ext = path.extname(filePath).toLowerCase();
  const isAsset = relative.startsWith('assets/');
  const isFresh = path.basename(filePath) === 'index.html' || path.basename(filePath) === 'sw.js';

  setCommonHeaders(res);
  res.statusCode = 200;
  res.setHeader('Content-Type', MIME[ext] || 'application/octet-stream');
  res.setHeader('Content-Length', stat.size);
  res.setHeader(
    'Cache-Control',
    isFresh ? 'no-cache' : isAsset ? 'public, max-age=31536000, immutable' : 'public, max-age=3600',
  );
  if (ext === '.webmanifest') res.setHeader('Content-Type', 'application/manifest+json; charset=utf-8');

  if (req.method === 'HEAD') {
    res.end();
    return;
  }
  const stream = fs.createReadStream(filePath);
  stream.on('error', () => {
    if (!res.headersSent) res.statusCode = 500;
    res.destroy();
  });
  stream.pipe(res);
}

async function handleRequest(req, res) {
  let url;
  try {
    url = new URL(req.url || '/', `http://${req.headers.host || 'localhost'}`);
  } catch {
    res.statusCode = 400;
    res.end('Bad request');
    return;
  }

  if (url.pathname.startsWith('/api/')) {
    if (req.method === 'OPTIONS') {
      setApiHeaders(res);
      res.statusCode = 204;
      res.end();
      return;
    }
    if (req.method !== 'GET' && req.method !== 'HEAD') {
      sendApiError(res, 405, 'METHOD_NOT_ALLOWED', 'This server only reads.');
      return;
    }
    setCommonHeaders(res);

    if (url.pathname === '/api/health') return asyncRoute(handleHealth)(req, res);
    if (url.pathname === '/api/search') return asyncRoute((rq, rs) => handleSearch(rq, rs, url))(req, res);
    if (url.pathname === '/api/playlist') return asyncRoute((rq, rs) => handlePlaylist(rq, rs, url))(req, res);
    if (url.pathname === '/api/lyrics') return asyncRoute((rq, rs) => handleLyrics(rq, rs, url))(req, res);

    const trackMatch = url.pathname.match(/^\/api\/track\/([^/]+)$/);
    if (trackMatch) return asyncRoute((rq, rs) => handleTrack(rq, rs, trackMatch[1]))(req, res);

    const radioMatch = url.pathname.match(/^\/api\/radio\/([^/]+)$/);
    if (radioMatch) return asyncRoute((rq, rs) => handleRadio(rq, rs, radioMatch[1]))(req, res);

    const streamMatch = url.pathname.match(/^\/api\/stream\/([^/]+)$/);
    if (streamMatch) return asyncRoute((rq, rs) => handleStream(rq, rs, streamMatch[1]))(req, res);

    sendApiError(res, 404, 'NOT_FOUND', 'Unknown API route.');
    return;
  }

  serveStatic(req, res, url);
}

function localAddresses() {
  const list = [];
  for (const entries of Object.values(os.networkInterfaces())) {
    for (const entry of entries || []) {
      if (entry.family === 'IPv4' && !entry.internal) list.push(entry.address);
    }
  }
  return list;
}

let key = null;
let cert = null;
if (process.env.TLS_KEY && process.env.TLS_CERT) {
  key = fs.readFileSync(path.resolve(process.env.TLS_KEY));
  cert = fs.readFileSync(path.resolve(process.env.TLS_CERT));
}

const server = key && cert ? https.createServer({ key, cert }, handleRequest) : http.createServer(handleRequest);
const scheme = key && cert ? 'https' : 'http';

server.on('clientError', (_error, socket) => {
  socket.destroy();
});

process.on('unhandledRejection', (error) => {
  console.error('[afterglow] unhandled rejection:', error);
});

resolveYtDlp().then((info) => {
  server.listen(PORT, HOST, () => {
    const addresses = localAddresses();
    console.log('');
    console.log('  AFTERGLOW is listening');
    console.log(`  This machine:   ${scheme}://localhost:${PORT}`);
    for (const address of addresses) console.log(`  On your Wi-Fi:  ${scheme}://${address}:${PORT}`);
    console.log(`  yt-dlp:         ${info ? `${info.version} (${info.bin})` : 'NOT FOUND — local files still work'}`);
    console.log(`  App files:      ${fs.existsSync(path.join(DIST_DIR, 'index.html')) ? 'dist/ found' : 'dist/ missing — run npm run build'}`);
    console.log('');
  });
});

server.on('error', (error) => {
  if (error.code === 'EADDRINUSE') {
    console.error(`[afterglow] Port ${PORT} is already in use. Stop the other server or run with PORT=8788.`);
  } else {
    console.error('[afterglow] Server error:', error);
  }
  process.exitCode = 1;
});
