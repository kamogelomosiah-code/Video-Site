import { useEffect, useState } from 'react';
import { AD_SIZE_LIMITS, AD_SLOTS, adSlotSize, parseAdSizes, type AdSize, type AdUnit, type Category } from '../../shared/types';
import { api } from '../lib/api';
import { usePageTitle, useSettings } from '../lib/settings';
import { ClipboardPaste, Code, Image as ImageIcon, Loader2, Plug, Plus, Settings2, Sparkles } from 'lucide-react';
import { Badge, Button, Field, ImageInput, Input, Textarea, Toggle, cx, useToast } from '../components/ui';
import { parseAdCode } from '../../shared/adcode';
import ResourceAdmin from './ResourceAdmin';

type Suggestions = { counts: Record<string, number>; uncategorised: number; total: number; suggestions: Array<{ name: string; count: number; uncategorised: number; examples: string[] }> };

/** Categories taken from the videos' own details (their tags and the source sites' labels). */
function CategorySuggestions({ data, onChanged }: { data: Suggestions | null; onChanged: () => void }) {
  const { toast } = useToast();
  const [busy, setBusy] = useState('');
  if (!data) return null;
  const create = async (name: string) => {
    setBusy(name);
    try {
      await api.post('/admin/categories', { name, tags: [name.toLowerCase()], active: true, order: 50 });
      const r = await api.post<{ changed: number }>('/admin/videos/auto-categorise', {});
      toast(`Added “${name}”${r.changed ? ` and sorted ${r.changed} video${r.changed === 1 ? '' : 's'} into categories` : ''}`);
      onChanged();
    } catch (e: any) {
      toast(e.message, 'error');
    } finally {
      setBusy('');
    }
  };
  const sortNow = async () => {
    setBusy('__sort');
    try {
      const r = await api.post<{ changed: number }>('/admin/videos/auto-categorise', {});
      toast(r.changed ? `Sorted ${r.changed} video${r.changed === 1 ? '' : 's'}` : 'No videos could be placed with confidence');
      onChanged();
    } catch (e: any) {
      toast(e.message, 'error');
    } finally {
      setBusy('');
    }
  };
  return (
    <section className="mb-6 rounded-2xl bg-zinc-900/50 p-4 sm:p-6" data-testid="category-suggestions">
      <div className="flex flex-col gap-3 sm:flex-row sm:items-start sm:justify-between">
        <div>
          <h2 className="flex items-center gap-2 font-semibold"><Sparkles className="h-4 w-4 text-brand-400" /> From your videos’ details</h2>
          <p className="mt-1 text-sm text-zinc-500">
            Labels that many of your videos share (their tags, the people in them, and the categories their own websites gave them) but no category covers yet.
            Adding one also sorts the matching videos into it.
          </p>
        </div>
        {data.uncategorised > 0 && (
          <Button variant="secondary" loading={busy === '__sort'} onClick={sortNow} className="shrink-0">Sort {data.uncategorised.toLocaleString()} without a category</Button>
        )}
      </div>
      {data.suggestions.length ? (
        <div className="mt-4 flex flex-wrap gap-2">
          {data.suggestions.map((sg) => (
            <button key={sg.name} type="button" disabled={!!busy} onClick={() => create(sg.name)} title={`e.g. ${sg.examples.join(' · ')}`}
              className="ripple inline-flex min-h-11 items-center gap-1.5 rounded-full bg-zinc-900/60 px-3.5 text-sm hover:border-brand-500/60 sm:min-h-9 hover:bg-brand-500/10 disabled:opacity-50">
              {busy === sg.name ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <Plus className="h-3.5 w-3.5 text-brand-400" />}
              {sg.name} <span className="text-xs text-zinc-500">{sg.count}</span>
            </button>
          ))}
        </div>
      ) : (
        <p className="mt-4 text-sm text-zinc-500">No new suggestions: every label shared by several videos is already covered by a category.</p>
      )}
    </section>
  );
}

export function CategoriesAdmin() {
  usePageTitle('Admin · Categories');
  const [version, setVersion] = useState(0);
  const [sugg, setSugg] = useState<Suggestions | null>(null);
  useEffect(() => { api.get<Suggestions>('/admin/categories/suggestions').then(setSugg).catch(() => setSugg(null)); }, [version]);
  return (
    <>
      <CategorySuggestions data={sugg} onChanged={() => setVersion((v) => v + 1)} />
      <ResourceAdmin<Category>
        key={version}
        title="Categories"
        description="The category chips on the home page. Videos are placed by their details; matching tags pull in any video carrying one of them."
        endpoint="categories"
        noun="category"
        defaults={{ name: '', order: 10, active: true, tags: [] }}
        sort={(a, b) => (a.order ?? 0) - (b.order ?? 0)}
        searchText={(c) => `${c.name} ${c.slug} ${(c.tags || []).join(' ')}`}
        fields={[
          { key: 'name', label: 'Name', type: 'text', required: true, half: true },
          { key: 'coverUrl', label: 'Category thumbnail', type: 'image', hint: 'Shown on the home page category cards. Leave blank to use a video thumbnail from this category.' },
          { key: 'coverFocus', label: 'Thumbnail framing', type: 'focus', source: 'coverUrl', ratio: 16 / 9 },
          { key: 'order', label: 'Position', type: 'number', half: true, hint: '1 shows first.' },
          { key: 'tags', label: 'Matching tags', type: 'tags', hint: 'Videos with any of these tags, people or site labels belong here, and auto-categorise uses them as keywords.' },
          { key: 'active', label: 'Show on the site', type: 'toggle', defaultOn: true },
        ]}
        columns={[
          { label: 'Name', render: (c) => <span className="font-medium">{c.name}</span> },
          { label: 'Videos', render: (c) => <span className="tabular-nums text-zinc-300">{(sugg?.counts[c.slug] || 0).toLocaleString()}</span> },
          { label: 'Matching tags', render: (c) => <span className="line-clamp-1 text-xs text-zinc-400">{(c.tags || []).join(', ') || '—'}</span> },
          { label: 'Order', render: (c) => c.order },
          { label: 'Shown', render: (c) => <Badge on={c.active !== false} yes="Shown" no="Hidden" /> },
        ]}
      />
    </>
  );
}

const today = () => new Date().toISOString().slice(0, 10);
const running = (a: AdUnit) => a.enabled && (!a.startsAt || a.startsAt <= today()) && (!a.endsAt || a.endsAt >= today());
function schedule(a: AdUnit) {
  if (!a.enabled) return 'Paused';
  if (a.startsAt && a.startsAt > today()) return `Starts ${a.startsAt}`;
  if (a.endsAt && a.endsAt < today()) return `Ended ${a.endsAt}`;
  return a.endsAt ? `Running until ${a.endsAt}` : 'Running';
}



