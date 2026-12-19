import { useEffect, useRef, useState, type FormEvent } from 'react';
import { Check, ExternalLink, ImageUp, Loader2, RotateCcw, Search, Sparkles, Upload, Wand2 } from 'lucide-react';
import { api } from '../lib/api';
import { Alert, Button, Input, Modal, cx, useToast } from '../components/ui';

export type ThumbInfo = { id: string; title: string; thumbnailUrl: string; thumbW?: number; thumbH?: number; thumbHd?: boolean | null; thumbSource?: string; thumbOriginal?: string; thumbMatch?: string; thumbFrom?: string; thumbPicked?: boolean };
const IMAGE_SITES_KEY = 'elysian_admin_image_search_sites';

function savedImageSites(): string[] {
  try {
    const saved = JSON.parse(localStorage.getItem(IMAGE_SITES_KEY) || '[]');
    return Array.isArray(saved) ? saved.filter((site): site is string => typeof site === 'string') : [];
  } catch {
    return [];
  }
}

/** "HD" / "SD" label for a thumbnail. Nothing while it hasn't been checked yet. */
export function HdBadge({ v, onClick }: { v: ThumbInfo; onClick?: () => void }) {
  if (v.thumbHd == null) return null;
  const label = v.thumbHd ? 'HD' : 'SD';
  const cls = cx('absolute left-1 top-1 flex h-6 items-center rounded px-1.5 text-[10px] font-bold leading-4', v.thumbHd ? 'bg-emerald-500/90 text-black' : 'bg-amber-400/95 text-black');
  const title = `${v.thumbW || '?'} × ${v.thumbH || '?'}${v.thumbHd ? '' : ' (not HD: click to find a better picture)'}`;
  return onClick && !v.thumbHd
    ? <span role="button" tabIndex={0} onClick={(e) => { e.stopPropagation(); e.preventDefault(); onClick(); }} onKeyDown={(e) => e.key === 'Enter' && (e.stopPropagation(), onClick())} className={cls + ' cursor-pointer ring-1 ring-black/20'} title={title} data-testid="hd-badge">{label}</span>
    : <span className={cls} title={title} data-testid="hd-badge">{label}</span>;
}

type Source = 'current' | 'original' | 'page' | 'saved' | 'pornpics';
type Candidate = { url: string; preview?: string; source: Source; title?: string; w?: number; h?: number; score: number; reasons: string[] };
type Pick = { best: string; ranking: string[]; why: string; model: string };
const SOURCE: Record<Source, string> = { current: 'Now', original: 'Original', page: 'Video page', saved: 'Found on add', pornpics: 'pornpics.com' };
const isHd = (c: { w?: number; h?: number }) => (c.w || 0) >= 1280 || (c.h || 0) >= 700;

/**
 * Window to choose a video's thumbnail. It gathers every picture it can find (the video's own page,
 * pictures saved when it was added, its original, pornpics.com matches), ranks them, and can ask AI
 * to pick the best. You can also search with other words, upload a picture or paste a picture link.
 */
