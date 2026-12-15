import { useEffect, useRef, useState } from 'react';
import { Maximize2, Minimize2 } from 'lucide-react';
import { useApp } from '../state/AppContext';
import { apiLyrics } from '../lib/api';
import type { LyricsResult } from '../types';

type LyricsStyle = 'classic' | 'karaoke' | 'minimal' | 'stage';
const STYLES: LyricsStyle[] = ['classic', 'karaoke', 'minimal', 'stage'];
const STORAGE_KEY = 'afterglow.lyrics.style';

function loadStyle(): LyricsStyle {
  try {
    const v = localStorage.getItem(STORAGE_KEY);
    if (v && STYLES.includes(v as LyricsStyle)) return v as LyricsStyle;
  } catch {
    // ignore
  }
  return 'classic';
}

interface SyncedLine {
  time: number;
  text: string;
}

function parseSynced(raw: string | null): SyncedLine[] {
  if (!raw) return [];
  const lines: SyncedLine[] = [];
  const re = /\[(\d{1,2}):(\d{2})(?:\.(\d{1,3}))?\]\s*(.*)/;
  for (const line of raw.split('\n')) {
    const m = line.match(re);
    if (!m) continue;
    const min = Number(m[1]);
    const sec = Number(m[2]);
    const frac = m[3] ? Number(m[3].padEnd(3, '0')) / 1000 : 0;
    const time = min * 60 + sec + frac;
    const text = m[4].trim();
    if (text) lines.push({ time, text });
  }
  return lines;
}

export function LyricsPanel({ track }: { track: { title: string; artist: string; duration: number } | null }) {
  const { currentTime } = useApp();
  const [lyrics, setLyrics] = useState<LyricsResult | null>(null);
  const [loading, setLoading] = useState(false);
  const [style, setStyle] = useState<LyricsStyle>(loadStyle);
  const [fullscreen, setFullscreen] = useState(false);
  const containerRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    try {
      localStorage.setItem(STORAGE_KEY, style);
    } catch {
      // ignore
    }
  }, [style]);

  useEffect(() => {
    if (!track) {
      setLyrics(null);
      return;
    }
    let cancelled = false;
    setLoading(true);
    setLyrics(null);
    void (async () => {
      const result = await apiLyrics({ title: track.title, artist: track.artist, duration: track.duration });
      if (cancelled) return;
      setLyrics(result);
      setLoading(false);
    })();
    return () => {
      cancelled = true;
    };
  }, [track?.title, track?.artist, track?.duration]);

  const synced = parseSynced(lyrics?.syncedLyrics ?? null);
  const plainLines = (lyrics?.plainLyrics ?? '').split('\n').filter((l) => l.trim());

  let activeIndex = -1;
  if (synced.length > 0) {
    for (let i = 0; i < synced.length; i++) {
      if (currentTime >= synced[i].time) activeIndex = i;
      else break;
    }
  }

  const containerClass = `lyrics-panel lyrics-${style}${fullscreen ? ' lyrics-fullscreen' : ''}`;

  return (
    <div className={containerClass} ref={containerRef}>
      <div className="lyrics-toolbar">
        <div className="lyrics-style-tabs" role="tablist">
          {STYLES.map((s) => (
            <button
              key={s}
              type="button"
              className={`lyrics-style-tab ${style === s ? 'is-active' : ''}`}
              onClick={() => setStyle(s)}
            >
              {s}
            </button>
          ))}
        </div>
        <button
          type="button"
          className="lyrics-fullscreen-btn"
          onClick={() => setFullscreen((f) => !f)}
          aria-label={fullscreen ? 'Exit fullscreen' : 'Fullscreen lyrics'}
        >
          {fullscreen ? <Minimize2 size={16} /> : <Maximize2 size={16} />}
        </button>
      </div>

      {loading ? (
        <p className="lyrics-quiet">Looking up lyrics…</p>
      ) : !lyrics ? (
        <p className="lyrics-quiet">No lyrics found for this song.</p>
      ) : style === 'karaoke' ? (
        <div className="lyrics-karaoke">
          {synced.length > 0 ? (
            synced.map((line, i) => (
              <p key={i} className={`karaoke-line ${i === activeIndex ? 'is-active' : i < activeIndex ? 'is-past' : ''}`}>
                {line.text}
              </p>
            ))
          ) : (
            plainLines.map((line, i) => (
              <p key={i} className="karaoke-line">{line}</p>
            ))
          )}
        </div>
      ) : style === 'minimal' ? (
        <div className="lyrics-minimal">
          {synced.length > 0 && activeIndex >= 0 ? (
            <p className="minimal-active">{synced[activeIndex].text}</p>
          ) : (
            plainLines.slice(0, 1).map((line, i) => <p key={i}>{line}</p>)
          )}
        </div>
      ) : style === 'stage' ? (
        <div className="lyrics-stage">
          {synced.length > 0 ? (
            synced.map((line, i) => (
              <p key={i} className={`stage-line ${i === activeIndex ? 'is-active' : ''}`}>{line.text}</p>
            ))
          ) : (
            plainLines.map((line, i) => <p key={i} className="stage-line">{line}</p>)
          )}
        </div>
      ) : (
        <div className="lyrics-classic">
          {synced.length > 0 ? (
            synced.map((line, i) => (
              <p key={i} className={`classic-line ${i === activeIndex ? 'is-active' : ''}`}>{line.text}</p>
            ))
          ) : (
            plainLines.map((line, i) => <p key={i} className="classic-line">{line}</p>)
          )}
        </div>
      )}
    </div>
  );
}
