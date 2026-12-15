import { useEffect, useMemo, useRef, useState } from 'react';
import { useReducedMotion } from 'motion/react';
import type { LyricsResult, Track } from '../types';
import { apiLyrics } from '../lib/api';

const CACHE_KEY = 'afterglow.lyrics.v1';
const MAX_ENTRIES = 120;
const TTL_MS = 1000 * 60 * 60 * 24 * 30;

interface CacheEntry {
  at: number;
  data: LyricsResult;
}

type CacheStore = Record<string, CacheEntry>;

interface LrcLine {
  time: number;
  text: string;
}

function readCache(key: string): LyricsResult | null {
  try {
    const raw = window.localStorage.getItem(CACHE_KEY);
    if (!raw) return null;
    const store = JSON.parse(raw) as CacheStore;
    const hit = store?.[key];
    if (!hit || Date.now() - hit.at > TTL_MS) return null;
    return hit.data;
  } catch {
    return null;
  }
}

function writeCache(key: string, data: LyricsResult) {
  try {
    const raw = window.localStorage.getItem(CACHE_KEY);
    const store = raw ? (JSON.parse(raw) as CacheStore) : {};
    store[key] = { at: Date.now(), data };
    const entries = Object.entries(store);
    if (entries.length > MAX_ENTRIES) {
      entries
        .sort((a, b) => a[1].at - b[1].at)
        .slice(0, entries.length - MAX_ENTRIES)
        .forEach(([oldKey]) => delete store[oldKey]);
    }
    window.localStorage.setItem(CACHE_KEY, JSON.stringify(store));
  } catch {
    // Caching is optional; lyrics still show for this session.
  }
}

function parseLrc(raw: string): LrcLine[] {
  const lines: LrcLine[] = [];
  for (const row of raw.split(/\r?\n/)) {
    const text = row.replace(/\[[^\]]+\]/g, '').trim();
    if (!text) continue;
    const times: number[] = [];
    const pattern = /\[(\d{1,2}):(\d{2})(?:[.:](\d{1,3}))?\]/g;
    let match: RegExpExecArray | null;
    while ((match = pattern.exec(row)) !== null) {
      const minutes = Number(match[1]) || 0;
      const seconds = Number(match[2]) || 0;
      const fraction = match[3] ? Number(`0.${match[3]}`) : 0;
      times.push(minutes * 60 + seconds + fraction);
    }
    for (const time of times) lines.push({ time, text });
  }
  return lines.sort((a, b) => a.time - b.time);
}

interface LyricsPanelProps {
  track: Track;
  currentTime: number;
  onSeek: (seconds: number) => void;
}

export function LyricsPanel({ track, currentTime, onSeek }: LyricsPanelProps) {
  const reduceMotion = useReducedMotion();
  const [lyrics, setLyrics] = useState<LyricsResult | null>(null);
  const [loading, setLoading] = useState(true);
  const listRef = useRef<HTMLDivElement>(null);
  const lineRefs = useRef<Array<HTMLButtonElement | null>>([]);

  const key = `${track.artist.toLowerCase()}::${track.title.toLowerCase()}::${Math.round(track.duration || 0)}`;

  useEffect(() => {
    let cancelled = false;
    setLoading(true);
    setLyrics(null);
    const cached = readCache(key);
    if (cached) {
      setLyrics(cached);
      setLoading(false);
      return;
    }
    apiLyrics({ title: track.title, artist: track.artist, duration: track.duration || 0 })
      .then((found) => {
        if (cancelled) return;
        setLyrics(found);
        if (found) writeCache(key, found);
      })
      .catch(() => {
        if (!cancelled) setLyrics(null);
      })
      .finally(() => {
        if (!cancelled) setLoading(false);
      });
    return () => {
      cancelled = true;
    };
  }, [key, track.title, track.artist, track.duration]);

  const syncedLines = useMemo(
    () => (lyrics?.syncedLyrics ? parseLrc(lyrics.syncedLyrics) : []),
    [lyrics],
  );

  let activeIndex = -1;
  if (syncedLines.length > 0) {
    for (let index = 0; index < syncedLines.length; index += 1) {
      if (syncedLines[index].time <= currentTime + 0.25) activeIndex = index;
      else break;
    }
  }

  useEffect(() => {
    if (activeIndex < 0) return;
    const container = listRef.current;
    const line = lineRefs.current[activeIndex];
    if (!container || !line) return;
    const top = line.offsetTop - container.clientHeight / 2 + line.clientHeight / 2;
    container.scrollTo({ top: Math.max(0, top), behavior: reduceMotion ? 'auto' : 'smooth' });
  }, [activeIndex, reduceMotion]);

  return (
    <section className="np-lyrics" aria-label="Lyrics">
      <div className="np-lyrics-head">
        <span className="np-section-label">Lyrics</span>
        <span className="np-lyrics-source">
          {syncedLines.length > 0 ? 'Synced' : lyrics?.plainLyrics ? 'Words' : ''}
        </span>
      </div>

      {loading ? (
        <p className="np-lyrics-empty">Finding lyrics…</p>
      ) : syncedLines.length > 0 ? (
        <div className="np-lyrics-list" ref={listRef}>
          {syncedLines.map((line, index) => (
            <button
              key={`${line.time}-${index}`}
              ref={(node) => {
                lineRefs.current[index] = node;
              }}
              type="button"
              className={`np-lyrics-line ${index === activeIndex ? 'is-active' : ''} ${
                index < activeIndex ? 'is-past' : ''
              }`.trim()}
              onClick={() => onSeek(line.time)}
              aria-current={index === activeIndex ? 'true' : undefined}
              aria-label={`Jump to lyric at ${Math.floor(line.time / 60)}:${String(Math.floor(line.time % 60)).padStart(2, '0')}`}
            >
              {line.text}
            </button>
          ))}
        </div>
      ) : lyrics?.plainLyrics ? (
        <div className="np-lyrics-plain">{lyrics.plainLyrics}</div>
      ) : (
        <p className="np-lyrics-empty">No lyrics found for this version.</p>
      )}
    </section>
  );
}
