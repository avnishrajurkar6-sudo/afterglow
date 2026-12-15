import { useEffect, useRef, useState } from 'react';
import { AnimatePresence, motion } from 'motion/react';
import { AppProvider, useApp } from './state/AppContext';
import { BottomNav, type ViewName } from './components/BottomNav';
import { HomeView } from './components/HomeView';
import { PlaylistsView } from './components/PlaylistsView';
import { MiniPlayer } from './components/MiniPlayer';
import { NowPlaying } from './components/NowPlaying';
import { QueueView } from './components/QueueView';
import { SearchView } from './components/SearchView';
import { ToastHost } from './components/ToastHost';

const PAGE_EASE = [0.22, 1, 0.36, 1] as const;

function initialView(): ViewName {
  try {
    const requested = new URLSearchParams(window.location.search).get('view');
    if (requested === 'search' || requested === 'queue' || requested === 'playlists') return requested as ViewName;
  } catch {
    // Fall back to the room.
  }
  return 'home';
}

function AppShell() {
  const { current, queue, toast, dismissToast, isPlaying } = useApp();
  const [view, setView] = useState<ViewName>(initialView);
  const [nowOpen, setNowOpen] = useState(false);
  const mainRef = useRef<HTMLElement>(null);

  useEffect(() => {
    mainRef.current?.scrollTo({ top: 0 });
  }, [view]);

  function changeView(next: ViewName) {
    if (next === view) {
      mainRef.current?.scrollTo({ top: 0, behavior: 'smooth' });
      return;
    }
    setView(next);
  }

  const openNow = () => setNowOpen(true);

  return (
    <div className="app-stage">
      <div className="app-frame">
        <main className="view-area" ref={mainRef}>
          <AnimatePresence mode="wait" initial={false}>
            {view === 'home' ? (
              <motion.div
                key="home"
                className="page-motion"
                initial={{ opacity: 0, x: -16 }}
                animate={{ opacity: 1, x: 0 }}
                exit={{ opacity: 0, x: -10 }}
                transition={{ duration: 0.26, ease: PAGE_EASE }}
              >
                <HomeView onOpenSearch={() => changeView('search')} onOpenQueue={() => changeView('queue')} onOpenNow={openNow} />
              </motion.div>
            ) : null}

            {view === 'search' ? (
              <motion.div
                key="search"
                className="page-motion"
                initial={{ opacity: 0, x: 18 }}
                animate={{ opacity: 1, x: 0 }}
                exit={{ opacity: 0, x: -12 }}
                transition={{ duration: 0.26, ease: PAGE_EASE }}
              >
                <SearchView onOpenNow={openNow} />
              </motion.div>
            ) : null}

            {view === 'playlists' ? (
              <PlaylistsView onOpenNow={openNow} />
            ) : null}
            {view === 'queue' ? (
              <motion.div
                key="queue"
                className="page-motion"
                initial={{ opacity: 0, x: 18 }}
                animate={{ opacity: 1, x: 0 }}
                exit={{ opacity: 0, x: -12 }}
                transition={{ duration: 0.26, ease: PAGE_EASE }}
              >
                <QueueView onOpenNow={openNow} onOpenSearch={() => changeView('search')} />
              </motion.div>
            ) : null}
          </AnimatePresence>
        </main>

        {current && !nowOpen ? <MiniPlayer onOpen={openNow} /> : null}
        {current && isPlaying && !nowOpen ? (
          <button type="button" className="bg-play-indicator" onClick={openNow} aria-label="Now playing">
            <span aria-hidden="true">♪</span>
          </button>
        ) : null}
        <BottomNav view={view} onChange={changeView} queueCount={queue.length} />

        <AnimatePresence>
          {nowOpen && current ? (
            <NowPlaying
              key="now-playing"
              onClose={() => setNowOpen(false)}
              onOpenQueue={() => {
                setNowOpen(false);
                changeView('queue');
              }}
            />
          ) : null}
        </AnimatePresence>

        <ToastHost toast={toast} lifted={Boolean(current) && !nowOpen} nowOpen={nowOpen} onDismiss={dismissToast} />
      </div>
    </div>
  );
}

export default function App() {
  return (
    <AppProvider>
      <AppShell />
    </AppProvider>
  );
}
