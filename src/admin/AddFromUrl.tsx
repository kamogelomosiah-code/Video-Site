import { useEffect, useMemo, useState } from 'react';
import { Link } from 'react-router-dom';
import { ArrowLeft, CheckCircle2, ExternalLink, Eye, Loader2, Plus, Search, Sparkles, Star, Tag } from 'lucide-react';
import type { Category } from '../../shared/types';
import { normalizeVideo, slugify } from '../../shared/video';
import { api } from '../lib/api';
import { usePageTitle } from '../lib/settings';
import { useFetch } from '../lib/utils';
import { Thumb } from '../components/Media';
import { Alert, Button, Input, Select, Textarea, Toggle, cx, useToast } from '../components/ui';
import { formatViews } from '../lib/utils';
import { ChipsInput, useNames } from './ChipsInput';

interface Scraped { title: string; link: string; thumbnail?: string; description?: string; duration?: number | string; tags?: string[]; creator?: string; exists?: boolean; suggested?: Suggestion | null; candidates?: { slug: string; name: string; isNew?: boolean }[]; maybe?: boolean; people?: string[]; genres?: string[]; text?: string;
  thumbnails?: string[]; uploadDate?: string; sourceViews?: number; sourceRating?: number; quality?: string; studio?: string }
type Suggestion = { slug: string; name: string; confidence: number; reasons: string[]; isNew?: boolean; also?: string[] };
type Result = { url: string; ok: true; source: string; videos: Scraped[]; via?: string[]; pages?: string[] } | { url: string; ok: false; error: string };
type EpornerResult = { ok: true; videos: Scraped[]; page: number; totalPages: number; totalCount: number };
type EpornerCategory = { name: string; slug: string };
type Row = Scraped & { key: string; selected: boolean; category: string; from: string; order: number };

/** How much a found video tells us (a picture, names, tags, description, numbers from its site). */
const richness = (r: Scraped) => (r.thumbnail ? 2 : 0) + (r.people?.length ? 2 : 0) + Math.min(3, (r.tags?.length || 0) + (r.genres?.length || 0)) + (r.description ? 1 : 0) + (r.duration ? 1 : 0) + (r.sourceViews ? 1 : 0) + (r.uploadDate ? 1 : 0) + (r.studio ? 1 : 0) + (r.quality ? 1 : 0);

const host = (u: string) => {
  try {
    return new URL(u).hostname.replace(/^www\./, '');
  } catch {
    return u;
  }
};
const fmt = (d?: number | string) => {
  if (typeof d !== 'number') return d || '';
  return `${Math.floor(d / 60)}:${String(d % 60).padStart(2, '0')}`;
};

