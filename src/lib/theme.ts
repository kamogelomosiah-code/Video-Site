/**
 * Site theme: light or dark, and the accent colour. Applied to <html> as a class and CSS variables
 * (see index.css), and remembered in this browser so the next visit paints in the right colours at once.
 */
export type ThemeMode = 'dark' | 'light' | 'auto';
const KEY = 'elysian_theme';

export const ACCENT_PRESETS = [
  { name: 'Amber', hex: '#f59e0b' },
  { name: 'Rose', hex: '#f43f5e' },
  { name: 'Violet', hex: '#8b5cf6' },
  { name: 'Blue', hex: '#3b82f6' },
  { name: 'Teal', hex: '#14b8a6' },
  { name: 'Green', hex: '#22c55e' },
  { name: 'Orange', hex: '#f97316' },
  { name: 'Pink', hex: '#ec4899' },
];

const valid = (hex: string) => /^#[0-9a-f]{6}$/i.test(hex);

/** Dark text on light accents, white text on dark ones (WCAG relative luminance). */
export function textOn(hex: string): string {
  const [r, g, b] = [1, 3, 5].map((i) => {
    const c = parseInt(hex.slice(i, i + 2), 16) / 255;
    return c <= 0.03928 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4;
  });
  const L = 0.2126 * r + 0.7152 * g + 0.0722 * b;
  // Contrast with near-black (#09090b, L≈0.003) vs white (L=1): pick the larger.
  return (L + 0.05) / 0.053 >= 1.05 / (L + 0.05) ? '#09090b' : '#ffffff';
}

export const isLight = (mode: ThemeMode) =>
  mode === 'light' || (mode === 'auto' && typeof matchMedia !== 'undefined' && matchMedia('(prefers-color-scheme: light)').matches);

export function applyTheme(mode: ThemeMode = 'dark', accent = '#f59e0b') {
  if (typeof document === 'undefined') return;
  const a = valid(accent) ? accent.toLowerCase() : '#f59e0b';
  const light = isLight(mode);
  const root = document.documentElement;
  root.classList.toggle('light', light);
  root.style.setProperty('--accent', a);
  root.style.setProperty('--on-accent', textOn(a));
  document.querySelector('meta[name="theme-color"]')?.setAttribute('content', light ? '#ffffff' : '#09090b');
  try { localStorage.setItem(KEY, JSON.stringify({ mode, accent: a })); } catch { /* private mode */ }
}
