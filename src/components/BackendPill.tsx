import { useApp } from '../state/AppContext';

const LABEL: Record<string, string> = {
  online: 'Room online',
  offline: 'Server offline',
  degraded: 'yt-dlp missing',
  checking: 'Finding room',
};

/** Small status pill. Tap it to check the server again. */
export function BackendPill() {
  const { backend, refreshBackend } = useApp();
  return (
    <button
      type="button"
      className={`backend-pill status-${backend.status}`}
      onClick={() => void refreshBackend(true)}
      aria-label={`${LABEL[backend.status]}. Tap to check the server.`}
      title="Check the music server"
    >
      <span className="backend-dot" aria-hidden="true" />
      <span>{LABEL[backend.status]}</span>
    </button>
  );
}
