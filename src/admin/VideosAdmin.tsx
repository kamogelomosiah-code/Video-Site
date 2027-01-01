import { useEffect, useRef, useState, type FormEvent } from 'react';
import { createPortal } from 'react-dom';
import { Link, useSearchParams } from 'react-router-dom';
import { Check, CheckSquare, ChevronLeft, ChevronRight, ImageUp, ChevronDown, Download, ExternalLink, FileUp, Globe, MoreHorizontal, Pencil, Plus, Search, SlidersHorizontal, Sparkles, Star, Tags, Trash2, Wand2, X } from 'lucide-react';
import type { Category } from '../../shared/types';
import type { Focus } from '../../shared/image';
import { actorPath } from '../../shared/seo';
import { api, tokenStore } from '../lib/api';
import { usePageTitle } from '../lib/settings';
import { formatViews, useDebounced, useFetch } from '../lib/utils';
import { Thumb } from '../components/Media';
import { HdAllBar, HdBadge, ThumbFinder, type ThumbInfo } from './ThumbFinder';
import { ChipsInput, refreshNames, useNames } from './ChipsInput';
import { BulkLists, TidyUp } from './TidyUp';
import VideoCsvImport from './VideoCsvImport';
import { Alert, Badge, Button, Empty, Field, FocusPicker, ImageInput, Input, Modal, Select, Spinner, Textarea, Toggle, cx, useToast } from '../components/ui';

type Row = {
  id: string; title: string; externalUrl: string; thumbnailUrl: string; thumbFocus?: Focus | null; description: string; category: string;
  tags: string[]; actors: string[]; duration: string; creatorName: string; thumbW?: number; thumbH?: number; thumbHd?: boolean | null; thumbSource?: string; thumbOriginal?: string; thumbMatch?: string; thumbFrom?: string; views: number; published: boolean; featured: boolean; createdAt?: string; updatedAt?: string;
  studio?: string; quality?: string; sourceDate?: string; sourceViews?: number; sourceRating?: number; thumbPicked?: boolean; thumbCandidates?: string[];
};
type Page = { items: Row[]; total: number; page: number; pages: number };

const EMPTY: Partial<Row> = { title: '', externalUrl: '', thumbnailUrl: '', description: '', category: '', tags: [], actors: [], duration: '', creatorName: '', published: true, featured: false };

const hostOf = (u: string) => {
  try {
    return new URL(u).hostname.replace(/^www\./, '');
  } catch {
    return u;
  }
};

/** The original site's numbers, in one short line ("1.2M views · 92% · uploaded 3 Mar 2024"). */
function sourceLine(v: { sourceViews?: number; sourceRating?: number; sourceDate?: string }) {
  const bits: string[] = [];
  if (v.sourceViews) bits.push(`${formatViews(v.sourceViews)} views`);
  if (v.sourceRating) bits.push(`${Math.round(v.sourceRating)}% liked`);
  if (v.sourceDate) { const d = new Date(v.sourceDate); if (!isNaN(+d)) bits.push(`uploaded ${d.toLocaleDateString(undefined, { day: 'numeric', month: 'short', year: 'numeric' })}`); }
  return bits.join(' · ');
}
const QUALITIES = ['4K', '1440p', '1080p', '720p', 'HD', 'SD'];

