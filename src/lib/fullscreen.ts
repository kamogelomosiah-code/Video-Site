import { useCallback, useEffect, useState } from 'react';

// Full-screen mode: hides the browser's own bars so the site fills the whole display.
// Browsers only allow it after a tap, so it starts from a button. On phones it comes back by itself on
// the first tap after the page reloads, until the person turns it off.

const PREF = 'elysian_fullscreen';
const doc = () => document as Document & { webkitFullscreenElement?: Element; webkitFullscreenEnabled?: boolean; webkitExitFullscreen?: () => Promise<void> };

const read = () => {
  try { return localStorage.getItem(PREF) === '1'; } catch { return false; }
};
const write = (on: boolean) => {
  try { on ? localStorage.setItem(PREF, '1') : localStorage.removeItem(PREF); } catch { /* not remembered */ }
};

/** iPhone Safari can't do this for web pages (an installed home-screen app is full screen already). */
export const fullscreenSupported = () =>
  typeof document !== 'undefined' && !!(document.fullscreenEnabled || doc().webkitFullscreenEnabled);

/** True in the browser's full-screen mode, or inside an installed app that opens full screen. */
export const isFullscreen = () =>
  typeof document !== 'undefined' &&
  (!!(document.fullscreenElement || doc().webkitFullscreenElement) || !!window.matchMedia?.('(display-mode: fullscreen)').matches);

export async function enterFullscreen() {
  const el = document.documentElement as HTMLElement & { webkitRequestFullscreen?: () => Promise<void> };
  const request = el.requestFullscreen?.bind(el) || el.webkitRequestFullscreen?.bind(el);
  if (!request) return;
  try {
    await (request as (o?: FullscreenOptions) => Promise<void>)({ navigationUI: 'hide' });
    write(true);
  } catch {
    /* the browser said no (not a tap, or blocked); stay as we are */
  }
}

export async function exitFullscreen() {
  write(false);
  try {
    if (document.exitFullscreen) await document.exitFullscreen();
    else await doc().webkitExitFullscreen?.();
  } catch {
    /* already out */
  }
}

/** The button's state: whether full screen can be used here, whether it is on, and a toggle. */
export function useFullscreen() {
  const [active, setActive] = useState(isFullscreen());
  useEffect(() => {
    const sync = () => {
      const on = isFullscreen();
      setActive(on);
      // Leaving by the phone's own gesture or Escape means "I'm done": don't pull them back in.
      if (!on) write(false);
    };
    document.addEventListener('fullscreenchange', sync);
    document.addEventListener('webkitfullscreenchange', sync);
    return () => {
      document.removeEventListener('fullscreenchange', sync);
      document.removeEventListener('webkitfullscreenchange', sync);
    };
  }, []);
  const toggle = useCallback(() => (isFullscreen() ? exitFullscreen() : enterFullscreen()), []);
  return { supported: fullscreenSupported(), active, toggle };
}

/** On a phone or tablet that was in full screen before a reload, go back in on the first tap. */
export function installFullscreenResume() {
  if (typeof window === 'undefined' || !read() || !fullscreenSupported() || !window.matchMedia?.('(pointer: coarse)').matches) return;
  const resume = () => {
    document.removeEventListener('pointerup', resume, true);
    if (read() && !isFullscreen()) void enterFullscreen();
  };
  document.addEventListener('pointerup', resume, true);
}