/** Pull the size out of pasted ad code (width="300" height="250", size=300x250, 300x250) to suggest an ad space. */
function guessSlot(code: string): string {
  const m = /size=(\d{2,4})x(\d{2,4})/i.exec(code) || /width=["']?(\d{2,4})["']?[^>]*?height=["']?(\d{2,4})/i.exec(code) || /(\d{3,4})\s*[x×]\s*(\d{2,4})/i.exec(code);
  if (!m) return 'home_mid';
  const key = `${m[1]}x${m[2]}`;
  return ({ '300x250': 'banner_300x250', '300x100': 'banner_300x100', '728x90': 'footer', '970x90': 'home_top', '970x250': 'home_mid', '320x100': 'home_top', '320x50': 'footer' } as Record<string, string>)[key] || 'home_mid';
}

/** Paste any ad code, choose where it shows, press Add. Works for ExoClick and other networks (iframe, script, ins, HTML). */
function QuickAddAd({ onAdded }: { onAdded: () => void }) {
  const { toast } = useToast();
  const { settings, refresh } = useSettings();
  const [code, setCode] = useState('');
  const [slot, setSlot] = useState('home_mid');
  const [touched, setTouched] = useState(false);
  const [busy, setBusy] = useState(false);
  const paste = (v: string) => { setCode(v); if (!touched) setSlot(guessSlot(v)); };
  const add = async () => {
    setBusy(true);
    try {
      await api.post('/admin/ads', { name: '', slot, type: 'html', htmlSnippet: code.trim(), enabled: true, weight: 10 });
      setCode(''); setTouched(false);
      toast('Ad added. It shows in that space now.');
      onAdded();
    } catch (e: any) { toast(e.message, 'error'); } finally { setBusy(false); }
  };
  const flip = async (v: boolean) => {
    try { await api.put('/admin/settings', { adWatchBreak: v }); await refresh(); } catch (e: any) { toast(e.message, 'error'); }
  };
  return (
    <section className="mb-8 rounded-2xl border border-brand-500/30 bg-brand-500/[.06] p-4 sm:p-6" data-testid="ad-quick-add">
      <h2 className="font-semibold">Add an ad: paste the code, pick the space</h2>
      <p className="mt-1 max-w-2xl text-sm text-zinc-400">
        Paste exactly what ExoClick (or any ad network) gives you — an iframe, a script, an &lt;ins&gt; tag or plain HTML. It appears in the space you choose, in its own size.
        The space <b className="text-zinc-200">Before the video</b> is the window shown when a visitor taps Watch, right before they leave for the original site.
      </p>
      <div className="mt-4 space-y-3">
        <Textarea rows={5} value={code} onChange={(e) => paste(e.target.value)} spellCheck={false} placeholder={'<iframe src="//a.magsrv.com/iframe.php?idzone=…&size=300x250" width="300" height="250" scrolling="no" frameborder="0"></iframe>'} data-testid="quick-code" />
        <div className="flex flex-wrap items-end gap-3">
          <label className="block min-w-0 flex-1 basis-60 text-sm">
            <span className="mb-1 block font-medium text-zinc-300">Show it in</span>
            <select value={slot} onChange={(e) => { setSlot(e.target.value); setTouched(true); }} className="h-11 w-full rounded-xl border border-zinc-800 bg-zinc-900 px-3 text-sm" data-testid="quick-slot">
              {AD_SLOTS.map((x) => <option key={x.id} value={x.id}>{x.label} — {x.size} ({x.where})</option>)}
            </select>
          </label>
          <Button onClick={add} loading={busy} disabled={!code.trim()} data-testid="quick-add">Add ad</Button>
        </div>
        <Toggle label="Show the “Before the video” window when someone taps Watch" hint="Needs at least one ad in that space; otherwise visitors go straight to the video." checked={settings.adWatchBreak} onChange={flip} />
      </div>
    </section>
  );
}

/** The simplest way to add an ad network: paste whatever script it gives you, and it goes on every page. */
function AdHeadCodePanel() {
  const { settings, refresh } = useSettings();
  const { toast } = useToast();
  const [code, setCode] = useState(settings.adHeadCode || '');
  const [busy, setBusy] = useState(false);
  useEffect(() => { setCode(settings.adHeadCode || ''); }, [settings.adHeadCode]);
  const save = async () => {
    setBusy(true);
    try {
      await api.put('/admin/settings', { adHeadCode: code });
      await refresh();
      toast('Ad scripts saved');
    } catch (e: any) { toast(e.message, 'error'); } finally { setBusy(false); }
  };
  return (
    <section className="rounded-2xl bg-zinc-900/50 p-4 sm:p-6" data-testid="ad-head-code">
      <h2 className="flex items-center gap-2 font-semibold"><Plug className="h-4 w-4 text-brand-400" /> Any other script for every page</h2>
      <p className="mt-1 max-w-2xl text-sm text-zinc-500">
        Paste the script(s) your ad network gives you (pop-unders, push, in-page, verification tags — anything meant for the page’s head). They are added to every public page while “Show ads” is on in Site settings.
        Added exactly as pasted, with no checks. For a banner in one spot, use <b className="text-zinc-300">Add an ad</b> at the top instead.
      </p>
      <div className="mt-4 space-y-3">
        <Textarea rows={7} value={code} onChange={(e) => setCode(e.target.value)} spellCheck={false} placeholder={'<script async src="https://…"></script>'} />
        <Button onClick={save} loading={busy} disabled={code === (settings.adHeadCode || '')}>Save ad scripts</Button>
      </div>
    </section>
  );
}

