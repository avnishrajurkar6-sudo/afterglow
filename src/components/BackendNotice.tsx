import type { ReactNode } from 'react';
import { Radio, RefreshCw, WifiOff } from 'lucide-react';
import { useApp } from '../state/AppContext';

interface BackendNoticeProps {
  children?: ReactNode;
  compact?: boolean;
}

/** Friendly, non-blocking message when the music server or yt-dlp is unavailable. */
export function BackendNotice({ children, compact = false }: BackendNoticeProps) {
  const { backend, refreshBackend } = useApp();
  if (backend.status !== 'offline' && backend.status !== 'degraded') return null;

  const offline = backend.status === 'offline';

  return (
    <div className={`backend-notice ${compact ? 'is-compact' : ''} tone-${backend.status}`} role="status" aria-live="polite">
      <span className="notice-icon" aria-hidden="true">
        {offline ? <WifiOff size={22} strokeWidth={2.2} /> : <Radio size={22} strokeWidth={2.2} />}
      </span>
      <div className="notice-copy">
        <h3>{offline ? 'The listening room is offline.' : 'YouTube is on hold.'}</h3>
        <p>
          {offline
            ? 'Afterglow can’t reach your music server right now. Anything saved on this phone still plays. Start the server, then try again.'
            : 'The server is awake, but yt-dlp is missing on it. Install or update yt-dlp, then try again. Local music still plays.'}
        </p>
        <div className="notice-actions">
          <button type="button" className="notice-retry" onClick={() => void refreshBackend(true)}>
            <RefreshCw size={15} />
            Try again
          </button>
          {children}
        </div>
      </div>
    </div>
  );
}
