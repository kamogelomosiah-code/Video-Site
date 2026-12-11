import { Maximize2, Minimize2 } from 'lucide-react';
import { useFullscreen } from '../lib/fullscreen';
import { cx } from './ui';

/** An icon button that fills the whole display (hiding the browser's bars) and back. Hidden where the browser can't. */
export default function FullscreenButton({ className }: { className?: string }) {
  const { supported, active, toggle } = useFullscreen();
  if (!supported) return null;
  return (
    <button
      type="button"
      onClick={toggle}
      aria-pressed={active}
      aria-label={active ? 'Leave full screen' : 'Full screen'}
      title={active ? 'Leave full screen' : 'Full screen'}
      data-testid="fullscreen-toggle"
      className={cx('flex h-11 w-11 shrink-0 items-center justify-center rounded-full text-zinc-300 hover:bg-white/[.06] hover:text-white sm:h-10 sm:w-10', className)}
    >
      {active ? <Minimize2 className="h-5 w-5" /> : <Maximize2 className="h-5 w-5" />}
    </button>
  );
}