/** The ad network's AD Code, and its web-push service worker (served from the site's root). */
function AdNetworkPanel() {
  const { settings, refresh } = useSettings();
  const { toast } = useToast();
  const [code, setCode] = useState(settings.adNetworkCode);
  const [swName, setSwName] = useState(settings.adServiceWorkerName);
  const [swCode, setSwCode] = useState(settings.adServiceWorkerCode);
  const keys = ['adNetworkEnabled', 'adNetworkFill', 'adServiceWorkerOn', 'adBanner250On', 'adBanner250Id', 'adBanner100On', 'adBanner100Id'] as const;
  const [sw, setSw] = useState(() => Object.fromEntries(keys.map((k) => [k, settings[k]])) as Record<(typeof keys)[number], any>);
  const [busy, setBusy] = useState(false);
  useEffect(() => { setSw(Object.fromEntries(keys.map((k) => [k, settings[k]])) as any); }, [settings.adNetworkEnabled, settings.adNetworkFill, settings.adServiceWorkerOn, settings.adBanner250On, settings.adBanner250Id, settings.adBanner100On, settings.adBanner100Id]); // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => { setCode(settings.adNetworkCode); setSwName(settings.adServiceWorkerName); setSwCode(settings.adServiceWorkerCode); }, [settings.adNetworkCode, settings.adServiceWorkerName, settings.adServiceWorkerCode]);
  const { scripts, zones, problem } = parseAdCode(code);
  const zoneIds = zones.map((z) => z.attrs.find(([k]) => k === 'data-zoneid')?.[1]).filter(Boolean);
  const dirty = keys.some((k) => sw[k] !== settings[k]) || code !== settings.adNetworkCode || swName !== settings.adServiceWorkerName || swCode !== settings.adServiceWorkerCode;
  const save = async () => {
    setBusy(true);
    try {
      await api.put('/admin/settings', { ...sw, adNetworkCode: code, adServiceWorkerName: swName, adServiceWorkerCode: swCode });
      await refresh();
      toast('Ad network saved');
    } catch (e: any) { toast(e.message, 'error'); } finally { setBusy(false); }
  };
  const pickFile = async (f?: File) => {
    if (!f) return;
    if (f.size > 200_000) return toast('That file is too big for a service worker.', 'error');
    setSwCode(await f.text());
    if (!swName && /^[\w-]+\.js$/.test(f.name)) setSwName(f.name);
  };
  const origin = typeof window !== 'undefined' ? window.location.origin : '';
  return (
    <section className="rounded-2xl bg-zinc-900/50 p-4 sm:p-6" data-testid="ad-network">
      <h2 className="flex items-center gap-2 font-semibold"><Plug className="h-4 w-4 text-brand-400" /> Code on every page</h2>
      <p className="mt-1 max-w-2xl text-sm text-zinc-500">
        Codes that run on every page: pop-under, push and in-page ads. “Add an ad” → “Every page” adds to this box; edit or remove them here.
      </p>
      <div className="mt-4 space-y-4">
        <Toggle label="Use this code on the site" hint="Off removes it from every page." checked={sw.adNetworkEnabled} onChange={(v) => setSw({ ...sw, adNetworkEnabled: v })} />
        <Field label="Code on every page" hint="Exactly as the network gave it. Each piece is checked and rebuilt safely before it goes on the site.">
          <Textarea rows={5} value={code} onChange={(e) => setCode(e.target.value)} placeholder='<script async src="https://…"></script>' spellCheck={false} />
        </Field>
        {code.trim() && (problem
          ? <p className="text-sm text-red-300" role="alert">{problem}</p>
          : <p className="text-sm text-emerald-300">Looks right: {scripts.length} script{scripts.length === 1 ? '' : 's'} from {[...new Set(scripts.map((x) => new URL(x.src).host))].join(', ')}{zones.length ? `, and ${zones.length} ad spot${zones.length === 1 ? '' : 's'}${zoneIds.length ? ` (zone ${zoneIds.join(', ')})` : ''}` : ''}.</p>)}
        {zones.length > 0 && (
          <Toggle label="Fill empty ad spaces with the network’s ad spot" hint="A space with no ad of yours running shows this code’s ad spot instead of “Advertise here”." checked={sw.adNetworkFill} onChange={(v) => setSw({ ...sw, adNetworkFill: v })} />
        )}
        <details className="rounded-xl bg-zinc-900/50 p-3">
          <summary className="min-h-10 cursor-pointer py-2 text-sm font-medium text-zinc-300">Web-push service worker (only if your network gave you a .js file)</summary>
          <div className="mt-3 space-y-4">
            <div className="grid gap-4 sm:grid-cols-2">
              <Field label="Service worker file name" hint={swName ? `Will be served at ${origin}/${swName.replace(/^\/+/, '')}` : 'Use the name the network gave you, e.g. abc123.js. Served from the site’s root.'}>
                <Input value={swName} onChange={(e) => setSwName(e.target.value)} placeholder="abc123.js" />
              </Field>
              <Field label="Upload the service worker file" hint="Or paste its contents below.">
                <input type="file" accept=".js,text/javascript,application/javascript" onChange={(e) => pickFile(e.target.files?.[0])} className="block min-h-11 w-full text-sm text-zinc-400 file:mr-3 file:min-h-10 file:rounded-lg file:border-0 file:bg-zinc-800 file:px-3 file:py-2 file:text-zinc-200 sm:min-h-0 sm:file:min-h-0" />
              </Field>
            </div>
            <Field label="Service worker contents">
              <Textarea rows={5} value={swCode} onChange={(e) => setSwCode(e.target.value)} spellCheck={false} placeholder="importScripts('https://…');" />
            </Field>
            <Toggle label="Serve the service worker (web-push)" checked={sw.adServiceWorkerOn} onChange={(v) => setSw({ ...sw, adServiceWorkerOn: v })} />
          </div>
        </details>
        <details className="rounded-xl bg-zinc-900/50 p-3">
          <summary className="min-h-10 cursor-pointer py-2 text-sm font-medium text-zinc-300">Banner Format IDs (older network setup)</summary>
          <div className="mt-3 grid gap-4 sm:grid-cols-2">
            <div className="space-y-2 rounded-xl bg-zinc-900/50 p-3">
              <Toggle label="Banner 300×250 space" hint="Video pages (after “Up next”) and the home page." checked={sw.adBanner250On} onChange={(v) => setSw({ ...sw, adBanner250On: v })} />
              <Field label="Format ID"><Input value={sw.adBanner250Id} onChange={(e) => setSw({ ...sw, adBanner250Id: e.target.value })} inputMode="numeric" placeholder="2033006" /></Field>
            </div>
            <div className="space-y-2 rounded-xl bg-zinc-900/50 p-3">
              <Toggle label="Banner 300×100 space" hint="Video pages, under the tags." checked={sw.adBanner100On} onChange={(v) => setSw({ ...sw, adBanner100On: v })} />
              <Field label="Format ID"><Input value={sw.adBanner100Id} onChange={(e) => setSw({ ...sw, adBanner100Id: e.target.value })} inputMode="numeric" placeholder="2033007" /></Field>
            </div>
          </div>
          <p className="mt-2 text-xs text-zinc-500">Used only when “Fill empty ad spaces” is off, and only by networks that use Format IDs.</p>
        </details>
        <div className="flex flex-wrap items-center gap-3">
          <Button onClick={save} loading={busy} disabled={!dirty || !!(code.trim() && problem)} data-testid="save-ad-network">Save</Button>
          {swName && swCode && !dirty && <a href={`/${swName.replace(/^\/+/, '')}`} target="_blank" rel="noopener noreferrer" className="text-sm text-brand-300 underline">Check the service worker file</a>}
        </div>
      </div>
    </section>
  );
}