function VideoForm({ initial, categories, onDone, onDelete, onFindThumbnail, onPrev, onNext, position }: {
  initial: Partial<Row>; categories: Category[]; onDone: (after?: 'next') => void; onDelete?: () => void;
  onFindThumbnail?: (video: ThumbInfo, onSaved: (video: Row) => void) => void;
  /** Move to the previous / next video in the list (without saving). */
  onPrev?: () => void; onNext?: () => void; position?: string;
}) {
  const { toast, confirm } = useToast();
  const names = useNames();
  const [v, setV] = useState<any>({ ...initial, tags: [...(initial.tags || [])], actors: [...(initial.actors || [])] });
  const start = useRef(JSON.stringify({ ...initial, tags: initial.tags || [], actors: initial.actors || [] }));
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const set = (k: string, val: any) => setV((x: any) => ({ ...x, [k]: val }));
  const isNew = !initial.id;
  const [fetching, setFetching] = useState(false);
  const [cleaning, setCleaning] = useState(false);
  const [replaceScraped, setReplaceScraped] = useState(false);
  const lastFetched = useRef('');   // the last link we read, so leaving the field twice doesn't read it twice
  // The form starts with just the essentials; the rest is one tap away (open when editing a video that has them).
  const [more, setMore] = useState(() => !!(initial.description || initial.duration || initial.studio || initial.quality));
  const dirty = () => JSON.stringify(v) !== start.current;
  const move = async (go?: () => void) => {
    if (!go) return;
    if (dirty() && !(await confirm('Leave this video without saving your changes?', { confirmLabel: 'Leave' }))) return;
    go();
  };

  /** Reads the link's page and fills in any empty fields. */
  const fetchDetails = async (url: string = v.externalUrl) => {
    setFetching(true);
    setError('');
    try {
      const { results } = await api.post<{ results: any[] }>('/admin/videos/scrape', { urls: [url] });
      const r = results[0];
      if (!r?.ok) throw new Error(r?.error || 'No details found');
      const d = r.videos[0];
      const dur = typeof d.duration === 'number' ? `${Math.floor(d.duration / 60)}:${String(d.duration % 60).padStart(2, '0')}` : d.duration || '';
      const scrapedTags = [...new Set([...(d.tags || []), ...(d.genres || [])])];
      setV((x: any) => ({
        ...x,
        title: replaceScraped ? d.title || x.title : x.title || d.title || '',
        thumbnailUrl: replaceScraped ? d.thumbnail || x.thumbnailUrl : x.thumbnailUrl || d.thumbnail || '',
        description: replaceScraped ? d.description || x.description : x.description || d.description || '',
        duration: replaceScraped ? dur || x.duration : x.duration || dur,
        actors: replaceScraped && d.people?.length ? d.people : x.actors?.length ? x.actors : d.people || [],
        tags: replaceScraped && scrapedTags.length ? scrapedTags : x.tags?.length ? x.tags : scrapedTags,
        studio: replaceScraped ? d.studio || x.studio : x.studio || d.studio || '',
        quality: replaceScraped ? d.quality || x.quality : x.quality || d.quality || '',
        sourceDate: d.uploadDate || x.sourceDate,
        sourceViews: d.sourceViews || x.sourceViews,
        sourceRating: d.sourceRating || x.sourceRating,
        thumbnails: [...new Set([...(d.thumbnails || []), ...(x.thumbCandidates || [])])],
      }));
      if (d.description || dur || d.studio || d.quality) setMore(true);
      toast('Details filled in from the page');
    } catch (x: any) {
      setError(`Couldn't fetch details: ${x.message}`);
    } finally {
      setFetching(false);
    }
  };

  const cleanWithAi = async () => {
    setCleaning(true);
    setError('');
    try {
      const suggestion = await api.post<{ title: string; description: string; tags: string[]; actors: string[]; category: string }>('/admin/videos/ai-cleanup', {
        title: v.title,
        description: v.description,
        tags: v.tags || [],
        creatorName: v.creatorName,
        actors: v.actors || [],
        category: v.category,
      });
      setV((x: any) => ({
        ...x,
        title: suggestion.title,
        description: suggestion.description,
        tags: suggestion.tags,
        actors: suggestion.actors,
        category: suggestion.category,
      }));
      setMore(true);
    } catch (x: any) {
      setError(x.message || 'AI cleanup failed. Please try again.');
    } finally {
      setCleaning(false);
    }
  };

  const save = async (e?: FormEvent, after?: 'next') => {
    e?.preventDefault();
    if (busy) return;
    if (!v.title?.trim() || !v.externalUrl?.trim()) { setError('The link and the title are needed.'); return; }
    setBusy(true);
    setError('');
    const body = { ...v, tags: v.tags || [], actors: v.actors || [] };
    try {
      if (isNew) await api.post('/admin/videos', body);
      else await api.put(`/admin/videos/${initial.id}`, body);
      toast(isNew ? 'Video added' : 'Video saved');
      refreshNames();
      onDone(after);
    } catch (x: any) {
      setError(x.message);
    } finally {
      setBusy(false);
    }
  };

  return (
    <form
      onSubmit={save}
      className="space-y-4"
      onKeyDown={(e) => {
        // Ctrl/⌘+S saves; Ctrl/⌘+Enter saves and opens the next video.
        if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 's') { e.preventDefault(); save(); }
        else if ((e.ctrlKey || e.metaKey) && e.key === 'Enter') { e.preventDefault(); save(undefined, onNext ? 'next' : undefined); }
      }}
    >
      {(onPrev || onNext || position) && (
        <div className="-mt-1 flex items-center justify-between gap-2 text-xs text-zinc-500" data-testid="edit-nav">
          <button type="button" onClick={() => move(onPrev)} disabled={!onPrev} className="flex min-h-9 items-center gap-1 rounded-full px-3 hover:bg-zinc-900 hover:text-white disabled:opacity-30" data-testid="edit-prev"><ChevronLeft className="h-4 w-4" /> Previous</button>
          <span>{position}</span>
          <button type="button" onClick={() => move(onNext)} disabled={!onNext} className="flex min-h-9 items-center gap-1 rounded-full px-3 hover:bg-zinc-900 hover:text-white disabled:opacity-30" data-testid="edit-next">Next <ChevronRight className="h-4 w-4" /></button>
        </div>
      )}
      <Field label="Link to the original video *" hint={isNew ? 'Paste the address and the details fill in by themselves.' : 'Visitors are sent here when they click the video.'}>
        <div className="flex gap-2">
          <Input
            value={v.externalUrl}
            onChange={(e) => set('externalUrl', e.target.value)}
            onPaste={(e) => {
              // Pasting a link into a new video reads the page straight away.
              const t = e.clipboardData.getData('text').trim();
              if (isNew && !v.title && /^https?:\/\//i.test(t)) setTimeout(() => fetchDetails(t), 0);
            }}
            onBlur={(e) => {
              // Typed or dictated links (and phone keyboards that don't fire paste) read the page when you leave the field.
              const t = e.currentTarget.value.trim();
              if (isNew && !v.title && /^https?:\/\/[^\s/]+\.[^\s]+/i.test(t) && t !== lastFetched.current) {
                lastFetched.current = t;
                fetchDetails(t);
              }
            }}
            placeholder="https://…"
            inputMode="url"
            autoCapitalize="off"
            required
          />
          <Button variant="secondary" className="shrink-0" loading={fetching} disabled={!v.externalUrl?.trim()} onClick={() => fetchDetails()}>
            {!fetching && <Globe className="h-4 w-4" />} Fetch details
          </Button>
        </div>
        <label className="flex items-center gap-2 text-xs text-zinc-500">
          <input type="checkbox" className="h-6 w-6 accent-brand-500 sm:h-4 sm:w-4" checked={replaceScraped} onChange={(e) => setReplaceScraped(e.target.checked)} />
          Replace existing details when fetching from the page
        </label>
      </Field>
      <Field label="Title *">
        <Input value={v.title} onChange={(e) => set('title', e.target.value)} required maxLength={200} />
      </Field>
      <div>
        <Button variant="secondary" loading={cleaning} onClick={cleanWithAi} disabled={fetching}>
          {!cleaning && <Sparkles className="h-4 w-4" />} Improve details and suggest a category with AI
        </Button>
        <p className="mt-1.5 text-xs text-zinc-500">Sends the text details to OpenRouter to create an editable suggestion. Review it before saving; nothing is saved automatically.</p>
      </div>
      <Field label="Thumbnail" group>
        <ImageInput value={v.thumbnailUrl} onChange={(url) => set('thumbnailUrl', url)} label="Thumbnail" />
        {initial.id && onFindThumbnail && <Button variant="secondary" onClick={() => onFindThumbnail({
          id: initial.id!, title: v.title, thumbnailUrl: v.thumbnailUrl || '', thumbW: v.thumbW, thumbH: v.thumbH,
          thumbHd: v.thumbHd, thumbSource: v.thumbSource, thumbOriginal: v.thumbOriginal, thumbMatch: v.thumbMatch, thumbFrom: v.thumbFrom,
        }, (saved) => setV((current: any) => ({
          ...current,
          thumbnailUrl: saved.thumbnailUrl,
          thumbFocus: saved.thumbFocus,
          thumbW: saved.thumbW,
          thumbH: saved.thumbH,
          thumbHd: saved.thumbHd,
          thumbSource: saved.thumbSource,
          thumbOriginal: saved.thumbOriginal,
          thumbMatch: saved.thumbMatch,
          thumbFrom: saved.thumbFrom,
        })))}><ImageUp className="h-4 w-4" /> Find online</Button>}
      </Field>
      {v.thumbnailUrl && (
        <Field label="Thumbnail crop" hint="Drag to choose the part that shows on the video card, then zoom if you want it closer." group>
          <FocusPicker src={v.thumbnailUrl} value={v.thumbFocus} onChange={(f) => set('thumbFocus', f)} ratio={16 / 9} label="Thumbnail" />
        </Field>
      )}
      {/* The essentials: where it goes, and how it's found */}
      <div className="grid gap-4 sm:grid-cols-2">
        <Field label="Category">
          <Select value={v.category} onChange={(e) => set('category', e.target.value)}>
            <option value="">— None —</option>
            {categories.map((c) => <option key={c.slug} value={c.slug}>{c.name}</option>)}
          </Select>
        </Field>
        <Field label="Quality">
          <Select value={v.quality || ''} onChange={(e) => set('quality', e.target.value)}>
            <option value="">Not known</option>
            {QUALITIES.map((x) => <option key={x} value={x}>{x}</option>)}
          </Select>
        </Field>
      </div>
      <Field label="Performers" hint="Press Enter after each name. Names already on the site are suggested; each gets its own page.">
        <ChipsInput value={v.actors || []} onChange={(x) => set('actors', x)} suggestions={names?.actors} label="Performers" placeholder="Type a name" testId="actors-input" />
      </Field>
      <Field label="Tags" hint="Press Enter after each tag. Shown on the video page and used for search.">
        <ChipsInput value={v.tags || []} onChange={(x) => set('tags', x)} suggestions={names?.tags} label="Tags" placeholder="Type a tag" testId="tags-input" />
      </Field>
      <div className="grid gap-2 sm:grid-cols-2">
        <Toggle label="Show on the site" hint="Off = hidden draft" checked={!!v.published} onChange={(x) => set('published', x)} />
        <Toggle label="Trending" hint="Pinned to Trending and the big pictures at the top" checked={!!v.featured} onChange={(x) => set('featured', x)} />
      </div>

      <button
        type="button"
        onClick={() => setMore((m) => !m)}
        aria-expanded={more}
        className="flex w-full items-center justify-between rounded-lg bg-zinc-900/50 px-3.5 py-3 text-sm font-medium text-zinc-300 hover:bg-zinc-900"
      >
        More details <span className="ml-1 mr-auto text-xs font-normal text-zinc-500">duration, studio, description</span><ChevronDown className={cx('h-4 w-4 transition-transform', more && 'rotate-180')} />
      </button>
      {more && (
        <div className="space-y-4">
          <div className="grid gap-4 sm:grid-cols-2">
            <Field label="Duration" hint="e.g. 12:30">
              <Input value={v.duration} onChange={(e) => set('duration', e.target.value)} />
            </Field>
            <Field label="Studio / channel" hint="Who made it, if the page says">
              <Input value={v.studio || ''} onChange={(e) => set('studio', e.target.value)} list="studio-names" maxLength={80} />
              <datalist id="studio-names">{(names?.studios || []).slice(0, 200).map((x) => <option key={x.name} value={x.name} />)}</datalist>
            </Field>
          </div>
          {sourceLine(v) && <p className="text-xs text-zinc-500" data-testid="source-line">On the original site: {sourceLine(v)}</p>}
          <Field label="Description">
            <Textarea rows={3} value={v.description} onChange={(e) => set('description', e.target.value)} />
          </Field>
        </div>
      )}

      {error && <Alert>{error}</Alert>}
      {/* Stays in view while scrolling, so saving is always one tap away */}
      <div className="sticky bottom-0 -mx-5 -mb-5 flex items-center gap-2 border-t border-white/[.06] bg-zinc-950 px-5 py-3">
        {onDelete && (
          <Button variant="danger" onClick={onDelete} aria-label="Delete this video"><Trash2 className="h-4 w-4" /></Button>
        )}
        <div className="ml-auto flex gap-2">
          <Button variant="secondary" onClick={() => onDone()}>Cancel</Button>
          {onNext && <Button variant="secondary" loading={busy} onClick={() => save(undefined, 'next')} title="Ctrl/⌘ + Enter" data-testid="save-next">Save &amp; next</Button>}
          <Button type="submit" loading={busy} title="Ctrl/⌘ + S">{isNew ? 'Add video' : 'Save'}</Button>
        </div>
      </div>
    </form>
  );
}

