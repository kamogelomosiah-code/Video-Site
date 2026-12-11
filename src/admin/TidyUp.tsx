import { useEffect, useState } from 'react';
import { Check, Copy, Loader2, Sparkles, Tags, Trash2, Users } from 'lucide-react';
import { api } from '../lib/api';
import { Alert, Button, Modal, Select, cx, useToast } from '../components/ui';
import { Thumb } from '../components/Media';
import { ChipsInput, refreshNames, useNames } from './ChipsInput';

type Dup = { reason: 'same link' | 'same title'; items: Array<{ id: string; title: string; thumbnailUrl: string; createdAt: string; views: number; published: boolean; link: string }> };
type Report = {
  checked: number;
  tags: { videos: number; removed: number; examples: Array<{ id: string; title: string; before: string[]; after: string[] }> };
  actors: { videos: number; added: number; examples: Array<{ id: string; title: string; names: string[] }> };
  duplicates: Dup[];
};
type CatPreview = { checked: number; changed: number; examples: Array<{ title: string; category: string }> };

/**
 * One screen to tidy the whole site: shows what would change (categories for uncategorised videos,
 * cleaner tags, names found in titles, duplicates) and changes only what you tick.
 */
export function TidyUp({ open, onClose, onDone }: { open: boolean; onClose: () => void; onDone: () => void }) {
  const { toast, confirm } = useToast();
  const [report, setReport] = useState<Report | null>(null);
  const [cats, setCats] = useState<CatPreview | null>(null);
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const [pick, setPick] = useState({ cats: true, tags: true, actors: true });
  const [removed, setRemoved] = useState<Set<string>>(new Set());

  const load = async () => {
    setReport(null); setCats(null); setError(''); setRemoved(new Set());
    try {
      const [r, c] = await Promise.all([
        api.post<Report>('/admin/videos/tidy', { apply: false }),
        api.post<CatPreview>('/admin/videos/auto-categorise', { dryRun: true }),
      ]);
      setReport(r); setCats(c);
    } catch (e: any) { setError(e.message); }
  };
  useEffect(() => { if (open) load(); }, [open]); // eslint-disable-line react-hooks/exhaustive-deps

  const apply = async () => {
    setBusy(true); setError('');
    try {
      const done: string[] = [];
      if (pick.tags || pick.actors) {
        const r = await api.post<Report>('/admin/videos/tidy', { apply: true, tags: pick.tags, actors: pick.actors });
        if (pick.tags && r.tags.videos) done.push(`cleaned tags on ${r.tags.videos}`);
        if (pick.actors && r.actors.videos) done.push(`added names to ${r.actors.videos}`);
      }
      if (pick.cats && cats?.changed) {
        const r = await api.post<{ changed: number }>('/admin/videos/auto-categorise', {});
        if (r.changed) done.push(`placed ${r.changed} in categories`);
      }
      refreshNames();
      toast(done.length ? `Done: ${done.join(', ')} video(s)` : 'Nothing needed changing');
      onDone();
      await load();
    } catch (e: any) { setError(e.message); }
    finally { setBusy(false); }
  };

  /** Deletes every copy but the first one added (or only the ones given). */
  const removeCopies = async (ids: string[]) => {
    if (!ids.length) return;
    if (!(await confirm(`Delete ${ids.length} duplicate video(s)? The first one added is kept.`, { confirmLabel: 'Delete', danger: true }))) return;
    try {
      await api.post('/admin/videos/bulk', { action: 'delete', ids });
      setRemoved((s) => new Set([...s, ...ids]));
      toast(`${ids.length} duplicate(s) deleted`);
      onDone();
    } catch (e: any) { toast(e.message, 'error'); }
  };

  const dups = (report?.duplicates || []).map((g) => ({ ...g, items: g.items.filter((x) => !removed.has(x.id)) })).filter((g) => g.items.length > 1);
  const extra = dups.flatMap((g) => g.items.slice(1).map((x) => x.id));
  const nothing = report && cats && !report.tags.videos && !report.actors.videos && !cats.changed;

  return (
    <Modal open={open} onClose={onClose} title="Tidy up videos" wide sheet>
      <div className="space-y-4" data-testid="tidy-up">
        {error && <Alert>{error}</Alert>}
        {!report || !cats ? (
          <p className="flex items-center gap-2 py-8 text-sm text-zinc-400"><Loader2 className="h-4 w-4 animate-spin" /> Checking every video…</p>
        ) : (
          <>
            <p className="text-sm text-zinc-400">Checked {report.checked.toLocaleString()} videos. Tick what to fix; nothing changes until you press Apply.</p>
            <Section on={pick.cats} onToggle={(x) => setPick((p) => ({ ...p, cats: x }))} icon={<Sparkles className="h-4 w-4" />} testId="tidy-cats"
              title={`Place ${cats.changed.toLocaleString()} video(s) without a category`} hint="Chosen from each video's title, tags, names and description." disabled={!cats.changed}>
              {cats.examples.map((x, i) => <li key={i}><span className="text-zinc-300">{x.title}</span> → <b>{x.category}</b></li>)}
            </Section>
            <Section on={pick.tags} onToggle={(x) => setPick((p) => ({ ...p, tags: x }))} icon={<Tags className="h-4 w-4" />} testId="tidy-tags"
              title={`Clean tags on ${report.tags.videos.toLocaleString()} video(s)`} hint={`Removes ${report.tags.removed.toLocaleString()} tags that repeat or say nothing ("hd", "xxx", "video", the site's name, numbers).`} disabled={!report.tags.videos}>
              {report.tags.examples.map((x) => <li key={x.id}><span className="text-zinc-300">{x.title}</span>: <s className="text-zinc-500">{x.before.filter((t) => !x.after.includes(t)).join(', ') || 'order'}</s></li>)}
            </Section>
            <Section on={pick.actors} onToggle={(x) => setPick((p) => ({ ...p, actors: x }))} icon={<Users className="h-4 w-4" />} testId="tidy-actors"
              title={`Add names to ${report.actors.videos.toLocaleString()} video(s)`} hint="Performers already on the site whose full name is in the video's title." disabled={!report.actors.videos}>
              {report.actors.examples.map((x) => <li key={x.id}><span className="text-zinc-300">{x.title}</span> + <b>{x.names.join(', ')}</b></li>)}
            </Section>
            <div className="flex justify-end">
              <Button onClick={apply} loading={busy} disabled={!!nothing || !(pick.cats || pick.tags || pick.actors)} data-testid="tidy-apply"><Check className="h-4 w-4" /> Apply</Button>
            </div>

            <section className="space-y-2 rounded-xl border border-zinc-800 p-3" data-testid="tidy-dups">
              <div className="flex flex-wrap items-center gap-2">
                <Copy className="h-4 w-4 text-zinc-400" />
                <p className="flex-1 text-sm font-medium">{dups.length ? `${dups.length} group(s) of duplicates` : 'No duplicates found'}</p>
                {extra.length > 0 && <Button variant="danger" onClick={() => removeCopies(extra)} data-testid="tidy-dups-all"><Trash2 className="h-4 w-4" /> Delete {extra.length} extra cop{extra.length === 1 ? 'y' : 'ies'}</Button>}
              </div>
              {dups.slice(0, 30).map((g, gi) => (
                <div key={gi} className="rounded-lg bg-zinc-900/60 p-2">
                  <p className="mb-1.5 text-xs text-zinc-500">{g.reason === 'same link' ? 'Same link' : 'Same title'}</p>
                  <ul className="space-y-1.5">
                    {g.items.map((x, i) => (
                      <li key={x.id} className="flex items-center gap-2 text-sm">
                        <Thumb src={x.thumbnailUrl} alt="" className="h-9 w-16 shrink-0 rounded" />
                        <span className="min-w-0 flex-1">
                          <span className="line-clamp-1">{x.title}</span>
                          <span className="block text-xs text-zinc-500">{i === 0 ? 'First added · kept' : `Added ${x.createdAt.slice(0, 10)}`} · {x.views} views{x.published ? '' : ' · hidden'}</span>
                        </span>
                        {i > 0 && <Button variant="ghost" className="h-9 min-h-9 w-9 shrink-0 px-0! hover:text-red-400" onClick={() => removeCopies([x.id])} aria-label={`Delete copy: ${x.title}`}><Trash2 className="h-4 w-4" /></Button>}
                      </li>
                    ))}
                  </ul>
                </div>
              ))}
            </section>
          </>
        )}
      </div>
    </Modal>
  );
}

