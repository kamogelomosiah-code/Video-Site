import { useEffect, useState } from 'react';
import { AD_SIZE_LIMITS, AD_SLOTS, adSlotSize, parseAdSizes, type AdSize, type AdUnit, type Category } from '../../shared/types';
import { api } from '../lib/api';
import { usePageTitle, useSettings } from '../lib/settings';
import { Loader2, Plug, Plus, Sparkles } from 'lucide-react';
import { Badge, Button, Field, Input, Textarea, Toggle, cx, useToast } from '../components/ui';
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
    <section className="mb-6 rounded-2xl border border-zinc-900 bg-zinc-950 p-4 sm:p-6" data-testid="category-suggestions">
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
              className="ripple inline-flex min-h-11 items-center gap-1.5 rounded-full border border-zinc-800 bg-zinc-900/60 px-3.5 text-sm hover:border-brand-500/60 sm:min-h-9 hover:bg-brand-500/10 disabled:opacity-50">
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
    <section className="mt-10 rounded-2xl border border-zinc-900 bg-zinc-950 p-4 sm:p-6" data-testid="ad-head-code">
      <h2 className="flex items-center gap-2 font-semibold"><Plug className="h-4 w-4 text-brand-400" /> Ad scripts for every page</h2>
      <p className="mt-1 max-w-2xl text-sm text-zinc-500">
        Paste the script(s) your ad network gives you (pop-unders, push, in-page, verification tags — anything meant for the page’s head). They are added to every public page while “Show ads” is on in Site settings.
        For a banner in one spot, add an ad above and choose <b className="text-zinc-300">Paste ad code</b>.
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
    <section className="mt-10 rounded-2xl border border-zinc-900 bg-zinc-950 p-4 sm:p-6" data-testid="ad-network">
      <h2 className="flex items-center gap-2 font-semibold"><Plug className="h-4 w-4 text-brand-400" /> Ad network (AD Code, banners, web-push)</h2>
      <p className="mt-1 max-w-2xl text-sm text-zinc-500">
        Paste the whole <b className="text-zinc-300">AD Code</b> from your ad network, exactly as given: its script, its ad spot and its start-up call.
        The script is added to every public page, which turns on web-push and in-page formats. The ad spot fills empty ad spaces (see below).
        For banners, add an ad below, choose <b className="text-zinc-300">Ad network banner</b>, pick the space and enter the banner’s Format ID.
        Visitors only see ads while “Show ads” is on in Site settings.
      </p>
      <div className="mt-4 space-y-4">
        <Toggle label="Use the AD Code on the site" hint="Off removes the script from every page (this also stops web-push and in-page ads)." checked={sw.adNetworkEnabled} onChange={(v) => setSw({ ...sw, adNetworkEnabled: v })} />
        <Field label="AD Code" hint="Paste it exactly as the network gives it. Each piece is checked and rebuilt safely before it goes on the site.">
          <Textarea rows={5} value={code} onChange={(e) => setCode(e.target.value)} placeholder='<script async src="https://…"></script><ins class="…" data-zoneid="…"></ins><script>(AdProvider = window.AdProvider || []).push({"serve": {}});</script>' spellCheck={false} />
        </Field>
        {code.trim() && (problem
          ? <p className="text-sm text-red-300" role="alert">{problem}</p>
          : <p className="text-sm text-emerald-300">Looks right: {scripts.length} script{scripts.length === 1 ? '' : 's'} from {[...new Set(scripts.map((x) => new URL(x.src).host))].join(', ')}{zones.length ? `, and ${zones.length} ad spot${zones.length === 1 ? '' : 's'}${zoneIds.length ? ` (zone ${zoneIds.join(', ')})` : ''}` : ''}.</p>)}
        <Toggle label="Fill empty ad spaces with the network’s ad spot" hint="A space with no ad of yours running shows the network’s ad from the AD Code instead of “Advertise here”." checked={sw.adNetworkFill} onChange={(v) => setSw({ ...sw, adNetworkFill: v })} />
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
        <div className="grid gap-4 sm:grid-cols-2">
          <div className="space-y-2 rounded-xl border border-zinc-900 p-3">
            <Toggle label="Banner 300×250 space" hint="Video pages (after “Up next”) and the home page." checked={sw.adBanner250On} onChange={(v) => setSw({ ...sw, adBanner250On: v })} />
            <Field label="Format ID"><Input value={sw.adBanner250Id} onChange={(e) => setSw({ ...sw, adBanner250Id: e.target.value })} inputMode="numeric" placeholder="2033006" /></Field>
          </div>
          <div className="space-y-2 rounded-xl border border-zinc-900 p-3">
            <Toggle label="Banner 300×100 space" hint="Video pages, under the tags." checked={sw.adBanner100On} onChange={(v) => setSw({ ...sw, adBanner100On: v })} />
            <Field label="Format ID"><Input value={sw.adBanner100Id} onChange={(e) => setSw({ ...sw, adBanner100Id: e.target.value })} inputMode="numeric" placeholder="2033007" /></Field>
          </div>
        </div>
        <p className="text-xs text-zinc-500">These two spaces show the banner above unless you add your own ad to the space below. Want a banner somewhere else? Add an ad of type “Ad network banner” and choose its space.</p>
        <div className="flex flex-wrap items-center gap-3">
          <Button onClick={save} loading={busy} disabled={!dirty || !!(code.trim() && problem)} data-testid="save-ad-network">Save ad network</Button>
          {swName && swCode && !dirty && <a href={`/${swName.replace(/^\/+/, '')}`} target="_blank" rel="noopener noreferrer" className="text-sm text-brand-300 underline">Check the service worker file</a>}
        </div>
      </div>
    </section>
  );
}