/** Try a partner's ad API before saving: shows what it returns now. */
function FeedTester({ onAdded }: { onAdded: () => void }) {
  const { settings } = useSettings();
  const { toast } = useToast();
  const [open, setOpen] = useState(false);
  const [cfg, setCfg] = useState({ feedUrl: '', feedPath: '', feedKeyHeader: '', feedKey: '' });
  const [busy, setBusy] = useState(false);
  const [res, setRes] = useState<{ count: number; items: Array<{ imageUrl?: string; targetUrl?: string; title?: string; html?: string }> } | null>(null);
  const [err, setErr] = useState('');
  const [slot, setSlot] = useState<string>('home_top');
  const test = async () => {
    setBusy(true); setErr(''); setRes(null);
    try { setRes(await api.post('/admin/ads/test-feed', cfg)); } catch (e: any) { setErr(e.message); } finally { setBusy(false); }
  };
  const addFeed = async () => {
    setBusy(true); setErr('');
    let host = cfg.feedUrl;
    try { host = new URL(cfg.feedUrl).host; } catch { /* keep as typed */ }
    try {
      await api.post('/admin/ads', { ...cfg, name: `Feed · ${host}`, slot, type: 'feed', enabled: true, weight: 10 });
      toast('Feed added as an ad');
      setRes(null); setCfg({ feedUrl: '', feedPath: '', feedKeyHeader: '', feedKey: '' });
      onAdded();
    } catch (e: any) { setErr(e.message); } finally { setBusy(false); }
  };
  return (
    <section className="rounded-2xl bg-zinc-900/50 p-4 sm:p-6" data-testid="feed-tester">
      <div className="flex flex-col gap-3 sm:flex-row sm:items-start sm:justify-between">
        <div>
          <h2 className="flex items-center gap-2 font-semibold"><Plug className="h-4 w-4 text-brand-400" /> Ads from your other websites</h2>
          <p className="mt-1 max-w-2xl text-sm text-zinc-500">
            Show banners served by your other sites’ APIs: test the feed address, then add it to an ad space.
            The feed is read by this server every 10 minutes, so API keys stay private. If a partner site is down, the space falls back to “Advertise here”.
          </p>
        </div>
        <Button variant="secondary" onClick={() => setOpen((o) => !o)} className="shrink-0">{open ? 'Close tester' : 'Test a partner feed'}</Button>
      </div>
      {open && (
        <div className="mt-4 space-y-3 border-t border-white/[.06] pt-4">
          <div className="grid gap-3 md:grid-cols-2">
            <Input value={cfg.feedUrl} onChange={(e) => setCfg({ ...cfg, feedUrl: e.target.value })} placeholder="https://myothersite.com/api/ads" aria-label="Feed address" className="md:col-span-2" />
            <Input value={cfg.feedKeyHeader} onChange={(e) => setCfg({ ...cfg, feedKeyHeader: e.target.value })} placeholder="Key header (e.g. X-API-Key), optional" aria-label="API key header" />
            <Input value={cfg.feedKey} onChange={(e) => setCfg({ ...cfg, feedKey: e.target.value })} placeholder="API key, optional" aria-label="API key" type="password" />
            <Input value={cfg.feedPath} onChange={(e) => setCfg({ ...cfg, feedPath: e.target.value })} placeholder="Where the list is, e.g. data.ads (optional)" aria-label="List path" className="md:col-span-2" />
          </div>
          <Button onClick={test} loading={busy} disabled={!cfg.feedUrl}>Test feed</Button>
          {err && <p className="text-sm text-red-300" role="alert">{err}</p>}
          {res && (
            <div>
              <p className="mb-2 text-sm text-emerald-300">Works: {res.count} ad{res.count === 1 ? '' : 's'} found. First few:</p>
              <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
                {res.items.map((it, i) => (
                  <div key={i} className="overflow-hidden rounded-xl bg-zinc-900/50">
                    {it.imageUrl ? <img src={it.imageUrl} alt="" className="aspect-video w-full object-cover" /> : <div className="flex aspect-video items-center justify-center bg-zinc-900 text-xs text-zinc-500">HTML ad</div>}
                    <p className="truncate px-3 py-2 text-xs text-zinc-400">{it.title || it.targetUrl || '—'}</p>
                  </div>
                ))}
              </div>
              <div className="mt-3 flex flex-wrap items-center gap-2">
                <select value={slot} onChange={(e) => setSlot(e.target.value)} aria-label="Ad space for this feed" className="h-11 rounded-xl bg-zinc-900 px-3 text-sm">
                  {AD_SLOTS.map((s) => <option key={s.id} value={s.id}>{s.label} — {adSlotSize(s.id, settings.adSizes, false).label}</option>)}
                </select>
                <Button onClick={addFeed} loading={busy}><Plus className="h-4 w-4" /> Add this feed as an ad</Button>
              </div>
            </div>
          )}
          <details className="text-xs text-zinc-500">
            <summary className="cursor-pointer text-zinc-400">What the feed should look like</summary>
            <pre className="mt-2 overflow-x-auto rounded-xl bg-zinc-900 p-3 text-zinc-300">{`[
  { "title": "Summer sale", "image": "https://…/banner.jpg", "url": "https://…/sale" },
  { "title": "New arrivals", "image": "https://…/new.jpg", "url": "https://…/new" }
]`}</pre>
            <p className="mt-2">Also fine: {'{ "ads": [ … ] }'} or {'{ "data": { "items": [ … ] } }'}. Names like imageUrl, banner, link, href and clickUrl are understood too.</p>
          </details>
        </div>
      )}
    </section>
  );
}

type Sizes = Record<string, AdSize>;
const defaultsOf = (id: string): AdSize => { const s = AD_SLOTS.find((x) => x.id === id)!; return { w: s.w, h: s.h, mw: s.mw, mh: s.mh }; };

/** A to-scale outline of an ad space (wide banners are drawn at most 8:1 so they stay visible). */
function Outline({ w, h, label, max }: { w: number; h: number; label: string; max: number }) {
  return (
    <div className="min-w-0 flex-1">
      <div className="mx-auto rounded-md border border-dashed border-brand-500/60 bg-brand-500/5" style={{ aspectRatio: String(Math.min(w / h, 8)), maxWidth: `${Math.min(100, (w / max) * 100)}%` }} aria-hidden />
      <p className="mt-1 text-center text-[11px] text-zinc-500">{label} · {w} × {h}</p>
    </div>
  );
}

/**
 * The ad spaces: what is showing in each, and their sizes. Sizes can be changed separately for
 * computers/tablets and for phones; the site keeps each space in exactly that shape.
 */
