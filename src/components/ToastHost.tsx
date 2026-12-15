import { X } from 'lucide-react';
import { AnimatePresence, motion } from 'motion/react';
import type { ToastState } from '../state/AppContext';

interface ToastHostProps {
  toast: ToastState | null;
  lifted: boolean;
  nowOpen: boolean;
  onDismiss: () => void;
}

/** Short-lived message, rising above the mini player and under the full player. */
export function ToastHost({ toast, lifted, nowOpen, onDismiss }: ToastHostProps) {
  return (
    <div className={`toast-host ${lifted ? 'is-lifted' : ''} ${nowOpen ? 'is-now-open' : ''}`} aria-live="polite">
      <AnimatePresence>
        {toast ? (
          <motion.div
            key={toast.id}
            className={`toast toast-${toast.tone}`}
            role="status"
            initial={{ opacity: 0, y: 16, scale: 0.96 }}
            animate={{ opacity: 1, y: 0, scale: 1 }}
            exit={{ opacity: 0, y: 10, scale: 0.96 }}
            transition={{ duration: 0.22, ease: [0.22, 1, 0.36, 1] }}
          >
            <span className="toast-mark" aria-hidden="true" />
            <p>{toast.message}</p>
            <button type="button" className="toast-close" onClick={onDismiss} aria-label="Dismiss message">
              <X size={15} aria-hidden="true" />
            </button>
          </motion.div>
        ) : null}
      </AnimatePresence>
    </div>
  );
}