/** Try a partner's ad API before saving: shows what it returns now. */
function FeedTester() {
  const [open, setOpen] = useState(false);
  const [cfg, setCfg] = useState({ feedUrl: '', feedPath: '', feedKeyHeader: '', feedKey: '' });
  const [busy, setBusy] = useState(false);
  const [res, setRes] = useState<{ count: number; items: Array<{ imageUrl?: string; targetUrl?: string; title?: string; html?: string }> } | null>(null);
  const [err, setErr] = useState('');
  const test = async () => {
    setBusy(true); setErr(''); setRes(null);
    try { setRes(await api.post('/admin/ads/test-feed', cfg)); } catch (e: any) { setErr(e.message); } finally { setBusy(false); }
  };
  return (
    <section className="mt-6 rounded-2xl border border-zinc-900 bg-zinc-950 p-4 sm:p-6" data-testid="feed-tester">
      <div className="flex flex-col gap-3 sm:flex-row sm:items-start sm:justify-between">
        <div>
          <h2 className="flex items-center gap-2 font-semibold"><Plug className="h-4 w-4 text-brand-400" /> Ads from your other websites</h2>
          <p className="mt-1 max-w-2xl text-sm text-zinc-500">
            Show banners served by your other sites’ APIs: add an ad, choose <b className="text-zinc-300">From my other sites (API feed)</b> and paste the feed address.
            The feed is read by this server every 10 minutes, so API keys stay private. If a partner site is down, the space falls back to “Advertise here”.
          </p>
        </div>
        <Button variant="secondary" onClick={() => setOpen((o) => !o)} className="shrink-0">{open ? 'Close tester' : 'Test a partner feed'}</Button>
      </div>
      {open && (
        <div className="mt-4 space-y-3 border-t border-zinc-900 pt-4">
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
                  <div key={i} className="overflow-hidden rounded-xl border border-zinc-800">
                    {it.imageUrl ? <img src={it.imageUrl} alt="" className="aspect-video w-full object-cover" /> : <div className="flex aspect-video items-center justify-center bg-zinc-900 text-xs text-zinc-500">HTML ad</div>}
                    <p className="truncate px-3 py-2 text-xs text-zinc-400">{it.title || it.targetUrl || '—'}</p>
                  </div>
                ))}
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
      <div className="mb-6 grid gap-3 sm:grid-cols-2">
        {AD_SLOTS.map((s) => {
          const live = ads.filter((a) => a.slot === s.id && running(a));
          const z = sizes[s.id];
          const isDefault = JSON.stringify(z) === JSON.stringify(defaultsOf(s.id));
          return (
            <div key={s.id} className="rounded-xl border border-zinc-900 bg-zinc-950 p-4" data-testid={`space-${s.id}`}>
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
              <div className="mt-3 grid gap-3 min-[420px]:grid-cols-2">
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
function AdsOverview({ ads, onChanged }: { ads: AdUnit[]; onChanged: (next: AdUnit[], reload?: boolean) => void }) {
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
  return (
    <section className="mb-8 space-y-3" aria-label="Ads at a glance" data-testid="ads-overview">
      <div className="flex flex-wrap items-center gap-x-6 gap-y-3 rounded-2xl border border-zinc-900 bg-zinc-950 p-4">
        <Switch on={settings.adsEnabled} onClick={() => allAds(!settings.adsEnabled)} busy={busy === 'all'} label="Ads on the site" testId="ads-master" />
        <div className="min-w-0 flex-1">
          <p className="font-semibold">{settings.adsEnabled ? 'Ads are on' : 'All ads are off'}</p>
          <p className="text-xs text-zinc-500">{settings.adsEnabled ? `${live.length} running · ${ads.length - live.length} paused or scheduled` : 'Visitors see no ads anywhere. Turn on to show them again.'}</p>
        </div>
        <dl className="flex gap-6 text-sm">
          <div><dt className="text-xs text-zinc-500">Shown</dt><dd className="font-semibold tabular-nums" data-testid="ads-shown">{shown.toLocaleString()}</dd></div>
          <div><dt className="text-xs text-zinc-500">Clicks</dt><dd className="font-semibold tabular-nums">{clicks.toLocaleString()}</dd></div>
          <div><dt className="text-xs text-zinc-500">Click rate</dt><dd className="font-semibold tabular-nums">{pct({ impressions: shown, clicks })}</dd></div>
        </dl>
      </div>
      <div className="grid gap-3 md:grid-cols-2 xl:grid-cols-3">
        {AD_SLOTS.map((s) => {
          const here = ads.filter((a) => a.slot === s.id).sort((a, b) => Number(running(b)) - Number(running(a)) || (b.weight || 0) - (a.weight || 0));
          return (
            <div key={s.id} className={cx('rounded-xl border bg-zinc-950 p-3', here.some(running) && settings.adsEnabled ? 'border-emerald-500/25' : 'border-zinc-900')} data-testid={`overview-${s.id}`}>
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
      </div>
    </section>
  );
}

function Switch({ on, onClick, busy, label, small, testId }: { on: boolean; onClick: () => void; busy?: boolean; label: string; small?: boolean; testId?: string }) {
  return (
    <button type="button" role="switch" aria-checked={on} aria-label={label} onClick={onClick} disabled={busy} data-testid={testId}
      className={cx('relative shrink-0 rounded-full transition-colors disabled:opacity-60', small ? 'h-5 w-9' : 'h-7 w-12', on ? 'bg-emerald-500' : 'bg-zinc-700')}>
      <span className={cx('absolute top-0.5 rounded-full bg-white shadow transition-[left]', small ? 'h-4 w-4' : 'h-6 w-6', on ? (small ? 'left-[18px]' : 'left-[22px]') : 'left-0.5')} />
    </button>
  );
}

export function AdsAdmin() {
  usePageTitle('Admin · Ads');
  const { settings } = useSettings();
  const [ads, setAds] = useState<AdUnit[]>([]);
  const [ver, setVer] = useState(0);
  const slotLabel = (id: string) => {
    const s = AD_SLOTS.find((x) => x.id === id);
    return s ? `${s.label} (${adSlotSize(s.id, settings.adSizes, false).label})` : `${id} — not used any more`;
  };
  return (
    <>
      <ResourceAdmin<AdUnit>
        reloadKey={ver}
        title="Ads"
        description="Fixed ad spaces on the site. Several ads in one space take turns (by weight). Empty spaces can show “Advertise here” — see Site settings → Ads."
        endpoint="ads"
        noun="ad"
        onLoaded={setAds}
        defaults={{ name: '', slot: 'home_top', type: 'html', enabled: true, weight: 10 }}
        searchText={(a) => `${a.name} ${a.slot}`}
        toolbar={null}
        intro={<AdsOverview ads={ads} onChanged={(next, reload) => { setAds(next); if (reload) setVer((n) => n + 1); }} />}
        fields={(draft) => {
          const slotOk = AD_SLOTS.some((s) => s.id === draft.slot);
          const size = slotOk ? adSlotSize(draft.slot, settings.adSizes, false).label : undefined;
          return [
            { key: 'name', label: 'Name', type: 'text', required: true, hint: 'Shown under in-feed ads, and used as the image description.' },
            { key: 'slot', label: 'Ad space', type: 'select', half: true, options: AD_SLOTS.map((s) => ({ value: s.id, label: `${s.label} — ${adSlotSize(s.id, settings.adSizes, false).label}` })) },
            {
              key: 'type', label: 'Ad type', type: 'select', half: true,
              options: [{ value: 'html', label: 'Paste ad code (script / HTML)' }, { value: 'image', label: 'Image banner' }, { value: 'feed', label: 'From my other sites (API feed)' }, { value: 'network', label: 'Ad network banner (Format ID)' }, { value: 'adsense', label: 'Google AdSense' }],
            },
            ...(draft.type === 'feed'
              ? [
                  { key: 'feedUrl', label: 'Feed address', type: 'url', placeholder: 'https://myothersite.com/api/ads', hint: 'A JSON address on your other site that lists ads (picture + link). Test it with “Test a partner feed” on this page.' },
                  { key: 'feedPath', label: 'Where the list is (optional)', type: 'text', half: true, placeholder: 'data.ads', hint: 'Only if the list is nested somewhere unusual.' },
                  { key: 'feedKeyHeader', label: 'API key header (optional)', type: 'text', half: true, placeholder: 'Authorization', hint: 'e.g. Authorization or X-API-Key.' },
                  { key: 'feedKey', label: 'API key (optional)', type: 'text', hint: 'Kept on the server; visitors never see it.' },
                  { key: 'targetUrl', label: 'Fallback link (optional)', type: 'url', placeholder: 'https://…', hint: 'Used when a feed item has no link.' },
                ]
              : draft.type === 'network'
              ? [{ key: 'bannerId', label: 'Banner Format ID', type: 'text', placeholder: '2033006', hint: 'The number from your ad network (e.g. 2033006 for the 300×250 banner, 2033007 for 300×100). Needs the AD Code saved above. Pick an ad space close to that banner’s size.' }]
              : draft.type === 'html'
              ? [{ key: 'htmlSnippet', label: 'Ad code', type: 'textarea', rows: 8, hint: 'Paste exactly what the ad network gave you (script tags, <ins>, iframe, HTML…). It runs inside this ad space.' }]
              : draft.type === 'adsense'
                ? [{ key: 'adsenseSlotId', label: 'AdSense slot ID', type: 'text', hint: 'Set the client ID under Site settings → Ads.' }]
                : [
                    { key: 'imageUrl', label: 'Banner image', type: 'image', hint: size ? `Best size: ${size} pixels. Other sizes are cropped to fit.` : undefined },
                    { key: 'imageFocus', label: 'Which part of the banner shows', type: 'focus', source: 'imageUrl', ratio: slotOk ? adSlotSize(draft.slot, settings.adSizes, false).ratio : 16 / 9, hint: 'Drag to choose the part that matters, then zoom if you want it closer.' },
                    { key: 'targetUrl', label: 'Click-through link', type: 'url', placeholder: 'https://…' },
                  ]),
            { key: 'startsAt', label: 'Start date (optional)', type: 'date', half: true },
            { key: 'endsAt', label: 'End date (optional)', type: 'date', half: true },
            { key: 'weight', label: 'Weight', type: 'number', half: true, hint: 'Higher = shown more often when ads share a space.' },
            { key: 'enabled', label: 'Enabled', type: 'toggle', defaultOn: true },
          ] as any;
        }}
        columns={[
          { label: 'Ad', render: (a) => <span className="font-medium">{a.name}</span> },
          { label: 'Space', render: (a) => <span className="text-zinc-400">{slotLabel(a.slot)}</span> },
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
      <AdHeadCodePanel />
      <AdNetworkPanel />
      <h2 className="mb-3 mt-10 text-lg font-semibold">Ad spaces</h2>
      <FeedTester />
      <SpaceMap ads={ads} />
    </>
  );
}
