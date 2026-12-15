import { useEffect, useState } from 'react';
import type { Track } from '../types';
import { coverLook, coverPatternUrl } from '../lib/covers';

interface CoverArtProps {
  track: Track;
  className?: string;
  eager?: boolean;
  sizes?: string;
}

/** Cover art with a flat, typographic fallback when there is no image. */
export function CoverArt({ track, className = '', eager = false, sizes = '160px' }: CoverArtProps) {
  const [failed, setFailed] = useState(false);

  useEffect(() => {
    setFailed(false);
  }, [track.id, track.thumbnail]);

  const look = coverLook(track);
  const showImage = Boolean(track.thumbnail) && !failed;

  return (
    <span
      className={`cover-art ${className}`.trim()}
      style={{ backgroundColor: look.bg, color: look.fg }}
      aria-hidden="true"
    >
      {showImage ? (
        <img
          src={track.thumbnail}
          alt=""
          loading={eager ? 'eager' : 'lazy'}
          decoding="async"
          referrerPolicy="no-referrer"
          draggable={false}
          sizes={sizes}
          onError={() => setFailed(true)}
        />
      ) : (
        <span
          className="cover-fallback"
          style={{ backgroundImage: coverPatternUrl(look.pattern, look.accent) }}
        >
          <span className="cover-fallback-mark">{look.initials}</span>
          <span className="cover-fallback-label">{track.source === 'local' ? 'ON THIS PHONE' : 'AFTERGLOW'}</span>
        </span>
      )}
    </span>
  );
}
