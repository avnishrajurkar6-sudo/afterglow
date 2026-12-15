import { useEffect, useRef } from 'react';
import type { Track } from '../types';
import { useApp } from '../state/AppContext';
import { coverLook } from '../lib/covers';
import { CoverArt } from './CoverArt';
import { Equalizer } from './Equalizer';

interface CoverRailProps {
  items: Track[];
  onPick: (track: Track) => void;
}

/**
 * A horizontal cover shelf. Cards nearer the middle stand taller, tilt less and
 * fade less; the work happens in one rAF per scroll frame with transform only.
 */
export function CoverRail({ items, onPick }: CoverRailProps) {
  const { current, isPlaying } = useApp();
  const railRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    const rail = railRef.current;
    if (!rail) return;

    let frame = 0;
    let lastWidth = rail.clientWidth;

    const apply = () => {
      frame = 0;
      const width = rail.clientWidth;
      if (width <= 0) return;
      const center = rail.scrollLeft + width / 2;
      const cards = rail.querySelectorAll<HTMLElement>('.rail-card');
      for (const card of cards) {
        const cardCenter = card.offsetLeft + card.offsetWidth / 2;
        const distance = Math.max(-1, Math.min(1, (cardCenter - center) / (width * 0.52)));
        const absolute = Math.abs(distance);
        card.style.setProperty('--ty', `${(absolute * 16).toFixed(2)}px`);
        card.style.setProperty('--rot', `${(distance * 3.6).toFixed(2)}deg`);
        card.style.setProperty('--sc', `${(1 - absolute * 0.1).toFixed(4)}`);
        card.style.setProperty('--fade', `${(1 - absolute * 0.24).toFixed(3)}`);
      }
    };

    const onScroll = () => {
      if (frame) return;
      frame = window.requestAnimationFrame(apply);
    };

    rail.addEventListener('scroll', onScroll, { passive: true });
    const observer = typeof ResizeObserver !== 'undefined' ? new ResizeObserver(onScroll) : null;
    observer?.observe(rail);
    apply();
    lastWidth = rail.clientWidth;

    return () => {
      if (frame) window.cancelAnimationFrame(frame);
      rail.removeEventListener('scroll', onScroll);
      observer?.disconnect();
      void lastWidth;
    };
  }, [items.length]);

  if (items.length === 0) return null;

  return (
    <div className="crate-rail" ref={railRef} role="list" aria-label="Recently found music">
      {items.map((track) => {
        const isCurrent = current?.id === track.id;
        const look = coverLook(track);
        return (
          <button
            key={track.id}
            type="button"
            role="listitem"
            className={`rail-card ${isCurrent ? 'is-current' : ''}`}
            onClick={() => onPick(track)}
            aria-label={`${isCurrent ? 'Open player for' : 'Play'} ${track.title} by ${track.artist}`}
          >
            <span className="rail-art">
              <CoverArt track={track} sizes="260px" />
              {isCurrent ? (
                <span className="rail-now">
                  <Equalizer playing={isPlaying} />
                  {isPlaying ? 'Spinning' : 'Paused'}
                </span>
              ) : (
                <span className="rail-source" style={{ backgroundColor: look.accent, color: look.fg }}>
                  {track.source === 'local' ? 'On phone' : 'YouTube'}
                </span>
              )}
            </span>
            <span className="rail-meta">
              <strong>{track.title}</strong>
              <span>{track.artist}</span>
            </span>
          </button>
        );
      })}
    </div>
  );
}