export function ThumbFinder({ video, onClose, onSaved }: { video: ThumbInfo | null; onClose: () => void; onSaved: (v: any) => void }) {
  const { toast } = useToast();
  const [q, setQ] = useState('');
  const [list, setList] = useState<Candidate[] | null>(null);
  const [aiReady, setAiReady] = useState(false);
  const [pick, setPick] = useState<Pick | null>(null);
  const [aiNote, setAiNote] = useState('');
  const [busy, setBusy] = useState<'' | 'search' | 'hd' | 'ai' | 'upload' | string>('');
  const [error, setError] = useState('');
  const [sites, setSites] = useState<string[]>(savedImageSites);
  const [siteInput, setSiteInput] = useState('');
  const [imageUrl, setImageUrl] = useState('');
  const [onlyHd, setOnlyHd] = useState(false);
  const fileRef = useRef<HTMLInputElement>(null);

  const search = async (words?: string) => {
    if (!video) return;
    setBusy('search'); setError(''); setPick(null); setAiNote('');
    try {
      const r = await api.get<{ q: string; candidates: Candidate[]; ai: boolean }>(`/admin/videos/${video.id}/thumb/candidates${words ? `?q=${encodeURIComponent(words)}` : ''}`);
      setQ(r.q); setList(r.candidates); setAiReady(r.ai);
    } catch (e: any) { setError(e.message); setList([]); }
    finally { setBusy(''); }
  };
  useEffect(() => { setList(null); setQ(''); setError(''); setPick(null); setAiNote(''); if (video) search(); }, [video?.id]); // eslint-disable-line react-hooks/exhaustive-deps

  const askAi = async () => {
    if (!video || !list) return;
    setBusy('ai'); setError(''); setAiNote('');
    try {
      // The best-ranked pictures that aren't the current one, plus the current one to compare against.
      const top = list.filter((c) => /^https?:/.test(c.url)).slice(0, 8).map((c) => ({ url: c.url, preview: c.preview }));
      const r = await api.post<Pick>(`/admin/videos/${video.id}/thumb/ai-pick`, { candidates: top });
      setPick(r);
      // Show the AI's order first.
      const rank = new Map(r.ranking.map((u, i) => [u, i]));
      setList((l) => l && [...l].sort((a, b) => (rank.get(a.url) ?? 99) - (rank.get(b.url) ?? 99) || b.score - a.score));
    } catch (e: any) { setAiNote(e.message); }
    finally { setBusy(''); }
  };

  const autoHd = async () => {
    if (!video) return;
    setBusy('hd'); setError('');
    try {
      const r = await api.post<{ result: any; video: any }>(`/admin/videos/${video.id}/thumb/hd`, {});
      onSaved(r.video);
      if (r.result?.hd) {
        toast(r.result.source === 'pornpics' ? (r.result.changed ? `Replaced with the best match from pornpics.com (${r.result.w} × ${r.result.h})` : 'This is already the best match') : `No match on pornpics.com; ${r.result.changed ? `enlarged to ${r.result.w} × ${r.result.h}` : 'kept the HD picture'}`);
        onClose();
      } else setError(`No good match on pornpics.com and no HD version${r.result ? ` (the biggest version is ${r.result.w} × ${r.result.h})` : ''}. Choose one below or try other words.`);
    } catch (e: any) { setError(e.message); }
    finally { setBusy(''); }
  };
  const use = async (img: { url: string; preview?: string; title?: string; source?: string }) => {
    if (!video) return;
    setBusy(img.url); setError('');
    try {
      // Try the full-size picture first, then the preview size.
      let saved: any;
      try { saved = await api.put(`/admin/videos/${video.id}/thumb`, { url: img.url, from: img.source, title: img.title }); }
      catch (e) { if (!img.preview || img.preview === img.url) throw e; saved = await api.put(`/admin/videos/${video.id}/thumb`, { url: img.preview, from: img.source, title: img.title }); }
      onSaved(saved);
      toast(`Thumbnail changed (${saved.thumbW} × ${saved.thumbH}${saved.thumbHd ? ', HD' : ''})`);
      onClose();
    } catch (e: any) { setError(e.message); }
    finally { setBusy(''); }
  };
  const upload = async (file: File | undefined) => {
    if (!file || !video) return;
    setBusy('upload'); setError('');
    try {
      const url = await api.upload(file);
      const saved: any = await api.put(`/admin/videos/${video.id}/thumb`, { url, from: 'upload' });
      onSaved(saved);
      toast(`Picture uploaded (${saved.thumbW} × ${saved.thumbH}${saved.thumbHd ? ', HD' : ''})`);
      onClose();
    } catch (e: any) { setError(e.message); }
    finally { setBusy(''); if (fileRef.current) fileRef.current.value = ''; }
  };

  const restore = async () => {
    if (!video) return;
    setBusy('restore'); setError('');
    try { onSaved(await api.post(`/admin/videos/${video.id}/thumb/restore`, {})); toast('Original picture put back'); onClose(); }
    catch (e: any) { setError(e.message); }
    finally { setBusy(''); }
  };

  const addSite = (e: FormEvent) => {
    e.preventDefault();
    let hostname: string;
    try {
      hostname = new URL(siteInput.includes('://') ? siteInput : `https://${siteInput}`).hostname.toLowerCase().replace(/^www\./, '');
    } catch {
      setError('Enter a valid website address, such as example.com.');
      return;
    }
    if (!hostname || !/^[a-z0-9.-]+$/.test(hostname)) {
      setError('Enter a valid website address, such as example.com.');
      return;
    }
    const next = [...new Set([...sites, hostname])];
    setSites(next);
    let saveError = '';
    try { localStorage.setItem(IMAGE_SITES_KEY, JSON.stringify(next)); } catch { saveError = 'Could not save your image-search sites in this browser.'; }
    setSiteInput('');
    setError(saveError);
  };

  const removeSite = (site: string) => {
    const next = sites.filter((item) => item !== site);
    setSites(next);
    try { localStorage.setItem(IMAGE_SITES_KEY, JSON.stringify(next)); setError(''); } catch { setError('Could not update your saved image-search sites.'); }
  };

  const openSiteSearch = (site: string) => {
    const words = q || video?.title || '';
    const url = `https://www.google.com/search?tbm=isch&q=${encodeURIComponent(`${words} site:${site}`)}`;
    window.open(url, '_blank', 'noopener,noreferrer');
  };

  const shown = (list || []).filter((c) => !onlyHd || isHd(c));
  const best = pick ? list?.find((c) => c.url === pick.best) : undefined;

  return (
    <Modal open={!!video} onClose={onClose} title="Choose the thumbnail" wide sheet>
      {video && (
        <div className="space-y-4" data-testid="thumb-finder">
          <div className="flex flex-wrap items-center gap-3 text-sm">
            {video.thumbnailUrl && <img src={video.thumbnailUrl} alt="" className="h-16 w-28 rounded-lg object-cover" />}
            <div className="min-w-0 flex-1">
              <p className="line-clamp-1 font-medium">{video.title}</p>
              <p className="text-xs text-zinc-500">{video.thumbHd == null ? 'Not checked yet' : `Now ${video.thumbW} × ${video.thumbH}${video.thumbHd ? ' (HD)' : ' (not HD)'}`}</p>
              {video.thumbSource === 'pornpics' && <p className="line-clamp-1 text-xs text-zinc-500" data-testid="thumb-match">From pornpics.com{video.thumbMatch ? `: “${video.thumbMatch}”` : ''}</p>}
            </div>
            {video.thumbOriginal && <Button variant="ghost" onClick={restore} loading={busy === 'restore'} data-testid="restore-thumb"><RotateCcw className="h-4 w-4" /> Put back original</Button>}
            <Button variant="secondary" onClick={autoHd} loading={busy === 'hd'} data-testid="auto-hd" title="Finds this video's best match on pornpics.com (from its title, names, tags and category) and uses its best HD photo"><Wand2 className="h-4 w-4" /> Best match automatically</Button>
          </div>
          {error && <Alert>{error}</Alert>}

          <div className="flex flex-wrap gap-2">
            <form onSubmit={(e) => { e.preventDefault(); search(q); }} className="flex min-w-0 flex-1 basis-64 gap-2">
              <Input value={q} onChange={(e) => setQ(e.target.value)} placeholder="Search words (names, title…)" aria-label="Search words" className="min-w-0 flex-1" data-testid="thumb-q" />
              <Button type="submit" loading={busy === 'search'}><Search className="h-4 w-4" /> Search</Button>
            </form>
            <Button variant="secondary" onClick={askAi} loading={busy === 'ai'} disabled={!list || list.length < 2 || (!!busy && busy !== 'ai')} data-testid="ai-pick"
              title={aiReady ? 'Shows the best pictures to an AI model and asks which makes the best thumbnail' : 'Add OPENROUTER_API_KEY on the server to use AI'}>
              <Sparkles className="h-4 w-4" /> Ask AI to pick
            </Button>
            <Button variant="secondary" onClick={() => fileRef.current?.click()} loading={busy === 'upload'} disabled={!!busy && busy !== 'upload'} data-testid="thumb-upload"><Upload className="h-4 w-4" /> Upload</Button>
            <input ref={fileRef} type="file" accept="image/*" className="hidden" onChange={(e) => upload(e.target.files?.[0])} data-testid="thumb-file" />
          </div>

          {aiNote && <Alert kind="info">{aiNote}</Alert>}
          {pick && best && (
            <div className="flex flex-wrap items-center gap-3 rounded-xl border border-brand-500/50 bg-brand-500/10 p-3 text-sm" data-testid="ai-result">
              <img src={best.preview || best.url} alt="" referrerPolicy="no-referrer" className="h-14 w-24 rounded-lg object-cover" />
              <p className="min-w-0 flex-1"><b>AI pick.</b> {pick.why || 'This picture makes the best thumbnail.'} <span className="text-xs text-zinc-500">({SOURCE[best.source]}{best.w ? `, ${best.w} × ${best.h}` : ''})</span></p>
              <Button onClick={() => use(best)} loading={busy === best.url} data-testid="use-ai-pick"><Check className="h-4 w-4" /> Use AI pick</Button>
            </div>
          )}

          <div className="flex flex-wrap items-center justify-between gap-2 text-xs text-zinc-500">
            <span>{list ? `${shown.length} pictures, best first. The cards show them as the site shows them. Tap one to use it.` : 'Looking for pictures on the video page and pornpics.com…'}</span>
            <label className="flex items-center gap-1.5"><input type="checkbox" className="accent-brand-500" checked={onlyHd} onChange={(e) => setOnlyHd(e.target.checked)} data-testid="only-hd" /> Only HD</label>
          </div>
          {busy === 'search' && !list?.length && <div className="grid grid-cols-2 gap-2 sm:grid-cols-3 lg:grid-cols-4">{Array.from({ length: 8 }, (_, i) => <div key={i} className="skeleton aspect-video rounded-xl" />)}</div>}
          {list && !shown.length && busy !== 'search' && <p className="py-6 text-center text-sm text-zinc-500">No pictures found. Try other words, upload one or paste a link below.</p>}
          <div className="grid grid-cols-2 gap-2 sm:grid-cols-3 lg:grid-cols-4" data-testid="thumb-results">
            {shown.map((c, i) => {
              const isPick = pick?.best === c.url;
              const isNow = c.url === video.thumbnailUrl;
              return (
                <button key={c.url} type="button" onClick={() => !isNow && use(c)} disabled={!!busy && busy !== 'ai'} data-testid="thumb-option" data-source={c.source}
                  className={cx('group relative overflow-hidden rounded-xl bg-zinc-900 text-left ring-1 hover:ring-brand-500 disabled:opacity-60', isPick ? 'ring-2 ring-brand-400' : 'ring-white/5', isNow && 'cursor-default')}
                  title={[c.title, ...c.reasons].filter(Boolean).join(' · ')}>
                  <img src={c.preview || c.url} alt={c.title || ''} loading="lazy" referrerPolicy="no-referrer" className="aspect-video w-full object-cover" />
                  <span className="absolute left-1 top-1 flex gap-1">
                    {!!c.w && <span className={cx('rounded px-1 text-[10px] font-bold leading-4 text-black', isHd(c) ? 'bg-emerald-500/90' : 'bg-amber-400/95')}>{isHd(c) ? 'HD' : 'SD'}</span>}
                    {isPick && <span className="rounded bg-brand-500 px-1 text-[10px] font-bold leading-4 text-white">AI pick</span>}
                    {!pick && i === 0 && !onlyHd && <span className="rounded bg-white/90 px-1 text-[10px] font-bold leading-4 text-black">Best</span>}
                  </span>
                  <span className="absolute right-1 top-1 rounded bg-black/70 px-1 text-[10px] leading-4">{isNow ? 'Now' : SOURCE[c.source]}</span>
                  <span className="absolute inset-x-0 bottom-0 bg-black/75 px-2 py-1 text-[11px] leading-tight">
                    <span className="line-clamp-1">{c.w ? `${c.w} × ${c.h}` : 'size unknown'}{c.title ? ` · ${c.title}` : ''}</span>
                    <span className="line-clamp-1 text-zinc-400">{c.reasons.filter((r) => !/^HD \(|^medium size|^small \(/.test(r)).join(' · ')}</span>
                  </span>
                  {busy === c.url && <span className="absolute inset-0 grid place-items-center bg-black/60"><Loader2 className="h-6 w-6 animate-spin" /></span>}
                </button>
              );
            })}
          </div>

          <form onSubmit={(e) => { e.preventDefault(); if (imageUrl.trim()) use({ url: imageUrl.trim(), title: video.title, source: 'manual' }); }} className="flex gap-2">
            <Input value={imageUrl} onChange={(e) => setImageUrl(e.target.value)} placeholder="Or paste a picture link" aria-label="Picture link" inputMode="url" data-testid="thumb-url" />
            <Button type="submit" variant="secondary" className="shrink-0" disabled={!imageUrl.trim()} loading={!!imageUrl.trim() && busy === imageUrl.trim()}><ImageUp className="h-4 w-4" /> Use link</Button>
          </form>

          <details className="rounded-xl bg-zinc-900/50 p-3" open={sites.length > 0}>
            <summary className="cursor-pointer text-sm font-medium">Search other image websites</summary>
            <div className="mt-2 space-y-2">
              <form onSubmit={addSite} className="flex gap-2">
                <Input value={siteInput} onChange={(e) => setSiteInput(e.target.value)} placeholder="Add a website, e.g. example.com" aria-label="Website to search" />
                <Button type="submit" variant="secondary" disabled={!siteInput.trim()}>Add site</Button>
              </form>
              {!!sites.length && <div className="flex flex-wrap gap-2">
                {sites.map((site) => (
                  <span key={site} className="inline-flex items-center gap-1 rounded-full bg-zinc-900/50 px-2.5 py-1 text-xs">
                    <button type="button" onClick={() => openSiteSearch(site)} className="inline-flex items-center gap-1 hover:text-brand-300">{site}<ExternalLink className="h-3 w-3" /></button>
                    <button type="button" onClick={() => removeSite(site)} className="ml-1 text-zinc-500 hover:text-white" aria-label={`Remove ${site}`}>×</button>
                  </span>
                ))}
              </div>}
              <p className="text-xs text-zinc-500">Opens Google Images for these search words on each site. Copy a picture's address and paste it above.</p>
            </div>
          </details>
        </div>
      )}
    </Modal>
  );
}

/** Banner + button to make every thumbnail HD, with live progress. */
export function HdAllBar({ onDone, reloadKey }: { onDone: () => void; reloadKey?: number }) {
  const [s, setS] = useState<any>(null);
  const [redo, setRedo] = useState(false);
  const [replaceAll, setReplaceAll] = useState(false);
  const load = () => api.get<any>('/admin/videos/thumbs/hd').then(setS).catch(() => {});
  useEffect(() => { load(); }, [reloadKey]);
  useEffect(() => {
    if (!s?.running) return;
    const t = setTimeout(async () => { const was = s.running; await load(); if (was) onDone(); }, 2000);
    return () => clearTimeout(t);
  }, [s]); // eslint-disable-line react-hooks/exhaustive-deps
  if (!s) return null;
  const start = async (onlyUnchecked: boolean) => { setS({ ...(await api.post<any>('/admin/videos/thumbs/hd', { onlyUnchecked, pornpics: true, replaceAll, redo })), counts: s.counts }); };
  const { hd, low, unchecked, pornpics, total } = s.counts || {};
  if (!s.running && !(hd || low || unchecked)) return null; // no videos yet
  return (
    <div className="mb-4 flex flex-wrap items-center gap-3 rounded-2xl bg-zinc-900/50 px-4 py-3 text-sm" data-testid="hd-bar">
      <ImageUp className="h-5 w-5 text-brand-400" />
      {s.running ? (
        <>
          <span className="flex-1">{s.replaceAll ? 'Replacing pictures from pornpics.com' : 'Making thumbnails HD'}… {s.done} of {s.total} · {s.replaced} replaced{s.kept ? ` · ${s.kept} already done` : ''}{s.noMatch ? ` · ${s.noMatch} no match` : ''}{s.upgraded ? ` · ${s.upgraded} enlarged` : ''}{s.queued ? ' · another run is queued' : ''}</span>
          <span className="h-1.5 w-full overflow-hidden rounded-full bg-zinc-800 sm:w-48"><span className="block h-full bg-brand-500" style={{ width: `${s.total ? (s.done / s.total) * 100 : 0}%` }} /></span>
        </>
      ) : (
        <>
          <span className="min-w-0 flex-1 basis-56">
            <b>{pornpics || 0}</b> of {total || 0} pictures from pornpics.com · {hd || 0} HD · <b className="text-amber-300">{low || 0} not HD</b>{unchecked ? ` · ${unchecked} not checked yet` : ''}
            {s.finishedAt && <span className="text-zinc-500"> · last run: {s.replaced} replaced{s.noMatch ? `, ${s.noMatch} with no match` : ''}{s.upgraded ? `, ${s.upgraded} enlarged` : ''}</span>}
            <details className="mt-1 text-xs text-zinc-400">
              <summary className="inline-flex min-h-9 cursor-pointer list-none items-center text-brand-300 underline [&::-webkit-details-marker]:hidden">How it works and options</summary>
              <span className="block text-zinc-500">Make all HD enlarges every picture. Only pictures that can't be made HD are replaced with the best match on pornpics.com, found from each video's title, names, tags and category. The old picture is kept: open a video's picture button to put it back.</span>
              <label className="mt-1 flex items-start gap-2"><input type="checkbox" className="mt-0.5 h-5 w-5 shrink-0 accent-brand-500 sm:h-4 sm:w-4" checked={replaceAll} onChange={(e) => setReplaceAll(e.target.checked)} data-testid="hd-replace-all" /> Replace every picture with its pornpics.com match, even HD ones (loose matches: check the results)</label>
              <label className="mt-1 flex items-start gap-2"><input type="checkbox" className="mt-0.5 h-5 w-5 shrink-0 accent-brand-500 sm:h-4 sm:w-4" checked={redo} onChange={(e) => setRedo(e.target.checked)} data-testid="hd-redo" /> Also redo videos that already have a pornpics.com picture</label>
            </details>
          </span>
          <span className="flex w-full gap-2 sm:w-auto">
          {!!unchecked && <Button variant="secondary" onClick={() => start(true)} data-testid="hd-unchecked" className="flex-1 sm:flex-none">Check new ones</Button>}
          <Button onClick={() => start(false)} data-testid="hd-all" className="flex-1 sm:flex-none">Make all HD</Button>
          </span>
        </>
      )}
    </div>
  );
}
