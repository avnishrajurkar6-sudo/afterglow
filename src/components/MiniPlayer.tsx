import { LoaderCircle, Pause, Play, SkipForward } from 'lucide-react';
import { useApp } from '../state/AppContext';
import { clamp } from '../lib/format';
import { CoverArt } from './CoverArt';

interface MiniPlayerProps {
  onOpen: () => void;
}

/** Compact transport bar above the bottom dock. Tap the card for the full stage. */
export function MiniPlayer({ onOpen }: MiniPlayerProps) {
  const {
    current,
    isPlaying,
    isLoading,
    isBuffering,
    currentTime,
    duration,
    audioError,
    togglePlay,
    playNext,
  } = useApp();

  if (!current) return null;

  const total = duration || current.duration || 0;
  const progress = total > 0 ? clamp(currentTime / total, 0, 1) * 100 : 0;
  const busy = isLoading || isBuffering;

  return (
    <div className="mini-player" role="region" aria-label="Mini player">
      <span className="mini-progress" aria-hidden="true">
        <span style={{ width: `${progress}%` }} />
      </span>
      <button
        type="button"
        className="mini-main"
        onClick={onOpen}
        aria-label={`Open the player for ${current.title}`}
      >
        <CoverArt track={current} className="mini-art" sizes="56px" />
        <span className="mini-copy">
          <strong>{current.title}</strong>
          <span>{audioError ? 'Couldn’t play — tap to open and retry' : current.artist}</span>
        </span>
      </button>
      <div className="mini-actions">
        <button
          type="button"
          className="mini-btn mini-play"
          onClick={togglePlay}
          aria-label={isPlaying ? 'Pause' : 'Play'}
          aria-busy={busy}
        >
          {busy ? (
            <LoaderCircle size={20} className="spin" aria-hidden="true" />
          ) : isPlaying ? (
            <Pause size={20} fill="currentColor" aria-hidden="true" />
          ) : (
            <Play size={20} fill="currentColor" className="play-offset" aria-hidden="true" />
          )}
        </button>
        <button type="button" className="mini-btn mini-next" onClick={playNext} aria-label="Next track">
          <SkipForward size={20} fill="currentColor" aria-hidden="true" />
        </button>
      </div>
    </div>
  );
}
