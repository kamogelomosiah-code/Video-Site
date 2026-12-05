// Where an image is cropped from: a focus point (x, y in percent) and a zoom (1 = fit, 3 = close up).
// Used by the server (to keep it clean) and by the site and admin (to show it).
export interface Focus {
  x: number;
  y: number;
  zoom: number;
}

export const DEFAULT_FOCUS: Focus = { x: 50, y: 50, zoom: 1 };

/** Returns a safe focus, or undefined when it is the default (or missing). */
export function cleanFocus(v: unknown): Focus | undefined {
  if (!v || typeof v !== 'object') return undefined;
  const o = v as Record<string, unknown>;
  const num = (k: string, lo: number, hi: number, d: number) => {
    const n = Number(o[k]);
    return Number.isFinite(n) ? Math.min(hi, Math.max(lo, n)) : d;
  };
  const f = { x: Math.round(num('x', 0, 100, 50)), y: Math.round(num('y', 0, 100, 50)), zoom: Math.round(num('zoom', 1, 3, 1) * 100) / 100 };
  return f.x === 50 && f.y === 50 && f.zoom === 1 ? undefined : f;
}

/**
 * Inline style that puts the focus point in the middle of the frame, zoomed by `zoom`, for an <img>
 * that uses object-fit: cover. The image is scaled from its centre, then moved so the focus point
 * lands in the middle, and never moved far enough to show an empty edge.
 */
export function focusStyle(f?: Focus | null): { objectPosition: string; transform?: string; transformOrigin?: string } {
  const g = cleanFocus(f) ?? DEFAULT_FOCUS;
  const objectPosition = `${g.x}% ${g.y}%`;
  if (g.zoom <= 1) return { objectPosition };
  const z = g.zoom;
  const lim = z / 2 - 0.5;                       // the furthest the picture can move before an edge shows
  const shift = (v: number) => Math.round(Math.max(-lim, Math.min(lim, -(v / 100 - 0.5) * z)) * 10000) / 100;
  return { objectPosition, transformOrigin: '50% 50%', transform: `translate(${shift(g.x)}%, ${shift(g.y)}%) scale(${z})` };
}

/**
 * The sharpest version of a thumbnail that video sites offer, plus the original to fall back on.
 * YouTube's usual "hqdefault" is 480×360 with black bars; "maxresdefault" is a clean 1280×720.
 * Vimeo serves any size you ask for. Unknown addresses are returned as they are.
 */
export function sharperThumb(url?: string): { src: string; fallback?: string } {
  const src = String(url || '');
  const yt = /^(https?:\/\/i\d?\.ytimg\.com\/vi(?:_webp)?\/[\w-]+\/)(?:default|mqdefault|hqdefault|sddefault|hq720)(\.jpg|\.webp)(\?.*)?$/i.exec(src);
  if (yt) return { src: `${yt[1].replace('/vi_webp/', '/vi/')}maxresdefault.jpg`, fallback: src };
  const vimeo = /^(https?:\/\/i\.vimeocdn\.com\/video\/[\w-]+?)(?:_\d+(?:x\d+)?)?(\.(?:jpg|webp))?(\?.*)?$/i.exec(src);
  if (vimeo && !/_1280x720/.test(src)) return { src: `${vimeo[1]}_1280x720${vimeo[2] || '.jpg'}`, fallback: src };
  return { src };
}

/**
 * A lighter picture for small cards when the image host offers sizes: pornpics.com keeps every photo at
 * /460/ and /1280/. The browser picks the 460px one for normal cards and the full one on sharp
 * (retina) screens or big cards, so pages load faster (Google ranks fast pages higher) and still look HD.
 */
export function pictureSet(url?: string): { srcSet: string; small: string } | null {
  const m = /^(https?:\/\/[^/]*pornpics[^/]*\/)(1280|460)(\/.+)$/i.exec(String(url || ''));
  if (!m) return null;
  const small = `${m[1]}460${m[3]}`, big = `${m[1]}1280${m[3]}`;
  return { small, srcSet: `${small} 460w, ${big} 1280w` };
}

/** How wide a video card is on screen (2 columns on phones, up to 6 on wide screens), for `sizes`. */
export const CARD_SIZES = '(max-width: 639px) 50vw, (max-width: 1023px) 33vw, (max-width: 1279px) 25vw, 20vw';
