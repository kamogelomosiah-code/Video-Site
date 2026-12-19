import { useState } from 'react';
import { Search, UserRound } from 'lucide-react';
import type { Focus } from '../../shared/image';
import type { Actor } from '../pages/Actors';
import { api } from '../lib/api';
import { usePageTitle } from '../lib/settings';
import { useDebounced, useFetch } from '../lib/utils';
import { Thumb } from '../components/Media';
import { Alert, Button, Empty, Field, FocusPicker, ImageInput, Input, Spinner, useToast } from '../components/ui';

type ActorPage = { items: Actor[]; total: number; page: number; pages: number };
type Draft = { coverUrl: string; coverFocus: Focus | null };

export default function ActorCoversAdmin() {
  usePageTitle('Admin · Performer thumbnails');
  const { toast } = useToast();
  const [box, setBox] = useState('');
  const q = useDebounced(box, 250).trim();
  const [page, setPage] = useState(1);
  const [version, setVersion] = useState(0);
  const [drafts, setDrafts] = useState<Record<string, Draft>>({});
  const [saving, setSaving] = useState('');
  const [error, setError] = useState('');
  const { data, loading, error: loadError } = useFetch(
    () => api.get<ActorPage>(`/admin/actors?page=${page}&limit=60&q=${encodeURIComponent(q)}`),
    [page, q, version],
  );
  const update = (actor: Actor, patch: Partial<Draft>) => {
    setDrafts((all) => {
      const current = all[actor.slug] || { coverUrl: actor.cover || '', coverFocus: actor.coverFocus || null };
      return { ...all, [actor.slug]: { ...current, ...patch } };
    });
  };
  const save = async (actor: Actor) => {
    const draft = drafts[actor.slug] || { coverUrl: actor.cover || '', coverFocus: actor.coverFocus || null };
    setSaving(actor.slug);
    setError('');
    try {
      await api.put(`/admin/actors/${encodeURIComponent(actor.slug)}`, draft);
      setDrafts((all) => { const next = { ...all }; delete next[actor.slug]; return next; });
      setVersion((v) => v + 1);
      toast(`Thumbnail saved for ${actor.name}`);
    } catch (e: any) {
      setError(e.message);
    } finally {
      setSaving('');
    }
  };

  return (
    <div className="space-y-5" data-testid="actor-covers-admin">
      <header>
        <h1 className="text-2xl font-bold">Performer thumbnails</h1>
        <p className="mt-1 text-sm text-zinc-400">Edit performer card images. This does not change any video’s original thumbnail.</p>
        {data && <p className="mt-1 text-sm text-zinc-500">{data.total.toLocaleString()} performers</p>}
      </header>
      <div className="relative">
        <Search className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-zinc-500" />
        <Input value={box} onChange={(e) => { setBox(e.target.value); setPage(1); }} placeholder="Find a performer…" className="pl-9" aria-label="Find a performer" type="search" />
      </div>
      {error && <Alert>{error}</Alert>}
      {loadError && <Alert>{loadError}</Alert>}
      {loading && !data ? <Spinner /> : !data?.items.length ? (
        <Empty title="No performers found" icon={<UserRound className="h-10 w-10" />}>Performers appear here after videos have their names added.</Empty>
      ) : (
        <ul className="grid grid-cols-1 gap-4 sm:grid-cols-2" data-testid="actor-covers-grid">
          {data.items.map((actor) => {
            const draft = drafts[actor.slug] || { coverUrl: actor.cover || '', coverFocus: actor.coverFocus || null };
            const changed = !!drafts[actor.slug];
            return (
              <li key={actor.slug} className="space-y-3 rounded-2xl bg-zinc-900/50 p-4">
                <div className="flex items-center gap-3">
                  <Thumb src={draft.coverUrl} focus={draft.coverFocus} alt="" className="h-16 w-24 rounded-xl" />
                  <div className="min-w-0 flex-1">
                    <h2 className="truncate font-semibold">{actor.name}</h2>
                    <p className="text-xs text-zinc-500">{actor.count.toLocaleString()} videos</p>
                  </div>
                </div>
                <Field label={`Thumbnail for ${actor.name}`} group>
                  <ImageInput value={draft.coverUrl} onChange={(coverUrl) => update(actor, { coverUrl, coverFocus: null })} label={`${actor.name} thumbnail`} />
                  {draft.coverUrl && <FocusPicker src={draft.coverUrl} value={draft.coverFocus} onChange={(coverFocus) => update(actor, { coverFocus: coverFocus || null })} ratio={4 / 3} label={`${actor.name} thumbnail crop`} />}
                </Field>
                <div className="flex justify-end">
                  <Button onClick={() => void save(actor)} disabled={!changed || !!saving} loading={saving === actor.slug}>Save thumbnail</Button>
                </div>
              </li>
            );
          })}
        </ul>
      )}
      {data && data.page < data.pages && (
        <div className="flex justify-center">
          <Button variant="secondary" onClick={() => setPage((p) => p + 1)} loading={loading}>Show more</Button>
        </div>
      )}
    </div>
  );
}
