/**
 * Ad-network "AD Code", pasted in exactly as the network gives it. It can hold:
 *  - <script async src="https://…" data-…></script>   the network's script (added to every page)
 *  - <ins class="…" data-zoneid="…"></ins>            an ad spot (shown in ad spaces that have no ad of their own)
 *  - <script>(AdProvider = window.AdProvider || []).push({…});</script>   the start-up call
 * Only these shapes are kept, and every tag is rebuilt from its parts, so pasted text can never add
 * anything else to the page.
 */
export interface AdScript { src: string; attrs: Array<[string, string]>; async: boolean }
export interface AdZone { cls: string; attrs: Array<[string, string]> }
export interface AdCode { scripts: AdScript[]; zones: AdZone[]; pushes: string[]; problem: string }

const ATTR = /([a-zA-Z_:][-a-zA-Z0-9_:.]*)(?:\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s"'>]+)))?/g;
/** One piece of the code: a comment, a script, or an ad spot. */
const PIECE = /<!--[\s\S]*?-->|<script\b([^>]*)>([\s\S]*?)<\/script\s*>|<ins\b([^>]*)>\s*<\/ins\s*>/gi;
/** The start-up call, written exactly the way networks give it. Only its argument (JSON) is kept. */
const PUSH = /^\s*\(\s*AdProvider\s*=\s*window\.AdProvider\s*\|\|\s*\[\]\s*\)\s*\.push\(([\s\S]*)\)\s*;?\s*$/;

const none = (problem: string): AdCode => ({ scripts: [], zones: [], pushes: [], problem });

function attrsOf(s: string): Array<{ name: string; val: string }> {
  return [...s.matchAll(ATTR)].map((a) => ({ name: a[1].toLowerCase(), val: a[2] ?? a[3] ?? a[4] ?? '' }));
}

export function parseAdCode(raw: string | undefined): AdCode {
  const text = String(raw || '').trim();
  if (!text) return none('');
  const scripts: AdScript[] = [];
  const zones: AdZone[] = [];
  const pushes: string[] = [];
  for (const m of text.matchAll(PIECE)) {
    if (m[0].startsWith('<!--')) continue;

    if (m[3] !== undefined) {
      // An ad spot: its class and data-* attributes are kept.
      const attrs = attrsOf(m[3]);
      const cls = attrs.find((a) => a.name === 'class')?.val.trim() || '';
      const data = attrs.filter((a) => /^data-[a-z0-9-]{1,40}$/.test(a.name)).map((a): [string, string] => [a.name, a.val.slice(0, 300)]);
      if (!cls && !data.length) return none('An ad spot needs its class and data-zoneid attributes, exactly as the network gives them.');
      if (cls && !/^[A-Za-z0-9_\- ]{1,120}$/.test(cls)) return none('The ad spot’s class has characters the site does not allow.');
      zones.push({ cls, attrs: data });
      continue;
    }

    const body = (m[2] ?? '').trim();
    if (body) {
      // The start-up call: only the JSON argument is kept, and it is written back as JSON.
      const p = PUSH.exec(body);
      let parsed: unknown;
      try { parsed = p ? JSON.parse(p[1]) : undefined; } catch { parsed = undefined; }
      if (!p || typeof parsed !== 'object' || parsed === null) {
        return none('The start-up script must be the AdProvider call exactly as given, e.g. (AdProvider = window.AdProvider || []).push({"serve": {}});');
      }
      pushes.push(JSON.stringify(parsed));
      continue;
    }

    // A script tag: the address and its data-* attributes are kept.
    let src = '';
    let isAsync = false;
    const attrs: Array<[string, string]> = [];
    for (const a of attrsOf(m[1] ?? '')) {
      if (a.name === 'src') src = a.val;
      else if (a.name === 'async') isAsync = true;
      else if (/^data-[a-z0-9-]{1,40}$/.test(a.name)) attrs.push([a.name, a.val.slice(0, 300)]);
    }
    // Networks often give "//host/file.js"; on this https site that is the https address.
    if (src.startsWith('//')) src = `https:${src}`;
    if (!/^https:\/\/[^\s"'<>]+$/i.test(src)) return none('The script address must start with https://');
    scripts.push({ src, attrs, async: isAsync });
  }

  if (text.replace(PIECE, '').trim()) {
    return none('Paste the AD Code exactly as given: the script tag, the ad spot and the start-up call. Nothing else is allowed.');
  }
  if (!scripts.length) return none('The AD Code needs its <script async src="https://…"></script> tag.');
  if (scripts.length > 5 || zones.length > 10 || pushes.length > 3) return none('That AD Code has too many pieces.');
  return { scripts, zones, pushes, problem: '' };
}

const esc = (s: string) => s.replace(/&/g, '&amp;').replace(/"/g, '&quot;').replace(/</g, '&lt;');
const attrText = (list: Array<[string, string]>) => list.map(([k, v]) => ` ${k}="${esc(v)}"`).join('');
const scriptTag = (s: AdScript) => `<script${s.async ? ' async' : ''} src="${esc(s.src)}"${attrText(s.attrs)}></script>`;

/** The safe, rebuilt script tags, for the page's <head>. */
export function adCodeHtml(raw: string | undefined): string {
  return parseAdCode(raw).scripts.map(scriptTag).join('');
}

/** Everything one ad space needs from the code: its ad spot(s), script(s) and start-up call, in that order. */
export function adUnitHtml(raw: string | undefined): string {
  const c = parseAdCode(raw);
  return [
    ...c.zones.map((z) => `<ins${z.cls ? ` class="${esc(z.cls)}"` : ''}${attrText(z.attrs)}></ins>`),
    ...c.scripts.map(scriptTag),
    // "<" is written as \u003c so the JSON can never close the script tag early.
    ...c.pushes.map((p) => `<script>(AdProvider = window.AdProvider || []).push(${p.replace(/</g, '\\u003c')});</script>`),
  ].join('');
}

/** Service worker file names: a plain name ending in .js, directly in the site's root. */
export const SW_NAME = /^[A-Za-z0-9_-]{1,60}\.js$/;
export const SW_RESERVED = /^(index|main|app|vendor|sitemap|robots|manifest)\.js$/i;
