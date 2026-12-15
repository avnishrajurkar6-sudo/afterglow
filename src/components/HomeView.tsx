import { useEffect, useMemo, useState } from 'react';
import { ArrowUpRight, HardDrive, ListMusic, Play, Search, Sparkles } from 'lucide-react';
import { getPlaylists, type StoredPlaylist } from '../lib/playlists';
import { SPOTIFY_CHARTS } from '../lib/api';
import { PlaylistImport, type PlaylistImportHandle } from './PlaylistImport';
import { useRef } from 'react';
import { motion } from 'motion/react';
import { useApp } from '../state/AppContext';
import type { Track } from '../types';
import { BUCKET_GREETING, formatTime, getTimeBucket } from '../lib/format';
import { BackendPill } from './BackendPill';
import { CoverArt } from './CoverArt';
import { CoverRail } from './CoverRail';
import { Equalizer } from './Equalizer';
import { ImportMusicButton } from './ImportMusicButton';
import { SunMark } from './SunMark';

interface HomeViewProps {
  onOpenSearch: () => void;
  onOpenQueue: () => void;
  onOpenNow: () => void;
}

const EASE = [0.22, 1, 0.36, 1] as const;

function SectionHead({ title, hint, action }: { title: string; hint?: string; action?: React.ReactNode }) {
  return (
    <div className="section-head" style={{ display: 'flex', alignItems: 'baseline', justifyContent: 'space-between', gap: 12 }}>
      <div className="section-head-copy">
        <h2>{title}</h2>
        {hint ? <p>{hint}</p> : null}
      </div>
      {action}
    </div>
  );
}

function TrackRow({ track, onPlay }: { track: Track; onPlay: () => void }) {
  const { current, isPlaying } = useApp();
  const isCurrent = current?.id === track.id;
  return (
    <button type="button" className={`home-track-row ${isCurrent ? 'is-current' : ''}`} onClick={onPlay}>
      <CoverArt track={track} className="home-track-art" sizes="56px" />
      <span className="home-track-copy">
        <strong>{track.title}</strong>
        <span>{track.artist}{track.duration > 0 ? ` · ${formatTime(track.duration)}` : ''}</span>
      </span>
      <span className="home-track-end">
        {isCurrent ? <Equalizer playing={isPlaying} /> : <Play size={16} fill="currentColor" />}
      </span>
    </button>
  );
}

