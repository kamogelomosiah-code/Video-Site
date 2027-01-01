import { useEffect, useMemo, useRef, useState } from 'react';
import { Check, ChevronLeft, ChevronRight, Loader2, Plus, Search, Trash2 } from 'lucide-react';
import type { Category } from '../../shared/types';
import { actorSlug } from '../../shared/video';
import { api } from '../lib/api';
import { formatViews } from '../lib/utils';
import { Thumb } from '../components/Media';
import { Alert, Button, Input, Select, cx, useToast } from '../components/ui';

type Section = 'discover' | 'categories' | 'performers' | 'results' | 'selected' | 'queue' | 'history';
type EpornerCategory = { name: string; slug: string };
type EpornerPerformer = { name: string; slug: string; videoCount: number | null };
type EpornerVideo = {
  id: string;
  title: string;
  link: string;
  thumbnail?: string;
  duration?: number;
  people: string[];
  genres: string[];
  quality?: string;
  sourceViews?: number;
  sourceRating?: number;
  uploadDate?: string;
  tags: string[];
  exists: boolean;
};
type QueueVideo = EpornerVideo & {
  state: 'queued' | 'created' | 'duplicate' | 'failed';
  error?: string;
  availability?: 'available' | 'removed';
};
type ImportHistory = {
  at: string;
  query: string;
  categories: string[];
  performers: string[];
  created: number;
  duplicates: number;
  failed: number;
};
type SearchResult = {
  videos: EpornerVideo[];
  page: number;
  totalPages: number;
  totalCount: number;
};
type ImportOutcome = { index: number; status: 'created' | 'updated' | 'skipped' | 'failed'; error?: string };
type ApiConnection = { state: 'idle' | 'checking' | 'connected' | 'error'; message: string };

const PAGE_SIZE = 1000;
const GALLERY_SIZE = 36;
const sections: { id: Section; label: string }[] = [
  { id: 'discover', label: 'Discover Videos' },
  { id: 'categories', label: 'Browse Categories' },
  { id: 'performers', label: 'Browse Performers' },
  { id: 'results', label: 'Search Results' },
  { id: 'selected', label: 'Selected Videos' },
  { id: 'queue', label: 'Import Queue' },
  { id: 'history', label: 'Import History' },
];

const durationText = (seconds?: number) => {
  if (!seconds || !Number.isFinite(seconds)) return '—';
  const total = Math.round(seconds);
  const hours = Math.floor(total / 3600);
  const minutes = Math.floor((total % 3600) / 60);
  const remainder = String(total % 60).padStart(2, '0');
  return hours ? `${hours}:${String(minutes).padStart(2, '0')}:${remainder}` : `${minutes}:${remainder}`;
};

