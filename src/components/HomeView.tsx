import { useEffect, useMemo, useRef, useState } from 'react';
import { useApp } from '../state/AppContext';
import type { Track } from '../types';
import { getPlaylists, createPlaylist, deletePlaylist, exportPlaylistsJson, importPlaylistsJson, type StoredPlaylist } from '../lib/playlists';
import { PlaylistImport, type PlaylistImportHandle } from './PlaylistImport';
import { Equalizer, SectionHead, TrackRow } from './HomePieces';
import { ListMusic } from 'lucide-react';

interface HomeViewProps {
  onOpenNow: () => void;
}

export function HomeView({ onOpenNow }: HomeViewProps) {
  const {
    catalog,
    queue,
    queueMeta,
    current,
    isPlaying,
    radioTuning,
    history,
    ensureQueue,
    playTrack,
    likedIds,
    playPlaylist,
  } = useApp();

  const [playlists, setPlaylists] = useState<StoredPlaylist[]>(() => getPlaylists());
  const playlistImportRef = useRef<PlaylistImportHandle>(null);
  useEffect(() => { setPlaylists(getPlaylists()); }, [catalog.length]);
  function refreshPlaylists() { setPlaylists(getPlaylists()); }
  function handleNewPlaylist() {
    const name = window.prompt('Name your new playlist');
    if (name && name.trim()) { createPlaylist(name.trim()); refreshPlaylists(); }
  }
  function handleExport() {
    const json = exportPlaylistsJson();
    const blob = new Blob([json], { type: 'application/json' });
    const a = document.createElement('a');
    a.href = URL.createObjectURL(blob);
    a.download = 'afterglow-playlists.json';
    a.click();
    URL.revokeObjectURL(a.href);
  }
  function handleImportBackup() {
    const input = document.createElement('input');
    input.type = 'file';
    input.accept = 'application/json';
    input.onchange = async () => {
      const file = input.files?.[0];
      if (!file) return;
      const text = await file.text();
      const n = importPlaylistsJson(text);
      refreshPlaylists();
      alert(`Imported ${n} playlist${n === 1 ? '' : 's'}.`);
    };
    input.click();
  }

  useEffect(() => { ensureQueue(); }, [ensureQueue]);

  const madeForYou = useMemo(() => queue.map((q) => q.track).slice(0, 12), [queue]);
  const recentlyPlayed = useMemo(() => {
    const seen = new Set<string>();
    const ids: string[] = [];
    for (let i = history.length - 1; i >= 0; i -= 1) {
      const e = history[i];
      if (e.type !== 'play') continue;
      if (seen.has(e.trackId)) continue;
      seen.add(e.trackId);
      ids.push(e.trackId);
      if (ids.length >= 10) break;
    }
    return ids.map((id) => catalog.find((t) => t.id === id)).filter(Boolean) as Track[];
  }, [history, catalog]);

  const recent = catalog.filter((t) => !likedIds.has(t.id)).slice(0, 6);
  const likedTracks = catalog.filter((t) => likedIds.has(t.id)).slice(0, 6);

  return (
    <main className="home-view">
      <section className="home-hero" aria-label="Now playing">
        <div className="home-hero-copy">
          <p className="home-eyebrow">Afterglow</p>
          <h1 className="home-title">A warm room for the songs you love.</h1>
          <p className="home-sub">{current ? `${current.title} — ${current.artist}` : 'Pick a song to begin.'}</p>
        </div>
        {current ? (
          <button type="button" className="home-hero-card" onClick={onOpenNow}>
            {current.thumbnail ? <img src={current.thumbnail} alt="" /> : null}
            <span className="home-hero-card-copy">
              <strong>{current.title}</strong>
              <span>{current.artist}</span>
            </span>
            <span className="home-hero-card-play" aria-hidden="true">
              {isPlaying ? <Equalizer playing={true} /> : <ListMusic size={18} />}
            </span>
          </button>
        ) : null}
      </section>

      {radioTuning ? <p className="home-tuning">Tuning the radio…</p> : null}

      {queue.length > 0 ? (
        <section className="home-section" aria-label="Made for you">
          <SectionHead title="Made for you" hint="Fresh picks, rebuilt as you listen." />
          <div className="home-track-list">
            {madeForYou.map((track) => (
              <TrackRow key={track.id} track={track} onPlay={() => { playTrack(track); onOpenNow(); }} />
            ))}
          </div>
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

      {recentlyPlayed.length > 0 ? (
        <section className="home-section" aria-label="Listening history">
          <SectionHead title="Recently played" hint="Your listening history." />
          <div className="home-track-list">
            {recentlyPlayed.map((track) => (
              <TrackRow key={track.id} track={track} onPlay={() => { playTrack(track); onOpenNow(); }} />
            ))}
          </div>
        </section>
      ) : null}

      {likedTracks.length > 0 ? (
        <section className="home-section" aria-label="Liked songs">
          <SectionHead title="Liked songs" hint="Songs you hearted." />
          <div className="home-track-list">
            {likedTracks.map((track) => (
              <TrackRow key={track.id} track={track} onPlay={() => { playTrack(track); onOpenNow(); }} />
            ))}
          </div>
        </section>
      ) : null}

      <section className="home-section" aria-label="Your playlists">
        <SectionHead title="Your playlists" hint="Saved and auto-made mixes." action={<div style={{ display: 'flex', gap: 8 }}><button type="button" className="home-section-action" onClick={handleNewPlaylist}>New playlist</button><button type="button" className="home-section-action" onClick={handleExport}>Export</button><button type="button" className="home-section-action" onClick={handleImportBackup}>Import</button></div>} />
        {playlists.length === 0 ? (
          <p className="np-lyrics-empty">No playlists yet. Tap “New playlist” to create one.</p>
        ) : (
          <div className="home-track-list">
            {playlists.map((pl) => (
              <div key={pl.id} className="home-track-row" style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
                <button type="button" style={{ flex: 1, display: 'flex', alignItems: 'center', gap: 10, background: 'none', border: 'none', padding: 0, textAlign: 'left', cursor: 'pointer' }} onClick={() => playPlaylist(pl.id)}>
                  <span className="playlist-art" aria-hidden="true"><ListMusic size={20} /></span>
                  <span className="home-track-copy">
                    <strong>{pl.title}</strong>
                    <span>{pl.trackIds.length} songs · {pl.source}</span>
                  </span>
                </button>
                <button type="button" className="np-icon-btn" onClick={() => { if (confirm('Delete this playlist?')) { deletePlaylist(pl.id); refreshPlaylists(); } }} aria-label="Delete playlist">×</button>
              </div>
            ))}
          </div>
        )}
      </section>

      <PlaylistImport ref={playlistImportRef} />
    </main>
  );
}
