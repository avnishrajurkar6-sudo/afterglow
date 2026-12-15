interface EqualizerProps {
  playing?: boolean;
  className?: string;
}

/** Four tiny bars. CSS transform only, so it stays cheap while scrolling. */
export function Equalizer({ playing = false, className = '' }: EqualizerProps) {
  return (
    <span className={`eq ${playing ? 'is-playing' : ''} ${className}`.trim()} aria-hidden="true">
      <span />
      <span />
      <span />
      <span />
    </span>
  );
}
