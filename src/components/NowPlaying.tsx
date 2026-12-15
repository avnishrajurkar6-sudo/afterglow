import { useEffect, useMemo, useRef, type CSSProperties, type TouchEvent } from 'react';
import {
  AlertCircle,
  ArrowDown,
  ArrowUpRight,
  ChevronDown,
  Download,
  Heart,
  ListMusic,
  Moon,
  LoaderCircle,
  Pause,
  Play,
  Repeat1,
  RotateCcw,
  SkipForward,
} from 'lucide-react';
import { motion, useReducedMotion } from 'motion/react';
import { useApp } from '../state/AppContext';
import { getPlaylists, createPlaylist, addTrackToPlaylist } from '../lib/playlists';
import { BUCKET_LABEL, clamp, formatTime, getTimeBucket } from '../lib/format';
import { QUEUE_KIND_LABEL } from '../lib/queue-kinds';
import { trackInsights } from '../lib/recommender';
import { CoverArt } from './CoverArt';
import { LyricsPanel } from './LyricsPanel';

interface NowPlayingProps {
  onClose: () => void;
  onOpenQueue: () => void;
}

function Tonearm({ playing }: { playing: boolean }) {
  return (
    <svg className={`np-tonearm ${playing ? 'is-playing' : ''}`} viewBox="0 0 100 170" fill="none" aria-hidden="true">
      <circle cx="74" cy="22" r="15" fill="#F2E7D5" stroke="#0A231F" strokeWidth="3" />
      <circle cx="74" cy="22" r="5.5" fill="#E4522C" stroke="#0A231F" strokeWidth="2" />
      <g className="np-arm">
        <path d="M74 22L47 116" stroke="#0A231F" strokeWidth="8" strokeLinecap="round" />
        <path d="M74 22L47 116" stroke="#F2E7D5" strokeWidth="4" strokeLinecap="round" />
        <g transform="rotate(17 47 128)">
          <rect x="32" y="112" width="30" height="36" rx="8" fill="#F4AE3D" stroke="#0A231F" strokeWidth="3" />
          <rect x="38" y="120" width="18" height="4" rx="2" fill="#0A231F" fillOpacity="0.55" />
          <rect x="38" y="128" width="12" height="4" rx="2" fill="#0A231F" fillOpacity="0.55" />
        </g>
      </g>
    </svg>
  );
}