export default function VideosAdmin() {
  usePageTitle('Admin · Videos');
  const { toast, confirm } = useToast();
  const [params, setParams] = useSearchParams();
  const status = params.get('status') || 'all';
  const category = params.get('category') || 'all';
  const sort = params.get('sort') || 'newest';
  const actor = params.get('actor') || '';
  const needs = params.get('needs') || '';
  const [box, setBox] = useState(params.get('q') || '');
  const q = useDebounced(box, 300).trim();
  const [page, setPage] = useState(1);
  const limit = Number(params.get('limit')) || 25;
  const [data, setData] = useState<Page | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [selected, setSelected] = useState<Set<string>>(new Set());
  const [allMatching, setAllMatching] = useState(false);
  const [editing, setEditing] = useState<Partial<Row> | null>(null);
  const [bulkCat, setBulkCat] = useState('');
  const [selectMode, setSelectMode] = useState(false); // phones: checkboxes only appear when asked for
  const [showFilters, setShowFilters] = useState(false);
  const [busyBulk, setBusyBulk] = useState(false);
  const [version, setVersion] = useState(0);
  const [tidyOpen, setTidyOpen] = useState(false);
  const [listsOpen, setListsOpen] = useState(false);
  const [csvImportOpen, setCsvImportOpen] = useState(false);
  const thumbSaved = useRef<((video: Row) => void) | null>(null);
  const { data: categories } = useFetch(() => api.get<Category[]>('/admin/categories'), []);

  useEffect(() => setPage(1), [q, status, category, sort, limit, actor, needs]);
  // The "More actions" menu closes when you tap anywhere else or press Escape.
  useEffect(() => {
    const away = (e: Event) => {
      const menu = document.querySelector<HTMLDetailsElement>('details[data-testid="more-actions"]');
      if (menu?.open && !(e.target instanceof Node && menu.contains(e.target))) menu.open = false;
    };
    const esc = (e: KeyboardEvent) => { if (e.key === 'Escape') document.querySelector<HTMLDetailsElement>('details[data-testid="more-actions"]')?.removeAttribute('open'); };
    document.addEventListener('pointerdown', away);
    document.addEventListener('keydown', esc);
    return () => { document.removeEventListener('pointerdown', away); document.removeEventListener('keydown', esc); };
  }, []);
  useEffect(() => {
    if (params.get('new')) {
      setEditing({ ...EMPTY });
      params.delete('new');
      setParams(params, { replace: true });
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);
  // Nothing to select in an empty list: leave select mode.
  useEffect(() => {
    if (data && data.total === 0) {
      setSelectMode(false);
      setAllMatching(false);
      setSelected(new Set());
    }
  }, [data]);
  // Clear the selection whenever the list changes meaning.
  useEffect(() => {
    setSelected(new Set());
    setAllMatching(false);
  }, [q, status, category, sort, page, limit, actor, needs]);

  useEffect(() => {
    let alive = true;
    setLoading(true);
    setError('');
    const qs = new URLSearchParams({ page: String(page), limit: String(limit), sort, status, category });
    if (q) qs.set('q', q);
    if (actor) qs.set('actor', actor);
    if (needs) qs.set('needs', needs);
    api
      .get<Page>(`/admin/videos?${qs}`)
      .then((r) => alive && setData(r))
      .catch((e) => alive && setError(e.message))
      .finally(() => alive && setLoading(false));
    return () => {
      alive = false;
    };
  }, [q, status, category, sort, page, limit, version, actor, needs]);

  const reload = () => setVersion((n) => n + 1);
  const [finding, setFinding] = useState<ThumbInfo | null>(null);
  const [sorting, setSorting] = useState(false);
  /** Puts every video without a category into the best-matching one (title, tags, description, people). */
  const autoSort = async () => {
    setSorting(true);
    try {
      const preview = await api.post<{ changed: number; checked: number }>('/admin/videos/auto-categorise', { dryRun: true });
      if (!preview.changed) return toast(`Checked ${preview.checked.toLocaleString()} video(s) without a category: none matched a category clearly enough.`);
      if (!(await confirm(`Place ${preview.changed.toLocaleString()} of ${preview.checked.toLocaleString()} uncategorised video(s) into categories automatically?`, { confirmLabel: 'Categorise' }))) return;
      const r = await api.post<{ changed: number }>('/admin/videos/auto-categorise', {});
      toast(`Categorised ${r.changed.toLocaleString()} video(s)`);
      reload();
    } catch (x: any) {
      toast(x.message);
    } finally {
      setSorting(false);
    }
  };
  const setFilter = (key: string, value: string, fallback: string) => {
    const next = new URLSearchParams(params);
    if (value === fallback) next.delete(key);
    else next.set(key, value);
    setParams(next, { replace: true });
  };
  const openCuration = () => {
    const next = new URLSearchParams(params);
    next.set('needs', 'actors');
    next.set('sort', 'low-engagement');
    next.delete('status');
    next.delete('category');
    next.delete('q');
    next.set('limit', '100');
    setParams(next, { replace: true });
  };
  const improveSelectedThumbnails = async () => {
    if (allMatching || !selected.size) return;
    setBusyBulk(true);
    try {
      const result = await api.post<{ requested: number }>('/admin/videos/thumbs/selected', { ids: [...selected] });
      toast(`Queued thumbnail improvement for up to ${result.requested} selected video(s)`);
      setSelected(new Set());
      reload();
    } catch (x: any) {
      toast(x.message, 'error');
    } finally {
      setBusyBulk(false);
    }
  };

  const ids = data?.items.map((r) => r.id) || [];
  const allOnPage = ids.length > 0 && ids.every((id) => selected.has(id));
  const toggle = (id: string) =>
    setSelected((s) => {
      const n = new Set(s);
      if (n.has(id)) n.delete(id);
      else n.add(id);
      return n;
    });

  const selectionCount = allMatching ? data?.total || 0 : selected.size;
  const bulk = async (action: string, extra: Record<string, unknown> = {}) => {
    if (action === 'delete') {
      const ok = await confirm(`Permanently delete ${selectionCount.toLocaleString()} video(s)? This can't be undone.`, { confirmLabel: 'Delete' });
      if (!ok) return;
    }
    setBusyBulk(true);
    const body = allMatching
      ? { action, filter: { q, status, category, actor, needs }, expectedCount: data?.total, ...extra }
      : { action, ids: [...selected], ...extra };
    try {
      const r = await api.post<{ count: number }>('/admin/videos/bulk', body);
      toast(`${r.count.toLocaleString()} video(s) updated`);
      reload();
    } catch (x: any) {
      toast(x.message, 'error');
      if (x.status === 409) reload();
    } finally {
      setBusyBulk(false);
    }
  };

  /** One-click show/hide or Trending from the row itself. */
  const quick = async (row: Row, action: 'publish' | 'unpublish' | 'pin' | 'unpin') => {
    try {
      await api.post('/admin/videos/bulk', { action, ids: [row.id] });
      setData((d) => d && { ...d, items: d.items.map((x) => (x.id === row.id ? { ...x, published: action === 'publish' ? true : action === 'unpublish' ? false : x.published, featured: action === 'pin' ? true : action === 'unpin' ? false : x.featured } : x)) });
    } catch (x: any) {
      toast(x.message, 'error');
    }
  };

  /** Change one video's category right from the list. */
  const moveRow = async (row: Row, slug: string) => {
    setData((d) => d && { ...d, items: d.items.map((x) => (x.id === row.id ? { ...x, category: slug } : x)) });
    try {
      await api.post('/admin/videos/bulk', { action: 'category', ids: [row.id], category: slug });
      toast(slug ? `Moved to ${(categories || []).find((c) => c.slug === slug)?.name || slug}` : 'Category removed');
    } catch (x: any) {
      toast(x.message, 'error');
      reload();
    }
  };

  const remove = async (row: Row) => {
    if (!(await confirm(`Delete “${row.title}”?`, { confirmLabel: 'Delete' }))) return;
    // Disappears at once; comes back (with the error) only if the server refuses.
    setData((d) => d && { ...d, items: d.items.filter((x) => x.id !== row.id), total: Math.max(0, d.total - 1) });
    try {
      await api.del(`/admin/videos/${row.id}`);
      toast('Video deleted');
    } catch (x: any) {
      toast(x.message, 'error');
      reload();
    }
  };

  const exportAll = async () => {
    try {
      const token = tokenStore.get();
      const res = await fetch('/api/admin/videos/export', { headers: token ? { Authorization: `Bearer ${token}` } : {} });
      if (!res.ok) throw new Error(`Export failed (${res.status})`);
      const url = URL.createObjectURL(await res.blob());
      const a = document.createElement('a');
      a.href = url;
      a.download = `videos-${new Date().toISOString().slice(0, 10)}.json`;
      a.click();
      setTimeout(() => URL.revokeObjectURL(url), 2000);
    } catch (x: any) {
      toast(x.message, 'error');
    }
  };

  const filtersActive = !!q || status !== 'all' || category !== 'all' || !!actor || !!needs;

  const closeMenu = (e: React.MouseEvent<HTMLElement>) => e.currentTarget.closest('details')?.removeAttribute('open');
  const moreFiltersActive = status !== 'all' || category !== 'all' || sort !== 'newest' || !!needs;
  const clearFilters = () => {
    const next = new URLSearchParams(params);
    for (const k of ['status', 'category', 'sort', 'needs', 'actor']) next.delete(k);
    setParams(next, { replace: true });
  };
  const editIndex = editing?.id && data ? data.items.findIndex((x) => x.id === editing.id) : -1;
  const prevRow = editIndex > 0 ? data!.items[editIndex - 1] : undefined;
  const nextRow = editIndex >= 0 && data && editIndex < data.items.length - 1 ? data.items[editIndex + 1] : undefined;
  const hasVideos = !!data && data.total > 0;

  return (
    <div className={cx('space-y-4', selectionCount > 0 && 'pb-24 md:pb-0')}>
      <ThumbFinder
        video={finding}
        onClose={() => setFinding(null)}
        onSaved={(saved) => {
          reload();
          setEditing((current) => current?.id === saved.id ? { ...current, ...saved } : current);
          thumbSaved.current?.(saved);
          thumbSaved.current = null;
        }}
      />
      <TidyUp open={tidyOpen} onClose={() => setTidyOpen(false)} onDone={reload} />
      <VideoCsvImport open={csvImportOpen} onClose={() => setCsvImportOpen(false)} onDone={reload} />
      <BulkLists open={listsOpen} count={selectionCount} onClose={() => setListsOpen(false)} onApply={(field, add, remove) => bulk(field, { add, remove })} />
      <div className="relative flex items-end justify-between gap-3">
        <div className="min-w-0">
          <h1 className="text-2xl font-bold">Videos</h1>
          <p className="text-sm text-zinc-400">{data ? `${data.total.toLocaleString()} video${data.total === 1 ? '' : 's'}${filtersActive ? ' match' : ''}` : ' '}</p>
        </div>
        <div className="flex items-center gap-2">
          <Link to="/admin/videos/scrape" className="ripple hidden min-h-10 items-center gap-2 rounded-full bg-zinc-800 px-5 py-2.5 text-sm text-zinc-100 transition-colors hover:bg-zinc-700 md:inline-flex">
            <Globe className="h-4 w-4" /> Add from URL
          </Link>
          {/* Less common actions live in one menu, on every screen size */}
          <details className="md:relative" data-testid="more-actions">
            <summary className="ripple flex h-11 w-11 cursor-pointer list-none items-center justify-center rounded-full bg-zinc-800 text-zinc-200 hover:bg-zinc-700 md:h-10 md:w-auto md:gap-2 md:px-4 md:text-sm [&::-webkit-details-marker]:hidden" aria-label="More actions">
              <MoreHorizontal className="h-5 w-5 md:h-4 md:w-4" /><span className="hidden md:inline">More</span><ChevronDown className="hidden h-4 w-4 md:block" />
            </summary>
            <div className="absolute right-0 top-full z-30 mt-2 w-64 max-w-full rounded-2xl bg-zinc-950 p-1.5 shadow-2xl shadow-black/50">
              <Link to="/admin/videos/scrape" className="flex items-center gap-3 rounded-xl px-3 py-2.5 text-sm min-h-11 hover:bg-zinc-900 sm:min-h-10 md:hidden"><Globe className="h-4 w-4 text-zinc-400" /> Add from URL</Link>
              <button type="button" onClick={(e) => { closeMenu(e); setTidyOpen(true); }} data-testid="open-tidy" className="flex w-full items-center gap-3 rounded-xl px-3 py-2.5 text-left text-sm min-h-11 sm:min-h-10 hover:bg-zinc-900"><Wand2 className="h-4 w-4 text-zinc-400" /><span>Tidy up<span className="block text-xs text-zinc-500">Categories, tags, names and duplicates</span></span></button>
              <button type="button" onClick={(e) => { closeMenu(e); openCuration(); }} data-testid="review-curation" className="flex w-full items-center gap-3 rounded-xl px-3 py-2.5 text-left text-sm min-h-11 sm:min-h-10 hover:bg-zinc-900"><Trash2 className="h-4 w-4 text-zinc-400" /><span>Review low-ranked videos<span className="block text-xs text-zinc-500">Actorless videos, lowest interactions first</span></span></button>
              <button type="button" onClick={(e) => { closeMenu(e); autoSort(); }} disabled={sorting} data-testid="auto-categorise" className="flex w-full items-center gap-3 rounded-xl px-3 py-2.5 text-left text-sm min-h-11 sm:min-h-10 hover:bg-zinc-900 disabled:opacity-50"><Sparkles className="h-4 w-4 text-zinc-400" /><span>Auto-categorise<span className="block text-xs text-zinc-500">Sort videos that have no category</span></span></button>
              <button type="button" onClick={(e) => { closeMenu(e); setCsvImportOpen(true); }} data-testid="import-csv" className="flex w-full items-center gap-3 rounded-xl px-3 py-2.5 text-left text-sm min-h-11 sm:min-h-10 hover:bg-zinc-900"><FileUp className="h-4 w-4 text-zinc-400" /><span>Import from CSV<span className="block text-xs text-zinc-500">Populate the site from a spreadsheet</span></span></button>
              <button type="button" onClick={(e) => { closeMenu(e); exportAll(); }} className="flex w-full items-center gap-3 rounded-xl px-3 py-2.5 text-left text-sm min-h-11 sm:min-h-10 hover:bg-zinc-900"><Download className="h-4 w-4 text-zinc-400" /><span>Export all<span className="block text-xs text-zinc-500">Download every video as JSON</span></span></button>
            </div>
          </details>
          {(hasVideos || selectMode) && <button
            type="button"
            onClick={() => { setSelectMode((m) => !m); setSelected(new Set()); setAllMatching(false); }}
            aria-pressed={selectMode}
            data-testid="select-mode"
            className={cx('flex h-11 items-center gap-1.5 rounded-lg px-3 text-sm font-medium md:hidden', selectMode ? 'bg-brand-500 text-[var(--on-accent)]' : 'bg-zinc-800 text-zinc-200')}
          >
            {selectMode ? 'Done' : <><CheckSquare className="h-4 w-4" /> Select</>}
          </button>}
          <span className="hidden md:contents">
            <Button onClick={() => setEditing({ ...EMPTY })}><Plus className="h-4 w-4" /> Add video</Button>
          </span>
        </div>
      </div>
      <HdAllBar onDone={reload} reloadKey={version} />

      <div className="flex flex-col gap-2 md:flex-row md:flex-wrap md:items-center md:rounded-2xl md:bg-zinc-900/50 md:p-2 2xl:flex-nowrap">
        <div className="flex flex-1 gap-2 md:min-w-[16rem]">
          <div className="relative flex-1">
            <Search className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-zinc-500" />
            <Input value={box} onChange={(e) => setBox(e.target.value)} placeholder="Search videos…" className="pl-9" aria-label="Search videos" type="search" />
          </div>
          <button
            type="button"
            onClick={() => setShowFilters((x) => !x)}
            aria-expanded={showFilters}
            aria-label="More filters"
            className={cx('relative flex h-11 w-11 shrink-0 items-center justify-center rounded-lg md:hidden', showFilters ? 'bg-brand-500/15 text-brand-400' : 'bg-zinc-800')}
          >
            <SlidersHorizontal className="h-5 w-5" />
            {moreFiltersActive && <span className="absolute right-1.5 top-1.5 h-2 w-2 rounded-full bg-brand-500" />}
          </button>
        </div>
        <Select value={status} onChange={(e) => setFilter('status', e.target.value, 'all')} className="hidden md:block md:w-auto lg:w-40" aria-label="Status">
          <option value="all">All statuses</option>
          <option value="published">Shown</option>
          <option value="draft">Hidden</option>
          <option value="pinned">Trending</option>
        </Select>
        <Select value={category} onChange={(e) => setFilter('category', e.target.value, 'all')} className="hidden md:block md:w-auto lg:w-40" aria-label="Category">
          <option value="all">All categories</option>
          <option value="__none">No category</option>
          {(categories || []).map((c) => <option key={c.slug} value={c.slug}>{c.name}</option>)}
        </Select>
        <Select value={sort} onChange={(e) => setFilter('sort', e.target.value, 'newest')} className="hidden md:block md:w-auto lg:w-40" aria-label="Sort">
          <option value="newest">Newest first</option>
          <option value="oldest">Oldest first</option>
          <option value="updated">Recently edited</option>
          <option value="views">Most viewed</option>
          <option value="low-engagement">Lowest interactions</option>
          <option value="likes">Most liked</option>
          <option value="source-views">Most viewed on its site</option>
          <option value="source-newest">Newest on its site</option>
          <option value="title">Title A–Z</option>
        </Select>
        <Select value={needs} onChange={(e) => setFilter('needs', e.target.value, '')} className="hidden md:block md:w-auto lg:w-44" aria-label="Needs work" data-testid="needs-filter">
          <option value="">Everything</option>
          <option value="category">Needs a category</option>
          <option value="picture">Needs an HD picture</option>
          <option value="actors">Needs names</option>
          <option value="tags">Needs tags</option>
          <option value="description">Needs a description</option>
        </Select>
        {(moreFiltersActive || actor) && <button type="button" onClick={clearFilters} className="hidden shrink-0 rounded-full px-3 py-2 text-sm text-zinc-400 hover:bg-white/[.05] hover:text-white md:block">Clear</button>}
      </div>
      {actor && (
        <div className="flex items-center gap-2 text-sm">
          <span className="inline-flex items-center gap-1.5 rounded-full border border-brand-500/50 bg-brand-500/10 py-1 pl-3 pr-1 text-brand-200" data-testid="actor-filter">
            Performer: <b>{actor}</b>
            <button type="button" onClick={() => setFilter('actor', '', '')} className="inline-flex h-9 w-9 items-center justify-center rounded-full hover:bg-white/10" aria-label="Show all performers"><X className="h-3.5 w-3.5" /></button>
          </span>
          <a href={actorPath(actor)} target="_blank" rel="noopener noreferrer" className="inline-flex min-h-9 items-center gap-1 text-xs text-zinc-400 hover:text-white">Their page <ExternalLink className="h-3 w-3" /></a>
        </div>
      )}

      {needs === 'actors' && sort === 'low-engagement' && (
        <Alert kind="info">Review these actorless videos from lowest views and likes first. Select videos to remove them; nothing is deleted automatically.</Alert>
      )}
      {/* Phones: status, category and order live behind the filter button, so the list starts right under the search. */}
      {showFilters && (
        <div className="grid grid-cols-2 gap-2 md:hidden" data-testid="mobile-filters">
          <Select value={status} onChange={(e) => setFilter('status', e.target.value, 'all')} aria-label="Filter by status" className="col-span-2">
            <option value="all">All videos</option>
            <option value="published">Shown on the site</option>
            <option value="draft">Hidden</option>
            <option value="pinned">Trending</option>
          </Select>
          <Select value={category} onChange={(e) => setFilter('category', e.target.value, 'all')} aria-label="Filter by category">
            <option value="all">All categories</option>
            <option value="__none">No category</option>
            {(categories || []).map((c) => <option key={c.slug} value={c.slug}>{c.name}</option>)}
          </Select>
          <Select value={needs} onChange={(e) => setFilter('needs', e.target.value, '')} aria-label="Needs work" className="col-span-2">
            <option value="">Everything</option>
            <option value="category">Needs a category</option>
            <option value="picture">Needs an HD picture</option>
            <option value="actors">Needs names</option>
            <option value="tags">Needs tags</option>
            <option value="description">Needs a description</option>
          </Select>
          <Select value={sort} onChange={(e) => setFilter('sort', e.target.value, 'newest')} aria-label="Sort order">
            <option value="newest">Newest first</option>
            <option value="oldest">Oldest first</option>
            <option value="updated">Recently edited</option>
            <option value="views">Most viewed</option>
            <option value="low-engagement">Lowest interactions</option>
            <option value="likes">Most liked</option>
            <option value="source-views">Most viewed on its site</option>
            <option value="source-newest">Newest on its site</option>
            <option value="title">Title A–Z</option>
          </Select>
        </div>
      )}

      {selectionCount > 0 && (
        <div className="fixed inset-x-0 bottom-0 z-30 mb-0 flex flex-wrap items-center gap-2 border-t border-brand-500/40 bg-zinc-950 p-3 pb-[max(0.75rem,env(safe-area-inset-bottom))] shadow-2xl md:pb-3 md:sticky md:inset-x-auto md:bottom-auto md:top-14 md:mb-4 md:rounded-xl md:border md:shadow-lg lg:top-2 [&>*]:whitespace-nowrap" data-testid="bulk-bar">
          <span className="text-sm font-medium">{selectionCount.toLocaleString()} selected</span>
          {/* Delete sits next to the count so it is always visible on a phone (the bar wraps, it never scrolls off-screen). */}
          <Button variant="danger" loading={busyBulk} onClick={() => bulk('delete')}><Trash2 className="h-4 w-4" /> Delete</Button>
          <Button variant="secondary" loading={busyBulk} disabled={allMatching || selected.size > 100} onClick={improveSelectedThumbnails} title={allMatching ? 'Select up to 100 videos individually' : 'Find better images for selected low-resolution thumbnails'}>
            <ImageUp className="h-4 w-4" /> Improve thumbnails
          </Button>
          <Button variant="secondary" loading={busyBulk} onClick={() => bulk('publish')}>Show</Button>
          <Button variant="secondary" loading={busyBulk} onClick={() => bulk('unpublish')}>Hide</Button>
          <Button variant="secondary" loading={busyBulk} onClick={() => setListsOpen(true)} data-testid="bulk-tags"><Tags className="h-4 w-4" /> Tags &amp; names</Button>
          <details className="relative md:hidden">
            <summary className="flex h-11 cursor-pointer list-none items-center gap-1 rounded-lg bg-zinc-800 px-3 text-sm [&::-webkit-details-marker]:hidden">More <ChevronDown className="h-4 w-4" /></summary>
            <div className="absolute bottom-full left-0 z-40 mb-2 w-56 rounded-xl bg-zinc-950 p-1 shadow-2xl">
              <button type="button" className="w-full rounded-lg px-3 py-3 text-left text-sm hover:bg-zinc-900" onClick={(e) => { closeMenu(e); bulk('pin'); }}>Add to Trending</button>
              <button type="button" className="w-full rounded-lg px-3 py-3 text-left text-sm hover:bg-zinc-900" onClick={(e) => { closeMenu(e); bulk('unpin'); }}>Remove from Trending</button>
              {(categories || []).map((c) => (
                <button key={c.slug} type="button" className="w-full rounded-lg px-3 py-3 text-left text-sm hover:bg-zinc-900" onClick={(e) => { closeMenu(e); bulk('category', { category: c.slug }); }}>Move to {c.name}</button>
              ))}
            </div>
          </details>
          <span className="hidden gap-2 md:flex">
            <Button variant="secondary" loading={busyBulk} onClick={() => bulk('pin')}>Trending</Button>
            <Button variant="secondary" loading={busyBulk} onClick={() => bulk('unpin')}>Remove from Trending</Button>
          </span>
          <span className="hidden items-center gap-1 md:flex">
            <Select value={bulkCat} onChange={(e) => setBulkCat(e.target.value)} className="w-44" aria-label="Move to category">
              <option value="">Move to category…</option>
              <option value="__none">No category</option>
              {(categories || []).map((c) => <option key={c.slug} value={c.slug}>{c.name}</option>)}
            </Select>
            <Button variant="secondary" disabled={!bulkCat} loading={busyBulk} onClick={() => { bulk('category', { category: bulkCat === '__none' ? '' : bulkCat }); setBulkCat(''); }}>Move</Button>
          </span>
          <Button variant="ghost" className="md:ml-auto" onClick={() => { setSelected(new Set()); setAllMatching(false); }}>Clear</Button>
        </div>
      )}

      {/* Phones: a Material floating action button for the main job, out of the way of the select bar */}
      {!selectMode && selectionCount === 0 && createPortal(
        <button
          type="button"
          onClick={() => setEditing({ ...EMPTY })}
          data-testid="fab-add"
          className="ripple fixed bottom-[calc(20px+env(safe-area-inset-bottom))] right-4 z-30 flex h-14 items-center gap-2 rounded-2xl bg-brand-500 px-5 text-sm font-bold text-[var(--on-accent)] shadow-xl shadow-black/50 md:hidden"
        >
          <Plus className="h-6 w-6" strokeWidth={2.5} /> Add video
        </button>,
        document.body,
      )}

      {data && allOnPage && !allMatching && data.total > ids.length && (
        <Alert kind="info">
          All {ids.length} on this page are selected.{' '}
          <button type="button" className="font-semibold underline" onClick={() => setAllMatching(true)}>
            Select all {data.total.toLocaleString()} matching videos
          </button>
        </Alert>
      )}
      {allMatching && hasVideos && (
        <Alert kind="info">
          All {data?.total.toLocaleString()} matching videos are selected.{' '}
          <button type="button" className="font-semibold underline" onClick={() => setAllMatching(false)}>Undo</button>
        </Alert>
      )}
      {error && <Alert>{error}</Alert>}

      {loading && !data ? (
        <Spinner />
      ) : !data?.items.length ? (
        <Empty title={filtersActive ? 'No videos match these filters' : 'No videos yet'}>
          {!filtersActive && (
            <div className="mt-4 flex justify-center gap-2">
              <Link to="/admin/videos/scrape" className="inline-flex min-h-11 items-center rounded-lg bg-brand-500 px-4 text-sm font-semibold text-[var(--on-accent)] sm:min-h-9">Add from URL</Link>
              <Button variant="secondary" onClick={() => setEditing({ ...EMPTY })}>Add one video</Button>
            </div>
          )}
        </Empty>
      ) : (
        <>
        {/* Phones: a two-column video grid; tapping a card edits it, or selects it in select mode. */}
        <ul className={cx('grid grid-cols-2 gap-3 md:hidden', loading && 'opacity-60')} data-testid="admin-cards">
          {selectMode && (
            <li className="col-span-2 flex items-center justify-between px-1 text-sm text-zinc-400">
              <span>Tap videos to select</span>
              <span className="flex gap-3">
                <button type="button" className="font-medium text-brand-400" onClick={() => setSelected(new Set(ids))}>This page</button>
                {data.total > ids.length && <button type="button" className="font-medium text-brand-400" onClick={() => { setSelected(new Set(ids)); setAllMatching(true); }}>All {data.total.toLocaleString()}</button>}
              </span>
            </li>
          )}
          {data.items.map((r) => {
            const on = selected.has(r.id) || allMatching;
            return (
              <li
                key={r.id}
                className={cx('overflow-hidden rounded-2xl', on ? 'bg-brand-500/10' : 'bg-zinc-900/50')}
                data-testid="admin-card"
              >
                <button
                  type="button"
                  onClick={() => (selectMode ? toggle(r.id) : setEditing(r))}
                  className="ripple block w-full text-left"
                  aria-label={selectMode ? `Select ${r.title}` : `Edit ${r.title}`}
                >
                  <span className="relative block">
                    <Thumb src={r.thumbnailUrl} focus={r.thumbFocus} alt="" className={cx('aspect-video w-full rounded-none', !r.published && 'opacity-40 grayscale')} />
                    {selectMode && (
                      <span className={cx('absolute left-2 top-2 flex h-7 w-7 items-center justify-center rounded-full border-2 transition-colors', on ? 'border-brand-500 bg-brand-500 text-[var(--on-accent)]' : 'border-white bg-black/60')} aria-hidden>
                        {on && <Check className="h-3.5 w-3.5" strokeWidth={3} />}
                      </span>
                    )}
                    <HdBadge v={r} />
                    {r.duration && <span className="absolute bottom-1 right-1 on-media rounded bg-black/80 px-1 text-[10px] font-medium leading-4">{r.duration}</span>}
                  </span>
                  <span className="block min-w-0 p-2">
                    <span className={cx('line-clamp-2 block text-sm font-medium leading-snug', !r.published && 'text-zinc-400')}>{r.title}</span>
                    <span className="mt-1 block truncate text-xs text-zinc-500">
                      {!r.published && <span className="rounded bg-zinc-800 px-1.5 py-px font-medium text-zinc-300">Hidden</span>}
                      {r.featured && <span className="rounded bg-brand-500/15 px-1.5 py-px font-medium text-brand-300">Trending</span>}
                      <span>{formatViews(r.views)} views{r.actors?.length ? ` · ${r.actors.slice(0, 2).join(', ')}` : ' · No performers'}</span>
                    </span>
                  </span>
                </button>
              </li>
            );
          })}
        </ul>
        <div className={cx('hidden overflow-x-auto rounded-2xl bg-zinc-900/50 md:block', loading && 'opacity-60')}>
          <table className="w-full min-w-[760px] table-fixed text-left text-sm">
            <colgroup><col className="w-12" /><col /><col className="w-40" /><col className="w-24" /><col className="w-44" /><col className="w-36" /></colgroup>
            <thead className="border-b border-white/[.06] bg-zinc-900/50 text-xs uppercase tracking-wide text-zinc-500">
              <tr>
                <th className="w-10 px-4 py-3">
                  <input type="checkbox" aria-label="Select all on this page" className="h-6 w-6 accent-brand-500 sm:h-4 sm:w-4" checked={allOnPage} onChange={(e) => {
                    setAllMatching(false);
                    setSelected(e.target.checked ? new Set(ids) : new Set());
                  }} />
                </th>
                <th className="px-4 py-3 font-medium">Video</th>
                <th className="px-4 py-3 font-medium">Category</th>
                <th className="px-4 py-3 text-right font-medium">Views</th>
                <th className="px-4 py-3 font-medium">Status</th>
                <th className="px-4 py-3 text-right font-medium">Actions</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-white/[.06]">
              {data.items.map((r) => {
                const catName = (categories || []).find((c) => c.slug === r.category)?.name || r.category || '—';
                return (
                  <tr key={r.id} className={selected.has(r.id) || allMatching ? 'bg-brand-500/5' : 'hover:bg-zinc-900/40'} data-testid="admin-row">
                    <td className="px-4 py-3">
                      <input type="checkbox" aria-label={`Select ${r.title}`} className="h-6 w-6 accent-brand-500 sm:h-4 sm:w-4" checked={allMatching || selected.has(r.id)} onChange={() => toggle(r.id)} />
                    </td>
                    <td className="px-4 py-3">
                      <div className="flex min-w-0 items-center gap-3">
                        <span className="relative shrink-0">
                          <Thumb src={r.thumbnailUrl} focus={r.thumbFocus} alt="" className={cx('h-14 w-24 shrink-0 rounded-lg', !r.published && 'opacity-50 grayscale')} />
                          <HdBadge v={r} onClick={() => setFinding(r)} />
                        </span>
                        <div className="min-w-0">
                          <p className="line-clamp-1 font-medium" title={r.title}>{r.title}</p>
                          <p className="flex items-center gap-1 truncate text-xs text-zinc-500">
                            <a href={r.externalUrl} target="_blank" rel="noopener noreferrer" className="inline-flex items-center gap-0.5 hover:text-zinc-300">
                              {hostOf(r.externalUrl)} <ExternalLink className="h-3 w-3" />
                            </a>
                            {r.quality && <span className="rounded bg-zinc-800 px-1 text-[10px] text-zinc-300">{r.quality}</span>}
                            {r.duration && <span>· {r.duration}</span>}
                          </p>
                          {!!r.actors?.length && (
                            <p className="mt-0.5 flex flex-wrap gap-1" data-testid="row-actors">
                              {r.actors.slice(0, 4).map((a) => (
                                <button key={a} type="button" onClick={() => setFilter('actor', a, '')} className="rounded-full bg-zinc-900 px-2.5 py-1 text-[11px] text-zinc-300 hover:bg-brand-500/20 hover:text-brand-200" title={`Show videos with ${a}`}>{a}</button>
                              ))}
                              {r.actors.length > 4 && <span className="text-[11px] text-zinc-500">+{r.actors.length - 4}</span>}
                            </p>
                          )}
                        </div>
                      </div>
                    </td>
                    <td className="px-4 py-3">
                      <select
                        value={r.category || ''}
                        onChange={(e) => moveRow(r, e.target.value)}
                        aria-label={`Category of ${r.title}`}
                        title={catName}
                        data-testid="row-category"
                        className={cx('w-full max-w-full cursor-pointer truncate rounded-full border-0 bg-zinc-900 px-2.5 py-1 text-xs outline-none hover:bg-zinc-800 focus:ring-1 focus:ring-brand-500', r.category ? 'text-zinc-300' : 'text-amber-300/80')}
                      >
                        <option value="">No category</option>
                        {(categories || []).map((c) => <option key={c.slug} value={c.slug}>{c.name}</option>)}
                      </select>
                    </td>
                    <td className="px-4 py-3 text-right tabular-nums text-zinc-300">{formatViews(r.views)}</td>
                    <td className="px-4 py-3">
                      <div className="flex flex-wrap gap-1">
                        <button type="button" onClick={() => quick(r, r.published ? 'unpublish' : 'publish')} title={r.published ? 'Click to hide' : 'Click to show'} className="inline-flex min-h-9 items-center" aria-label={r.published ? `Hide ${r.title}` : `Show ${r.title}`}>
                          <Badge on={r.published} yes="Shown" no="Hidden" />
                        </button>
                        {r.featured && <span className="inline-flex items-center gap-1 rounded-full bg-brand-500/15 px-2 py-0.5 text-xs text-brand-300"><Star className="h-3 w-3 fill-current" /> Trending</span>}
                      </div>
                    </td>
                    <td className="px-4 py-3">
                      <div className="flex justify-end gap-0.5">
                        <Button variant="ghost" size="icon" onClick={() => quick(r, r.featured ? 'unpin' : 'pin')} aria-label={r.featured ? 'Remove from Trending' : 'Add to Trending'} title={r.featured ? 'Remove from Trending' : 'Add to Trending'}>
                          <Star className={cx('h-4 w-4', r.featured && 'fill-brand-400 text-brand-400')} />
                        </Button>
                        <Button variant="ghost" size="icon" className={r.thumbHd === false ? 'text-amber-300' : undefined} onClick={() => setFinding(r)} aria-label="Find a better picture" title="Find an HD picture" data-testid="find-image"><ImageUp className="h-4 w-4" /></Button>
                        <Button variant="ghost" size="icon" onClick={() => setEditing(r)} aria-label="Edit video" title="Edit"><Pencil className="h-4 w-4" /></Button>
                        <Button variant="ghost" size="icon" className="hover:text-red-400" onClick={() => remove(r)} aria-label="Delete video" title="Delete"><Trash2 className="h-4 w-4" /></Button>
                      </div>
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
        </>
      )}

      {data && data.pages > 1 && (
        <div className="flex flex-wrap items-center justify-between gap-3 text-sm">
          <div className="flex items-center gap-2">
            <span className="text-zinc-500">Show</span>
            <Select value={String(limit)} onChange={(e) => setFilter('limit', e.target.value, '25')} className="w-24" aria-label="Rows per page">
              {[10, 25, 50, 100].map((n) => <option key={n} value={n}>{n}</option>)}
            </Select>
          </div>
          <div className="flex items-center gap-2">
            <Button variant="secondary" disabled={page <= 1} onClick={() => setPage((p) => p - 1)}>Previous</Button>
            <span className="text-zinc-400">Page {data.page} of {data.pages}</span>
            <Button variant="secondary" disabled={page >= data.pages} onClick={() => setPage((p) => p + 1)}>Next</Button>
          </div>
        </div>
      )}

      <Modal open={!!editing} onClose={() => setEditing(null)} title={editing?.id ? 'Edit video' : 'Add video'} wide sheet>
        {editing && (
          <VideoForm
            key={editing.id || 'new'}
            initial={editing}
            categories={categories || []}
            onFindThumbnail={(video, onSaved) => {
              thumbSaved.current = onSaved;
              setFinding(video);
            }}
            onDelete={editing.id ? () => { const row = editing as Row; setEditing(null); remove(row); } : undefined}
            onPrev={prevRow ? () => setEditing(prevRow) : undefined}
            onNext={nextRow ? () => setEditing(nextRow) : undefined}
            position={editIndex >= 0 && data ? `${(data.page - 1) * limit + editIndex + 1} of ${data.total.toLocaleString()}` : undefined}
            onDone={(after) => {
              setEditing(after === 'next' && nextRow ? nextRow : null);
              reload();
            }}
          />
        )}
      </Modal>
    </div>
  );
}
