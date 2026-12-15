import { useRef, type ReactNode } from 'react';
import { LoaderCircle, Plus } from 'lucide-react';
import { useApp } from '../state/AppContext';

interface ImportMusicButtonProps {
  className?: string;
  children?: ReactNode;
  icon?: boolean;
}

/** Opens the phone's file picker and copies chosen audio into Afterglow's local store. */
export function ImportMusicButton({ className = '', children, icon = true }: ImportMusicButtonProps) {
  const { importLocalFiles, localImporting } = useApp();
  const inputRef = useRef<HTMLInputElement>(null);

  return (
    <>
      <button
        type="button"
        className={`import-button ${className}`.trim()}
        onClick={() => inputRef.current?.click()}
        disabled={localImporting}
      >
        {localImporting ? (
          <LoaderCircle size={17} className="spin" aria-hidden="true" />
        ) : icon ? (
          <Plus size={17} strokeWidth={2.4} aria-hidden="true" />
        ) : null}
        <span>{localImporting ? 'Adding…' : children ?? 'Add music'}</span>
      </button>
      <input
        ref={inputRef}
        className="file-input"
        type="file"
        accept="audio/*,.mp3,.m4a,.aac,.wav,.ogg,.opus,.flac,.weba"
        multiple
        tabIndex={-1}
        aria-hidden="true"
        onChange={(event) => {
          const chosen = Array.from(event.target.files ?? []);
          event.target.value = '';
          if (chosen.length > 0) void importLocalFiles(chosen);
        }}
      />
    </>
  );
}
