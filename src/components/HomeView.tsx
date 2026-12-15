import { useEffect, useMemo } from 'react';
import { ArrowUpRight, HardDrive, ListMusic, Play, Search, Sparkles } from 'lucide-react';
import { motion } from 'motion/react';
import { useApp } from '../state/AppContext';
import { BUCKET_GREETING, formatTime, getTimeBucket } from '../lib/format';
import { QUEUE_KIND_LABEL } from '../lib/queue-kinds';
import { BackendNotice } from './BackendNotice';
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

const MARQUEE_ITEMS = [
  'No ads',
  'Your queue learns you',
  'YouTube audio through your own server',
  'Your phone’s music plays offline',
  'Built for Avnish & friends',
];

const EASE = [0.22, 1, 0.36, 1] as const;

function SectionHead({ index, title, hint }: { index: string; title: string; hint?: string }) {
  return (
    <div className="section-head">
      <span className="section-no" aria-hidden="true">
        {index}
      </span>
      <div className="section-head-copy">
        <h2>{title}</h2>
        {hint ? <p>{hint}</p> : null}
      </div>
    </div>
  );
}

function HeroSun() {
  return (
    <svg className="hero-sun" viewBox="0 0 220 220" fill="none" aria-hidden="true">
      <g stroke="#1A1613" strokeWidth="5" strokeLinecap="round">
        <path d="M110 6v22" />
        <path d="M110 192v22" />
        <path d="M6 110h22" />
        <path d="M192 110h22" />
        <path d="M36.5 36.5l15.5 15.5" />
        <path d="M168 168l15.5 15.5" />
        <path d="M183.5 36.5L168 52" />
        <path d="M52 168l-15.5 15.5" />
        <path d="M62 17l9 20" />
        <path d="M149 183l9 20" />
        <path d="M17 62l20 9" />
        <path d="M183 149l20 9" />
        <path d="M158 17l-9 20" />
        <path d="M71 183l-9 20" />
        <path d="M203 62l-20 9" />
        <path d="M37 149l-20 9" />
      </g>
      <circle cx="110" cy="110" r="68" fill="#F4AE3D" stroke="#1A1613" strokeWidth="3" />
      <circle cx="110" cy="110" r="45" stroke="#1A1613" strokeWidth="3" strokeDasharray="3 9" />
      <circle cx="110" cy="110" r="19" fill="#E4522C" stroke="#1A1613" strokeWidth="3" />
      <circle cx="110" cy="110" r="6" fill="#F2E7D5" stroke="#1A1613" strokeWidth="2.5" />
    </svg>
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
    playQueueIndex,
  } = useApp();

  const bucket = getTimeBucket(new Date());
  const greeting = `${BUCKET_GREETING[bucket]}, Avnish`;
  const recent = useMemo(() => catalog.slice(0, 12), [catalog]);
  const localTracks = useMemo(() => catalog.filter((track) => track.source === 'local'), [catalog]);

  useEffect(() => {
    if (catalog.length > 0 && queue.length === 0) ensureQueue();
    // Only react when the crate gains music, the queue empties, or the seed changes.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [catalog.length, queue.length, current?.id]);

  let sectionCounter = 0;
  const nextNumber = () => String(++sectionCounter).padStart(2, '0');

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
        <HeroSun />
        <motion.p
          className="eyebrow hero-greeting"
          initial={{ opacity: 0, y: 14 }}
          animate={{ opacity: 1, y: 0 }}
          transition={{ duration: 0.45, ease: EASE }}
        >
          <span className="eyebrow-dot" aria-hidden="true" />
          {greeting}
        </motion.p>
        <motion.h1
          id="home-title"
          className="hero-title"
          aria-label="Afterglow."
          initial={{ opacity: 0, y: 34 }}
          animate={{ opacity: 1, y: 0 }}
          transition={{ duration: 0.7, ease: EASE, delay: 0.04 }}
        >
          <span className="hero-word hero-word-after">After</span>
          <span className="hero-word hero-word-glow">
            glow<em>.</em>
          </span>
        </motion.h1>
        <motion.p
          className="hero-sub"
          initial={{ opacity: 0, y: 18 }}
          animate={{ opacity: 1, y: 0 }}
          transition={{ duration: 0.55, ease: EASE, delay: 0.16 }}
        >
          Your music, after the noise stops. No ads. No accounts. Just your next favourite song.
        </motion.p>
        <motion.button
          type="button"
          className="hero-search"
          onClick={onOpenSearch}
          initial={{ opacity: 0, y: 18 }}
          animate={{ opacity: 1, y: 0 }}
          transition={{ duration: 0.55, ease: EASE, delay: 0.24 }}
        >
          <span className="hero-search-icon" aria-hidden="true">
            <Search size={19} strokeWidth={2.3} />
          </span>
          <span className="hero-search-text">Search YouTube or this phone</span>
          <span className="hero-search-go" aria-hidden="true">
            <ArrowUpRight size={19} />
          </span>
        </motion.button>
      </section>

      <div className="marquee" aria-hidden="true">
        <div className="marquee-track">
          {[0, 1].map((copy) => (
            <div className="marquee-group" key={copy}>
              {MARQUEE_ITEMS.map((item) => (
                <span className="marquee-item" key={`${copy}-${item}`}>
                  {item}
                  <span className="marquee-star">✦</span>
                </span>
              ))}
            </div>
          ))}
        </div>
      </div>

      <BackendNotice>
        <ImportMusicButton className="notice-link" icon={false}>
          Add music from this phone
        </ImportMusicButton>
      </BackendNotice>

      {catalog.length === 0 ? (
        <motion.section
          className="start-card"
          initial={{ opacity: 0, y: 22 }}
          animate={{ opacity: 1, y: 0 }}
          transition={{ duration: 0.55, ease: EASE, delay: 0.1 }}
        >
          <span className="start-kicker">
            <Sparkles size={14} aria-hidden="true" />
            A fresh room
          </span>
          <h2>
            Nothing here yet.
            <br />
            <em>Let’s fix that.</em>
          </h2>
          <p>
            Search YouTube through your own server, or bring the music already on this phone. Your queue learns from
            every play, skip and replay.
          </p>
          <div className="start-actions">
            <button type="button" className="btn btn-ember" onClick={onOpenSearch}>
              <Search size={17} aria-hidden="true" />
              Search YouTube
            </button>
            <ImportMusicButton className="btn btn-outline">Add from this phone</ImportMusicButton>
          </div>
          <div className="start-steps" aria-label="How Afterglow works">
            <span>
              <b>1</b> Find a song
            </span>
            <span>
              <b>2</b> Press play
            </span>
            <span>
              <b>3</b> See why each next pick is there
            </span>
          </div>
        </motion.section>
      ) : null}

      {current ? (
        <section className="home-section current-section" aria-label="Now spinning">
          <SectionHead
            index={nextNumber()}
            title="Now spinning"
            hint={isPlaying ? 'Live from your listening room.' : 'Paused and waiting for you.'}
          />
          <button type="button" className="current-feature" onClick={onOpenNow}>
            <span className={`current-art ${isPlaying ? 'is-playing' : ''}`}>
              <CoverArt track={current} eager sizes="200px" />
              <span className="current-eq">
                <Equalizer playing={isPlaying} />
              </span>
            </span>
            <span className="current-info">
              <span className="current-state">{isPlaying ? 'Playing now' : 'Paused'}</span>
              <strong className="current-title">{current.title}</strong>
              <span className="current-artist">{current.artist}</span>
              <span className="current-cta">
                Open the player
                <ArrowUpRight size={16} aria-hidden="true" />
              </span>
            </span>
          </button>
        </section>
      ) : null}

      {recent.length > 0 ? (
        <section className="home-section crate-section" aria-label="The crate">
          <SectionHead index={nextNumber()} title="The crate" hint="Your latest finds. Scroll the shelf — the covers answer." />
          <CoverRail
            items={recent}
            onPick={(track) => {
              playTrack(track);
              onOpenNow();
            }}
          />
        </section>
      ) : null}

      {queue.length > 0 ? (
        <section className="home-section next-section" aria-label="Next up">
          <SectionHead
            index={nextNumber()}
            title="Next up"
            hint={radioTuning ? 'Tuning fresh neighbours from YouTube…' : queueMeta?.summary ?? 'Picks that explain themselves.'}
          />
          <div className="next-preview">
            {queue.slice(0, 3).map((pick, index) => (
              <button
                type="button"
                key={pick.track.id}
                className={`next-row kind-${pick.kind}`}
                onClick={() => {
                  playQueueIndex(index);
                  onOpenNow();
                }}
              >
                <span className="next-num" aria-hidden="true">
                  {String(index + 1).padStart(2, '0')}
                </span>
                <CoverArt track={pick.track} className="next-art" sizes="96px" />
                <span className="next-copy">
                  <strong>{pick.track.title}</strong>
                  <span className="next-reason">
                    <span className="next-kind">{QUEUE_KIND_LABEL[pick.kind]}</span>
                    {pick.reason}
                  </span>
                </span>
                <span className="next-play" aria-hidden="true">
                  <Play size={16} fill="currentColor" />
                </span>
              </button>
            ))}
          </div>
          <button type="button" className="next-open" onClick={onOpenQueue}>
            <ListMusic size={18} aria-hidden="true" />
            <span>See the full queue and why each pick is there</span>
            <ArrowUpRight size={17} aria-hidden="true" />
          </button>
        </section>
      ) : null}

      <section className="home-section local-section" aria-label="Music on this phone">
        <SectionHead index={nextNumber()} title="From this phone" hint="No server, no Wi-Fi, no problem." />
        <div className="local-card">
          <span className="local-icon" aria-hidden="true">
            <HardDrive size={22} />
          </span>
          <div className="local-card-copy">
            <strong>
              {localTracks.length > 0
                ? `${localTracks.length} ${localTracks.length === 1 ? 'song' : 'songs'} ready offline`
                : 'Your own music, no server needed'}
            </strong>
            <p>
              {localTracks.length > 0
                ? 'Tap a track to play it straight from this phone, even when the server is down.'
                : 'MP3, M4A, WAV, OGG or FLAC. They stay on this phone and play even when the server is off.'}
            </p>
          </div>
          <ImportMusicButton className="btn btn-ink btn-small">
            {localTracks.length > 0 ? 'Add more' : 'Add music'}
          </ImportMusicButton>
        </div>

        {localTracks.length > 0 ? (
          <div className="local-list">
            {localTracks.map((track) => {
              const isCurrent = current?.id === track.id;
              return (
                <button
                  type="button"
                  key={track.id}
                  className={`local-row ${isCurrent ? 'is-current' : ''}`}
                  onClick={() => {
                    playTrack(track);
                    onOpenNow();
                  }}
                  aria-label={`Play ${track.title} from this phone`}
                >
                  <CoverArt track={track} className="local-row-art" sizes="56px" />
                  <span className="local-row-copy">
                    <strong>{track.title}</strong>
                    <span>
                      {track.artist}
                      {track.duration > 0 ? ` · ${formatTime(track.duration)}` : ''}
                    </span>
                  </span>
                  <span className="local-row-end" aria-hidden="true">
                    {isCurrent ? <Equalizer playing={isPlaying} /> : <Play size={17} fill="currentColor" />}
                  </span>
                </button>
              );
            })}
          </div>
        ) : null}
      </section>

      <footer className="home-footer">
        <SunMark size={22} />
        <p>Made for Avnish &amp; friends.</p>
        <span>No ads. No accounts. No noise.</span>
      </footer>
    </div>
  );
}
