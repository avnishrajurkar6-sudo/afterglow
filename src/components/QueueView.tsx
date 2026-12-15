import { useEffect, useMemo } from 'react';
import {
  ArrowUpRight,
  AudioLines,
  ChevronDown,
  Dices,
  History,
  LoaderCircle,
  Play,
  RefreshCw,
  Sparkles,
  X,
} from 'lucide-react';
import { AnimatePresence, motion } from 'motion/react';
import type { QueueKind } from '../types';
import { formatTime } from '../lib/format';
import { QUEUE_GAP_TITLE, QUEUE_KIND_LABEL } from '../lib/queue-kinds';
import { useApp } from '../state/AppContext';
import { BackendNotice } from './BackendNotice';
import { BackendPill } from './BackendPill';
import { CoverArt } from './CoverArt';
import { SunMark } from './SunMark';

interface QueueViewProps {
  onOpenNow: () => void;
  onOpenSearch: () => void;
}

const KINDS: QueueKind[] = ['similar', 'rediscover', 'wildcard'];
const KIND_ICON = { similar: AudioLines, rediscover: History, wildcard: Dices } as const;
const EASE = [0.22, 1, 0.36, 1] as const;

export function QueueView({ onOpenNow, onOpenSearch }: QueueViewProps) {
  const {
    queue,
    queueMeta,
    radioTuning,
    ensureQueue,
    rebuildQueue,
    playQueueIndex,
    removeQueuePick,
    catalog,
  } = useApp();

  useEffect(() => {
    ensureQueue();
    // Re-check when the crate changes (for example after radio neighbours arrive).
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [catalog.length]);

  const counts = useMemo(() => {
    const base: Record<QueueKind, number> = { similar: 0, rediscover: 0, wildcard: 0 };
    for (const pick of queue) base[pick.kind] += 1;
    return base;
  }, [queue]);

  const gaps = queue.length > 0 ? (queueMeta?.gaps ?? []).filter((gap) => counts[gap.kind] === 0) : [];

  return (
    <div className="view queue-view">
      <header className="page-top">
        <div className="brand-chip">
          <SunMark size={22} />
          <span>Afterglow</span>
        </div>
        <BackendPill />
      </header>

      <section className="queue-hero" aria-labelledby="queue-title">
        <p className="eyebrow">
          <span className="eyebrow-dot" aria-hidden="true" />
          The queue
        </p>
        <h1 id="queue-title" className="queue-title">
          Next up,
          <br />
          <em>with reasons.</em>
        </h1>
        <p className="queue-lede">
          {queueMeta?.summary ?? 'Play something and this queue starts learning from you.'}
        </p>

        <div className="queue-chips" aria-label="Mix of pick types">
          {KINDS.map((kind) => {
            const Icon = KIND_ICON[kind];
            return (
              <span className={`kind-chip kind-${kind}`} key={kind}>
                <Icon size={14} aria-hidden="true" />
                {QUEUE_KIND_LABEL[kind]}
                <b>{counts[kind]}</b>
              </span>
            );
          })}
        </div>

        {queueMeta?.topArtist ? (
          <p className="queue-top-artist">
            You’ve been circling <strong>{queueMeta.topArtist}</strong> lately.
          </p>
        ) : null}

        <div className="queue-actions">
          <button
            type="button"
            className="btn btn-ember queue-play"
            disabled={queue.length === 0}
            onClick={() => {
              playQueueIndex(0);
              onOpenNow();
            }}
          >
            <Play size={17} fill="currentColor" aria-hidden="true" />
            Play next pick
          </button>
          <button type="button" className="btn btn-outline" onClick={rebuildQueue}>
            <RefreshCw size={16} aria-hidden="true" />
            Rebuild
          </button>
        </div>

        {radioTuning ? (
          <p className="tuning-strip" role="status">
            <LoaderCircle size={15} className="spin" aria-hidden="true" />
            Tuning fresh neighbours from YouTube…
          </p>
        ) : null}
      </section>

      <BackendNotice compact />

      {queue.length === 0 ? (
        <section className="queue-empty" aria-label="Empty queue">
          <div className="queue-empty-art" aria-hidden="true">
            <span className="empty-card empty-card-back">03</span>
            <span className="empty-card empty-card-mid">02</span>
            <span className="empty-card empty-card-front">
              <Sparkles size={20} />
              01
            </span>
            <span className="empty-sun" />
          </div>
          <h2>Nothing queued yet.</h2>
          <p>
            Search for a song or play something from this phone. Afterglow builds the next picks from what you finish,
            skip and replay — and explains every one.
          </p>
          <button type="button" className="btn btn-ember" onClick={onOpenSearch}>
            Find a song
            <ArrowUpRight size={17} aria-hidden="true" />
          </button>
        </section>
      ) : null}

      {queue.length > 0 ? (
        <ul className="queue-list" aria-label="Upcoming picks">
          <AnimatePresence initial={false}>
            {queue.map((pick, index) => {
              const KindIcon = KIND_ICON[pick.kind];
              return (
                <motion.li
                  layout
                  key={pick.track.id}
                  className={`queue-card kind-${pick.kind}`}
                  initial={{ opacity: 0, y: 18 }}
                  animate={{ opacity: 1, y: 0 }}
                  exit={{ opacity: 0, x: 28, scale: 0.96 }}
                  transition={{ duration: 0.3, ease: EASE, delay: Math.min(index, 5) * 0.035 }}
                >
                  <span className="queue-number" aria-hidden="true">
                    {String(index + 1).padStart(2, '0')}
                  </span>
                  <button
                    type="button"
                    className="queue-main"
                    onClick={() => {
                      playQueueIndex(index);
                      onOpenNow();
                    }}
                    aria-label={`Play ${pick.track.title} by ${pick.track.artist}`}
                  >
                    <span className="queue-art">
                      <CoverArt track={pick.track} sizes="144px" />
                    </span>
                    <span className="queue-copy">
                      <strong className="queue-song-title">{pick.track.title}</strong>
                      <span className="queue-artist">
                        {pick.track.artist}
                        {pick.track.duration > 0 ? ` · ${formatTime(pick.track.duration)}` : ''}
                      </span>
                      <span className="queue-reason">
                        <span className="reason-kind">
                          <KindIcon size={13} aria-hidden="true" />
                          {QUEUE_KIND_LABEL[pick.kind]}
                        </span>
                        {pick.reason}
                      </span>
                    </span>
                    <span className="queue-card-play" aria-hidden="true">
                      <Play size={17} fill="currentColor" />
                    </span>
                  </button>
                  <button
                    type="button"
                    className="queue-remove"
                    onClick={() => removeQueuePick(index)}
                    aria-label={`Remove ${pick.track.title} from the queue`}
                  >
                    <X size={15} aria-hidden="true" />
                  </button>
                </motion.li>
              );
            })}
          </AnimatePresence>
        </ul>
      ) : null}

      {gaps.length > 0 ? (
        <div className="queue-gaps">
          {gaps.map((gap) => {
            const Icon = KIND_ICON[gap.kind];
            return (
              <div className={`queue-gap kind-${gap.kind}`} key={gap.kind}>
                <span className="queue-gap-icon" aria-hidden="true">
                  <Icon size={18} />
                </span>
                <div>
                  <strong>{QUEUE_GAP_TITLE[gap.kind]}</strong>
                  <p>{gap.message}</p>
                </div>
              </div>
            );
          })}
        </div>
      ) : null}

      <details className="how-card">
        <summary>
          <span className="how-title">
            <Sparkles size={16} aria-hidden="true" />
            How this queue learns
          </span>
          <ChevronDown size={18} className="how-chevron" aria-hidden="true" />
        </summary>
        <div className="how-body">
          <p>
            <strong>Your signals.</strong> Plays add weight to a track and artist. Finishes, replays and likes add more.
            Quick skips take weight away. Skip a track twice quickly and it stops being suggested.
          </p>
          <p>
            <strong>Your clock.</strong> Every signal also feeds the time of day it happened. Your evening tastes get
            their own weight, separate from your mornings.
          </p>
          <p>
            <strong>The pattern.</strong> Each mix starts with a similar pick, then an artist you have not heard in a
            while, then a wildcard. The three rotate after that.
          </p>
          <p>
            <strong>What the words mean.</strong> Similar means the same artist, shared title words, or songs you often
            play together. Welcome back means an artist you have not played for at least six hours. Wildcard means an
            artist you have never played.
          </p>
          <p>When a slot has no good candidate, it stays open and says why. No fake reasons.</p>
        </div>
      </details>
    </div>
  );
}
