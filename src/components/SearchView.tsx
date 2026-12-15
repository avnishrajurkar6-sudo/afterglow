import { useRef, useState, type FormEvent } from 'react';
import { AlertCircle, ArrowUpRight, ListMusic, ListPlus, LoaderCircle, Play, Plus, Search, SkipForward, X } from 'lucide-react';
import { motion } from 'motion/react';
import type { PlaylistSummary, Track } from '../types';
import { ApiClientError } from '../lib/api';
import { formatTime, shortText } from '../lib/format';
import { useApp } from '../state/AppContext';
import { BackendNotice } from './BackendNotice';
import { BackendPill } from './BackendPill';
import { CoverArt } from './CoverArt';
import { getPlaylists, createPlaylist, addTrackToPlaylist } from '../lib/playlists';
import { Equalizer } from './Equalizer';
import { ImportMusicButton } from './ImportMusicButton';
import { PlaylistImport, type PlaylistImportHandle } from './PlaylistImport';
import { SunMark } from './SunMark';

interface SearchViewProps {
  onOpenNow: () => void;
}

const SUGGESTIONS = ['Arijit Singh', 'Prateek Kuhad', 'lofi beats', 'Hans Zimmer'];
const RECENT_KEY = 'afterglow.recentSearches';
function readRecent(): string[] { try { const raw = localStorage.getItem(RECENT_KEY); return raw ? JSON.parse(raw) : []; } catch { return []; } }
function writeRecent(list: string[]) { try { localStorage.setItem(RECENT_KEY, JSON.stringify(list.slice(0, 8))); } catch { /* ignore */ } }
const EASE = [0.22, 1, 0.36, 1] as const;

