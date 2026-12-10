import { useEffect, useState } from 'react';
import { ImageUp, Loader2, RotateCcw, Search, Sparkles, Wand2 } from 'lucide-react';
import { api } from '../lib/api';
import { Alert, Button, Input, Modal, cx, useToast } from '../components/ui';

export type ThumbInfo = { id: string; title: string; thumbnailUrl: string; thumbW?: number; thumbH?: number; thumbHd?: boolean | null; thumbSource?: string; thumbOriginal?: string; thumbMatch?: string; thumbFrom?: string; thumbAi?: string };
type Found = { url: string; preview: string; title: string; source: string };

/** "HD" / "SD" label for a thumbnail. Nothing while it hasn't been checked yet. */
export function HdBadge({ v, onClick }: { v: ThumbInfo; onClick?: () => void }) {
  if (v.thumbHd == null) return null;
  const label = v.thumbHd ? 'HD' : 'SD';
  const cls = cx('absolute left-1 top-1 rounded px-1 text-[10px] font-bold leading-4', v.thumbHd ? 'bg-emerald-500/90 text-black' : 'bg-amber-400/95 text-black');
  const title = `${v.thumbW || '?'} × ${v.thumbH || '?'}${v.thumbHd ? '' : ' (not HD: click to find a better picture)'}`;
  return onClick && !v.thumbHd
    ? <span role="button" tabIndex={0} onClick={(e) => { e.stopPropagation(); e.preventDefault(); onClick(); }} onKeyDown={(e) => e.key === 'Enter' && (e.stopPropagation(), onClick())} className={cls + ' cursor-pointer ring-1 ring-black/20'} title={title} data-testid="hd-badge">{label}</span>
    : <span className={cls} title={title} data-testid="hd-badge">{label}</span>;
}