function SpaceMap({ ads }: { ads: AdUnit[] }) {
  const { settings, refresh } = useSettings();
  const { toast } = useToast();
  const saved = (): Sizes => { const c = parseAdSizes(settings.adSizes); return Object.fromEntries(AD_SLOTS.map((s) => [s.id, c[s.id] || defaultsOf(s.id)])); };
  const [sizes, setSizes] = useState<Sizes>(saved);
  const [busy, setBusy] = useState(false);
  useEffect(() => setSizes(saved()), [settings.adSizes]); // eslint-disable-line react-hooks/exhaustive-deps
  const dirty = JSON.stringify(sizes) !== JSON.stringify(saved());
  const { minW, maxW, minH, maxH } = AD_SIZE_LIMITS;
  const set = (id: string, k: keyof AdSize, v: string) => setSizes((x) => ({ ...x, [id]: { ...x[id], [k]: Number(v) || 0 } }));
  const valid = Object.values(sizes).every((z) => z.w >= minW && z.w <= maxW && z.mw >= minW && z.mw <= maxW && z.h >= minH && z.h <= maxH && z.mh >= minH && z.mh <= maxH);
  const save = async () => {
    setBusy(true);
    try {
      await api.put('/admin/settings', { adSizes: JSON.stringify(sizes) });
      await refresh();
      toast('Ad sizes saved');
    } catch (e: any) {
      toast(e.message, 'error');
    } finally {
      setBusy(false);
    }
  };
  const num = (id: string, k: keyof AdSize, label: string, lo: number, hi: number) => (
    <Input type="number" inputMode="numeric" min={lo} max={hi} value={sizes[id][k] || ''} onChange={(e) => set(id, k, e.target.value)} aria-label={label} className="h-11 min-w-0 flex-1 px-2 text-center tabular-nums [appearance:textfield] [&::-webkit-inner-spin-button]:appearance-none [&::-webkit-outer-spin-button]:appearance-none" />
  );
  return (
    <section aria-label="Ad spaces" data-testid="ad-spaces">
      <div className="mb-6 grid grid-cols-[minmax(0,1fr)] gap-3 sm:grid-cols-2">
        {AD_SLOTS.map((s) => {
          const live = ads.filter((a) => a.slot === s.id && running(a));
          const z = sizes[s.id];
          const isDefault = JSON.stringify(z) === JSON.stringify(defaultsOf(s.id));
          return (
            <div key={s.id} className="min-w-0 rounded-xl bg-zinc-900/50 p-4" data-testid={`space-${s.id}`}>
              <div className="flex items-start justify-between gap-2">
                <div>
                  <p className="font-semibold">{s.label}</p>
                  <p className="text-xs text-zinc-500">{s.where}</p>
                </div>
                {!isDefault && <button type="button" className="shrink-0 text-xs text-zinc-400 underline hover:text-zinc-200" onClick={() => setSizes((x) => ({ ...x, [s.id]: defaultsOf(s.id) }))}>Reset size</button>}
              </div>
              <div className="mt-3 flex items-end gap-3">
                <Outline w={z.w || 1} h={z.h || 1} label="Computer" max={Math.max(z.w, z.mw * 2, 1)} />
                <Outline w={z.mw || 1} h={z.mh || 1} label="Phone" max={Math.max(z.w, z.mw * 2, 1)} />
              </div>
              <div className="mt-3 grid grid-cols-[minmax(0,1fr)] gap-3 min-[420px]:grid-cols-2">
                <div>
                  <p className="mb-1 text-xs font-medium text-zinc-300">Computer &amp; tablet</p>
                  <div className="flex items-center gap-1">{num(s.id, 'w', `${s.label} width on computers`, minW, maxW)}<span className="text-zinc-500">×</span>{num(s.id, 'h', `${s.label} height on computers`, minH, maxH)}</div>
                </div>
                <div>
                  <p className="mb-1 text-xs font-medium text-zinc-300">Phone</p>
                  <div className="flex items-center gap-1">{num(s.id, 'mw', `${s.label} width on phones`, minW, maxW)}<span className="text-zinc-500">×</span>{num(s.id, 'mh', `${s.label} height on phones`, minH, maxH)}</div>
                </div>
              </div>
              <p className="mt-3 text-sm">
                {live.length ? (
                  <span className="text-emerald-300">Showing: {live.map((a) => a.name).join(', ')}</span>
                ) : (
                  <span className="text-zinc-400">Empty — {settings.adsEnabled && settings.adNetworkFill && settings.adNetworkEnabled && parseAdCode(settings.adNetworkCode).zones.length > 0 ? 'visitors see the network’s ad' : settings.adsEnabled && settings.adsShowPlaceholders ? 'visitors see “' + (settings.adsPlaceholderText || 'Advertise here') + '”' : 'hidden'}</span>
                )}
              </p>
            </div>
          );
        })}
      </div>
      <div className="flex flex-wrap items-center gap-3">
        <Button onClick={save} loading={busy} disabled={!dirty || !valid} data-testid="save-ad-sizes">Save sizes</Button>
        <p className="text-xs text-zinc-500">
          {valid ? 'Sizes are in pixels. Images in an ad are cropped to fit; use “Which part of the banner shows” on the ad to choose the part.' : `Width ${minW}–${maxW}, height ${minH}–${maxH} pixels.`}
        </p>
      </div>
    </section>
  );
}

const pct = (a: { impressions?: number; clicks?: number }) => (a.impressions ? `${(((a.clicks || 0) / a.impressions) * 100).toFixed(1)}%` : '–');