export function SearchView({ onOpenNow }: SearchViewProps) {
  const { backend, searchTracks, refreshBackend, playTrack, addToQueue, playNextTrack, current, isPlaying } = useApp();
  const [query, setQuery] = useState('');
  const [lastQuery, setLastQuery] = useState('');
  const [results, setResults] = useState<Track[]>([]);
  const [playlists, setPlaylists] = useState<PlaylistSummary[]>([]);
  const [loading, setLoading] = useState(false);
  const [searched, setSearched] = useState(false);
  const [recentSearches, setRecentSearches] = useState<string[]>(() => readRecent());
  const [error, setError] = useState<string | null>(null);
  const [errorCode, setErrorCode] = useState<string | null>(null);
  const inputRef = useRef<HTMLInputElement>(null);
  const playlistImportRef = useRef<PlaylistImportHandle>(null);
  const runSeq = useRef(0);

  async function runSearch(raw: string) {
    const q = raw.trim();
    if (!q) {
      setError('Type a song, artist or lyric first.');
      setErrorCode('EMPTY_QUERY');
      inputRef.current?.focus();
      return;
    }
    const seq = ++runSeq.current;
    setQuery(q);
    setLastQuery(q);
    setLoading(true);
    setError(null);
    setErrorCode(null);
    setSearched(true);
    setPlaylists([]);
    try {
      const found = await searchTracks(q);
      if (seq !== runSeq.current) return;
      setResults(found.tracks);
      setPlaylists(found.playlists);
      const next = [q, ...recentSearches.filter((r) => r !== q)].slice(0, 8);
      setRecentSearches(next);
      writeRecent(next);
      if (found.tracks.length === 0 && found.playlists.length === 0) {
        setError(`Nothing came back for “${shortText(q, 40)}”. Try fewer words or another spelling.`);
        setErrorCode('EMPTY_RESULTS');
      }
    } catch (caught) {
      if (seq !== runSeq.current) return;
      setResults([]);
      setPlaylists([]);
      if (caught instanceof ApiClientError) {
        setError(caught.message);
        setErrorCode(caught.offline ? 'UNREACHABLE' : caught.code);
        if (!caught.offline) void refreshBackend(false);
      } else {
        setError('Something went wrong while searching. Try again.');
        setErrorCode('UNKNOWN');
      }
    } finally {
      if (seq === runSeq.current) setLoading(false);
    }
  }

  function handleSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    void runSearch(query);
  }

  const showInlineError =
    Boolean(error) &&
    (errorCode === 'EMPTY_QUERY' ||
      errorCode === 'EMPTY_RESULTS' ||
      (backend.status === 'online' && errorCode !== 'UNREACHABLE' && errorCode !== 'YTDLP_MISSING'));

  return (
    <div className="view search-view">
      <header className="page-top">
        <div className="brand-chip">
          <SunMark size={22} />
          <span>Afterglow</span>
        </div>
        <BackendPill />
      </header>

      <section className="search-hero" aria-labelledby="search-title">
        <p className="eyebrow">
          <span className="eyebrow-dot" aria-hidden="true" />
          Dig the crate
        </p>
        <h1 id="search-title" className="search-title">
          Find your next <em>favourite.</em>
        </h1>
        <p className="search-lede">
          Search JioSaavn, Audius and iTunes. No ads, no account, no noise. Every result lands in your crate for the queue
          to learn from.
        </p>

        <form className="search-form" onSubmit={handleSubmit} role="search">
          <label className="search-field">
            <Search size={20} aria-hidden="true" />
            <input
              ref={inputRef}
              type="search"
              value={query}
              onChange={(event) => {
                setQuery(event.target.value);
                if (errorCode === 'EMPTY_QUERY') {
                  setError(null);
                  setErrorCode(null);
                }
              }}
              placeholder="Song, artist, or a lyric…"
              aria-label="Search music"
              enterKeyHint="search"
              autoComplete="off"
              autoCapitalize="none"
              spellCheck={false}
              maxLength={120}
            />
            {query ? (
              <button
                type="button"
                className="search-clear"
                onClick={() => {
                  setQuery('');
                  inputRef.current?.focus();
                }}
                aria-label="Clear search"
              >
                <X size={16} aria-hidden="true" />
              </button>
            ) : null}
          </label>
          <button type="submit" className="search-submit" disabled={loading}>
            {loading ? (
              <LoaderCircle size={20} className="spin" aria-hidden="true" />
            ) : (
              <>
                Search
                <ArrowUpRight size={18} aria-hidden="true" />
              </>
            )}
            <span className="sr-only">{loading ? 'Searching' : ''}</span>
          </button>
        </form>

        {errorCode === 'EMPTY_QUERY' && error ? (
          <p className="search-field-error" role="alert">
            {error}
          </p>
        ) : null}

        <div className="search-suggestions" aria-label="Search ideas">
          <span className="suggestions-label">Try</span>
          {SUGGESTIONS.map((term) => (
            <button key={term} type="button" className="suggestion-chip" onClick={() => void runSearch(term)}>
              {term}
            </button>
          ))}
          <PlaylistImport ref={playlistImportRef} className="suggestion-chip playlist-import-chip" />
        </div>
        {recentSearches.length > 0 ? (
          <div className="search-suggestions" aria-label="Recent searches">
            <span className="suggestions-label">Recent</span>
            {recentSearches.map((term) => (
              <button key={term} type="button" className="suggestion-chip" onClick={() => void runSearch(term)}>
                {term}
              </button>
            ))}
          </div>
        ) : null}
      </section>

      <BackendNotice compact>
        <ImportMusicButton className="notice-link" icon={false}>
          Add music from this phone
        </ImportMusicButton>
      </BackendNotice>

      {loading ? (
        <div className="results-section" role="status" aria-live="polite">
          <div className="results-head">
            <h2>Searching the stacks…</h2>
          </div>
          <span className="sr-only">Searching YouTube for {lastQuery}</span>
          {[0, 1, 2, 3, 4].map((row) => (
            <div className="result-skeleton" key={row} aria-hidden="true">
              <span className="skeleton-line skeleton-index" />
              <span className="skeleton-block skeleton-art" />
              <span className="skeleton-copy">
                <span className="skeleton-line skeleton-title" />
                <span className="skeleton-line skeleton-sub" />
              </span>
            </div>
          ))}
        </div>
      ) : null}

      {!loading && (results.length > 0 || playlists.length > 0) ? (
        <>
          {results.length > 0 ? (
            <section className="results-section" aria-label="Song results">
              <div className="results-head">
                <h2>For “{shortText(lastQuery, 34)}”</h2>
                <span className="results-count">
                  {results.length} {results.length === 1 ? 'song' : 'songs'}
                </span>
              </div>
              <div className="results-list">
                {results.map((track, index) => {
                  const isCurrent = current?.id === track.id;
                  return (
                    <motion.button
                      key={track.id}
                      type="button"
                      className={`result-row ${isCurrent ? 'is-current' : ''}`}
                      onClick={() => {
                        playTrack(track);
                        onOpenNow();
                      }}
                      aria-label={`Play ${track.title} by ${track.artist}`}
                      initial={{ opacity: 0, y: 16 }}
                      animate={{ opacity: 1, y: 0 }}
                      transition={{ duration: 0.32, ease: EASE, delay: Math.min(index, 8) * 0.035 }}
                      whileTap={{ scale: 0.985 }}
                    >
                      <span className="result-index" aria-hidden="true">
                        {String(index + 1).padStart(2, '0')}
                      </span>
                      <CoverArt track={track} className="result-art" sizes="96px" eager={index < 4} />
                      <span className="result-copy">
                        <strong>{track.title}</strong>
                        <span>
                          {track.artist}
                          {track.duration > 0 ? ` · ${formatTime(track.duration)}` : ''}
                          {' · '}
                          <span className={`result-source result-source-${track.source}`}>{
                            track.source === 'jiosaavn' ? 'Saavn' : track.source === 'audius' ? 'Audius' : track.source === 'itunes' ? 'iTunes' : track.source
                          }</span>
                        </span>
                      </span>
                      <span className="result-play" aria-hidden="true" style={{ display: 'flex', gap: 6, alignItems: 'center' }}>
                        <button type="button" onClick={(e) => { e.stopPropagation(); playNextTrack(track); }} aria-label="Play next" style={{ background: 'none', border: 'none', cursor: 'pointer', padding: 0, color: 'inherit' }}><SkipForward size={15} /></button>
                        <button type="button" onClick={(e) => { e.stopPropagation(); addToQueue(track); }} aria-label="Add to queue" style={{ background: 'none', border: 'none', cursor: 'pointer', padding: 0, color: 'inherit' }}><ListPlus size={15} /></button>
                        <button type="button" onClick={(e) => {
                          e.stopPropagation();
                          const lists = getPlaylists();
                          const names = lists.map((p) => p.title).join('\n');
                          const choice = window.prompt(`Add to playlist:\n${names || '(none yet)'}\n\nEnter a playlist name (new or existing):`);
                          if (!choice || !choice.trim()) return;
                          let pl = lists.find((p) => p.title.toLowerCase() === choice.trim().toLowerCase());
                          if (!pl) pl = createPlaylist(choice.trim());
                          addTrackToPlaylist(pl.id, track.id);
                        }} aria-label="Add to playlist" style={{ background: 'none', border: 'none', cursor: 'pointer', padding: 0, color: 'inherit' }}><Plus size={15} /></button>
                        {isCurrent ? <Equalizer playing={isPlaying} /> : <Play size={17} fill="currentColor" />}
                      </span>
                    </motion.button>
                  );
                })}
              </div>
            </section>
          ) : null}

          {playlists.length > 0 ? (
            <section className="results-section playlist-results" aria-label="Playlist results">
              <div className="results-head">
                <h2>Playlists</h2>
                <span className="results-count">
                  {playlists.length} {playlists.length === 1 ? 'playlist' : 'playlists'}
                </span>
              </div>
              <div className="results-list">
                {playlists.map((playlist, index) => (
                  <motion.button
                    key={playlist.id}
                    type="button"
                    className="result-row playlist-row"
                    onClick={() => playlistImportRef.current?.open(playlist.url)}
                    aria-label={`Import playlist ${playlist.title}`}
                    initial={{ opacity: 0, y: 16 }}
                    animate={{ opacity: 1, y: 0 }}
                    transition={{ duration: 0.32, ease: EASE, delay: Math.min(index, 8) * 0.035 }}
                    whileTap={{ scale: 0.985 }}
                  >
                    <span className="result-index" aria-hidden="true">
                      {String(index + 1).padStart(2, '0')}
                    </span>
                    <span className="playlist-art" aria-hidden="true">
                      <ListMusic size={24} />
                    </span>
                    <span className="result-copy">
                      <strong>{playlist.title}</strong>
                      <span>
                        {playlist.channel}
                        {playlist.count > 1 ? ` · ${playlist.count} songs` : ''}
                      </span>
                    </span>
                    <span className="result-play" aria-hidden="true">
                      <Plus size={18} />
                    </span>
                  </motion.button>
                ))}
              </div>
            </section>
          ) : null}
        </>
      ) : null}

      {!loading && showInlineError && error ? (
        <div className="search-note" role="alert">
          <AlertCircle size={20} aria-hidden="true" />
          <p>{error}</p>
        </div>
      ) : null}

      {!loading && !searched ? (
        <section className="search-idle" aria-label="Search tips">
          <div className="search-idle-art" aria-hidden="true">
            <span className="idle-disc" />
            <span className="idle-card idle-card-one">
              <span>01</span>
            </span>
            <span className="idle-card idle-card-two">
              <span>02</span>
            </span>
            <span className="idle-spark">✦</span>
          </div>
          <div className="search-idle-copy">
            <h2>Start with a name, a mood, or a line you can’t get out of your head.</h2>
            <p>
              Tap a result to play it. Afterglow opens the full player, then tunes a queue around what you just heard.
            </p>
          </div>
        </section>
      ) : null}

      {!loading && searched && results.length === 0 && playlists.length === 0 && backend.status !== 'online' && !showInlineError ? (
        <div className="search-note" role="status">
          <AlertCircle size={20} aria-hidden="true" />
          <p>
            Search needs a network connection. Your own files don’t. Add music from this phone and keep listening.
          </p>
        </div>
      ) : null}

      <div className="search-local-card">
        <div>
          <span className="eyebrow">On this phone</span>
          <p>
            <strong>Got music stored here?</strong> Add it once. It plays directly from this phone, even when the server
            is down.
          </p>
        </div>
        <ImportMusicButton className="btn btn-outline btn-small" icon={false}>
          Add local music
        </ImportMusicButton>
      </div>
    </div>
  );
}