/** Window to replace a video's thumbnail: make it HD automatically, or pick a picture from pornpics.com. */
export function ThumbFinder({ video, onClose, onSaved }: { video: ThumbInfo | null; onClose: () => void; onSaved: (v: any) => void }) {
  const { toast } = useToast();
  const [q, setQ] = useState('');
  const [images, setImages] = useState<Found[] | null>(null);
  const [busy, setBusy] = useState<'' | 'search' | 'hd' | 'ai' | string>('');
  const [error, setError] = useState('');

  const search = async (words?: string) => {
    if (!video) return;
    setBusy('search'); setError('');
    try {
      const r = await api.get<{ q: string; images: Found[] }>(`/admin/videos/${video.id}/thumb/search${words ? `?q=${encodeURIComponent(words)}` : ''}`);
      setQ(r.q); setImages(r.images);
    } catch (e: any) { setError(e.message); setImages([]); }
    finally { setBusy(''); }
  };
  useEffect(() => { setImages(null); setQ(''); setError(''); if (video) search(); }, [video?.id]); // eslint-disable-line react-hooks/exhaustive-deps

  const autoHd = async (ai = false) => {
    if (!video) return;
    setBusy(ai ? 'ai' : 'hd'); setError('');
    try {
      const r = await api.post<{ result: any; video: any }>(`/admin/videos/${video.id}/thumb/hd`, ai ? { ai: true } : {});
      onSaved(r.video);
      if (ai && r.result?.ai) {
        const res = r.result;
        if (res.ai === 'picked' && res.source === 'pornpics') { toast(`AI picked a new picture (${res.w} × ${res.h})${res.aiReason ? `: ${res.aiReason}` : ''}`); onClose(); }
        else if (res.ai === 'none') setError(`The AI kept the current picture: ${res.aiReason || 'none of the matches fit this video'}. Try other words below.`);
        else if (res.ai === 'failed' && res.source === 'pornpics') { toast(`The AI couldn't decide (${res.aiReason || 'no answer'}), so the best word match was used (${res.w} × ${res.h})`); onClose(); }
        else setError(`The AI couldn't decide (${res.aiReason || 'no answer'}) and there was no match to fall back on. Try other words below.`);
        return;
      }
      if (r.result?.hd) {
        toast(r.result.source === 'pornpics' ? (r.result.changed ? `Replaced with the best match from pornpics.com (${r.result.w} × ${r.result.h})` : 'This is already the best match') : `No match on pornpics.com; ${r.result.changed ? `enlarged to ${r.result.w} × ${r.result.h}` : 'kept the HD picture'}`);
        onClose();
      } else setError(`No good match on pornpics.com and no HD version${r.result ? ` (the biggest version is ${r.result.w} × ${r.result.h})` : ''}. Try other words below.`);
    } catch (e: any) { setError(e.message); }
    finally { setBusy(''); }
  };
  const use = async (img: Found) => {
    if (!video) return;
    setBusy(img.url); setError('');
    try {
      // Try the full-size picture first, then the preview size.
      let saved: any;
      try { saved = await api.put(`/admin/videos/${video.id}/thumb`, { url: img.url, from: img.source, title: img.title }); }
      catch { saved = await api.put(`/admin/videos/${video.id}/thumb`, { url: img.preview, from: img.source, title: img.title }); }
      onSaved(saved);
      toast(`Thumbnail changed (${saved.thumbW} × ${saved.thumbH}${saved.thumbHd ? ', HD' : ''})`);
      onClose();
    } catch (e: any) { setError(e.message); }
    finally { setBusy(''); }
  };

  const restore = async () => {
    if (!video) return;
    setBusy('restore'); setError('');
    try { onSaved(await api.post(`/admin/videos/${video.id}/thumb/restore`, {})); toast('Original picture put back'); onClose(); }
    catch (e: any) { setError(e.message); }
    finally { setBusy(''); }
  };

  return (
    <Modal open={!!video} onClose={onClose} title="Find a better picture" wide sheet>
      {video && (
        <div className="space-y-4" data-testid="thumb-finder">
          <div className="flex flex-wrap items-center gap-3 text-sm">
            {video.thumbnailUrl && <img src={video.thumbnailUrl} alt="" className="h-16 w-28 rounded-lg object-cover" />}
            <div className="min-w-0 flex-1">
              <p className="line-clamp-1 font-medium">{video.title}</p>
              <p className="text-xs text-zinc-500">{video.thumbHd == null ? 'Not checked yet' : `Now ${video.thumbW} × ${video.thumbH}${video.thumbHd ? ' (HD)' : ' (not HD)'}`}</p>
              {video.thumbSource === 'pornpics' && <p className="line-clamp-1 text-xs text-zinc-500" data-testid="thumb-match">From pornpics.com{video.thumbMatch ? `: “${video.thumbMatch}”` : ''}</p>}
              {video.thumbAi && <p className="line-clamp-2 text-xs text-zinc-500" data-testid="thumb-ai"><Sparkles className="mr-1 inline h-3 w-3" />Picked by AI{video.thumbAi !== 'Picked by AI' ? `: ${video.thumbAi}` : ''}</p>}
            </div>
            {video.thumbOriginal && <Button variant="ghost" onClick={restore} loading={busy === 'restore'} data-testid="restore-thumb"><RotateCcw className="h-4 w-4" /> Put back original</Button>}
            <Button variant="secondary" onClick={() => autoHd(true)} loading={busy === 'ai'} disabled={!!busy && busy !== 'ai'} data-testid="auto-hd-ai" title="An AI looks at the best few HD matches next to this video's details and current picture, and picks the one that fits best (or keeps the current picture when none does)"><Sparkles className="h-4 w-4" /> Let AI pick</Button>
            <Button variant="secondary" onClick={() => autoHd()} loading={busy === 'hd'} data-testid="auto-hd" title="Finds this video's best match on pornpics.com (from its title, names, tags and category) and uses its best HD photo"><Wand2 className="h-4 w-4" /> Best match automatically</Button>
          </div>
          {error && <Alert>{error}</Alert>}
          <form onSubmit={(e) => { e.preventDefault(); search(q); }} className="flex gap-2">
            <Input value={q} onChange={(e) => setQ(e.target.value)} placeholder="Words to search pornpics.com" aria-label="Search words" className="flex-1" data-testid="thumb-q" />
            <Button type="submit" loading={busy === 'search'}><Search className="h-4 w-4" /> Search</Button>
          </form>
          <p className="text-xs text-zinc-500">Pictures from pornpics.com, used at their full size. Tap one to make it this video's thumbnail.</p>
          {busy === 'search' && !images?.length && <div className="grid grid-cols-2 gap-2 sm:grid-cols-4">{Array.from({ length: 8 }, (_, i) => <div key={i} className="skeleton aspect-[3/4] rounded-xl" />)}</div>}
          {images && !images.length && busy !== 'search' && <p className="py-6 text-center text-sm text-zinc-500">No pictures found. Try other words.</p>}
          <div className="grid grid-cols-2 gap-2 sm:grid-cols-4" data-testid="thumb-results">
            {(images || []).map((img) => (
              <button key={img.url} type="button" onClick={() => use(img)} disabled={!!busy} className="group relative overflow-hidden rounded-xl bg-zinc-900 text-left ring-1 ring-white/5 hover:ring-brand-500 disabled:opacity-60" title={img.title}>
                <img src={img.preview} alt={img.title} loading="lazy" referrerPolicy="no-referrer" className="aspect-[3/4] w-full object-cover transition-transform group-hover:scale-105" />
                <span className="absolute inset-x-0 bottom-0 line-clamp-1 bg-black/70 px-2 py-1 text-[11px]">{img.title}</span>
                {busy === img.url && <span className="absolute inset-0 grid place-items-center bg-black/60"><Loader2 className="h-6 w-6 animate-spin" /></span>}
              </button>
            ))}
          </div>
        </div>
      )}
    </Modal>
  );
}

