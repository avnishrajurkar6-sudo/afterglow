import {
  forwardRef,
  useEffect,
  useImperativeHandle,
  useRef,
  useState,
  type FormEvent,
} from 'react';
import { AlertCircle, ArrowUpRight, Check, ListMusic, LoaderCircle, X } from 'lucide-react';
import { AnimatePresence, motion } from 'motion/react';
import type { Track } from '../types';
import { ApiClientError, apiPlaylist, apiSearch } from '../lib/api';
import { useApp } from '../state/AppContext';

export interface PlaylistImportHandle {
  open: (url?: string) => void;
}

interface PlaylistImportProps {
  className?: string;
}

type Stage = 'idle' | 'reading' | 'resolving' | 'done' | 'error';

export const PlaylistImport = forwardRef<PlaylistImportHandle, PlaylistImportProps>(
  function PlaylistImport({ className = '' }, ref) {
    const { importPlaylistTracks, refreshBackend } = useApp();
    const [open, setOpen] = useState(false);
    const [url, setUrl] = useState('');
    const [stage, setStage] = useState<Stage>('idle');
    const [progress, setProgress] = useState<{ done: number; total: number } | null>(null);
    const [error, setError] = useState<string | null>(null);
    const [resultTitle, setResultTitle] = useState('');
    const [resultCount, setResultCount] = useState(0);
    const [resultNote, setResultNote] = useState<string | null>(null);
    const inputRef = useRef<HTMLInputElement>(null);

    const busy = stage === 'reading' || stage === 'resolving';

    function openModal(nextUrl?: string) {
      setUrl(nextUrl ?? '');
      setStage('idle');
      setProgress(null);
      setError(null);
      setResultTitle('');
      setResultCount(0);
      setResultNote(null);
      setOpen(true);
    }

    useImperativeHandle(ref, () => ({ open: openModal }));

    function close() {
      if (busy) return;
      setOpen(false);
    }

    useEffect(() => {
      if (!open) return;
      const timer = window.setTimeout(() => inputRef.current?.focus(), 80);
      const onKey = (event: KeyboardEvent) => {
        if (event.key === 'Escape' && !busy) setOpen(false);
      };
      window.addEventListener('keydown', onKey);
      return () => {
        window.clearTimeout(timer);
        window.removeEventListener('keydown', onKey);
      };
    }, [open, busy]);

    async function handleImport(event: FormEvent<HTMLFormElement>) {
      event.preventDefault();
      if (busy) return;
      const raw = url.trim();
      if (!raw) {
        setStage('error');
        setError('Paste a playlist link first.');
        return;
      }
      setStage('reading');
      setProgress(null);
      setError(null);
      setResultTitle('');
      setResultCount(0);
      setResultNote(null);

      try {
        const data = await apiPlaylist(raw);
        if (data.source === 'youtube') {
          importPlaylistTracks(data.tracks, data.title);
          setResultTitle(data.title);
          setResultCount(data.tracks.length);
          setStage('done');
          return;
        }

        const entries = data.entries.slice(0, 50);
        if (entries.length === 0) {
          setStage('error');
          setError('No songs were found in this playlist.');
          return;
        }
        setStage('resolving');
        setProgress({ done: 0, total: entries.length });

        const found: Array<{ index: number; track: Track }> = [];
        let next = 0;
        let done = 0;
        async function worker() {
          for (;;) {
            const index = next;
            next += 1;
            if (index >= entries.length) return;
            const entry = entries[index];
            try {
              const tracks = await apiSearch(entry.query, 3);
              if (tracks[0]) found.push({ index, track: tracks[0] });
            } catch {
              // One missing song does not stop the rest of the playlist.
            }
            done += 1;
            setProgress({ done, total: entries.length });
          }
        }
        await Promise.all([worker(), worker(), worker()]);

        found.sort((a, b) => a.index - b.index);
        const tracks = found.map((item) => item.track);
        if (tracks.length === 0) {
          setStage('error');
          setError('Could not find these songs on YouTube. Try another playlist.');
          return;
        }
        const missed = entries.length - tracks.length;
        importPlaylistTracks(tracks, data.title);
        setResultTitle(data.title);
        setResultCount(tracks.length);
        setResultNote(missed > 0 ? `${missed} ${missed === 1 ? 'song was' : 'songs were'} not found.` : null);
        setStage('done');
      } catch (caught) {
        if (caught instanceof ApiClientError) {
          if (caught.offline) {
            setError('The music server is offline. Start it, then try again.');
          } else if (
            caught.code === 'PLAYLIST_UNREADABLE' ||
            caught.code === 'PLAYLIST_EMPTY' ||
            caught.code === 'BAD_PLAYLIST_URL' ||
            caught.code === 'PLAYLIST_TIMEOUT'
          ) {
            setError(caught.message);
          } else {
            setError('Could not read this playlist. Check that it is public, then try again.');
          }
          if (!caught.offline) void refreshBackend(false);
        } else {
          setError('Could not read this playlist. Check that it is public, then try again.');
        }
        setStage('error');
      }
    }

    const percent = progress && progress.total > 0 ? Math.round((progress.done / progress.total) * 100) : 0;

    return (
      <>
        <button
          type="button"
          className={`playlist-import-trigger ${className}`.trim()}
          onClick={() => openModal()}
        >
          <ListMusic size={15} aria-hidden="true" />
          <span>Import playlist</span>
        </button>

        <AnimatePresence>
          {open ? (
            <motion.div
              className="playlist-modal-backdrop"
              initial={{ opacity: 0 }}
              animate={{ opacity: 1 }}
              exit={{ opacity: 0 }}
              transition={{ duration: 0.2 }}
              onClick={close}
            >
              <motion.div
                className="playlist-modal"
                role="dialog"
                aria-modal="true"
                aria-labelledby="playlist-modal-title"
                initial={{ opacity: 0, y: 26 }}
                animate={{ opacity: 1, y: 0 }}
                exit={{ opacity: 0, y: 18 }}
                transition={{ duration: 0.24, ease: [0.22, 1, 0.36, 1] }}
                onClick={(event) => event.stopPropagation()}
              >
                <div className="playlist-modal-head">
                  <div>
                    <p className="eyebrow">Play a whole shelf</p>
                    <h2 id="playlist-modal-title">Import playlist</h2>
                  </div>
                  <button
                    type="button"
                    className="playlist-modal-close"
                    onClick={close}
                    disabled={busy}
                    aria-label="Close playlist import"
                  >
                    <X size={19} aria-hidden="true" />
                  </button>
                </div>

                <p className="playlist-modal-lede">
                  Paste a public YouTube, YouTube Music or Spotify playlist link. No login. Spotify songs are matched on
                  YouTube.
                </p>

                <form onSubmit={handleImport}>
                  <label htmlFor="playlist-url">Playlist link</label>
                  <input
                    ref={inputRef}
                    id="playlist-url"
                    type="text"
                    inputMode="url"
                    value={url}
                    onChange={(event) => {
                      setUrl(event.target.value);
                      if (stage === 'error') {
                        setStage('idle');
                        setError(null);
                      }
                    }}
                    placeholder="https://…"
                    autoComplete="off"
                    autoCapitalize="none"
                    autoCorrect="off"
                    spellCheck={false}
                    disabled={busy}
                  />

                  {stage === 'reading' ? (
                    <div className="playlist-progress" role="status" aria-live="polite">
                      <div className="playlist-progress-track">
                        <span className="playlist-progress-fill is-reading" />
                      </div>
                      <p className="playlist-progress-label">
                        <LoaderCircle size={14} className="spin" aria-hidden="true" />
                        Reading playlist…
                      </p>
                    </div>
                  ) : null}

                  {stage === 'resolving' && progress ? (
                    <div className="playlist-progress" role="status" aria-live="polite">
                      <div className="playlist-progress-track">
                        <span className="playlist-progress-fill" style={{ width: `${percent}%` }} />
                      </div>
                      <p className="playlist-progress-label">
                        Resolving {progress.done} of {progress.total} songs on YouTube…
                      </p>
                    </div>
                  ) : null}

                  {stage === 'error' && error ? (
                    <p className="playlist-modal-error" role="alert">
                      <AlertCircle size={17} aria-hidden="true" />
                      <span>{error}</span>
                    </p>
                  ) : null}

                  {stage === 'done' ? (
                    <div className="playlist-modal-success" role="status">
                      <Check size={18} aria-hidden="true" />
                      <div>
                        <strong>
                          Added {resultCount} {resultCount === 1 ? 'song' : 'songs'}
                        </strong>
                        <span>
                          {resultTitle}
                          {resultNote ? ` · ${resultNote}` : ''}
                        </span>
                      </div>
                    </div>
                  ) : null}

                  <div className="playlist-modal-actions">
                    {stage === 'done' ? (
                      <button type="button" className="btn btn-ember btn-small" onClick={close}>
                        Done
                      </button>
                    ) : (
                      <button type="submit" className="btn btn-ember btn-small" disabled={busy}>
                        {busy ? (
                          <LoaderCircle size={15} className="spin" aria-hidden="true" />
                        ) : (
                          <ArrowUpRight size={15} aria-hidden="true" />
                        )}
                        {busy ? 'Importing…' : stage === 'error' ? 'Try again' : 'Import'}
                      </button>
                    )}
                    {stage !== 'done' ? (
                      <button type="button" className="btn btn-outline btn-small" onClick={close} disabled={busy}>
                        Cancel
                      </button>
                    ) : null}
                  </div>
                </form>
              </motion.div>
            </motion.div>
          ) : null}
        </AnimatePresence>
      </>
    );
  },
);
