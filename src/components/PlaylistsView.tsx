import { useState } from 'react';
import { ArrowUpRight, ListMusic, Play, Plus, Trash2, X } from 'lucide-react';
import { motion } from 'motion/react';
import { useApp } from '../state/AppContext';
import { CoverArt } from './CoverArt';
import type { Track } from '../types';
import {
  getPlaylists, createPlaylist, deletePlaylist, renamePlaylist,
  addTrackToPlaylist, removeTrackFromPlaylist, reorderPlaylist,
  type StoredPlaylist,
} from '../lib/playlists';

export function PlaylistsView({ onOpenNow }: { onOpenNow: () => void }) {
  const { catalog, playTrack, playPlaylist } = useApp();
  const [lists, setLists] = useState<StoredPlaylist[]>(() => getPlaylists());
  const [selected, setSelected] = useState<string | null>(null);
  const refresh = () => setLists(getPlaylists());

  function newPlaylist() {
    const name = window.prompt('Name your new playlist');
    if (name && name.trim()) { createPlaylist(name.trim()); refresh(); }
  }

  const sel = lists.find((p) => p.id === selected) || null;
  const selTracks = sel ? sel.trackIds.map((id) => catalog.find((t) => t.id === id)).filter(Boolean) as Track[] : [];

  if (sel) {
    return (
      <div className="view playlists-view">
        <header className="home-top">
          <button type="button" className="np-icon-btn" onClick={() => setSelected(null)} aria-label="Back"><X size={20} /></button>
          <div className="brand-chip"><ListMusic size={20} /><span>{sel.title}</span></div>
          <button type="button" className="home-section-action" onClick={() => {
            const n = window.prompt('Rename playlist', sel.title);
            if (n && n.trim()) { renamePlaylist(sel.id, n.trim()); refresh(); }
          }}>Rename</button>
        </header>
        <div style={{ display: 'flex', gap: 8, margin: '12px 0' }}>
          <button type="button" className="btn btn-ember" onClick={() => playPlaylist(sel.id)}>Play all</button>
          <button type="button" className="btn btn-outline" onClick={() => { if (confirm('Delete this playlist?')) { deletePlaylist(sel.id); setSelected(null); refresh(); } }}>Delete</button>
        </div>
        {selTracks.length === 0 ? (
          <p className="np-lyrics-empty">Empty. Add songs from Search or Now Playing.</p>
        ) : (
          <div className="home-track-list">
            {selTracks.map((t, i) => (
              <div key={t.id} className="home-track-row" style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
                <button type="button" style={{ flex: 1, display: 'flex', alignItems: 'center', gap: 10, background: 'none', border: 'none', padding: 0, textAlign: 'left', cursor: 'pointer' }} onClick={() => { playTrack(t); onOpenNow(); }}>
                  <span className="result-index">{String(i + 1).padStart(2, '0')}</span>
                  <CoverArt track={t} className="home-track-art" sizes="56px" />
                  <span className="home-track-copy"><strong>{t.title}</strong><span>{t.artist}</span></span>
                </button>
                <button type="button" className="np-icon-btn" onClick={() => { removeTrackFromPlaylist(sel.id, t.id); refresh(); }} aria-label="Remove">−</button>
                {i > 0 ? <button type="button" className="np-icon-btn" onClick={() => { reorderPlaylist(sel.id, i, i - 1); refresh(); }} aria-label="Move up">↑</button> : null}
              </div>
            ))}
          </div>
        )}
      </div>
    );
  }

  return (
    <div className="view playlists-view">
      <header className="home-top">
        <div className="brand-chip"><ListMusic size={20} /><span>Playlists</span></div>
        <button type="button" className="btn btn-ember btn-small" onClick={newPlaylist}><Plus size={14} /> New</button>
      </header>
      {lists.length === 0 ? (
        <p className="np-lyrics-empty">No playlists yet. Tap “New” to create one.</p>
      ) : (
        <div className="home-track-list">
          {lists.map((pl) => (
            <button key={pl.id} type="button" className="home-track-row" onClick={() => setSelected(pl.id)} style={{ width: '100%', textAlign: 'left' }}>
              <span className="playlist-art" aria-hidden="true"><ListMusic size={20} /></span>
              <span className="home-track-copy">
                <strong>{pl.title}</strong>
                <span>{pl.trackIds.length} songs · {pl.source}</span>
              </span>
              <span className="home-track-end"><ArrowUpRight size={16} /></span>
            </button>
          ))}
        </div>
      )}
    </div>
  );
}
