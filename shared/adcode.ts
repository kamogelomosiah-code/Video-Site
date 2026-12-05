/**
 * Ad-network "AD Code": one or more <script src="https://…"> tags that the admin pastes in.
 * Only the address and simple attributes are kept, and the tag is rebuilt from those, so pasted
 * text can never add anything else to the page.
 */
export interface AdScript { src: string; attrs: Array<[string, string]>; async: boolean }

const ATTR = /([a-zA-Z_:][-a-zA-Z0-9_:.]*)(?:\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s"'>]+)))?/g;

export function parseAdCode(raw: string | undefined): { scripts: AdScript[]; problem: string } {
  const text = String(raw || '').trim();
  if (!text) return { scripts: [], problem: '' };
  const scripts: AdScript[] = [];
  const tag = /<script\b([^>]*)>\s*<\/script\s*>/gi;
  let rest = text;
  for (const m of text.matchAll(tag)) {
    rest = rest.replace(m[0], '');
    let src = '';
    let isAsync = false;
    const attrs: Array<[string, string]> = [];
    for (const a of m[1].matchAll(ATTR)) {
      const name = a[1].toLowerCase();
      const val = a[2] ?? a[3] ?? a[4] ?? '';
      if (name === 'src') src = val;
      else if (name === 'async') isAsync = true;
      else if (/^data-[a-z0-9-]{1,40}$/.test(name)) attrs.push([name, val.slice(0, 300)]);
    }
    if (!/^https:\/\/[^\s"'<>]+$/i.test(src)) return { scripts: [], problem: 'The script address must start with https://' };
    scripts.push({ src, attrs, async: isAsync });
  }
  if (!scripts.length || rest.replace(/<!--[\s\S]*?-->/g, '').trim()) {
    return { scripts: [], problem: 'Paste the AD Code exactly as given: a <script async src="https://…"></script> tag (more than one is fine).' };
  }
  if (scripts.length > 5) return { scripts: [], problem: 'At most 5 script tags.' };
  return { scripts, problem: '' };
}

const esc = (s: string) => s.replace(/&/g, '&amp;').replace(/"/g, '&quot;').replace(/</g, '&lt;');

/** The safe, rebuilt HTML for the scripts. */
export function adCodeHtml(raw: string | undefined): string {
  return parseAdCode(raw).scripts
    .map((s) => `<script${s.async ? ' async' : ''} src="${esc(s.src)}"${s.attrs.map(([k, v]) => ` ${k}="${esc(v)}"`).join('')}></script>`)
    .join('');
}

/** Service worker file names: a plain name ending in .js, directly in the site's root. */
export const SW_NAME = /^[A-Za-z0-9_-]{1,60}\.js$/;
export const SW_RESERVED = /^(index|main|app|vendor|sitemap|robots|manifest)\.js$/i;
