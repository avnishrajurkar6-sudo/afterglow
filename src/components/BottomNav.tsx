import { Home, ListMusic, Search, Library } from 'lucide-react';
import { motion } from 'motion/react';

export type ViewName = 'home' | 'search' | 'queue' | 'playlists';

interface BottomNavProps {
  view: ViewName;
  onChange: (view: ViewName) => void;
  queueCount: number;
}

const ITEMS: { id: ViewName; label: string; icon: typeof Home }[] = [
  { id: 'home', label: 'Room', icon: Home },
  { id: 'search', label: 'Search', icon: Search },
  { id: 'playlists', label: 'Playlists', icon: Library },
  { id: 'queue', label: 'Up next', icon: ListMusic },
];

export function BottomNav({ view, onChange, queueCount }: BottomNavProps) {
  return (
    <nav className="bottom-nav" aria-label="Main">
      <div className="nav-dock">
        {ITEMS.map((item) => {
          const Icon = item.icon;
          const active = view === item.id;
          return (
            <button
              key={item.id}
              type="button"
              className={`nav-item ${active ? 'is-active' : ''}`}
              onClick={() => onChange(item.id)}
              aria-current={active ? 'page' : undefined}
            >
              {active ? (
                <motion.span
                  layoutId="nav-active-pill"
                  className="nav-pill"
                  transition={{ type: 'spring', stiffness: 430, damping: 34, mass: 0.7 }}
                />
              ) : null}
              <span className="nav-icon">
                <Icon size={20} strokeWidth={2.2} aria-hidden="true" />
                {item.id === 'queue' && queueCount > 0 ? (
                  <span className="nav-badge" aria-label={`${queueCount} queued`}>
                    {queueCount}
                  </span>
                ) : null}
              </span>
              <span className="nav-label">{item.label}</span>
            </button>
          );
        })}
      </div>
    </nav>
  );
}