/** Banner + button to make every thumbnail HD, with live progress. */
export function HdAllBar({ onDone }: { onDone: () => void }) {
  const [s, setS] = useState<any>(null);
  const [redo, setRedo] = useState(false);
  const [replaceAll, setReplaceAll] = useState(false);
  const [ai, setAi] = useState(false);
  const [error, setError] = useState('');
  const load = () => api.get<any>('/admin/videos/thumbs/hd').then(setS).catch(() => {});
  useEffect(() => { load(); }, []);
  useEffect(() => {
    if (!s?.running) return;
    const t = setTimeout(async () => { const was = s.running; await load(); if (was) onDone(); }, 2000);
    return () => clearTimeout(t);
  }, [s]); // eslint-disable-line react-hooks/exhaustive-deps
  if (!s) return null;
  const start = async (onlyUnchecked: boolean) => {
    setError('');
    try { setS({ ...(await api.post<any>('/admin/videos/thumbs/hd', { onlyUnchecked, pornpics: true, replaceAll, redo, ai: ai && !!s.aiReady })), counts: s.counts, aiReady: s.aiReady }); }
    catch (e: any) { setError(e.message); }
  };
  const aiLine = s.ai && (s.aiPicked || s.aiNone || s.aiFailed) ? ` · AI: ${s.aiPicked} picked${s.aiNone ? `, ${s.aiNone} kept (no fit)` : ''}${s.aiFailed ? `, ${s.aiFailed} couldn't decide` : ''}` : '';
  const { hd, low, unchecked, pornpics, total } = s.counts || {};
  if (!s.running && !(hd || low || unchecked)) return null; // no videos yet
  return (
    <div className="mb-4 flex flex-wrap items-center gap-3 rounded-2xl border border-zinc-800 bg-zinc-950 px-4 py-3 text-sm" data-testid="hd-bar">
      <ImageUp className="h-5 w-5 text-brand-400" />
      {s.running ? (
        <>
          <span className="flex-1">{s.replaceAll ? 'Replacing pictures from pornpics.com' : 'Making thumbnails HD'}… {s.done} of {s.total} · {s.replaced} replaced{s.kept ? ` · ${s.kept} already done` : ''}{s.noMatch ? ` · ${s.noMatch} no match` : ''}{s.upgraded ? ` · ${s.upgraded} enlarged` : ''}{aiLine}{s.queued ? ' · another run is queued' : ''}</span>
          <span className="h-1.5 w-full overflow-hidden rounded-full bg-zinc-800 sm:w-48"><span className="block h-full bg-brand-500 transition-all" style={{ width: `${s.total ? (s.done / s.total) * 100 : 0}%` }} /></span>
        </>
      ) : (
        <>
          <span className="flex-1">
            <b>{pornpics || 0}</b> of {total || 0} pictures from pornpics.com · {hd || 0} HD · <b className="text-amber-300">{low || 0} not HD</b>{unchecked ? ` · ${unchecked} not checked yet` : ''}
            {s.finishedAt && <span className="text-zinc-500"> · last run: {s.replaced} replaced{s.noMatch ? `, ${s.noMatch} with no match` : ''}{s.upgraded ? `, ${s.upgraded} enlarged` : ''}{aiLine}</span>}
            {s.finishedAt && s.ai && s.aiFailed > 0 && s.aiError && <span className="block text-xs text-amber-300" data-testid="hd-ai-error">The AI couldn't decide for {s.aiFailed} video{s.aiFailed === 1 ? '' : 's'} ({s.aiError}); those got the best word match instead.</span>}
            <span className="block text-xs text-zinc-500">Make all HD enlarges every picture. Only pictures that can't be made HD are replaced with the best match on pornpics.com, found from each video's title, names, tags and category. The old picture is kept: open a video's picture button to put it back.</span>
            <label className="mt-1 flex items-center gap-1.5 text-xs text-zinc-400"><input type="checkbox" className="accent-brand-500" checked={replaceAll} onChange={(e) => setReplaceAll(e.target.checked)} data-testid="hd-replace-all" /> Replace every picture with its pornpics.com match, even HD ones (loose matches: check the results)</label>
            <label className="mt-1 flex items-center gap-1.5 text-xs text-zinc-400"><input type="checkbox" className="accent-brand-500" checked={redo} onChange={(e) => setRedo(e.target.checked)} data-testid="hd-redo" /> Also redo videos that already have a pornpics.com picture</label>
            {s.aiReady
              ? <label className="mt-1 flex items-center gap-1.5 text-xs text-zinc-400"><input type="checkbox" className="accent-brand-500" checked={ai} onChange={(e) => setAi(e.target.checked)} data-testid="hd-ai" /> <Sparkles className="h-3 w-3 text-brand-400" /> Let AI pick: it looks at the best few HD matches for each video and chooses the one that fits, or keeps the current picture (uses your OpenRouter credit)</label>
              : <span className="mt-1 block text-xs text-zinc-500">Set OPENROUTER_API_KEY on the server to let AI pick the pictures.</span>}
            {error && <span className="mt-1 block text-xs text-red-400">{error}</span>}
          </span>
          {!!unchecked && <Button variant="secondary" onClick={() => start(true)} data-testid="hd-unchecked">Check new ones</Button>}
          <Button onClick={() => start(false)} data-testid="hd-all">Make all HD</Button>
        </>
      )}
    </div>
  );
}