export default function AddFromUrl() {
  usePageTitle('Admin · Add from URL');
  const { toast } = useToast();
  const { data: categories, reload: reloadCategories } = useFetch(() => api.get<Category[]>('/admin/categories'), []);
  const { data: epornerCategories } = useFetch(() => api.get<{ items: EpornerCategory[] }>('/admin/videos/eporner/categories').then((r) => r.items).catch(() => [] as EpornerCategory[]), []);
  const [sourceMode, setSourceMode] = useState<'url' | 'eporner'>('url');
  const [text, setText] = useState('');
  const [epornerQuery, setEpornerQuery] = useState('');
  const [bulkCategories, setBulkCategories] = useState<string[]>([]);
  const [bulkActors, setBulkActors] = useState<string[]>([]);
  const [bulkLoaded, setBulkLoaded] = useState(false);
  const [epornerOrder, setEpornerOrder] = useState('latest');
  const [epornerPage, setEpornerPage] = useState(1);
  const [epornerTotalPages, setEpornerTotalPages] = useState(1);
  const [epornerTotalCount, setEpornerTotalCount] = useState(0);
  const [sourceCategory, setSourceCategory] = useState('');
  const [sourceActor, setSourceActor] = useState('');
  const [busy, setBusy] = useState(false);
  const [rows, setRows] = useState<Row[]>([]);
  const [errors, setErrors] = useState<{ url: string; error: string }[]>([]);
  const [error, setError] = useState('');
  const [categoryImportStatus, setCategoryImportStatus] = useState('');
  const [saving, setSaving] = useState(false);
  const [scan, setScan] = useState(true);
  const [details, setDetails] = useState(true);
  const [onlyUnsorted, setOnlyUnsorted] = useState(false);
  const [filter, setFilter] = useState('');
  const [order, setOrder] = useState<'found' | 'details' | 'views' | 'newest' | 'uncategorised'>('found');
  const names = useNames();
  const [done, setDone] = useState<{ created: number; skipped: number; failed: number } | null>(null);
  const [via, setVia] = useState<string[]>([]);
  const [elapsed, setElapsed] = useState(0);
  useEffect(() => {
    if (!busy) return;
    const t0 = Date.now();
    setElapsed(0);
    const id = setInterval(() => setElapsed(Math.round((Date.now() - t0) / 1000)), 1000);
    return () => clearInterval(id);
  }, [busy]);

  const urls = useMemo(() => [...new Set(text.split(/[\s,]+/).map((u) => u.trim()).filter(Boolean))], [text]);

  const fetchAll = async () => {
    setBusy(true);
    setError('');
    setDone(null);
    try {
      let results: Result[];
      if (scan) {
        // Scan only each submitted page for every video listed on it.
        results = await Promise.all(urls.slice(0, 10).map((url) => api.post<Result>('/admin/videos/scan', { url, details }).catch((x: any) => ({ url, ok: false as const, error: x.message }))));
      } else {
        results = (await api.post<{ results: Result[] }>('/admin/videos/scrape', { urls: urls.slice(0, 25) })).results;
        // Suggest where each one goes.
        const all = results.flatMap((r) => (r.ok ? r.videos : []));
        if (all.length) {
          const { suggestions, candidates: cands } = await api.post<{ suggestions: (Suggestion | null)[]; candidates?: { slug: string; name: string }[][] }>('/admin/videos/suggest-categories', { videos: all }).catch(() => ({ suggestions: [] as (Suggestion | null)[], candidates: [] as { slug: string; name: string }[][] }));
          let i = 0;
          for (const r of results) if (r.ok) for (const v of r.videos) { v.suggested = suggestions[i] ?? null; v.candidates = cands?.[i]; i++; }
        }
      }
      const found: Row[] = [];
      const bad: { url: string; error: string }[] = [];
      for (const r of results) {
        if (r.ok) r.videos.forEach((v, i) => found.push({ ...v, key: `${r.url}#${i}`, selected: !v.exists && !v.maybe, category: v.suggested?.slug || '', from: r.url, order: found.length }));
        else bad.push({ url: r.url, error: r.error });
      }
      setRows(found);
      setErrors(bad);
      setVia([...new Set(results.flatMap((r) => (r.ok ? r.via || [] : [])))]);
      if (!found.length && !bad.length) setError('Nothing found.');
    } catch (x: any) {
      setError(x.message);
    } finally {
      setBusy(false);
    }
  };

  const searchEporner = async (page: number) => {
    setBusy(true);
    setError('');
    setCategoryImportStatus('');
    setDone(null);
    try {
      const result = await api.post<EpornerResult>('/admin/videos/eporner/search', {
        query: epornerQuery.trim(),
        order: epornerOrder,
        page,
      });
      const newRows = result.videos.map((v, i) => ({
        ...v,
        key: `eporner:${v.link}`,
        selected: false,
        category: v.suggested?.slug || '',
        from: v.link,
        order: (page - 1) * 50 + i,
      }));
      setRows((current) => {
        const merged = page === epornerPage + 1 ? [...current, ...newRows] : newRows;
        return [...new Map(merged.map((row) => [row.key, row])).values()];
      });
      setErrors([]);
      setVia(['Eporner official API']);
      setEpornerPage(result.page);
      setEpornerTotalPages(result.totalPages);
      setEpornerTotalCount(result.totalCount);
      setBulkLoaded(false);
      setSourceCategory('');
      setSourceActor('');
      if (!result.videos.length) setError('No videos found on this Eporner API page.');
    } catch (x: any) {
      setError(x.message);
    } finally {
      setBusy(false);
    }
  };

  const searchEpornerBulk = async (page = 1) => {
    const terms = bulkActors;
    if (!terms.length) return setError('Enter one or more Eporner performer names first.');
    if (terms.length > 8) return setError('Fetch videos for at most 8 performers at once.');
    setBusy(true);
    setError('');
    setCategoryImportStatus('');
    setDone(null);
    const fetched: Row[] = [];
    const failed: string[] = [];
    let totalCount = 0;
    let totalPages = 1;
    try {
      for (const [index, actor] of terms.entries()) {
        try {
          const result = await api.post<EpornerResult>('/admin/videos/eporner/search', {
            query: epornerQuery.trim(),
            actor,
            order: epornerOrder,
            page,
          });
          totalCount += result.totalCount;
          totalPages = Math.max(totalPages, result.totalPages);
          result.videos.forEach((v, i) => fetched.push({
            ...v,
            key: `eporner:${v.link}`,
            selected: false,
            category: v.suggested?.slug || '',
            from: v.link,
            order: (page - 1) * 50 + index * 50 + i,
          }));
        } catch (e: any) {
          failed.push(`${actor}: ${e.message}`);
        }
      }
      const merged = new Map<string, Row>();
      const startingRows = page === 1 ? rows.filter((row) => !row.key.startsWith('eporner:')) : rows;
      for (const row of [...startingRows, ...fetched]) {
        const old = merged.get(row.key);
        merged.set(row.key, old ? {
          ...old,
          people: [...new Set([...(old.people || []), ...(row.people || [])])],
          genres: [...new Set([...(old.genres || []), ...(row.genres || [])])],
          tags: [...new Set([...(old.tags || []), ...(row.tags || [])])],
          thumbnails: [...new Set([...(old.thumbnails || []), ...(row.thumbnails || [])])],
          selected: old.selected || row.selected,
          category: old.category || row.category,
        } : row);
      }
      setRows([...merged.values()]);
      setErrors(failed.map((message) => ({ url: 'Eporner API', error: message })));
      setVia(['Eporner official API']);
      setEpornerPage(page);
      setEpornerTotalPages(totalPages);
      setEpornerTotalCount(totalCount);
      setBulkLoaded(true);
      if (!fetched.length && !failed.length) setError('No videos found for those performers on this Eporner API page.');
    } catch (e: any) {
      setError(e.message || 'Bulk Eporner search failed.');
    } finally {
      setBusy(false);
    }
  };

  const importEpornerCategories = async () => {
    if (!bulkCategories.length || busy) return;
    setBusy(true);
    setError('');
    setCategoryImportStatus('');
    let created = 0;
    let skipped = 0;
    const failed: string[] = [];
    const existing = new Set((categories || []).map((category) => category.slug.toLowerCase()));
    let nextOrder = Math.max(0, ...(categories || []).map((category) => category.order || 0)) + 1;
    try {
      for (const name of bulkCategories) {
        const source = epornerCategories?.find((category) => category.name === name);
        const slug = slugify(name);
        if (existing.has(slug.toLowerCase())) { skipped++; continue; }
        try {
          await api.post('/admin/categories', {
            name,
            tags: [...new Set([name.toLowerCase(), source?.slug || slug])],
            active: true,
            order: nextOrder++,
          });
          existing.add(slug.toLowerCase());
          created++;
        } catch (e: any) {
          failed.push(`${name}: ${e.message}`);
        }
      }
      await reloadCategories();
      setBulkCategories([]);
      setCategoryImportStatus(`Added ${created} categor${created === 1 ? 'y' : 'ies'}${skipped ? ` · skipped ${skipped} already on the site` : ''}${failed.length ? ` · ${failed.length} failed` : ''}.`);
      if (failed.length) setErrors(failed.map((message) => ({ url: 'Eporner categories', error: message })));
      else setErrors([]);
    } catch (e: any) {
      setError(e.message || 'Could not import Eporner categories.');
    } finally {
      setBusy(false);
    }
  };

  const update = (key: string, patch: Partial<Row>) => setRows((rs) => rs.map((r) => (r.key === key ? { ...r, ...patch } : r)));
  const checked = rows.filter((r) => r.selected);
  const sourceCategories = [...new Set(rows.flatMap((r) => r.genres || []))].sort((a, b) => a.localeCompare(b));
  const sourceActors = [...new Set(rows.flatMap((r) => r.people || []))].sort((a, b) => a.localeCompare(b));
  const shown = rows
    .filter((r) => (!onlyUnsorted || !r.category)
      && (!filter || `${r.title} ${r.creator || ''} ${r.studio || ''} ${(r.people || []).join(' ')} ${(r.genres || []).join(' ')} ${(r.tags || []).join(' ')} ${r.link}`.toLowerCase().includes(filter.toLowerCase()))
      && (!sourceCategory || r.genres?.includes(sourceCategory))
      && (!sourceActor || r.people?.includes(sourceActor)))
    .sort((a, b) =>
      order === 'details' ? richness(b) - richness(a) || a.order - b.order
      : order === 'views' ? (b.sourceViews || 0) - (a.sourceViews || 0) || a.order - b.order
      : order === 'newest' ? String(b.uploadDate || '').localeCompare(String(a.uploadDate || '')) || a.order - b.order
      : order === 'uncategorised' ? Number(!!a.category) - Number(!!b.category) || a.order - b.order
      : a.order - b.order);
  const selectShown = (on: boolean) => {
    const keys = new Set(shown.map((r) => r.key));
    setRows((rs) => rs.map((r) => (keys.has(r.key) ? { ...r, selected: on && !r.exists } : r)));
  };
  const problems = new Map(rows.map((r) => {
    const n = normalizeVideo({ ...r, category: r.category });
    return [r.key, n.ok ? '' : n.error];
  }));

  const add = async () => {
    setSaving(true);
    setError('');
    try {
      // Performers go in as names (each gets a page); the source site's own labels are kept as tags for search and categories.
      // A new category is sent by its name (e.g. "MILF") so it is created with the right spelling.
      const items = checked.filter((r) => !problems.get(r.key)).map(({ key, selected, from, exists, suggested, candidates, maybe, people, genres, text, order: _o, uploadDate, ...v }) => ({
        ...v,
        sourceDate: uploadDate,
        // Every picture found for it is kept, so a better one can be chosen later in the picture editor.
        thumbnails: (v.thumbnails || []).filter((u) => u !== v.thumbnail),
        category: newCats.has(v.category) ? newCats.get(v.category)! : v.category,
        actors: people || [],
        // The other categories it clearly fits go in as tags, so it is listed on those pages too.
        tags: [...new Set([...(v.tags || []), ...(genres || []), ...(suggested && suggested.slug === v.category ? (suggested.also || []).map((a) => a.toLowerCase()) : [])].map((t) => t.trim()).filter(Boolean))].slice(0, 40),
      }));
      const usesNew = items.some((it) => [...newCats.values()].includes(it.category));
      const r = await api.post<{ created: number; skipped: number; failedCount: number }>('/admin/videos/import', { items, mode: 'skip', createCategories: usesNew, batchStart: Date.now() });
      setDone({ created: r.created, skipped: r.skipped, failed: r.failedCount });
      toast(`Added ${r.created} video${r.created === 1 ? '' : 's'}${r.skipped ? ` · ${r.skipped} already on the site` : ''}`);
      setRows((rs) => rs.filter((x) => !x.selected));
    } catch (x: any) {
      setError(x.message);
    } finally {
      setSaving(false);
    }
  };

  const STEPS = ['the submitted page', 'JavaScript-loaded content', 'each video’s details'];
  const stepNow = Math.min(STEPS.length - 1, Math.floor(elapsed / 6));
  // Well-known genres the site has no category for yet, suggested for some videos: offered as "(new)" and
  // created when those videos are added.
  const newCats = new Map<string, string>();
  for (const r of rows) {
    if (r.suggested?.isNew) newCats.set(r.suggested.slug, r.suggested.name);
    for (const c of r.candidates || []) if (c.isNew) newCats.set(c.slug, c.name);
  }
  for (const c of categories || []) newCats.delete(c.slug);
  const catOptions = [
    ...(categories || []).map((c) => <option key={c.slug} value={c.slug}>{c.name}</option>),
    ...[...newCats].map(([slug, name]) => <option key={`new-${slug}`} value={slug}>{name} (new)</option>),
  ];

  return (
    <div className="mx-auto max-w-5xl space-y-5 pb-24">
      <Link to="/admin/videos" className="inline-flex min-h-11 items-center gap-1 text-sm text-zinc-400 hover:text-white sm:min-h-9"><ArrowLeft className="h-4 w-4" /> Back to videos</Link>
      <div>
        <h1 className="text-2xl font-bold">Add from URL</h1>
        <p className="mt-1 max-w-3xl text-sm text-zinc-400">
          Import links from a page or search Eporner’s official API. Review the categories and performers before anything is added.
        </p>
      </div>

      <div className="flex gap-2" role="tablist" aria-label="Video source">
        <button type="button" role="tab" aria-selected={sourceMode === 'url'} onClick={() => setSourceMode('url')} className={cx('min-h-11 rounded-xl px-4 text-sm font-semibold', sourceMode === 'url' ? 'bg-brand-500 text-[var(--on-accent)]' : 'bg-zinc-900 text-zinc-300')}>From links</button>
        <button type="button" role="tab" aria-selected={sourceMode === 'eporner'} onClick={() => setSourceMode('eporner')} className={cx('min-h-11 rounded-xl px-4 text-sm font-semibold', sourceMode === 'eporner' ? 'bg-brand-500 text-[var(--on-accent)]' : 'bg-zinc-900 text-zinc-300')}>Eporner API</button>
      </div>

      {sourceMode === 'url' ? <section className="space-y-4 rounded-2xl bg-zinc-900/50 p-4 sm:p-6">
        <label className="block space-y-1.5">
          <span className="block text-sm font-medium text-zinc-300">Links <span className="font-normal text-zinc-500">· one per line</span></span>
          <Textarea rows={4} value={text} onChange={(e) => setText(e.target.value)} placeholder={'https://www.example.com/watch/123\nhttps://www.example.com/videos'} className="font-mono text-xs sm:text-sm" spellCheck={false} />
        </label>
        <div className="grid gap-3 lg:grid-cols-2">
          <span data-testid="scan-mode-wrap"><Toggle label="Find every video on the page" hint="Reads all video links shown on this page only. Off: read each link as one video." checked={scan} onChange={setScan} /></span>
          {scan && <Toggle label="Open each video’s page" hint="Reads tags, people, captions and the full-size picture. Better categories; a little slower." checked={details} onChange={setDetails} />}
        </div>
        <div className="flex flex-col gap-3 border-t border-white/[.06] pt-4 sm:flex-row sm:items-center">
          <Button onClick={fetchAll} loading={busy} disabled={!urls.length} data-testid="fetch-urls" className="w-full sm:w-auto">
            {!busy && <Search className="h-4 w-4" />} {busy ? 'Searching…' : scan ? 'Find videos' : 'Read details'}{urls.length > 1 ? ` (${Math.min(urls.length, scan ? 10 : 25)} links)` : ''}
          </Button>
          {urls.length > (scan ? 10 : 25) && <span className="text-xs text-amber-300">Only the first {scan ? 10 : 25} links are read.</span>}
          {busy && scan && (
            <span className="flex items-center gap-2 text-xs text-zinc-400" role="status" data-testid="scan-progress">
              <Loader2 className="h-3.5 w-3.5 animate-spin" /> Checking {STEPS[stepNow]}… {elapsed}s <span className="hidden text-zinc-600 sm:inline">(big sites can take up to 2 minutes)</span>
            </span>
          )}
        </div>
        {error && <Alert>{error}</Alert>}
        {errors.length > 0 && (
          <Alert>
            Couldn't read {errors.length} link{errors.length === 1 ? '' : 's'}:
            <ul className="mt-1 list-disc pl-4" data-testid="scrape-errors">
              {errors.map((e) => <li key={e.url}><span className="break-all">{e.url}</span> — {e.error}</li>)}
            </ul>
          </Alert>
        )}
      </section> : (
        <section className="space-y-4 rounded-2xl bg-zinc-900/50 p-4 sm:p-6">
          <p className="text-sm text-zinc-400">
            Search one page at a time (up to 50 videos), or enter an 11-character video ID to look up one item. Add source categories to your site or find videos that Eporner lists under selected performers. Only links and metadata are imported, never video files.
          </p>
          <div className="grid gap-3 sm:grid-cols-2">
            <Input value={epornerQuery} onChange={(e) => setEpornerQuery(e.target.value)} onKeyDown={(e) => { if (e.key === 'Enter') { e.preventDefault(); void searchEporner(1); } }} maxLength={100} placeholder="Search words or video ID (blank = latest)" aria-label="Search Eporner" />
            <Select value={epornerOrder} onChange={(e) => setEpornerOrder(e.target.value)} aria-label="Eporner sort order">
              <option value="latest">Latest</option>
              <option value="most-popular">Most popular</option>
              <option value="top-weekly">Top this week</option>
              <option value="top-monthly">Top this month</option>
              <option value="top-rated">Top rated</option>
              <option value="longest">Longest</option>
              <option value="shortest">Shortest</option>
            </Select>
          </div>
          <div className="grid gap-3 rounded-xl bg-zinc-950/60 p-3 sm:grid-cols-2">
            <fieldset className="min-w-0 space-y-2 text-sm">
              <legend className="font-medium">Import Eporner categories</legend>
              <div className="flex max-h-48 flex-wrap gap-2 overflow-y-auto">
                {(epornerCategories || []).filter((c) => !/teen/i.test(c.name)).map((c) => {
                  const on = bulkCategories.includes(c.name);
                  return (
                    <button key={c.slug} type="button" aria-pressed={on}
                      onClick={() => setBulkCategories((list) => on ? list.filter((n) => n !== c.name) : list.length < 8 ? [...list, c.name] : list)}
                      className={`min-h-10 rounded-full border px-4 ${on ? 'border-rose-500 bg-rose-500 text-black' : 'border-zinc-800 bg-zinc-950'}`}>
                      {c.name}
                    </button>
                  );
                })}
              </div>
              <span className="block text-xs text-zinc-500">Tap to select up to 8 categories, then add them to your site. {bulkCategories.length} selected.</span>
              <Button variant="secondary" onClick={() => void importEpornerCategories()} loading={busy} disabled={!bulkCategories.length} data-testid="import-eporner-categories">
                Add selected categories
              </Button>
            </fieldset>
            <div className="space-y-1.5">
              <span className="text-sm font-medium">Find videos by performers</span>
              <ChipsInput value={bulkActors} onChange={setBulkActors} suggestions={names?.actors} label="Performers to fetch from Eporner" placeholder="Type a name and press Enter" testId="eporner-bulk-actors" max={8} />
              <p className="text-xs text-zinc-500">Results are checked against Eporner’s performer metadata before they’re shown. Add up to 8 names.</p>
            </div>
          </div>
          <div className="flex flex-wrap items-center gap-3">
            <Button onClick={() => void searchEporner(1)} loading={busy} data-testid="search-eporner"><Search className="h-4 w-4" /> Search Eporner</Button>
            <Button variant="secondary" onClick={() => void searchEpornerBulk()} loading={busy} disabled={!bulkActors.length} data-testid="bulk-search-eporner">
              Fetch videos by selected performers
            </Button>
            {epornerTotalCount > 0 && <span className="text-sm text-zinc-400">{rows.length.toLocaleString()} loaded · {epornerTotalCount.toLocaleString()} matching videos{bulkLoaded ? ` · page ${epornerPage} of ${epornerTotalPages} per selection` : ` · page ${epornerPage} of ${epornerTotalPages}`}</span>}
            <div className="ml-auto flex gap-2">
              <Button variant="secondary" disabled={busy || epornerPage <= 1} onClick={() => bulkLoaded ? void searchEpornerBulk(epornerPage - 1) : void searchEporner(epornerPage - 1)}>Previous</Button>
              <Button variant="secondary" disabled={busy || epornerPage >= epornerTotalPages} onClick={() => bulkLoaded ? void searchEpornerBulk(epornerPage + 1) : void searchEporner(epornerPage + 1)}>Load next 50</Button>
            </div>
          </div>
          {categoryImportStatus && <Alert kind="success">{categoryImportStatus}</Alert>}
          {error && <Alert>{error}</Alert>}
          {errors.length > 0 && <Alert kind="info"><ul>{errors.map((e) => <li key={e.error}>{e.error}</li>)}</ul></Alert>}
          <p className="text-xs text-zinc-500">Choose videos to import after reviewing their source categories and performers. See the <a className="underline hover:text-zinc-300" href="https://www.eporner.com/api/v2/#terms" target="_blank" rel="noopener noreferrer">Eporner API terms</a>.</p>
        </section>
      )}

      {rows.length > 0 && (
        <section className="overflow-hidden rounded-2xl bg-zinc-900/50">
          <div className="space-y-3 border-b border-white/[.06] p-4 sm:p-5">
            <div className="flex flex-wrap items-baseline justify-between gap-2">
              <h2 className="text-lg font-semibold" data-testid="found-count">Found {rows.length} video{rows.length === 1 ? '' : 's'}</h2>
              {via.length > 0 && <p className="text-xs text-zinc-500">Found using: {via.join(', ')}</p>}
            </div>
            <div className="flex flex-col gap-2 md:flex-row md:items-center">
              <div className="relative flex-1">
                <Search className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-zinc-500" />
                <Input value={filter} onChange={(e) => setFilter(e.target.value)} placeholder="Filter found videos…" className="pl-9" aria-label="Filter found videos" />
              </div>
              <Select value={order} onChange={(e) => setOrder(e.target.value as typeof order)} className="md:w-52" aria-label="Order of found videos" data-testid="found-order">
                <option value="found">As found</option>
                <option value="details">Most details first</option>
                <option value="views">Most viewed on its site</option>
                <option value="newest">Newest on its site</option>
                <option value="uncategorised">Needs a category first</option>
              </Select>
              {sourceMode === 'eporner' && sourceCategories.length > 0 && (
                <Select value={sourceCategory} onChange={(e) => setSourceCategory(e.target.value)} className="md:w-52" aria-label="Filter by Eporner category">
                  <option value="">All source categories</option>
                  {sourceCategories.map((name) => <option key={name} value={name}>{name}</option>)}
                </Select>
              )}
              {sourceMode === 'eporner' && sourceActors.length > 0 && (
                <Select value={sourceActor} onChange={(e) => setSourceActor(e.target.value)} className="md:w-52" aria-label="Filter by Eporner performer">
                  <option value="">All source performers</option>
                  {sourceActors.map((name) => <option key={name} value={name}>{name}</option>)}
                </Select>
              )}
              <Select value="" onChange={(e) => setRows((rs) => rs.map((r) => (r.selected ? { ...r, category: e.target.value === '__none' ? '' : e.target.value } : r)))} className="md:w-56" aria-label="Category for all selected">
                <option value="">Set category for selected…</option>
                <option value="__none">No category</option>
                {catOptions}
              </Select>
            </div>
            <div className="flex flex-wrap items-center gap-2 text-xs">
              <button type="button" className="inline-flex min-h-11 items-center rounded-full bg-zinc-900/50 px-4 hover:bg-zinc-900 sm:min-h-9 sm:px-3" onClick={() => selectShown(true)} data-testid="select-all">Select all</button>
              <button type="button" className="inline-flex min-h-11 items-center rounded-full bg-zinc-900/50 px-4 hover:bg-zinc-900 sm:min-h-9 sm:px-3" onClick={() => selectShown(false)} data-testid="select-none">Select none</button>
              <label className="flex items-center min-h-9 gap-1.5 rounded-full bg-zinc-900/50 px-3 text-zinc-400"><input type="checkbox" className="accent-brand-500" checked={onlyUnsorted} onChange={(e) => setOnlyUnsorted(e.target.checked)} data-testid="only-unsorted" /> Needs a category ({rows.filter((r) => !r.category).length})</label>
            </div>
          </div>
          {!shown.length && <p className="p-5 text-sm text-zinc-500">No found videos match “{filter}”.</p>}
          <ul className="divide-y divide-white/[.06]" data-testid="scraped-rows">
            {shown.map((r) => (
              <li key={r.key} className={cx('grid grid-cols-[auto_1fr] gap-3 p-4 transition-colors sm:grid-cols-[auto_auto_1fr] sm:p-5', r.selected ? 'bg-brand-500/[.04]' : '')}>
                <input type="checkbox" className="mt-2 h-6 w-6 accent-brand-500 sm:h-4 sm:w-4" disabled={r.exists} checked={r.selected} onChange={(e) => update(r.key, { selected: e.target.checked })} aria-label={`Include ${r.title}`} />
                <div className="col-start-2 space-y-1.5 sm:col-start-auto sm:w-40">
                  <a href={r.link} target="_blank" rel="noopener noreferrer" className="relative block" title="Open the original">
                    <Thumb src={r.thumbnail} alt="" className="aspect-video w-full rounded-xl sm:h-24 sm:w-40" />
                    {r.duration ? <span className="on-media absolute bottom-1.5 right-1.5 rounded bg-black/80 px-1.5 text-[11px] font-medium">{fmt(r.duration)}</span> : null}
                    {r.quality && <span className="absolute left-1.5 top-1.5 rounded bg-emerald-500/90 px-1 text-[10px] font-bold leading-4 text-black">{r.quality}</span>}
                  </a>
                  {(r.thumbnails?.length || 0) > 0 && (
                    <div className="flex gap-1 overflow-x-auto pb-0.5" data-testid="picture-strip" aria-label="Other pictures found">
                      {[r.thumbnail, ...(r.thumbnails || [])].filter((u, i, a): u is string => !!u && a.indexOf(u) === i).slice(0, 6).map((u) => (
                        <button key={u} type="button" onClick={() => update(r.key, { thumbnail: u })} title="Use this picture" className={cx('shrink-0 overflow-hidden rounded ring-1', u === r.thumbnail ? 'ring-2 ring-brand-500' : 'ring-white/10 hover:ring-brand-400')}>
                          <img src={u} alt="" loading="lazy" referrerPolicy="no-referrer" className="h-7 w-12 object-cover" />
                        </button>
                      ))}
                    </div>
                  )}
                </div>
                <div className="col-start-2 min-w-0 space-y-2 sm:col-start-auto">
                  <Input value={r.title} onChange={(e) => update(r.key, { title: e.target.value })} aria-label="Title" className="font-medium" />
                  <div className="flex flex-wrap items-center gap-x-2 gap-y-1 text-xs text-zinc-500">
                    <a href={r.link} target="_blank" rel="noopener noreferrer" className="inline-flex items-center gap-1 hover:text-zinc-300">{host(r.link)} <ExternalLink className="h-3 w-3" /></a>
                    <span>· {(() => { try { return new URL(r.link).hostname.replace(/^(www|m|mobile)\./, ''); } catch { return ''; } })()}</span>
                    {r.exists && <span className="rounded-full bg-zinc-800 px-2 py-0.5 text-zinc-300">Already on the site</span>}
                    {r.maybe && <span className="rounded-full bg-zinc-800 px-2 py-0.5 text-zinc-400" title="Found in a grid of similar links; it may not be a video">Maybe not a video</span>}
                    {r.studio && <span data-testid="found-studio">· {r.studio}</span>}
                    {!!r.sourceViews && <span className="inline-flex items-center gap-0.5"><Eye className="h-3 w-3" />{formatViews(r.sourceViews)}</span>}
                    {!!r.sourceRating && <span className="inline-flex items-center gap-0.5"><Star className="h-3 w-3" />{Math.round(r.sourceRating)}%</span>}
                    {r.uploadDate && <span>· {String(r.uploadDate).slice(0, 10)}</span>}
                  </div>
                  {(r.genres?.length || r.tags?.length) ? (
                    <div className="flex flex-wrap gap-1.5 text-[11px]" data-testid="found-meta">
                      {[...new Set([...(r.genres || []), ...(r.tags || [])])].slice(0, 8).map((g) => <span key={g} className="inline-flex items-center gap-1 rounded-full bg-zinc-900 px-2 py-0.5 text-zinc-300"><Tag className="h-3 w-3" />{g}</span>)}
                    </div>
                  ) : null}
                  <ChipsInput value={r.people || []} onChange={(people) => update(r.key, { people })} suggestions={names?.actors} label={`Performers in ${r.title}`} placeholder="Add performers (Enter after each)" testId="found-people" max={20} />
                  <div className="flex flex-col gap-2 sm:flex-row sm:items-center">
                    <Select value={r.category} onChange={(e) => update(r.key, { category: e.target.value })} className="py-2 text-sm sm:w-52" aria-label="Category">
                      <option value="">No category</option>
                      {catOptions}
                    </Select>
                    {r.suggested && r.category === r.suggested.slug && (
                      <span className="inline-flex items-center gap-1 text-xs text-brand-300" title={r.suggested.reasons.join(', ')} data-testid="auto-cat"><Sparkles className="h-3.5 w-3.5" /> Picked automatically{r.suggested.reasons[0] ? `: ${r.suggested.reasons[0]}` : ''}{r.suggested.isNew ? ' · new category' : ''}{r.suggested.also?.length ? ` · also ${r.suggested.also.join(', ')}` : ''}</span>
                    )}
                    {!r.category && !r.exists && (
                      <span className="flex flex-wrap items-center gap-1.5 text-xs text-amber-300" data-testid="not-sure">
                        {r.candidates?.length ? 'Not sure. Maybe:' : 'Not sure of the category'}
                        {r.candidates?.map((c) => <button key={c.slug} type="button" className="rounded-full border border-amber-500/40 px-2 py-0.5 hover:bg-amber-500/10" onClick={() => update(r.key, { category: c.slug })}>{c.name}{c.isNew ? ' (new)' : ''}</button>)}
                      </span>
                    )}
                  </div>
                  {problems.get(r.key) && <p className="text-xs text-red-300">{problems.get(r.key)}</p>}
                </div>
              </li>
            ))}
          </ul>
        </section>
      )}

      {rows.length > 0 && (
        <div className="sticky bottom-[calc(80px+env(safe-area-inset-bottom))] z-20 flex flex-col gap-2 rounded-2xl bg-zinc-950 p-3 shadow-2xl shadow-black/40 sm:flex-row sm:items-center sm:justify-between md:bottom-4">
          <span className="text-sm text-zinc-400">{checked.length} selected · videos already on the site are skipped</span>
          <Button onClick={add} loading={saving} disabled={!checked.length} data-testid="add-scraped" className="w-full sm:w-auto"><Plus className="h-4 w-4" /> Add {checked.length} video{checked.length === 1 ? '' : 's'}</Button>
        </div>
      )}

      {done && (
        <Alert kind="success">
          <span className="inline-flex items-center gap-1.5"><CheckCircle2 className="h-4 w-4" /> Added {done.created}.</span> {done.skipped > 0 && `${done.skipped} were already on the site. `}
          {done.failed > 0 && `${done.failed} had problems. `}
          {done.created > 0 && 'Their pictures are being made HD in the background (replaced with the best pornpics.com match when they can\'t be). '}
          <Link to="/admin/videos" className="underline">View videos</Link>
        </Alert>
      )}
    </div>
  );
}