export function NowPlaying({ onClose, onOpenQueue }: NowPlayingProps) {
  const {
    current,
    isPlaying,
    isLoading,
    isBuffering,
    currentTime,
    duration,
    audioError,
    queue,
    history,
    likedIds,
    repeatOne,
    togglePlay,
    retryCurrent,
    playNext,
    replayCurrent,
    toggleLike,
    downloadTrack,
    seek,
    toggleRepeatOne,
    playQueueIndex,
    setSleepTimer,
    cancelSleepTimer,
  } = useApp();

  const reduceMotion = useReducedMotion();
  const scrollRef = useRef<HTMLDivElement>(null);
  const scrollFrameRef = useRef(0);
  const closeBtnRef = useRef<HTMLButtonElement>(null);
  const onCloseRef = useRef(onClose);
  onCloseRef.current = onClose;
  const touchStartRef = useRef<{ y: number } | null>(null);

  const currentId = current?.id;

  useEffect(() => {
    const timer = window.setTimeout(() => closeBtnRef.current?.focus({ preventScroll: true }), 120);
    const onKey = (event: KeyboardEvent) => {
      if (event.key === 'Escape') onCloseRef.current();
    };
    window.addEventListener('keydown', onKey);
    return () => {
      window.clearTimeout(timer);
      window.removeEventListener('keydown', onKey);
    };
  }, []);

  useEffect(() => {
    const el = scrollRef.current;
    if (!el) return;
    el.scrollTop = 0;
    el.style.setProperty('--np-scroll', '0');
    el.style.setProperty('--np-pull', '0px');
  }, [currentId]);

  useEffect(() => {
    return () => {
      if (scrollFrameRef.current) window.cancelAnimationFrame(scrollFrameRef.current);
    };
  }, []);

  const insights = useMemo(
    () => (current ? trackInsights(history, current, Date.now()) : null),
    [history, current],
  );

  function handleAddToPlaylist() {
    if (!current) return;
    const lists = getPlaylists();
    const names = lists.map((p) => p.title).join('\n');
    const choice = window.prompt(`Add to playlist:\n${names}\n\nEnter a playlist name (new or existing):`);
    if (!choice || !choice.trim()) return;
    let pl = lists.find((p) => p.title.toLowerCase() === choice.trim().toLowerCase());
    if (!pl) pl = createPlaylist(choice.trim());
    addTrackToPlaylist(pl.id, current.id);
    alert(`Added to “${pl.title}”.`);
  }

  if (!current || !insights) return null;

  const bucket = getTimeBucket(new Date());
  const total = duration || current.duration || 0;
  const progress = total > 0 ? clamp(currentTime / total, 0, 1) * 100 : 0;
  const sliderMax = total > 0 ? total : 1;
  const sliderValue = total > 0 ? Math.min(currentTime, total) : 0;
  const busy = isLoading || isBuffering;
  const liked = likedIds.has(current.id);
  const isRemote = current.source !== 'local';

  const handleScroll = () => {
    if (scrollFrameRef.current) return;
    scrollFrameRef.current = window.requestAnimationFrame(() => {
      scrollFrameRef.current = 0;
      const el = scrollRef.current;
      if (!el) return;
      const amount = clamp(el.scrollTop / 230, 0, 1);
      el.style.setProperty('--np-scroll', amount.toFixed(3));
    });
  };

  const handleTouchStart = (event: TouchEvent<HTMLDivElement>) => {
    const el = scrollRef.current;
    if (el && el.scrollTop <= 0 && event.touches.length === 1) {
      touchStartRef.current = { y: event.touches[0].clientY };
    } else {
      touchStartRef.current = null;
    }
  };

  const handleTouchMove = (event: TouchEvent<HTMLDivElement>) => {
    const start = touchStartRef.current;
    const el = scrollRef.current;
    if (!start || !el || event.touches.length !== 1) return;
    const delta = event.touches[0].clientY - start.y;
    if (delta > 0) el.style.setProperty('--np-pull', `${Math.min(delta * 0.32, 56).toFixed(1)}px`);
  };

  const finishPull = () => {
    const start = touchStartRef.current;
    touchStartRef.current = null;
    const el = scrollRef.current;
    if (el) el.style.setProperty('--np-pull', '0px');
    return start;
  };

  const handleTouchEnd = (event: TouchEvent<HTMLDivElement>) => {
    const start = finishPull();
    if (!start || event.changedTouches.length === 0) return;
    if (event.changedTouches[0].clientY - start.y > 84) onClose();
  };

  const handleTouchCancel = () => {
    finishPull();
  };

  return (
    <motion.section
      className="now-playing"
      role="dialog"
      aria-modal="true"
      aria-label={`Now playing: ${current.title} by ${current.artist}`}
      initial={reduceMotion ? { opacity: 0 } : { y: '100%' }}
      animate={{ y: 0, opacity: 1 }}
      exit={reduceMotion ? { opacity: 0 } : { y: '100%' }}
      transition={reduceMotion ? { duration: 0.01 } : { type: 'spring', stiffness: 300, damping: 34, mass: 0.85 }}
    >
      <header className="np-topbar">
        <button
          ref={closeBtnRef}
          type="button"
          className="np-icon-btn"
          onClick={onClose}
          aria-label="Close player"
        >
          <ChevronDown size={25} aria-hidden="true" />
        </button>
        <div className="np-topbar-title">
          <span>Now playing</span>
          <small>{isRemote ? 'Streaming · from the web' : 'On this phone · works offline'}</small>
        </div>
        <button type="button" className="np-icon-btn" onClick={onOpenQueue} aria-label="Open the queue">
          <ListMusic size={21} aria-hidden="true" />
        </button>
      </header>

      <div
        ref={scrollRef}
        className="np-scroll"
        onScroll={handleScroll}
        onTouchStart={handleTouchStart}
        onTouchMove={handleTouchMove}
        onTouchEnd={handleTouchEnd}
        onTouchCancel={handleTouchCancel}
      >
        <div className="np-stage">
          <div className="np-sun" aria-hidden="true" />
          <div className="np-orbit np-orbit-one" aria-hidden="true" />
          <div className="np-orbit np-orbit-two" aria-hidden="true" />

          <div className="np-stage-head">
            <div className="np-disc-wrap">
              <div className={`np-disc-breathe ${isPlaying ? 'is-playing' : ''}`}>
                <div className="np-disc-shell">
                  <div key={current.id} className={`np-disc-rotor ${isPlaying ? 'is-spinning' : ''}`}>
                    <CoverArt track={current} className="np-disc-art" eager sizes="620px" />
                  </div>
                  <div className="np-disc-label" aria-hidden="true">
                    <span className="np-label-top">Afterglow</span>
                    <span className="np-label-mid">{isRemote ? 'Side A · 33⅓' : 'Local press'}</span>
                    <span className="np-label-hole" />
                  </div>
                </div>
                <Tonearm playing={isPlaying} />
              </div>
            </div>
          </div>

          <div className="np-track-info">
            <h1 className="np-title">{current.title}</h1>
            <p className="np-artist">{current.artist}</p>
          </div>

          <div className="np-progress">
            <div className="np-slider-wrap">
              <div className="np-slider-track" aria-hidden="true">
                <span className="np-slider-fill" style={{ width: `${progress}%` }} />
              </div>
              <input
                className="np-slider"
                type="range"
                min={0}
                max={sliderMax}
                step={0.1}
                value={sliderValue}
                disabled={total <= 0}
                onChange={(event) => seek(Number(event.target.value))}
                aria-label="Seek in this track"
                style={{ '--fill': `${progress}%` } as CSSProperties}
              />
            </div>
            <div className="np-times">
              <span>{formatTime(currentTime)}</span>
              <span>{formatTime(total)}</span>
            </div>
          </div>

          {audioError ? (
            <div className="np-error" role="alert">
              <AlertCircle size={20} aria-hidden="true" />
              <div>
                <strong>Couldn’t play this one.</strong>
                <p>{audioError}</p>
              </div>
              <button type="button" onClick={retryCurrent}>
                Try again
              </button>
            </div>
          ) : null}

          <div className="np-controls">
            <button
              type="button"
              className={`np-ctl ${liked ? 'is-liked' : ''}`}
              onClick={toggleLike}
              aria-label={liked ? 'Unlike this track' : 'Like this track'}
              aria-pressed={liked}
            >
              <Heart size={23} fill={liked ? 'currentColor' : 'none'} aria-hidden="true" />
              <span>{liked ? 'Liked' : 'Like'}</span>
            </button>
            <button type="button" className="np-ctl" onClick={() => current && downloadTrack(current)} aria-label="Download this song">
              <Download size={23} aria-hidden="true" />
              <span>Save</span>
            </button>
            <button type="button" className="np-ctl" onClick={handleAddToPlaylist} aria-label="Add to playlist">
              <ListMusic size={23} aria-hidden="true" />
              <span>Add to list</span>
            </button>
            <button type="button" className="np-ctl" onClick={replayCurrent} aria-label="Replay from the start">
              <RotateCcw size={23} aria-hidden="true" />
              <span>Replay</span>
            </button>
            <button
              type="button"
              className={`np-play ${isPlaying ? 'is-playing' : ''}`}
              onClick={togglePlay}
              aria-label={busy ? 'Loading audio' : isPlaying ? 'Pause' : 'Play'}
              aria-busy={busy}
            >
              {busy ? (
                <LoaderCircle size={32} className="spin" aria-hidden="true" />
              ) : isPlaying ? (
                <Pause size={34} fill="currentColor" aria-hidden="true" />
              ) : (
                <Play size={34} fill="currentColor" className="play-offset" aria-hidden="true" />
              )}
            </button>
            <button
              type="button"
              className={`np-ctl ${repeatOne ? 'is-on' : ''}`}
              onClick={toggleRepeatOne}
              aria-label="Repeat one"
              aria-pressed={repeatOne}
            >
              <Repeat1 size={23} aria-hidden="true" />
              <span>Repeat 1</span>
            </button>
            <button type="button" className="np-ctl" onClick={playNext} aria-label="Next track">
              <SkipForward size={23} fill="currentColor" aria-hidden="true" />
              <span>Next</span>
            </button>
            <button type="button" className="np-ctl" onClick={() => {
              const v = window.prompt('Sleep timer (minutes). 0 to turn off.');
              const n = v ? Number(v) : NaN;
              if (Number.isFinite(n)) { if (n <= 0) cancelSleepTimer(); else setSleepTimer(n); }
            }} aria-label="Sleep timer">
              <Moon size={23} aria-hidden="true" />
              <span>Sleep</span>
            </button>
          </div>

          <p className="np-scroll-hint">
            <ArrowDown size={14} aria-hidden="true" />
            Scroll for your listening notes
          </p>

          <LyricsPanel track={current} currentTime={currentTime} onSeek={seek} />

          <section className="np-notes" aria-label="Listening notes">
            <div className="np-notes-head">
              <span className="np-section-label">Listening notes</span>
              <span className="np-bucket">{BUCKET_LABEL[bucket]} rotation</span>
            </div>
            <p className="np-insight">{insights.line}</p>

            <div className="np-stats">
              <div className="np-stat">
                <strong>{insights.plays}</strong>
                <span>{insights.plays === 1 ? 'play' : 'plays'}</span>
              </div>
              <div className="np-stat">
                <strong>{insights.finishRate}%</strong>
                <span>finished</span>
              </div>
              <div className="np-stat">
                <strong>{insights.artistPlays}</strong>
                <span>artist plays</span>
              </div>
            </div>

            {queue.length > 0 ? (
              <div className="np-upnext">
                <div className="np-upnext-head">
                  <span className="np-section-label">Up next</span>
                  <button type="button" onClick={onOpenQueue}>
                    See all {queue.length}
                    <ArrowUpRight size={14} aria-hidden="true" />
                  </button>
                </div>
                {queue.slice(0, 2).map((pick, index) => (
                  <button
                    type="button"
                    className="np-next-row"
                    key={pick.track.id}
                    onClick={() => playQueueIndex(index)}
                    aria-label={`Play ${pick.track.title} now`}
                  >
                    <CoverArt track={pick.track} className="np-next-art" sizes="64px" />
                    <span className="np-next-copy">
                      <strong>{pick.track.title}</strong>
                      <span>
                        <b>{QUEUE_KIND_LABEL[pick.kind]}</b>
                        {pick.reason}
                      </span>
                    </span>
                    <Play size={16} fill="currentColor" aria-hidden="true" />
                  </button>
                ))}
              </div>
            ) : null}

            <p className="np-colophon">
              Afterglow learns from what you finish, replay and skip. The notes above change as you listen.
            </p>
          </section>
        </div>
      </div>
    </motion.section>
  );
}
