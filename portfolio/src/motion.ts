import { useEffect } from 'react';

const reduced = () => matchMedia('(prefers-reduced-motion: reduce)').matches;

/** Dark from 18:30 until 06:00, light during the day (the visitor's own clock). */
export function themeForNow(d = new Date()): 'light' | 'dark' {
  const m = d.getHours() * 60 + d.getMinutes();
  return m >= 18 * 60 + 30 || m < 6 * 60 ? 'dark' : 'light';
}

/** Applies a theme; with a click position, the new colours spread out in a circle from it. */
export function applyTheme(theme: 'light' | 'dark', from?: { x: number; y: number }) {
  const root = document.documentElement;
  const set = () => root.classList.toggle('dark', theme === 'dark');
  const vt = (document as any).startViewTransition;
  if (!from || !vt || reduced()) return set();
  const r = Math.hypot(Math.max(from.x, innerWidth - from.x), Math.max(from.y, innerHeight - from.y));
  vt.call(document, set).ready.then(() => {
    root.animate({ clipPath: [`circle(0 at ${from.x}px ${from.y}px)`, `circle(${r}px at ${from.x}px ${from.y}px)`] }, { duration: 650, easing: 'cubic-bezier(.2,0,0,1)', pseudoElement: '::view-transition-new(root)' });
  });
}

/** Fades sections in as they scroll into view; pauses illustrations that are off screen. */
export function useReveal(deps: unknown[] = []) {
  useEffect(() => {
    const els = document.querySelectorAll<HTMLElement>('[data-reveal]:not(.in)');
    const io = new IntersectionObserver(
      (entries) => entries.forEach((e) => { if (e.isIntersecting) { e.target.classList.add('in'); io.unobserve(e.target); } }),
      { rootMargin: '0px 0px -8% 0px', threshold: 0.12 },
    );
    els.forEach((el) => io.observe(el));
    const arts = document.querySelectorAll<HTMLElement>('[data-art]');
    const pause = new IntersectionObserver((entries) => entries.forEach((e) => e.target.classList.toggle('paused', !e.isIntersecting)));
    arts.forEach((el) => pause.observe(el));
    return () => { io.disconnect(); pause.disconnect(); };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, deps);
}

/** Pointer handlers for a card that tilts in 3D and carries a spotlight. */
export const tilt = {
  onPointerMove(e: React.PointerEvent<HTMLElement>) {
    if (e.pointerType !== 'mouse' || reduced()) return;
    const el = e.currentTarget;
    const r = el.getBoundingClientRect();
    const x = (e.clientX - r.left) / r.width;
    const y = (e.clientY - r.top) / r.height;
    el.style.setProperty('--x', `${x * 100}%`);
    el.style.setProperty('--y', `${y * 100}%`);
    el.style.setProperty('--rx', `${(0.5 - y) * 7}deg`);
    el.style.setProperty('--ry', `${(x - 0.5) * 9}deg`);
  },
  onPointerLeave(e: React.PointerEvent<HTMLElement>) {
    e.currentTarget.style.setProperty('--rx', '0deg');
    e.currentTarget.style.setProperty('--ry', '0deg');
  },
};

/** Pointer handlers for a button that leans toward the cursor. */
export const magnet = {
  onPointerMove(e: React.PointerEvent<HTMLElement>) {
    if (e.pointerType !== 'mouse' || reduced()) return;
    const el = e.currentTarget;
    const r = el.getBoundingClientRect();
    el.style.setProperty('--mx', `${(e.clientX - r.left - r.width / 2) * 0.25}px`);
    el.style.setProperty('--my', `${(e.clientY - r.top - r.height / 2) * 0.35}px`);
  },
  onPointerLeave(e: React.PointerEvent<HTMLElement>) {
    e.currentTarget.style.setProperty('--mx', '0px');
    e.currentTarget.style.setProperty('--my', '0px');
  },
};

/** The hero aurora drifts toward the pointer (throttled to one update per frame). */
export function useAuroraPointer() {
  useEffect(() => {
    if (reduced()) return;
    let raf = 0;
    const on = (e: PointerEvent) => {
      cancelAnimationFrame(raf);
      raf = requestAnimationFrame(() => {
        const root = document.documentElement;
        root.style.setProperty('--px', String(e.clientX / innerWidth - 0.5));
        root.style.setProperty('--py', String(e.clientY / innerHeight - 0.5));
      });
    };
    addEventListener('pointermove', on, { passive: true });
    return () => { removeEventListener('pointermove', on); cancelAnimationFrame(raf); };
  }, []);
}