/** One look at every ad space: what's showing, one tap to pause or resume an ad, and a switch for all ads. */
function AdsOverview({ ads, onChanged, onEditSite }: { ads: AdUnit[]; onChanged: (next: AdUnit[], reload?: boolean) => void; onEditSite: () => void }) {
  const { settings, refresh } = useSettings();
  const { toast } = useToast();
  const [busy, setBusy] = useState('');
  const live = ads.filter(running);
  const shown = ads.reduce((n, a) => n + (a.impressions || 0), 0);
  const clicks = ads.reduce((n, a) => n + (a.clicks || 0), 0);
  const flip = async (a: AdUnit) => {
    setBusy(a.id);
    const next = ads.map((x) => (x.id === a.id ? { ...x, enabled: !a.enabled } : x));
    onChanged(next);
    try {
      await api.put(`/admin/ads/${a.id}`, { enabled: !a.enabled });
      toast(`${a.name} ${a.enabled ? 'paused' : 'turned on'}`);
      onChanged(next, true);
    } catch (e: any) {
      toast(e.message, 'error');
      onChanged(ads, true);
    } finally { setBusy(''); }
  };
  const allAds = async (on: boolean) => {
    setBusy('all');
    try { await api.put('/admin/settings', { adsEnabled: on }); await refresh(); toast(on ? 'Ads are on' : 'All ads are off: the site shows none'); }
    catch (e: any) { toast(e.message, 'error'); }
    finally { setBusy(''); }
  };
  const siteCode = async (on: boolean) => {
    setBusy('site');
    try { await api.put('/admin/settings', { adNetworkEnabled: on }); await refresh(); toast(on ? 'Code on every page is on' : 'Code on every page is off'); }
    catch (e: any) { toast(e.message, 'error'); }
    finally { setBusy(''); }
  };
  const site = parseAdCode(settings.adNetworkCode);
  const siteHosts = [...new Set(site.scripts.map((x) => { try { return new URL(x.src).host; } catch { return x.src; } }))];
  return (
    <section className="mb-8 space-y-3" aria-label="Ads at a glance" data-testid="ads-overview">
      <div className="flex flex-wrap items-center gap-x-4 gap-y-3 rounded-2xl bg-zinc-900/50 p-4 sm:gap-x-6">
        <Switch on={settings.adsEnabled} onClick={() => allAds(!settings.adsEnabled)} busy={busy === 'all'} label="Ads on the site" testId="ads-master" />
        <div className="min-w-0 flex-1 basis-40">
          <p className="font-semibold">{settings.adsEnabled ? 'Ads are on' : 'All ads are off'}</p>
          <p className="text-xs text-zinc-500">{settings.adsEnabled ? `${live.length} running · ${ads.length - live.length} paused or scheduled` : 'Visitors see no ads anywhere. Turn on to show them again.'}</p>
        </div>
        <dl className="grid w-full grid-cols-3 gap-3 border-t border-white/[.06] pt-3 text-sm sm:flex sm:w-auto sm:gap-6 sm:border-0 sm:pt-0">
          <div><dt className="text-xs text-zinc-500">Shown</dt><dd className="font-semibold tabular-nums" data-testid="ads-shown">{shown.toLocaleString()}</dd></div>
          <div><dt className="text-xs text-zinc-500">Clicks</dt><dd className="font-semibold tabular-nums">{clicks.toLocaleString()}</dd></div>
          <div><dt className="text-xs text-zinc-500">Click rate</dt><dd className="font-semibold tabular-nums">{pct({ impressions: shown, clicks })}</dd></div>
        </dl>
      </div>
      <div className="grid grid-cols-[minmax(0,1fr)] gap-3 md:grid-cols-2 xl:grid-cols-3">
        {AD_SLOTS.map((s) => {
          const here = ads.filter((a) => a.slot === s.id).sort((a, b) => Number(running(b)) - Number(running(a)) || (b.weight || 0) - (a.weight || 0));
          return (
            <div key={s.id} className={cx('min-w-0 rounded-xl p-3', here.some(running) && settings.adsEnabled ? 'bg-emerald-500/[.07]' : 'bg-zinc-900/50')} data-testid={`overview-${s.id}`}>
              <div className="mb-2 flex items-baseline justify-between gap-2">
                <p className="truncate text-sm font-semibold">{s.label}</p>
                <span className="shrink-0 text-[11px] text-zinc-500">{adSlotSize(s.id, settings.adSizes, false).label}</span>
              </div>
              {here.length ? (
                <ul className="space-y-1.5">
                  {here.map((a) => (
                    <li key={a.id} className="flex items-center gap-2.5 text-sm">
                      <Switch on={a.enabled} onClick={() => flip(a)} busy={busy === a.id} label={`${a.name} on or off`} small testId="ad-switch" />
                      <span className="min-w-0 flex-1">
                        <span className={cx('block truncate', !running(a) && 'text-zinc-500')}>{a.name}</span>
                        <span className="block truncate text-[11px] text-zinc-500">{schedule(a)} · {(a.impressions || 0).toLocaleString()} shown · {(a.clicks || 0).toLocaleString()} clicks · {pct(a)}</span>
                      </span>
                    </li>
                  ))}
                </ul>
              ) : (
                <p className="text-xs text-zinc-500">Empty — {settings.adsEnabled && settings.adNetworkFill && settings.adNetworkEnabled && parseAdCode(settings.adNetworkCode).zones.length > 0 ? 'shows the network’s ad' : settings.adsEnabled && settings.adsShowPlaceholders ? `shows “${settings.adsPlaceholderText || 'Advertise here'}”` : 'nothing shows'}</p>
              )}
            </div>
          );
        })}
        <div className={cx('min-w-0 rounded-xl p-3', siteHosts.length && settings.adNetworkEnabled && settings.adsEnabled ? 'bg-emerald-500/[.07]' : 'bg-zinc-900/50')} data-testid="overview-site">
          <div className="mb-2 flex items-baseline justify-between gap-2">
            <p className="truncate text-sm font-semibold">Every page</p>
            <button type="button" onClick={onEditSite} className="-my-3 -mr-3 inline-flex min-h-11 shrink-0 items-center px-3 text-xs text-brand-300 underline hover:text-brand-200 md:-my-2 md:min-h-8">Edit</button>
          </div>
          {siteHosts.length ? (
            <div className="flex items-center gap-2.5 text-sm">
              <Switch on={settings.adNetworkEnabled} onClick={() => siteCode(!settings.adNetworkEnabled)} busy={busy === 'site'} label="Code on every page on or off" small testId="site-switch" />
              <span className="min-w-0 flex-1">
                <span className={cx('block truncate', !settings.adNetworkEnabled && 'text-zinc-500')}>{siteHosts.join(', ')}</span>
                <span className="block truncate text-[11px] text-zinc-500">
                  {site.zones.length ? `Script on every page · its ad spot ${settings.adNetworkFill ? 'fills empty spaces' : 'is not used'}` : 'Script on every page'}
                </span>
              </span>
            </div>
          ) : (
            <p className="text-xs text-zinc-500">No code on every page.</p>
          )}
        </div>
      </div>
    </section>
  );
}

function Switch({ on, onClick, busy, label, small, testId }: { on: boolean; onClick: () => void; busy?: boolean; label: string; small?: boolean; testId?: string }) {
  // The button is a full-size tap target; the pill inside is what you see.
  return (
    <button type="button" role="switch" aria-checked={on} aria-label={label} onClick={onClick} disabled={busy} data-testid={testId}
      className="-mx-1 flex h-11 min-w-11 shrink-0 items-center justify-center rounded-full disabled:opacity-60 md:h-8">
      <span className={cx('relative block rounded-full transition-colors', small ? 'h-5 w-9' : 'h-7 w-12', on ? 'bg-emerald-500' : 'bg-zinc-700')}>
        <span className={cx('absolute top-0.5 rounded-full bg-white shadow transition-[left]', small ? 'h-4 w-4' : 'h-6 w-6', on ? (small ? 'left-[18px]' : 'left-[22px]') : 'left-0.5')} />
      </span>
    </button>
  );
}

