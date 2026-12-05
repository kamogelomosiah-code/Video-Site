import { useEffect, useState } from 'react';
import { ImageUp, Loader2, Search, Wand2 } from 'lucide-react';
import { api } from '../lib/api';
import { Alert, Button, Input, Modal, cx, useToast } from '../components/ui';

export type ThumbInfo = { id: string; title: string; thumbnailUrl: string; thumbW?: number; thumbH?: number; thumbHd?: boolean | null };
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
  const [busy, setBusy] = useState<'' | 'search' | 'hd' | string>('');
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

  const autoHd = async () => {
    if (!video) return;
    setBusy('hd'); setError('');
    try {
      const r = await api.post<{ result: any; video: any }>(`/admin/videos/${video.id}/thumb/hd`, {});
      onSaved(r.video);
      if (r.result?.hd) { toast(r.result.changed ? `Found an HD version (${r.result.w} × ${r.result.h})` : 'This picture is already HD'); onClose(); }
      else setError(r.result ? `The biggest version found is ${r.result.w} × ${r.result.h}, which isn't HD. Pick a picture below.` : "The current picture doesn't load. Pick one below.");
    } catch (e: any) { setError(e.message); }
    finally { setBusy(''); }
  };
  const use = async (img: Found) => {
    if (!video) return;
    setBusy(img.url); setError('');
    try {
      // Try the full-size picture first, then the preview size.
      let saved: any;
      try { saved = await api.put(`/admin/videos/${video.id}/thumb`, { url: img.url }); }
      catch { saved = await api.put(`/admin/videos/${video.id}/thumb`, { url: img.preview }); }
      onSaved(saved);
      toast(`Thumbnail changed (${saved.thumbW} × ${saved.thumbH}${saved.thumbHd ? ', HD' : ''})`);
      onClose();
    } catch (e: any) { setError(e.message); }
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
            </div>
            <Button variant="secondary" onClick={autoHd} loading={busy === 'hd'} data-testid="auto-hd"><Wand2 className="h-4 w-4" /> Make HD automatically</Button>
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
  const load = () => api.get<any>('/admin/videos/thumbs/hd').then(setS).catch(() => {});
  useEffect(() => { load(); }, []);
  useEffect(() => {
    if (!s?.running) return;
    const t = setTimeout(async () => { const was = s.running; await load(); if (was) onDone(); }, 2000);
    return () => clearTimeout(t);
  }, [s]); // eslint-disable-line react-hooks/exhaustive-deps
  if (!s) return null;
  const start = async (onlyUnchecked: boolean) => { setS(await api.post('/admin/videos/thumbs/hd', { onlyUnchecked })); };
  const { hd, low, unchecked } = s.counts || {};
  if (!s.running && !low && !unchecked) return null;
  return (
    <div className="mb-4 flex flex-wrap items-center gap-3 rounded-2xl border border-zinc-800 bg-zinc-950 px-4 py-3 text-sm" data-testid="hd-bar">
      <ImageUp className="h-5 w-5 text-brand-400" />
      {s.running ? (
        <>
          <span className="flex-1">Making thumbnails HD… {s.done} of {s.total} ({s.upgraded} enlarged)</span>
          <span className="h-1.5 w-full overflow-hidden rounded-full bg-zinc-800 sm:w-48"><span className="block h-full bg-brand-500 transition-all" style={{ width: `${s.total ? (s.done / s.total) * 100 : 0}%` }} /></span>
        </>
      ) : (
        <>
          <span className="flex-1">{hd || 0} HD · <b className="text-amber-300">{low || 0} not HD</b>{unchecked ? ` · ${unchecked} not checked yet` : ''}{s.finishedAt ? ` · last run enlarged ${s.upgraded}` : ''}</span>
          {!!unchecked && <Button variant="secondary" onClick={() => start(true)} data-testid="hd-unchecked">Check new ones</Button>}
          <Button onClick={() => start(false)} data-testid="hd-all">Make all HD</Button>
        </>
      )}
    </div>
  );
}