function Section({ on, onToggle, icon, title, hint, disabled, children, testId }: { on: boolean; onToggle: (x: boolean) => void; icon: React.ReactNode; title: string; hint: string; disabled?: boolean; children: React.ReactNode; testId?: string }) {
  return (
    <section className={cx('rounded-xl border p-3', disabled ? 'border-zinc-900 opacity-60' : on ? 'border-brand-500/40 bg-brand-500/5' : 'border-zinc-800')} data-testid={testId}>
      <label className="flex cursor-pointer items-start gap-2.5">
        <input type="checkbox" className="mt-1 accent-brand-500" checked={on && !disabled} disabled={disabled} onChange={(e) => onToggle(e.target.checked)} />
        <span className="min-w-0 flex-1">
          <span className="flex items-center gap-1.5 text-sm font-medium">{icon} {title}</span>
          <span className="block text-xs text-zinc-500">{hint}</span>
        </span>
      </label>
      {!disabled && <ul className="mt-2 space-y-1 pl-7 text-xs text-zinc-400 [&>li]:line-clamp-1">{children}</ul>}
    </section>
  );
}

/** Add or remove tags or names on the selected videos. */
export function BulkLists({ open, count, onClose, onApply }: { open: boolean; count: number; onClose: () => void; onApply: (field: 'tags' | 'actors', add: string[], remove: string[]) => Promise<void> }) {
  const names = useNames();
  const [field, setField] = useState<'tags' | 'actors'>('tags');
  const [add, setAdd] = useState<string[]>([]);
  const [remove, setRemove] = useState<string[]>([]);
  const [busy, setBusy] = useState(false);
  useEffect(() => { if (open) { setAdd([]); setRemove([]); } }, [open]);
  const list = field === 'tags' ? names?.tags : names?.actors;
  return (
    <Modal open={open} onClose={onClose} title={`Tags and names on ${count.toLocaleString()} video(s)`}>
      <div className="space-y-3" data-testid="bulk-lists">
        <Select value={field} onChange={(e) => { setField(e.target.value as any); setAdd([]); setRemove([]); }} aria-label="What to change">
          <option value="tags">Tags</option>
          <option value="actors">Performers (names)</option>
        </Select>
        <div>
          <p className="mb-1 text-sm font-medium">Add</p>
          <ChipsInput value={add} onChange={setAdd} suggestions={list} label={`${field === 'tags' ? 'Tags' : 'Names'} to add`} placeholder="Type and press Enter" testId="bulk-add" />
        </div>
        <div>
          <p className="mb-1 text-sm font-medium">Remove</p>
          <ChipsInput value={remove} onChange={setRemove} suggestions={list} label={`${field === 'tags' ? 'Tags' : 'Names'} to remove`} placeholder="Type and press Enter" testId="bulk-remove" />
        </div>
        <div className="flex justify-end gap-2 pt-1">
          <Button variant="secondary" onClick={onClose}>Cancel</Button>
          <Button loading={busy} disabled={!add.length && !remove.length} data-testid="bulk-lists-apply" onClick={async () => { setBusy(true); try { await onApply(field, add, remove); refreshNames(); onClose(); } finally { setBusy(false); } }}>Apply</Button>
        </div>
      </div>
    </Modal>
  );
}