export default function EpornerImportManager({ siteCategories, reloadSiteCategories }: {
  siteCategories: Category[];
  reloadSiteCategories: () => Promise<void>;
}) {
  const { toast } = useToast();
  const [section, setSection] = useState<Section>('discover');
  const [categories, setCategories] = useState<EpornerCategory[]>([]);
  const [categoriesLoading, setCategoriesLoading] = useState(false);
  const [categoriesError, setCategoriesError] = useState('');
  const [performers, setPerformers] = useState<EpornerPerformer[]>([]);
  const [performerPage, setPerformerPage] = useState(1);
  const [performerTotalPages, setPerformerTotalPages] = useState(1);
  const [performerTotalCount, setPerformerTotalCount] = useState(0);
  const [performerLoading, setPerformerLoading] = useState(false);
  const [performerError, setPerformerError] = useState('');
  const [performerSearch, setPerformerSearch] = useState('');
  const [performerMatches, setPerformerMatches] = useState<EpornerPerformer[] | null>(null);
  const [performerMatchPage, setPerformerMatchPage] = useState(1);
  const [performerSearchProgress, setPerformerSearchProgress] = useState('');
  const [categorySearch, setCategorySearch] = useState('');
  const [selectedCategories, setSelectedCategories] = useState<string[]>([]);
  const [selectedPerformers, setSelectedPerformers] = useState<string[]>([]);
  const [categoryImporting, setCategoryImporting] = useState(false);
  const [categoryImportMessage, setCategoryImportMessage] = useState('');
  const [query, setQuery] = useState('');
  const [order, setOrder] = useState('latest');
  const [apiConnection, setApiConnection] = useState<ApiConnection>({ state: 'idle', message: '' });
  const [videoPage, setVideoPage] = useState(1);
  const [videoTotalPages, setVideoTotalPages] = useState(1);
  const [videoTotalCount, setVideoTotalCount] = useState(0);
  const [videos, setVideos] = useState<EpornerVideo[]>([]);
  const [videosLoading, setVideosLoading] = useState(false);
  const [videoError, setVideoError] = useState('');
  const [galleryPage, setGalleryPage] = useState(1);
  const [selectedPage, setSelectedPage] = useState(1);
  const [queuePage, setQueuePage] = useState(1);
  const [selected, setSelected] = useState<Record<string, EpornerVideo>>({});
  const [queue, setQueue] = useState<Record<string, QueueVideo>>({});
  const [bulkProgress, setBulkProgress] = useState('');
  const bulkCancelled = useRef(false);
  const [importing, setImporting] = useState(false);
  const [importProgress, setImportProgress] = useState({ total: 0, complete: 0, created: 0, duplicates: 0, failed: 0 });
  const [confirmRights, setConfirmRights] = useState(false);
  const [history, setHistory] = useState<ImportHistory[]>([]);
  const [historyLoading, setHistoryLoading] = useState(false);
  const [historyError, setHistoryError] = useState('');
  const [historyFilter, setHistoryFilter] = useState('');
  const [checkingStatus, setCheckingStatus] = useState(false);
  const [statusMessage, setStatusMessage] = useState('');
  const [statusDetails, setStatusDetails] = useState<unknown[]>([]);
  const [galleryCategory, setGalleryCategory] = useState('');
  const [galleryPerformer, setGalleryPerformer] = useState('');
  const [bulkCategory, setBulkCategory] = useState('');
  const [bulkPerformer, setBulkPerformer] = useState('');

  const selectedList = Object.values(selected);
  const queueList = Object.values(queue);
  const selectedPageCount = Math.max(1, Math.ceil(selectedList.length / GALLERY_SIZE));
  const queuePageCount = Math.max(1, Math.ceil(queueList.length / GALLERY_SIZE));
  const visibleSelected = selectedList.slice((Math.min(selectedPage, selectedPageCount) - 1) * GALLERY_SIZE, Math.min(selectedPage, selectedPageCount) * GALLERY_SIZE);
  const visibleQueue = queueList.slice((Math.min(queuePage, queuePageCount) - 1) * GALLERY_SIZE, Math.min(queuePage, queuePageCount) * GALLERY_SIZE);
  const queuedNew = queueList.filter((video) => video.state === 'queued' || video.state === 'failed');
  const duplicates = queueList.filter((video) => video.exists || video.state === 'duplicate').length;
  const removedVideos = queueList.filter((video) => video.availability === 'removed').length;
  const visibleCategories = useMemo(() => categories
    .filter((category) => !categorySearch || category.name.toLowerCase().includes(categorySearch.toLowerCase()))
    .sort((a, b) => a.name.localeCompare(b.name)), [categories, categorySearch]);
  const visiblePerformers = useMemo(() => {
    const list = performerMatches || performers;
    const start = performerMatches ? (performerMatchPage - 1) * GALLERY_SIZE : 0;
    return performerMatches ? list.slice(start, start + GALLERY_SIZE) : list;
  }, [performerMatches, performerMatchPage, performers]);
  const performerPages = performerMatches ? Math.max(1, Math.ceil(performerMatches.length / GALLERY_SIZE)) : performerTotalPages;

  const loadCategories = async () => {
    setCategoriesLoading(true);
    setCategoriesError('');
    try {
      const result = await api.get<{ items: EpornerCategory[] }>('/admin/videos/eporner/categories');
      setCategories(result.items);
    } catch (error: any) {
      setCategoriesError(error.message || 'Could not load Eporner categories.');
    } finally {
      setCategoriesLoading(false);
    }
  };

  const loadPerformers = async (page: number) => {
    setPerformerLoading(true);
    setPerformerError('');
    try {
      const result = await api.get<{ items: EpornerPerformer[]; page: number; totalPages: number; totalCount: number }>(
        `/admin/videos/eporner/pornstars?page=${page}`,
      );
      setPerformers(result.items);
      setPerformerPage(result.page);
      setPerformerTotalPages(result.totalPages);
      setPerformerTotalCount(result.totalCount);
      setPerformerMatches(null);
    } catch (error: any) {
      setPerformerError(error.message || 'Could not load Eporner performers.');
    } finally {
      setPerformerLoading(false);
    }
  };

  const loadHistory = async () => {
    setHistoryLoading(true);
    setHistoryError('');
    try {
      const result = await api.get<{ items: ImportHistory[] }>('/admin/videos/eporner/history');
      setHistory(result.items);
    } catch (error: any) {
      setHistoryError(error.message || 'Could not load import history.');
    } finally {
      setHistoryLoading(false);
    }
  };

  useEffect(() => {
    void loadCategories();
    void loadPerformers(1);
    void loadHistory();
  }, []);

  const searchVideos = async (page: number) => {
    setVideosLoading(true);
    setVideoError('');
    setBulkProgress('');
    try {
      const result = await api.post<SearchResult>('/admin/videos/eporner/search', {
        query: query.trim(),
        page,
        perPage: PAGE_SIZE,
        order,
        categories: selectedCategories,
        actors: selectedPerformers,
      });
      setVideos(result.videos);
      setVideoPage(result.page);
      setVideoTotalPages(result.totalPages);
      setVideoTotalCount(result.totalCount);
      setGalleryPage(1);
      setSection('results');
      if (!result.videos.length) setVideoError('No videos on this source page match the selected filters. Try another page or refine your search.');
    } catch (error: any) {
      setVideoError(error.message || 'Could not search Eporner videos.');
    } finally {
      setVideosLoading(false);
    }
  };

  const testApiConnection = async () => {
    setApiConnection({ state: 'checking', message: 'Contacting Eporner’s video search API…' });
    try {
      const result = await api.post<SearchResult>('/admin/videos/eporner/search', {
        query: 'all',
        page: 1,
        perPage: 1,
        order: 'latest',
        categories: [],
        actors: [],
      });
      setApiConnection({
        state: 'connected',
        message: `Eporner API connected · ${result.totalCount.toLocaleString()} source results reported.`,
      });
    } catch (error: any) {
      setApiConnection({
        state: 'error',
        message: error.message || 'Could not connect to the Eporner API.',
      });
    }
  };

  const toggleCategory = (name: string) => setSelectedCategories((values) => values.includes(name)
    ? values.filter((value) => value !== name)
    : [...values, name]);
  const togglePerformer = (name: string) => setSelectedPerformers((values) => values.includes(name)
    ? values.filter((value) => value !== name)
    : [...values, name]);
  const toggleVideo = (video: EpornerVideo) => {
    const key = video.id || video.link;
    setSelected((items) => {
      const next = { ...items };
      if (next[key]) delete next[key];
      else next[key] = video;
      return next;
    });
  };

  const searchPerformersAcrossDirectory = async () => {
    const term = performerSearch.trim().toLowerCase();
    if (!term) {
      setPerformerMatches(null);
      setPerformerMatchPage(1);
      return;
    }
    setPerformerLoading(true);
    setPerformerError('');
    setPerformerMatches([]);
    setPerformerMatchPage(1);
    let pages = performerTotalPages;
    const matches: EpornerPerformer[] = [];
    const seenSlugs = new Set<string>();
    try {
      for (let page = 1; page <= pages; page++) {
        setPerformerSearchProgress(`Searching performer directory · page ${page} of ${pages}`);
        const result = await api.get<{ items: EpornerPerformer[]; totalPages: number }>(`/admin/videos/eporner/pornstars?page=${page}`);
        pages = result.totalPages;
        for (const person of result.items) {
          const slug = person.slug || actorSlug(person.name);
          if (!person.name.toLowerCase().includes(term) || seenSlugs.has(slug)) continue;
          seenSlugs.add(slug);
          matches.push(person);
        }
      }
      setPerformerMatches(matches);
      setPerformerTotalPages(pages);
      setPerformerMatchPage(1);
      if (!matches.length) setPerformerError('No performers matched that name.');
    } catch (error: any) {
      setPerformerMatches(matches);
      setPerformerError(error.message || 'Could not search the Eporner performer directory.');
    } finally {
      setPerformerSearchProgress('');
      setPerformerLoading(false);
    }
  };

  const selectAllPerformers = async () => {
    if (performerMatches) {
      setSelectedPerformers((current) => [...new Set([...current, ...performerMatches.map((person) => person.name)])]);
      return;
    }
    if (!window.confirm(`Select performers from all ${performerTotalPages.toLocaleString()} directory pages?`)) return;
    setPerformerLoading(true);
    setPerformerError('');
    const names: string[] = [];
    try {
      for (let page = 1; page <= performerTotalPages; page++) {
        setPerformerSearchProgress(`Selecting performers · page ${page} of ${performerTotalPages}`);
        const result = await api.get<{ items: EpornerPerformer[]; totalPages: number }>(`/admin/videos/eporner/pornstars?page=${page}`);
        names.push(...result.items.map((person) => person.name));
      }
      setSelectedPerformers((current) => [...new Set([...current, ...names])]);
    } catch (error: any) {
      setPerformerError(error.message || 'Could not load all performers.');
      setSelectedPerformers((current) => [...new Set([...current, ...names])]);
    } finally {
      setPerformerSearchProgress('');
      setPerformerLoading(false);
    }
  };

  const selectVideosAcrossPages = async () => {
    if (!window.confirm(`Fetch and select matching videos from all ${videoTotalPages.toLocaleString()} Eporner pages? This may take some time.`)) return;
    bulkCancelled.current = false;
    setVideoError('');
    let found = 0;
    for (let page = 1; page <= videoTotalPages; page++) {
      if (bulkCancelled.current) break;
      setBulkProgress(`Fetching matching videos · page ${page} of ${videoTotalPages}`);
      try {
        const result = await api.post<SearchResult>('/admin/videos/eporner/search', {
          query: query.trim(),
          page,
          perPage: PAGE_SIZE,
          order,
          categories: selectedCategories,
          actors: selectedPerformers,
        });
        const matching = result.videos;
        found += matching.length;
        setSelected((current) => {
          const next = { ...current };
          for (const video of matching) next[video.id || video.link] = video;
          return next;
        });
      } catch (error: any) {
        setVideoError(`Stopped at page ${page}. ${error.message || 'The API request failed.'} Videos selected from earlier pages were kept.`);
        break;
      }
    }
    setBulkProgress('');
    if (!bulkCancelled.current && found) setStatusMessage(`Selected ${found.toLocaleString()} matching videos across the available pages.`);
  };

  const selectByCategory = (name: string) => {
    setSelected((current) => {
      const next = { ...current };
      videos.filter((video) => video.genres.some((genre) => actorSlug(genre) === actorSlug(name)))
        .forEach((video) => { next[video.id || video.link] = video; });
      return next;
    });
  };
  const selectByPerformer = (name: string) => {
    setSelected((current) => {
      const next = { ...current };
      videos.filter((video) => video.people.some((person) => actorSlug(person) === actorSlug(name)))
        .forEach((video) => { next[video.id || video.link] = video; });
      return next;
    });
  };

  const addSelectedToQueue = () => {
    if (!selectedList.length) return;
    setQueue((current) => {
      const next = { ...current };
      for (const video of selectedList) {
        const key = video.id || video.link;
        next[key] ||= { ...video, state: video.exists ? 'duplicate' : 'queued' };
      }
      return next;
    });
    setSelected({});
    setSelectedPage(1);
    setQueuePage(Math.max(1, Math.ceil((queueList.length + selectedList.length) / GALLERY_SIZE)));
    setStatusMessage(`Added ${selectedList.length.toLocaleString()} video${selectedList.length === 1 ? '' : 's'} to the review queue.`);
    setSection('queue');
  };

  const removeFromQueue = (video: QueueVideo) => {
    const key = video.id || video.link;
    setQueue((current) => {
      const next = { ...current };
      delete next[key];
      return next;
    });
  };

  const checkAvailability = async () => {
    const ids = [...new Set(queueList.map((video) => video.id).filter((id) => /^[A-Za-z0-9]{11}$/.test(id)))];
    if (!ids.length) {
      setStatusMessage('No valid Eporner video IDs are available to check.');
      return;
    }
    setCheckingStatus(true);
    setStatusMessage('');
    try {
      const removed = new Set<string>();
      const details: unknown[] = [];
      for (let start = 0; start < ids.length; start += 100) {
        const result = await api.post<{ removed: string[]; status: unknown }>('/admin/videos/eporner/status', { ids: ids.slice(start, start + 100) });
        result.removed.forEach((id) => removed.add(id));
        details.push(result.status);
      }
      setQueue((current) => Object.fromEntries(Object.entries(current).map(([key, video]) => [
        key,
        video.id ? { ...video, availability: removed.has(video.id) ? 'removed' : 'available' } : video,
      ])));
      setStatusDetails(details);
      setStatusMessage(`Checked ${ids.length.toLocaleString()} source IDs. ${removed.size.toLocaleString()} are listed as removed.`);
    } catch (error: any) {
      setVideoError(error.message || 'Could not verify source availability.');
    } finally {
      setCheckingStatus(false);
    }
  };

  const persistHistory = async (entry: ImportHistory) => {
    try {
      const result = await api.post<{ item: ImportHistory }>('/admin/videos/eporner/history', entry);
      setHistory((current) => [result.item, ...current].slice(0, 50));
    } catch (error: any) {
      setHistoryError(error.message || 'Import finished, but the history entry could not be saved.');
    }
  };

  const importVideos = async (retryFailures = false) => {
    const pending = queueList.filter((video) => retryFailures ? video.state === 'failed' : video.state === 'queued');
    if (!pending.length || importing) return;
    setImporting(true);
    setImportProgress({ total: pending.length, complete: 0, created: 0, duplicates: 0, failed: 0 });
    setVideoError('');
    let created = 0;
    let duplicateCount = 0;
    let failedCount = 0;
    for (let start = 0; start < pending.length; start += 50) {
      const batch = pending.slice(start, start + 50);
      try {
        const response = await api.post<{
          created: number;
          skipped: number;
          failedCount: number;
          results?: ImportOutcome[];
          failed?: { row: number; error: string }[];
        }>('/admin/videos/import', {
          items: batch.map((video) => ({
            id: video.id,
            title: video.title,
            link: video.link,
            thumbnail: video.thumbnail,
            duration: video.duration,
            actors: video.people,
            category: video.genres[0] || '',
            tags: video.tags,
            quality: video.quality,
            sourceDate: video.uploadDate,
            sourceViews: video.sourceViews,
            sourceRating: video.sourceRating,
          })),
          mode: 'skip',
          createCategories: true,
          batchStart: Date.now(),
          returnResults: true,
        });
        created += response.created;
        duplicateCount += response.skipped;
        failedCount += response.failedCount;
        const outcomes = new Map((response.results || []).map((item) => [item.index, item]));
        const failures = new Map((response.failed || []).map((item) => [item.row - 1, item.error]));
        setQueue((current) => {
          const next = { ...current };
          batch.forEach((video, index) => {
            const key = video.id || video.link;
            const outcome = outcomes.get(index);
            const state = outcome?.status === 'failed' ? 'failed'
              : outcome?.status === 'skipped' ? 'duplicate'
              : outcome?.status === 'created' || outcome?.status === 'updated' ? 'created'
              : failures.has(index) ? 'failed'
              : 'failed';
            next[key] = {
              ...next[key],
              state,
              error: outcome?.error || failures.get(index) || (state === 'failed' ? 'The server did not return an item result.' : undefined),
            };
          });
          return next;
        });
        const completedNow = Math.min(start + batch.length, pending.length);
        setImportProgress({ total: pending.length, complete: completedNow, created, duplicates: duplicateCount, failed: failedCount });
      } catch (error: any) {
        failedCount += batch.length;
        setQueue((current) => {
          const next = { ...current };
          batch.forEach((video) => {
            const key = video.id || video.link;
            next[key] = { ...next[key], state: 'failed', error: error.message || 'Import request failed.' };
          });
          return next;
        });
        const completedNow = Math.min(start + batch.length, pending.length);
        setImportProgress({ total: pending.length, complete: completedNow, created, duplicates: duplicateCount, failed: failedCount });
      }
    }
    setImporting(false);
    setConfirmRights(false);
    await persistHistory({
      at: new Date().toISOString(),
      query: query.trim(),
      categories: [...selectedCategories],
      performers: [...selectedPerformers],
      created,
      duplicates: duplicateCount,
      failed: failedCount,
    });
    toast(`Import finished · ${created} imported · ${duplicateCount} duplicates · ${failedCount} failed`);
  };

  const toggleVisibleVideos = (list: EpornerVideo[], checked: boolean) => {
    setSelected((current) => {
      const next = { ...current };
      for (const video of list) {
        const key = video.id || video.link;
        if (checked) next[key] = video;
        else delete next[key];
      }
      return next;
    });
  };

  const importCategories = async () => {
    const existing = new Set(siteCategories.map((category) => category.slug.toLowerCase()));
    const pending = selectedCategories.filter((name) => {
      const slug = categories.find((item) => item.name === name)?.slug || actorSlug(name);
      return !existing.has(slug.toLowerCase());
    });
    if (!pending.length) {
      setCategoryImportMessage('All selected categories already exist on the site.');
      return;
    }
    setCategoryImporting(true);
    setCategoryImportMessage('');
    let added = 0;
    const failed: string[] = [];
    for (const name of pending) {
      const source = categories.find((category) => category.name === name);
      try {
        await api.post('/admin/categories', {
          name,
          tags: [...new Set([name.toLowerCase(), source?.slug || actorSlug(name)])],
          active: true,
          order: Math.max(0, ...siteCategories.map((category) => category.order || 0)) + added + 1,
        });
        added++;
      } catch (error: any) {
        failed.push(`${name}: ${error.message || 'Could not add category'}`);
      }
    }
    await reloadSiteCategories();
    setCategoryImporting(false);
    setCategoryImportMessage(`Added ${added} categor${added === 1 ? 'y' : 'ies'}${failed.length ? ` · ${failed.length} failed: ${failed.join('; ')}` : ''}.`);
  };

  const categoryFilters = [...new Set(videos.flatMap((video) => video.genres))].sort((a, b) => a.localeCompare(b));
  const performerFilters = [...new Set(videos.flatMap((video) => video.people))].sort((a, b) => a.localeCompare(b));
  const filteredGallery = videos.filter((video) =>
    (!galleryCategory || video.genres.some((genre) => actorSlug(genre) === actorSlug(galleryCategory)))
    && (!galleryPerformer || video.people.some((person) => actorSlug(person) === actorSlug(galleryPerformer))));
  const galleryPages = Math.max(1, Math.ceil(filteredGallery.length / GALLERY_SIZE));
  const pagedGallery = filteredGallery.slice((galleryPage - 1) * GALLERY_SIZE, galleryPage * GALLERY_SIZE);
  const filteredHistory = history.filter((item) => !historyFilter || `${item.query} ${item.categories.join(' ')} ${item.performers.join(' ')}`.toLowerCase().includes(historyFilter.toLowerCase()));

  const card = (video: EpornerVideo, removable = false) => {
    const key = video.id || video.link;
    return (
      <article key={key} className="overflow-hidden rounded-2xl border border-white/[.07] bg-zinc-950/70">
        <div className="relative">
          <Thumb src={video.thumbnail} alt="" className="aspect-video w-full" />
          {!removable && <input type="checkbox" className="absolute left-3 top-3 h-6 w-6 accent-brand-500" checked={!!selected[key]} onChange={() => toggleVideo(video)} aria-label={`Select ${video.title}`} />}
          {video.duration ? <span className="absolute bottom-2 right-2 rounded bg-black/80 px-2 py-1 text-xs">{durationText(video.duration)}</span> : null}
          {video.quality && <span className="absolute left-3 bottom-2 rounded bg-emerald-500 px-2 py-1 text-[10px] font-bold text-black">{video.quality}</span>}
        </div>
        <div className="space-y-2 p-3">
          <a href={video.link} target="_blank" rel="noopener noreferrer" className="line-clamp-2 text-sm font-semibold hover:text-brand-300">{video.title}</a>
          <p className="break-all font-mono text-[10px] text-zinc-500">ID: {video.id || 'Unavailable'}</p>
          <div className="flex flex-wrap gap-x-2 gap-y-1 text-[11px] text-zinc-400">
            {video.sourceViews !== undefined && <span>{formatViews(video.sourceViews)} views</span>}
            {video.sourceRating !== undefined && <span>{Math.round(video.sourceRating)}% rating</span>}
            {video.uploadDate && <span>{video.uploadDate.slice(0, 10)}</span>}
          </div>
          {!!video.people.length && <p className="line-clamp-2 text-xs text-zinc-300">Performers: {video.people.join(', ')}</p>}
          {!!video.genres.length && <p className="line-clamp-2 text-xs text-zinc-500">Categories: {video.genres.join(', ')}</p>}
          {video.exists && <span className="inline-flex rounded-full bg-amber-500/10 px-2 py-1 text-[11px] text-amber-300">Already in Afrolix</span>}
          {removable && <Button variant="secondary" onClick={() => removeFromQueue(video as QueueVideo)} className="min-h-10 w-full"><Trash2 className="h-4 w-4" /> Remove from queue</Button>}
        </div>
      </article>
    );
  };

  return (
    <div className="space-y-4">
      <nav className="flex gap-2 overflow-x-auto pb-1" aria-label="Eporner import sections">
        {sections.map((item) => (
          <button key={item.id} type="button" onClick={() => setSection(item.id)} aria-current={section === item.id ? 'page' : undefined}
            className={cx('min-h-11 shrink-0 rounded-xl px-3 text-xs font-semibold sm:px-4 sm:text-sm', section === item.id ? 'bg-brand-500 text-[var(--on-accent)]' : 'bg-zinc-900 text-zinc-300 hover:bg-zinc-800')}>
            {item.label}{item.id === 'selected' && selectedList.length > 0 ? ` (${selectedList.length})` : ''}
            {item.id === 'queue' && queueList.length > 0 ? ` (${queueList.length})` : ''}
          </button>
        ))}
      </nav>

      <div className="sticky top-0 z-20 flex flex-wrap gap-x-5 gap-y-1 rounded-xl border border-white/[.06] bg-zinc-950/95 p-3 text-xs shadow-lg backdrop-blur">
        <span className="font-semibold text-white">Selected: {selectedList.length.toLocaleString()} videos</span>
        <span className="text-zinc-400">Categories: {selectedCategories.length}</span>
        <span className="text-zinc-400">Performers: {selectedPerformers.length}</span>
        <span className="text-zinc-400">Queue: {queueList.length}</span>
      </div>

      {statusMessage && <Alert kind="info">{statusMessage}</Alert>}
      {videoError && <Alert>{videoError}</Alert>}

      {section === 'discover' && (
        <section className="space-y-4 rounded-2xl bg-zinc-900/50 p-4 sm:p-6" data-testid="eporner-discover">
          <div>
            <h2 className="text-lg font-semibold">Discover Videos</h2>
            <p className="mt-1 text-sm text-zinc-400">Choose source categories and performers first, or search the Eporner catalog. Category and performer filters are applied to returned metadata locally.</p>
          </div>
          <div className="flex flex-col gap-2 rounded-xl border border-white/[.06] bg-zinc-950/60 p-3 sm:flex-row sm:items-center sm:justify-between">
            <div className="min-w-0" aria-live="polite">
              <p className="text-sm font-medium">Eporner API connection</p>
              <p className={cx('break-words text-xs', apiConnection.state === 'error' ? 'text-red-300' : apiConnection.state === 'connected' ? 'text-emerald-300' : 'text-zinc-400')}>
                {apiConnection.message || 'Check that Afrolix can reach Eporner before searching.'}
              </p>
            </div>
            <Button variant="secondary" onClick={() => void testApiConnection()} loading={apiConnection.state === 'checking'} className="min-h-11 shrink-0">
              {apiConnection.state !== 'checking' && <Search className="h-4 w-4" />}
              Test API connection
            </Button>
          </div>
          <div className="grid gap-3 sm:grid-cols-2">
            <Input value={query} onChange={(event) => setQuery(event.target.value)} onKeyDown={(event) => { if (event.key === 'Enter') void searchVideos(1); }}
              placeholder="Search words or an 11-character video ID" aria-label="Search Eporner videos" maxLength={100} />
            <Select value={order} onChange={(event) => setOrder(event.target.value)} aria-label="Sort Eporner videos">
              <option value="latest">Newest</option><option value="most-popular">Most popular</option><option value="top-rated">Top rated</option>
              <option value="top-weekly">Top this week</option><option value="top-monthly">Top this month</option><option value="longest">Longest</option><option value="shortest">Shortest</option>
            </Select>
          </div>
          <div className="flex flex-wrap gap-2 text-xs">
            <span className="rounded-full bg-zinc-950 px-3 py-2 text-zinc-300">{selectedCategories.length} categories selected</span>
            <span className="rounded-full bg-zinc-950 px-3 py-2 text-zinc-300">{selectedPerformers.length} performers selected</span>
            <button type="button" onClick={() => setSection('categories')} className="min-h-10 rounded-full border border-zinc-700 px-3 hover:border-brand-400">Browse categories</button>
            <button type="button" onClick={() => setSection('performers')} className="min-h-10 rounded-full border border-zinc-700 px-3 hover:border-brand-400">Browse performers</button>
          </div>
          <Button onClick={() => void searchVideos(1)} loading={videosLoading} className="min-h-11 w-full sm:w-auto"><Search className="h-4 w-4" /> Search Eporner</Button>
          <p className="text-xs text-zinc-500">Only Eporner links and metadata are imported; video files are never downloaded. Review every selection and confirm the rights attestation before importing.</p>
        </section>
      )}

      {section === 'categories' && (
        <section className="space-y-4 rounded-2xl bg-zinc-900/50 p-4 sm:p-6" data-testid="eporner-categories">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div><h2 className="text-lg font-semibold">Browse Categories</h2><p className="text-sm text-zinc-400">{categories.length.toLocaleString()} Eporner categories</p></div>
            <div className="flex gap-2">
              <Button variant="secondary" onClick={() => setSelectedCategories(categories.map((category) => category.name))} disabled={!categories.length}>Select all</Button>
              <Button variant="secondary" onClick={() => setSelectedCategories([])}>Clear selection</Button>
            </div>
          </div>
          <Input value={categorySearch} onChange={(event) => setCategorySearch(event.target.value)} placeholder="Search categories…" aria-label="Search categories" />
          {categoriesLoading && <p className="flex items-center gap-2 text-sm text-zinc-400"><Loader2 className="h-4 w-4 animate-spin" /> Loading categories…</p>}
          {categoriesError && <Alert>{categoriesError}<Button variant="secondary" onClick={() => void loadCategories()} className="mt-3">Retry</Button></Alert>}
          <div className="grid max-h-[55vh] gap-2 overflow-y-auto sm:grid-cols-2 lg:grid-cols-3">
            {visibleCategories.map((category) => (
              <label key={category.slug} className="flex min-h-12 items-center gap-3 rounded-xl border border-white/[.06] bg-zinc-950/60 px-3 py-2 text-sm">
                <input type="checkbox" className="h-5 w-5 accent-brand-500" checked={selectedCategories.includes(category.name)} onChange={() => toggleCategory(category.name)} />
                <span className="min-w-0 flex-1 break-words">{category.name}</span>
              </label>
            ))}
          </div>
          <div className="flex flex-wrap items-center gap-2">
            <span className="text-xs text-zinc-400">{selectedCategories.length} selected</span>
            <Button onClick={() => setSection('discover')} className="min-h-11">Use categories to filter videos</Button>
            <Button variant="secondary" onClick={() => void importCategories()} loading={categoryImporting} disabled={!selectedCategories.length}>Add selected to Afrolix</Button>
          </div>
          {categoryImportMessage && <Alert kind="info">{categoryImportMessage}</Alert>}
        </section>
      )}

      {section === 'performers' && (
        <section className="space-y-4 rounded-2xl bg-zinc-900/50 p-4 sm:p-6" data-testid="eporner-performers">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div><h2 className="text-lg font-semibold">Browse Performers</h2><p className="text-sm text-zinc-400">{performerTotalCount.toLocaleString()} listed · page {performerMatches ? performerMatchPage : performerPage} of {performerPages}</p></div>
            <div className="flex gap-2">
              <Button variant="secondary" onClick={() => void selectAllPerformers()} disabled={!visiblePerformers.length}>Select {performerMatches ? 'all matches' : 'entire directory'}</Button>
              <Button variant="secondary" onClick={() => setSelectedPerformers([])}>Clear selection</Button>
            </div>
          </div>
          <form className="flex flex-col gap-2 sm:flex-row" onSubmit={(event) => { event.preventDefault(); void searchPerformersAcrossDirectory(); }}>
            <Input value={performerSearch} onChange={(event) => setPerformerSearch(event.target.value)} placeholder="Search performer names across the directory…" aria-label="Search performers" />
            <Button type="submit" loading={performerLoading} className="min-h-11"><Search className="h-4 w-4" /> Search directory</Button>
            {performerMatches && <Button type="button" variant="secondary" onClick={() => { setPerformerMatches(null); setPerformerSearch(''); setPerformerMatchPage(1); }}>Clear search</Button>}
          </form>
          {performerSearchProgress && <p role="status" className="text-xs text-zinc-400">{performerSearchProgress}</p>}
          {performerError && <Alert>{performerError}<Button variant="secondary" onClick={() => void loadPerformers(performerPage)} className="mt-3">Retry page</Button></Alert>}
          {performerLoading && <p className="flex items-center gap-2 text-sm text-zinc-400"><Loader2 className="h-4 w-4 animate-spin" /> Loading performer list…</p>}
          <div className="grid max-h-[55vh] gap-2 overflow-y-auto sm:grid-cols-2 lg:grid-cols-3">
            {visiblePerformers.map((person) => (
              <label key={person.slug} className="flex min-h-12 items-center gap-3 rounded-xl border border-white/[.06] bg-zinc-950/60 px-3 py-2 text-sm">
                <input type="checkbox" className="h-5 w-5 accent-brand-500" checked={selectedPerformers.includes(person.name)} onChange={() => togglePerformer(person.name)} />
                <span className="min-w-0 flex-1 break-words">{person.name}</span>
                <span className="shrink-0 text-xs text-zinc-500">{person.videoCount === null ? '—' : `${person.videoCount.toLocaleString()} videos`}</span>
              </label>
            ))}
          </div>
          <div className="flex flex-wrap items-center justify-between gap-2">
            <span className="text-xs text-zinc-400">{selectedPerformers.length} selected</span>
            <div className="flex items-center gap-2">
              <Button variant="secondary" disabled={performerLoading || (!performerMatches && performerPage <= 1)} onClick={() => performerMatches ? setPerformerMatchPage((page) => Math.max(1, page - 1)) : void loadPerformers(performerPage - 1)}><ChevronLeft className="h-4 w-4" /> Previous</Button>
              <Button variant="secondary" disabled={performerLoading || (performerMatches ? performerMatchPage >= performerPages : performerPage >= performerTotalPages)} onClick={() => performerMatches ? setPerformerMatchPage((page) => Math.min(performerPages, page + 1)) : void loadPerformers(performerPage + 1)}>Next <ChevronRight className="h-4 w-4" /></Button>
            </div>
          </div>
          {!!selectedPerformers.length && <div className="flex flex-wrap gap-2 rounded-xl border border-brand-500/20 bg-brand-500/[.04] p-3"><span className="w-full text-xs font-semibold text-zinc-300">Selected performers</span>{selectedPerformers.map((name) => <button type="button" key={name} onClick={() => togglePerformer(name)} className="min-h-9 rounded-full bg-zinc-900 px-3 text-xs text-brand-200">{name} ×</button>)}</div>}
          <Button onClick={() => setSection('discover')} className="min-h-11">Use performers to filter videos</Button>
        </section>
      )}

      {section === 'results' && (
        <section className="space-y-4 rounded-2xl bg-zinc-900/50 p-4 sm:p-6" data-testid="eporner-results">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div><h2 className="text-lg font-semibold">Search Results</h2><p className="text-sm text-zinc-400">{filteredGallery.length.toLocaleString()} shown on this API page · {videoTotalCount.toLocaleString()} source matches · API page {videoPage} of {videoTotalPages}</p></div>
            <Button variant="secondary" onClick={() => setSection('discover')}>Edit search</Button>
          </div>
          <div className="grid gap-2 sm:grid-cols-2">
            <Select value={galleryCategory} onChange={(event) => { setGalleryCategory(event.target.value); setGalleryPage(1); }} aria-label="Filter displayed results by category">
              <option value="">All categories on this page</option>{categoryFilters.map((name) => <option key={name} value={name}>{name}</option>)}
            </Select>
            <Select value={galleryPerformer} onChange={(event) => { setGalleryPerformer(event.target.value); setGalleryPage(1); }} aria-label="Filter displayed results by performer">
              <option value="">All performers on this page</option>{performerFilters.map((name) => <option key={name} value={name}>{name}</option>)}
            </Select>
          </div>
          <div className="flex flex-wrap items-center gap-2 text-xs">
            <Button variant="secondary" onClick={() => toggleVisibleVideos(pagedGallery, true)} disabled={!pagedGallery.length}>Select current gallery page</Button>
            <Button variant="secondary" onClick={() => setSelected({})} disabled={!selectedList.length}>Deselect all</Button>
            <Button variant="secondary" onClick={() => void selectVideosAcrossPages()} disabled={videosLoading || !videoTotalPages}>Select all matching results across pages</Button>
            {bulkProgress && <span role="status" className="text-zinc-300">{bulkProgress}<button type="button" onClick={() => { bulkCancelled.current = true; }} className="ml-2 underline">Stop</button></span>}
            <span className="ml-auto text-zinc-400">{selectedList.length.toLocaleString()} selected</span>
          </div>
          <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3 xl:grid-cols-4">
            {pagedGallery.map((video) => card(video))}
          </div>
          {!pagedGallery.length && <p className="text-sm text-zinc-500">No videos match these filters.</p>}
          <div className="flex flex-wrap items-center justify-between gap-2 border-t border-white/[.06] pt-3">
            <div className="flex items-center gap-2">
              <Select value={bulkCategory} onChange={(event) => setBulkCategory(event.target.value)} aria-label="Select videos by category">
                <option value="">Select by category…</option>{categoryFilters.map((name) => <option key={name} value={name}>{name}</option>)}
              </Select>
              <Button variant="secondary" disabled={!bulkCategory} onClick={() => selectByCategory(bulkCategory)}>Select category videos</Button>
              <Select value={bulkPerformer} onChange={(event) => setBulkPerformer(event.target.value)} aria-label="Select videos by performer">
                <option value="">Select by performer…</option>{performerFilters.map((name) => <option key={name} value={name}>{name}</option>)}
              </Select>
              <Button variant="secondary" disabled={!bulkPerformer} onClick={() => selectByPerformer(bulkPerformer)}>Select performer videos</Button>
            </div>
            <div className="flex gap-2">
              <Button variant="secondary" disabled={galleryPage <= 1} onClick={() => setGalleryPage((page) => Math.max(1, page - 1))}><ChevronLeft className="h-4 w-4" /> Gallery</Button>
              <span className="self-center text-xs text-zinc-400">{galleryPage} / {galleryPages}</span>
              <Button variant="secondary" disabled={galleryPage >= galleryPages} onClick={() => setGalleryPage((page) => Math.min(galleryPages, page + 1))}>Gallery <ChevronRight className="h-4 w-4" /></Button>
            </div>
          </div>
          <div className="flex flex-wrap items-center justify-between gap-2 border-t border-white/[.06] pt-3">
            <Button variant="secondary" disabled={videosLoading || videoPage <= 1} onClick={() => void searchVideos(videoPage - 1)}><ChevronLeft className="h-4 w-4" /> Previous API page</Button>
            <Button variant="secondary" disabled={videosLoading || videoPage >= videoTotalPages} onClick={() => void searchVideos(videoPage + 1)}>Next API page <ChevronRight className="h-4 w-4" /></Button>
            {videosLoading && <span className="flex items-center gap-2 text-xs text-zinc-400"><Loader2 className="h-4 w-4 animate-spin" /> Loading videos…</span>}
          </div>
          {selectedList.length > 0 && <Button onClick={addSelectedToQueue} className="min-h-11 w-full"><Plus className="h-4 w-4" /> Add {selectedList.length.toLocaleString()} selected videos to review queue</Button>}
        </section>
      )}

      {section === 'selected' && (
        <section className="space-y-4 rounded-2xl bg-zinc-900/50 p-4 sm:p-6" data-testid="eporner-selected">
          <div className="flex flex-wrap items-center justify-between gap-2"><div><h2 className="text-lg font-semibold">Selected Videos</h2><p className="text-sm text-zinc-400">{selectedList.length.toLocaleString()} selected</p></div><Button variant="secondary" onClick={() => setSelected({})} disabled={!selectedList.length}>Deselect all</Button></div>
          {!!selectedList.length && <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3">{visibleSelected.map((video) => <div key={video.id || video.link}>{card(video)}<Button variant="secondary" onClick={() => toggleVideo(video)} className="mt-2 min-h-10 w-full"><Trash2 className="h-4 w-4" /> Remove from selection</Button></div>)}</div>}
          {selectedList.length > GALLERY_SIZE && <div className="flex items-center justify-between"><Button variant="secondary" disabled={selectedPage <= 1} onClick={() => setSelectedPage((page) => page - 1)}>Previous</Button><span className="text-xs text-zinc-400">{Math.min(selectedPage, selectedPageCount)} / {selectedPageCount}</span><Button variant="secondary" disabled={selectedPage >= selectedPageCount} onClick={() => setSelectedPage((page) => page + 1)}>Next</Button></div>}
          {!selectedList.length && <p className="text-sm text-zinc-500">Select videos in Search Results; your selections persist while paging.</p>}
          <Button onClick={addSelectedToQueue} disabled={!selectedList.length} className="min-h-11 w-full"><Plus className="h-4 w-4" /> Add selected videos to import queue</Button>
        </section>
      )}

      {section === 'queue' && (
        <section className="space-y-4 rounded-2xl bg-zinc-900/50 p-4 sm:p-6" data-testid="eporner-queue">
          <div className="flex flex-wrap items-center justify-between gap-2"><div><h2 className="text-lg font-semibold">Import Queue · Review</h2><p className="text-sm text-zinc-400">{queueList.length.toLocaleString()} queued · {queuedNew.length.toLocaleString()} new or failed · {duplicates.toLocaleString()} already in Afrolix</p></div><Button variant="secondary" onClick={() => setSection('results')}>Back to results</Button></div>
          <div className="flex flex-wrap gap-2">
            <Button variant="secondary" onClick={() => void checkAvailability()} loading={checkingStatus} disabled={!queueList.length}>Check source availability</Button>
            <Button variant="secondary" onClick={() => { if (window.confirm('Clear the entire import queue?')) { setQueue({}); setConfirmRights(false); } }} disabled={!queueList.length}>Cancel / clear queue</Button>
          </div>
          {statusMessage && <p className="text-sm text-zinc-300">{statusMessage}</p>}
          {!!statusDetails.length && <details className="rounded-lg bg-zinc-950/70 p-3 text-xs"><summary className="cursor-pointer text-zinc-300">Eporner status response</summary><pre className="mt-2 max-h-64 overflow-auto whitespace-pre-wrap break-all text-zinc-500">{JSON.stringify(statusDetails, null, 2)}</pre></details>}
          {!!queueList.length && <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3">{visibleQueue.map((video) => (
            <div key={video.id || video.link} className="space-y-2">
              {card(video, true)}
              <div className="flex flex-wrap gap-2 text-xs">
                {video.exists || video.state === 'duplicate' ? <span className="rounded-full bg-amber-500/10 px-2 py-1 text-amber-300">Duplicate · will skip</span> : <span className="rounded-full bg-emerald-500/10 px-2 py-1 text-emerald-300">New</span>}
                {video.availability && <span className={cx('rounded-full px-2 py-1', video.availability === 'removed' ? 'bg-red-500/10 text-red-300' : 'bg-emerald-500/10 text-emerald-300')}>{video.availability === 'removed' ? 'Removed at source' : 'Not listed as removed'}</span>}
                {video.state === 'created' && <span className="rounded-full bg-emerald-500/10 px-2 py-1 text-emerald-300">Imported</span>}
                {video.state === 'failed' && <span className="rounded-full bg-red-500/10 px-2 py-1 text-red-300">Failed: {video.error}</span>}
              </div>
            </div>
          ))}</div>}
          {queueList.length > GALLERY_SIZE && <div className="flex items-center justify-between"><Button variant="secondary" disabled={queuePage <= 1} onClick={() => setQueuePage((page) => page - 1)}>Previous</Button><span className="text-xs text-zinc-400">{Math.min(queuePage, queuePageCount)} / {queuePageCount}</span><Button variant="secondary" disabled={queuePage >= queuePageCount} onClick={() => setQueuePage((page) => page + 1)}>Next</Button></div>}
          {!queueList.length && <p className="text-sm text-zinc-500">Nothing is queued. Select videos from Search Results, then add them here for review.</p>}
          {importProgress.total > 0 && (
            <div className="space-y-2 rounded-xl border border-white/[.06] bg-zinc-950/70 p-3" role="status">
              <div className="flex flex-wrap justify-between gap-2 text-sm"><span>Import progress: {importProgress.complete} / {importProgress.total}</span><span>{Math.round(importProgress.complete / importProgress.total * 100)}%</span></div>
              <div className="h-2 overflow-hidden rounded-full bg-zinc-800"><div className="h-full bg-brand-500 transition-all" style={{ width: `${Math.round(importProgress.complete / importProgress.total * 100)}%` }} /></div>
              <p className="text-xs text-zinc-400">Imported {importProgress.created} · skipped duplicates {importProgress.duplicates} · failed {importProgress.failed}</p>
            </div>
          )}
          {!!queueList.length && (
            <div className="space-y-3 border-t border-white/[.06] pt-4">
              {removedVideos > 0 && <Alert>{removedVideos} queued video{removedVideos === 1 ? ' is' : 's are'} reported removed at the source. Remove them from the queue before importing.</Alert>}
              <label className="flex items-start gap-3 text-sm text-zinc-300"><input type="checkbox" className="mt-1 h-5 w-5 accent-brand-500" checked={confirmRights} onChange={(event) => setConfirmRights(event.target.checked)} />
                <span>I confirm I have the necessary rights and permissions to publish these links and metadata, and that all content is restricted to adults.</span>
              </label>
              <div className="flex flex-wrap gap-2">
                <Button onClick={() => void importVideos()} loading={importing} disabled={!confirmRights || removedVideos > 0 || !queuedNew.some((video) => video.state === 'queued')} className="min-h-11"><Check className="h-4 w-4" /> Confirm import · {queueList.filter((video) => video.state === 'queued').length} new</Button>
                <Button variant="secondary" onClick={() => void importVideos(true)} loading={importing} disabled={!confirmRights || removedVideos > 0 || !queueList.some((video) => video.state === 'failed')}>Retry failed only</Button>
              </div>
            </div>
          )}
        </section>
      )}

      {section === 'history' && (
        <section className="space-y-4 rounded-2xl bg-zinc-900/50 p-4 sm:p-6" data-testid="eporner-history">
          <div><h2 className="text-lg font-semibold">Import History</h2><p className="text-sm text-zinc-400">Recent import summaries stored with the site’s existing admin activity records.</p></div>
          <Input value={historyFilter} onChange={(event) => setHistoryFilter(event.target.value)} placeholder="Filter history…" aria-label="Filter import history" />
          {historyLoading && <p className="flex items-center gap-2 text-sm text-zinc-400"><Loader2 className="h-4 w-4 animate-spin" /> Loading history…</p>}
          {historyError && <Alert>{historyError}<Button variant="secondary" onClick={() => void loadHistory()} className="mt-3">Retry</Button></Alert>}
          {!filteredHistory.length && <p className="text-sm text-zinc-500">No matching imports yet.</p>}
          <div className="space-y-2">{filteredHistory.map((item, index) => (
            <article key={`${item.at}-${index}`} className="space-y-1 rounded-xl border border-white/[.06] bg-zinc-950/60 p-3">
              <div className="flex flex-wrap justify-between gap-2 text-sm"><strong>{new Date(item.at).toLocaleString()}</strong><span className="text-zinc-400">Imported {item.created} · duplicates {item.duplicates} · failed {item.failed}</span></div>
              <p className="text-xs text-zinc-400">Search: {item.query || 'All'} · Categories: {item.categories.join(', ') || 'None'} · Performers: {item.performers.join(', ') || 'None'}</p>
            </article>
          ))}</div>
        </section>
      )}
    </div>
  );
}