export function HomeView({ onOpenSearch, onOpenQueue, onOpenNow }: HomeViewProps) {
  const {
    catalog,
    queue,
    queueMeta,
    current,
    isPlaying,
    radioTuning,
    ensureQueue,
    playTrack,
    likedIds,
  } = useApp();

  const bucket = getTimeBucket(new Date());
  const greeting = `${BUCKET_GREETING[bucket]}, Avnish`;
  const recent = useMemo(() => catalog.slice(0, 18), [catalog]);
  const localTracks = useMemo(() => catalog.filter((track) => track.source === 'local'), [catalog]);
  const likedTracks = useMemo(() => catalog.filter((t) => likedIds.has(t.id)), [catalog, likedIds]);
  const madeForYou = useMemo(() => queue.map((q) => q.track).slice(0, 12), [queue]);
  const [playlists, setPlaylists] = useState<StoredPlaylist[]>(() => getPlaylists());
  const playlistImportRef = useRef<PlaylistImportHandle>(null);
  useEffect(() => { setPlaylists(getPlaylists()); }, [catalog.length]);

  useEffect(() => {
    if (catalog.length > 0 && queue.length === 0) ensureQueue();
  }, [catalog.length, queue.length, current?.id]);

  return (
    <div className="view home-view">
      <header className="home-top">
        <div className="brand-chip">
          <SunMark size={22} />
          <span>Afterglow</span>
        </div>
        <div className="top-actions">
          <BackendPill />
          <ImportMusicButton className="add-button" icon>
            <span className="add-button-label">Add music</span>
          </ImportMusicButton>
        </div>
      </header>

      <section className="home-hero" aria-labelledby="home-title">
        <motion.p className="eyebrow hero-greeting" initial={{ opacity: 0, y: 14 }} animate={{ opacity: 1, y: 0 }} transition={{ duration: 0.45, ease: EASE }}>
          <span className="eyebrow-dot" aria-hidden="true" />
          {greeting}
        </motion.p>
        <motion.h1 id="home-title" className="hero-title" initial={{ opacity: 0, y: 34 }} animate={{ opacity: 1, y: 0 }} transition={{ duration: 0.7, ease: EASE, delay: 0.04 }}>
          <span className="hero-word hero-word-after">After</span>
          <span className="hero-word hero-word-glow">glow<em>.</em></span>
        </motion.h1>
        <motion.button type="button" className="hero-search" onClick={onOpenSearch} initial={{ opacity: 0, y: 18 }} animate={{ opacity: 1, y: 0 }} transition={{ duration: 0.55, ease: EASE, delay: 0.16 }}>
          <span className="hero-search-icon" aria-hidden="true"><Search size={19} strokeWidth={2.3} /></span>
          <span className="hero-search-text">What do you want to play?</span>
          <span className="hero-search-go" aria-hidden="true"><ArrowUpRight size={19} /></span>
        </motion.button>
      </section>

      {current ? (
        <section className="home-section" aria-label="Now spinning">
          <SectionHead title="Now spinning" hint={isPlaying ? 'Live from your listening room.' : 'Paused and waiting for you.'} />
          <button type="button" className="current-feature" onClick={onOpenNow}>
            <span className={`current-art ${isPlaying ? 'is-playing' : ''}`}>
              <CoverArt track={current} eager sizes="200px" />
              <span className="current-eq"><Equalizer playing={isPlaying} /></span>
            </span>
            <span className="current-info">
              <span className="current-state">{isPlaying ? 'Playing now' : 'Paused'}</span>
              <strong className="current-title">{current.title}</strong>
              <span className="current-artist">{current.artist}</span>
              <span className="current-cta">Open the player <ArrowUpRight size={16} aria-hidden="true" /></span>
            </span>
          </button>
        </section>
      ) : null}

      {madeForYou.length > 0 ? (
        <section className="home-section" aria-label="Made for you">
          <SectionHead title="Made for you" hint={radioTuning ? 'Tuning fresh neighbours…' : queueMeta?.summary ?? 'Picks that explain themselves.'} action={
            <button type="button" className="home-section-action" onClick={onOpenQueue}>See all <ArrowUpRight size={14} /></button>
          } />
          <CoverRail items={madeForYou} onPick={(track) => { playTrack(track); onOpenNow(); }} />
        </section>
      ) : null}

      {recent.length > 0 ? (
        <section className="home-section" aria-label="Recently played">
          <SectionHead title="Jump back in" hint="Your latest finds." />
          <div className="home-track-list">
            {recent.slice(0, 8).map((track) => (
              <TrackRow key={track.id} track={track} onPlay={() => { playTrack(track); onOpenNow(); }} />
            ))}
          </div>
        </section>
      ) : null}

      {likedTracks.length > 0 ? (
        <section className="home-section" aria-label="Liked songs">
          <SectionHead title="Liked songs" hint={`${likedTracks.length} ${likedTracks.length === 1 ? 'song' : 'songs'} you love.`} />
          <CoverRail items={likedTracks.slice(0, 12)} onPick={(track) => { playTrack(track); onOpenNow(); }} />
        </section>
      ) : null}

      <section className="home-section" aria-label="Music on this phone">
        <SectionHead title="From this phone" hint="No server, no Wi-Fi, no problem." />
        <div className="local-card">
          <span className="local-icon" aria-hidden="true"><HardDrive size={22} /></span>
          <div className="local-card-copy">
            <strong>{localTracks.length > 0 ? `${localTracks.length} ${localTracks.length === 1 ? 'song' : 'songs'} ready offline` : 'Your own music, no server needed'}</strong>
            <p>{localTracks.length > 0 ? 'Tap a track to play it straight from this phone.' : 'MP3, M4A, WAV, OGG or FLAC. They stay on this phone.'}</p>
          </div>
          <ImportMusicButton className="btn btn-ink btn-small">{localTracks.length > 0 ? 'Add more' : 'Add music'}</ImportMusicButton>
        </div>
        {localTracks.length > 0 ? (
          <div className="home-track-list">
            {localTracks.slice(0, 6).map((track) => (
              <TrackRow key={track.id} track={track} onPlay={() => { playTrack(track); onOpenNow(); }} />
            ))}
          </div>
        ) : null}
      </section>

      {catalog.length === 0 ? (
        <motion.section className="start-card" initial={{ opacity: 0, y: 22 }} animate={{ opacity: 1, y: 0 }} transition={{ duration: 0.55, ease: EASE, delay: 0.1 }}>
          <span className="start-kicker"><Sparkles size={14} aria-hidden="true" /> A fresh room</span>
          <h2>Nothing here yet.<br /><em>Let's fix that.</em></h2>
          <p>Search for a song, or bring the music already on this phone. Your queue learns from every play, skip and replay.</p>
          <div className="start-actions">
            <button type="button" className="btn btn-ember" onClick={onOpenSearch}><Search size={17} aria-hidden="true" /> Search songs</button>
            <ImportMusicButton className="btn btn-outline">Add from this phone</ImportMusicButton>
          </div>
        </motion.section>
      ) : null}

      {playlists.length > 0 ? (
        <section className="home-section" aria-label="Your playlists">
          <SectionHead title="Your playlists" hint="Saved and auto-made mixes." />
          <div className="home-track-list">
            {playlists.map((pl) => (
              <button key={pl.id} type="button" className="home-track-row" onClick={() => {}}>
                <span className="playlist-art" aria-hidden="true"><ListMusic size={20} /></span>
                <span className="home-track-copy">
                  <strong>{pl.title}</strong>
                  <span>{pl.trackIds.length} songs · {pl.source}</span>
                </span>
              </button>
            ))}
          </div>
        </section>
      ) : null}

      <section className="home-section" aria-label="Spotify charts">
        <SectionHead title="Spotify charts" hint="One tap to import public charts." />
        <div className="home-track-list">
          {SPOTIFY_CHARTS.map((c) => (
            <button key={c.url} type="button" className="home-track-row" onClick={() => playlistImportRef.current?.open(c.url)}>
              <span className="playlist-art" aria-hidden="true"><ListMusic size={20} /></span>
              <span className="home-track-copy">
                <strong>{c.title}</strong>
                <span>Spotify · import</span>
              </span>
              <span className="home-track-end"><ArrowUpRight size={16} /></span>
            </button>
          ))}
        </div>
        <PlaylistImport ref={playlistImportRef} className="suggestion-chip playlist-import-chip" />
      </section>

      <footer className="home-footer">
        <SunMark size={22} />
        <p>Made for Avnish &amp; friends.</p>
        <span>No ads. No accounts. No noise.</span>
      </footer>
    </div>
  );
}
