import { useEffect, useMemo, useRef, useState } from 'react';
import { useReducedMotion } from 'motion/react';
import { Maximize2, Minimize2 } from 'lucide-react';
import type { LyricsResult, Track } from '../types';
import { apiLyrics } from '../lib/api';

const CACHE_KEY = 'afterglow.lyrics.v1';
const MAX_ENTRIES = 120;
const TTL_MS = 1000 * 60 * 60 * 24 * 30;
const STYLE_KEY = 'afterglow.lyrics.style';

interface CacheEntry { at: number; data: LyricsResult; }
type CacheStore = Record<string, CacheEntry>;
interface LrcLine { time: number; text: string; }
type LyricsStyle = 'classic' | 'karaoke' | 'minimal' | 'stage';

function readCache(key: string): LyricsResult | null {
  try {
    const raw = window.localStorage.getItem(CACHE_KEY);
    if (!raw) return null;
    const store = JSON.parse(raw) as CacheStore;
    const hit = store?.[key];
    if (!hit || Date.now() - hit.at > TTL_MS) return null;
    return hit.data;
  } catch { return null; }
}
function writeCache(key: string, data: LyricsResult) {
  try {
    const raw = window.localStorage.getItem(CACHE_KEY);
    const store = raw ? (JSON.parse(raw) as CacheStore) : {};
    store[key] = { at: Date.now(), data };
    const entries = Object.entries(store);
    if (entries.length > MAX_ENTRIES) {
      entries.sort((a, b) => a[1].at - b[1].at).slice(0, entries.length - MAX_ENTRIES)
        .forEach(([oldKey]) => delete store[oldKey]);
    }
    window.localStorage.setItem(CACHE_KEY, JSON.stringify(store));
  } catch { /* Caching is optional. */ }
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

interface LyricsPanelProps { track: Track; currentTime: number; onSeek: (seconds: number) => void; fullscreen?: boolean; }

export function LyricsPanel({ track, currentTime, onSeek, fullscreen = false }: LyricsPanelProps) {
  const reduceMotion = useReducedMotion();
  const [lyrics, setLyrics] = useState<LyricsResult | null>(null);
  const [loading, setLoading] = useState(true);
  const [style, setStyle] = useState<LyricsStyle>(() => {
    try {
      const v = localStorage.getItem(STYLE_KEY) as LyricsStyle;
      return v && ['classic', 'karaoke', 'minimal', 'stage'].includes(v) ? v : 'classic';
    } catch { return 'classic'; }
  });
  const [full, setFull] = useState(fullscreen);
  const listRef = useRef<HTMLDivElement>(null);
  const lineRefs = useRef<Array<HTMLButtonElement | null>>([]);
  const key = `${track.artist.toLowerCase()}::${track.title.toLowerCase()}::${Math.round(track.duration || 0)}`;
  useEffect(() => {
    let cancelled = false;
    setLoading(true); setLyrics(null);
    const cached = readCache(key);
    if (cached) { setLyrics(cached); setLoading(false); return; }
    apiLyrics({ title: track.title, artist: track.artist, duration: track.duration || 0 })
      .then((found) => { if (cancelled) return; setLyrics(found); if (found) writeCache(key, found); })
      .catch(() => { if (!cancelled) setLyrics(null); })
      .finally(() => { if (!cancelled) setLoading(false); });
    return () => { cancelled = true; };
  }, [key, track.title, track.artist, track.duration]);
  const syncedLines = useMemo(() => (lyrics?.syncedLyrics ? parseLrc(lyrics.syncedLyrics) : []), [lyrics]);
  let activeIndex = -1;
  if (syncedLines.length > 0) { for (let index = 0; index < syncedLines.length; index += 1) { if (syncedLines[index].time <= currentTime + 0.25) activeIndex = index; else break; } }
  useEffect(() => {
    if (activeIndex < 0) return;
    const container = listRef.current; const line = lineRefs.current[activeIndex];
    if (!container || !line) return;
    const top = line.offsetTop - container.clientHeight / 2 + line.clientHeight / 2;
    container.scrollTo({ top: Math.max(0, top), behavior: reduceMotion ? 'auto' : 'smooth' });
  }, [activeIndex, reduceMotion]);
  function changeStyle(next: LyricsStyle) { setStyle(next); try { localStorage.setItem(STYLE_KEY, next); } catch { /* ignore */ } }
  let activeWordIndex = -1; let lineProgress = 0;
  if (style === 'karaoke' && activeIndex >= 0 && syncedLines[activeIndex]) {
    const line = syncedLines[activeIndex];
    const nextTime = syncedLines[activeIndex + 1]?.time ?? line.time + 6;
    const dur = Math.max(0.5, nextTime - line.time);
    lineProgress = Math.min(1, Math.max(0, (currentTime - line.time) / dur));
    const words = line.text.split(/\s+/);
    activeWordIndex = Math.min(words.length - 1, Math.floor(lineProgress * words.length));
  }
  const rootClass = `np-lyrics np-lyrics-${style} ${full ? 'np-lyrics-fullscreen' : ''}`.trim();
  const content = (
    <>
      <div className="np-lyrics-head">
        <span className="np-section-label">Lyrics</span>
        <div className="np-lyrics-style-toggle" role="group" aria-label="Lyrics style">
          {(['classic', 'karaoke', 'minimal', 'stage'] as LyricsStyle[]).map((s) => (
            <button key={s} type="button" className={`np-lyrics-style-btn ${style === s ? 'is-active' : ''}`} onClick={() => changeStyle(s)} aria-pressed={style === s}>
              {s === 'classic' ? 'Classic' : s === 'karaoke' ? 'Karaoke' : s === 'minimal' ? 'Minimal' : 'Stage'}
            </button>
          ))}
        </div>
        <button type="button" className="np-lyrics-fullscreen-btn" onClick={() => setFull((v) => !v)} aria-label={full ? 'Exit fullscreen lyrics' : 'Fullscreen lyrics'}>
          {full ? <Minimize2 size={16} /> : <Maximize2 size={16} />}
        </button>
        <span className="np-lyrics-source">{syncedLines.length > 0 ? 'Synced' : lyrics?.plainLyrics ? 'Words' : ''}</span>
      </div>
      {loading ? (<p className="np-lyrics-empty">Finding lyrics…</p>) : syncedLines.length > 0 ? (
        <div className="np-lyrics-list" ref={listRef}>
          {syncedLines.map((line, index) => {
            const isActive = index === activeIndex;
            const isPast = index < activeIndex;
            if (style === 'karaoke') {
              const words = line.text.split(/\s+/);
              return (
                <button key={`${line.time}-${index}`} ref={(node) => { lineRefs.current[index] = node; }} type="button"
                  className={`np-lyrics-line np-lyrics-karaoke-line ${isActive ? 'is-active' : ''} ${isPast ? 'is-past' : ''}`.trim()}
                  onClick={() => onSeek(line.time)} aria-current={isActive ? 'true' : undefined}>
                  {isActive ? words.map((w, wi) => (<span key={wi} className={`np-karaoke-word ${wi <= activeWordIndex ? 'is-sung' : ''}`.trim()}>{w}{' '}</span>)) : line.text}
                </button>
              );
            }
            if (style === 'minimal') {
              if (!isActive) return null;
              return (<button key={`${line.time}-${index}`} ref={(node) => { lineRefs.current[index] = node; }} type="button" className="np-lyrics-minimal-line" onClick={() => onSeek(line.time)}>{line.text}</button>);
            }
            if (style === 'stage') {
              return (<button key={`${line.time}-${index}`} ref={(node) => { lineRefs.current[index] = node; }} type="button" className={`np-lyrics-stage-line ${isActive ? 'is-active' : ''} ${isPast ? 'is-past' : ''}`.trim()} onClick={() => onSeek(line.time)} aria-current={isActive ? 'true' : undefined}>{line.text}</button>);
            }
            return (
              <button key={`${line.time}-${index}`} ref={(node) => { lineRefs.current[index] = node; }} type="button"
                className={`np-lyrics-line ${isActive ? 'is-active' : ''} ${isPast ? 'is-past' : ''}`.trim()}
                onClick={() => onSeek(line.time)} aria-current={isActive ? 'true' : undefined}
                aria-label={`Jump to lyric at ${Math.floor(line.time / 60)}:${String(Math.floor(line.time % 60)).padStart(2, '0')}`}>
                {line.text}
              </button>
            );
          })}
        </div>
      ) : lyrics?.plainLyrics ? (<div className="np-lyrics-plain">{lyrics.plainLyrics}</div>) : (<p className="np-lyrics-empty">No lyrics found for this version.</p>)}
    </>
  );
  if (full) { return (<div className="np-lyrics-fullscreen-overlay" role="dialog" aria-label="Fullscreen lyrics"><div className={rootClass}>{content}</div></div>); }
  return <section className={rootClass} aria-label="Lyrics">{content}</section>;
}