/** The address the code loads from, e.g. "a.magsrv.com" (used to name the ad). */
const hostOf = (code: string) => /src\s*=\s*["']?(?:https?:)?\/\/([^/"'\s>?]+)/i.exec(code)?.[1] || '';

/**
 * Where pasted code most likely belongs. A script with no ad spot of its own is a pop-under or push code,
 * so it goes on every page. Otherwise the size in the code (width/height, or "300x250") picks the closest space.
 */
function guessPlace(code: string, adSizes: string): { where: string; why: string } | null {
  if (!code.trim() || /adsbygoogle/.test(code)) return null;
  const hasSpot = /<(ins|div|iframe|a|img)\b|atOptions|\bwidth\b|\bheight\b/i.test(code);
  if (!hasSpot && /<script\b[^>]*\bsrc\s*=/i.test(code)) {
    return { where: 'site', why: 'This code has no ad spot of its own, so it looks like a pop-under or push code. Those run on every page.' };
  }
  const num = (k: string) => Number(new RegExp(`["']?\\b${k}["']?\\s*[:=]\\s*["']?(\\d{2,4})`, 'i').exec(code)?.[1] || 0);
  let w = num('width');
  let h = num('height');
  if (!w || !h) {
    const m = /\b(\d{2,4})\s*[x×]\s*(\d{2,4})\b/.exec(code);
    if (m) { w = Number(m[1]); h = Number(m[2]); }
  }
  if (!w || !h) return null;
  let best: string = AD_SLOTS[0].id;
  let score = Infinity;
  for (const sl of AD_SLOTS) {
    const z = adSlotSize(sl.id, adSizes, false);
    const d = Math.abs(z.width - w) + Math.abs(z.height - h);
    if (d < score) { score = d; best = sl.id; }
  }
  return { where: best, why: `This looks like a ${w} × ${h} ad, so the closest space is picked.` };
}

function Choice({ on, onClick, title, sub, testId }: { on: boolean; onClick: () => void; title: string; sub: string; testId: string }) {
  return (
    <button
      type="button"
      role="radio"
      aria-checked={on}
      onClick={onClick}
      data-testid={testId}
      className={cx('min-h-11 rounded-xl p-3 text-left', on ? 'bg-brand-500/15' : 'bg-zinc-900/50')}
    >
      <span className="block text-sm font-semibold">{title}</span>
      <span className="block text-xs text-zinc-500">{sub}</span>
    </button>
  );
}

/**
 * The one place to add an ad: paste the code a network gives you (or pick an image banner), choose where it
 * shows, press Add. Code for an ad space runs in a sandboxed frame there, so any network's code works.
 * Code for every page (pop-under, push) is checked strictly, because it runs on the page itself.
 */
function QuickAdd({ onAdded }: { onAdded: () => void }) {
  const { settings, refresh } = useSettings();
  const { toast } = useToast();
  const [mode, setMode] = useState<'code' | 'image'>('code');
  const [code, setCode] = useState('');
  const [where, setWhere] = useState<string>('home_top');
  const [picked, setPicked] = useState(false); // the admin chose the place themselves: stop guessing
  const [name, setName] = useState('');
  const [image, setImage] = useState('');
  const [link, setLink] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');

  const guess = mode === 'code' ? guessPlace(code, settings.adSizes) : null;
  useEffect(() => {
    if (guess && !picked) setWhere(guess.where);
  }, [guess?.where, picked]); // eslint-disable-line react-hooks/exhaustive-deps

  const adsense = mode === 'code' && /adsbygoogle/.test(code)
    ? { slot: /data-ad-slot\s*=\s*["']?(\d+)/i.exec(code)?.[1] || '', client: /(ca-pub-\d+)/.exec(code)?.[1] || '' }
    : null;
  const place = where === 'site' ? 'Every page' : AD_SLOTS.find((x) => x.id === where)?.label || '';
  const autoName = `${mode === 'image' ? 'Image banner' : adsense ? 'Google AdSense' : hostOf(code) || 'Ad code'} · ${place}`;
  const siteCheck = mode === 'code' && where === 'site' && code.trim() ? parseAdCode(code) : null;
  const ready = mode === 'code' ? !!code.trim() && !siteCheck?.problem : !!image;

  const reset = () => { setCode(''); setName(''); setImage(''); setLink(''); setPicked(false); setError(''); };
  const choose = (w: string) => { setWhere(w); setPicked(true); };
  const switchMode = (m: 'code' | 'image') => {
    setMode(m);
    setError('');
    if (m === 'image' && where === 'site') setWhere('home_top');
  };

  const add = async () => {
    setBusy(true);
    setError('');
    try {
      if (mode === 'code' && where === 'site') {
        const current = settings.adNetworkCode.trim();
        if (current.includes(code.trim())) {
          toast('That code is already on every page');
          reset();
          return;
        }
        const merged = [current, code.trim()].filter(Boolean).join('\n');
        const { problem } = parseAdCode(merged);
        if (problem) throw new Error(problem);
        await api.put('/admin/settings', { adNetworkCode: merged, adNetworkEnabled: true });
        await refresh();
        toast('Added to every page');
      } else {
        const base = { name: name.trim() || autoName, slot: where, enabled: true, weight: 10 };
        if (mode === 'image') {
          await api.post('/admin/ads', { ...base, type: 'image', imageUrl: image, ...(link.trim() ? { targetUrl: link.trim() } : {}) });
        } else if (adsense?.slot) {
          // Google AdSense code becomes an AdSense ad (it doesn't run inside a sandboxed frame).
          if (adsense.client && adsense.client !== settings.adsenseClientId) {
            await api.put('/admin/settings', { adsenseClientId: adsense.client });
            await refresh();
          }
          await api.post('/admin/ads', { ...base, type: 'adsense', adsenseSlotId: adsense.slot });
        } else {
          await api.post('/admin/ads', { ...base, type: 'html', htmlSnippet: code.trim() });
        }
        toast(`Ad added: ${place}`);
        onAdded();
      }
      reset();
    } catch (e: any) {
      setError(e.message);
    } finally {
      setBusy(false);
    }
  };

  const tab = (m: 'code' | 'image', label: string, Icon: typeof Code) => (
    <button
      type="button"
      role="tab"
      aria-selected={mode === m}
      onClick={() => switchMode(m)}
      className={cx('inline-flex min-h-10 items-center gap-1.5 rounded-full px-4 text-sm', mode === m ? 'bg-zinc-800 text-white' : 'text-zinc-400 hover:text-zinc-200')}
    >
      <Icon className="h-4 w-4" /> {label}
    </button>
  );

  return (
    <section className="mb-6 rounded-2xl bg-brand-500/[.06] p-4 sm:p-6" data-testid="quick-add">
      <h2 className="flex items-center gap-2 text-lg font-semibold"><ClipboardPaste className="h-5 w-5 text-brand-400" /> Add an ad</h2>
      <p className="mt-1 text-sm text-zinc-400">Paste the code the ad network gave you, choose where it shows, and press Add.</p>

      <div className="mt-4 inline-flex rounded-full bg-zinc-900/50 p-1" role="tablist" aria-label="Kind of ad">
        {tab('code', 'Ad code', Code)}
        {tab('image', 'Image banner', ImageIcon)}
      </div>

      <div className="mt-4">
        {mode === 'code' ? (
          <Field label="1. Paste the ad code" hint="Exactly as the network gave it, all of it.">
            <Textarea rows={5} value={code} onChange={(e) => setCode(e.target.value)} placeholder="<script …></script>" spellCheck={false} data-testid="quick-code" />
          </Field>
        ) : (
          <div className="grid gap-4 sm:grid-cols-2">
            <Field label="1. Banner image">
              <ImageInput value={image} onChange={setImage} label="Banner image" />
            </Field>
            <Field label="Link when clicked (optional)">
              <Input type="url" value={link} onChange={(e) => setLink(e.target.value)} placeholder="https://…" />
            </Field>
          </div>
        )}
      </div>

      <p className="mb-2 mt-5 text-sm font-medium text-zinc-200">2. Where should it show?</p>
      <div className="grid gap-2 sm:grid-cols-2 lg:grid-cols-3" role="radiogroup" aria-label="Where the ad shows">
        {AD_SLOTS.map((sl) => (
          <Choice key={sl.id} on={where === sl.id} onClick={() => choose(sl.id)} title={sl.label} sub={`${adSlotSize(sl.id, settings.adSizes, false).label} · ${sl.where}`} testId={`where-${sl.id}`} />
        ))}
        {mode === 'code' && !adsense && (
          <Choice on={where === 'site'} onClick={() => choose('site')} title="Every page" sub="Pop-under, push and in-page codes (no ad space)" testId="where-site" />
        )}
      </div>
      {guess && !picked && <p className="mt-2 text-xs text-brand-300" data-testid="quick-guess">{guess.why}</p>}
      {adsense && <p className="mt-2 text-xs text-brand-300">Google AdSense code: it will be added as an AdSense ad{adsense.slot ? '' : ' (this code has no data-ad-slot, so it can only run on every page)'}.</p>}
      {siteCheck?.problem && (
        <p className="mt-3 text-sm text-red-300" role="alert">{siteCheck.problem} This code can still run inside an ad space: pick one above.</p>
      )}

      <div className="mt-5 grid gap-3 sm:grid-cols-[1fr_auto] sm:items-end">
        <Field label="Name (optional)">
          <Input value={name} onChange={(e) => setName(e.target.value)} placeholder={autoName} />
        </Field>
        <Button onClick={add} loading={busy} disabled={!ready || (!!adsense && !adsense.slot)} className="h-11" data-testid="quick-add-button">
          <Plus className="h-4 w-4" /> Add ad
        </Button>
      </div>
      {error && <p className="mt-3 text-sm text-red-300" role="alert">{error}</p>}
    </section>
  );
}

const LEGACY_TYPES: Record<string, string> = { feed: 'From my other sites (API feed)', network: 'Ad network banner (Format ID)', adsense: 'Google AdSense' };

export function AdsAdmin() {
  usePageTitle('Admin · Ads');
  const { settings } = useSettings();
  const [ads, setAds] = useState<AdUnit[]>([]);
  const [ver, setVer] = useState(0);
  const [more, setMore] = useState(false);
  const reload = () => setVer((n) => n + 1);
  const slotLabel = (id: string) => {
    const s = AD_SLOTS.find((x) => x.id === id);
    return s ? `${s.label} (${adSlotSize(s.id, settings.adSizes, false).label})` : `${id} — not used any more`;
  };
  const openMore = () => {
    setMore(true);
    setTimeout(() => document.getElementById('ads-more')?.scrollIntoView({ block: 'start' }), 0);
  };
  return (
    <>
      <QuickAddAd onAdded={() => setVer((n) => n + 1)} />
      <ResourceAdmin<AdUnit>
        reloadKey={ver}
        title="Ads"
        description="Paste the code an ad network gives you, choose where it shows, done. Several ads in one space take turns."
        endpoint="ads"
        noun="ad"
        hideAdd
        onLoaded={setAds}
        defaults={{ name: '', slot: 'home_top', type: 'html', enabled: true, weight: 10 }}
        searchText={(a) => `${a.name} ${a.slot}`}
        toolbar={null}
        intro={
          <>
            <QuickAdd onAdded={reload} />
            <AdsOverview ads={ads} onEditSite={openMore} onChanged={(next, again) => { setAds(next); if (again) reload(); }} />
          </>
        }
        fields={(draft) => {
          const slotOk = AD_SLOTS.some((s) => s.id === draft.slot);
          const size = slotOk ? adSlotSize(draft.slot, settings.adSizes, false).label : undefined;
          return [
            { key: 'name', label: 'Name', type: 'text', required: true },
            { key: 'slot', label: 'Where it shows', type: 'select', half: true, options: AD_SLOTS.map((s) => ({ value: s.id, label: `${s.label} — ${adSlotSize(s.id, settings.adSizes, false).label}` })) },
            {
              key: 'type', label: 'Kind', type: 'select', half: true,
              options: [
                { value: 'html', label: 'Ad code (from an ad network)' },
                { value: 'image', label: 'Image banner' },
                ...(LEGACY_TYPES[draft.type] ? [{ value: draft.type, label: LEGACY_TYPES[draft.type] }] : []),
              ],
            },
            ...(draft.type === 'feed'
              ? [
                  { key: 'feedUrl', label: 'Feed address', type: 'url', placeholder: 'https://myothersite.com/api/ads' },
                  { key: 'feedPath', label: 'Where the list is (optional)', type: 'text', half: true, placeholder: 'data.ads' },
                  { key: 'feedKeyHeader', label: 'API key header (optional)', type: 'text', half: true, placeholder: 'Authorization' },
                  { key: 'feedKey', label: 'API key (optional)', type: 'text', hint: 'Kept on the server; visitors never see it.' },
                  { key: 'targetUrl', label: 'Fallback link (optional)', type: 'url', placeholder: 'https://…' },
                ]
              : draft.type === 'network'
              ? [{ key: 'bannerId', label: 'Banner Format ID', type: 'text', placeholder: '2033006' }]
              : draft.type === 'html'
              ? [{ key: 'htmlSnippet', label: 'Ad code', type: 'textarea', rows: 6, hint: 'Exactly as the network gave it. It runs in a safe frame inside the space.' }]
              : draft.type === 'adsense'
                ? [{ key: 'adsenseSlotId', label: 'AdSense slot ID', type: 'text', hint: 'The client ID is under Site settings → Ads.' }]
                : [
                    { key: 'imageUrl', label: 'Banner image', type: 'image', hint: size ? `Best size: ${size} pixels. Other sizes are cropped to fit.` : undefined },
                    { key: 'imageFocus', label: 'Which part of the banner shows', type: 'focus', source: 'imageUrl', ratio: slotOk ? adSlotSize(draft.slot, settings.adSizes, false).ratio : 16 / 9, hint: 'Drag to choose the part that matters, then zoom if you want it closer.' },
                    { key: 'targetUrl', label: 'Link when clicked', type: 'url', placeholder: 'https://…' },
                  ]),
            { key: 'startsAt', label: 'Start date (optional)', type: 'date', half: true },
            { key: 'endsAt', label: 'End date (optional)', type: 'date', half: true },
            { key: 'weight', label: 'Weight', type: 'number', half: true, hint: 'Higher = shown more often when ads share a space.' },
            { key: 'enabled', label: 'On', type: 'toggle', defaultOn: true },
          ] as any;
        }}
        columns={[
          { label: 'Ad', render: (a) => <span className="font-medium">{a.name}</span> },
          { label: 'Where', render: (a) => <span className="text-zinc-400">{slotLabel(a.slot)}</span> },
          { label: 'Status', render: (a) => <Badge on={running(a)} yes={schedule(a)} no={schedule(a)} /> },
          {
            label: 'Results',
            render: (a) => (
              <span className="text-xs text-zinc-400">
                {(a.impressions || 0).toLocaleString()} shown · {(a.clicks || 0).toLocaleString()} clicks
                {a.impressions ? ` · ${(((a.clicks || 0) / a.impressions) * 100).toFixed(1)}%` : ''}
              </span>
            ),
          },
        ]}
      />
      <details
        id="ads-more"
        open={more}
        onToggle={(e) => setMore((e.currentTarget as HTMLDetailsElement).open)}
        className="mt-10 rounded-2xl bg-zinc-900/50"
        data-testid="ads-more"
      >
        <summary className="flex min-h-12 cursor-pointer flex-wrap items-center gap-x-2 px-4 py-3 font-semibold sm:px-6">
          <Settings2 className="h-4 w-4 text-brand-400" /> More settings
          <span className="text-sm font-normal text-zinc-500">code on every page, web-push, ad space sizes, partner feeds, other scripts</span>
        </summary>
        <div className="space-y-6 border-t border-white/[.06] p-4 sm:p-6">
          <AdNetworkPanel />
          <AdHeadCodePanel />
          <section>
            <h2 className="mb-3 font-semibold">Ad space sizes</h2>
            <SpaceMap ads={ads} />
          </section>
          <FeedTester onAdded={reload} />
        </div>
      </details>
    </>
  );
}
