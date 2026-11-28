import { useState } from 'react';
import { ImagePlus, Trash2 } from 'lucide-react';
import { api } from '../lib/api';
import { useFetch } from '../lib/utils';
import { Button, useToast } from '../components/ui';

/**
 * Sample content: ~64 videos with varied photos in 8 categories, plus 4 hero slides,
 * to see how the site looks when it's full. One click adds it, one click removes exactly that.
 */
export default function SampleContent({ compact, onChange }: { compact?: boolean; onChange?: () => void }) {
  const { toast, confirm } = useToast();
  const { data, reload } = useFetch(() => api.get<{ videos: number; slides: number }>('/admin/sample-content'), []);
  const [busy, setBusy] = useState(false);
  const has = (data?.videos || 0) + (data?.slides || 0) > 0;
  const run = async (action: 'add' | 'remove') => {
    if (action === 'remove' && !(await confirm('Remove all sample videos and sample hero slides? Your own videos are not touched.', { confirmLabel: 'Remove sample content' }))) return;
    setBusy(true);
    try {
      const r = await api.post<any>('/admin/sample-content', { action });
      toast(action === 'add' ? (r.note || `Added ${r.added} sample videos and ${r.slides} hero slides`) : `Removed ${r.videos} sample videos and ${r.slides} slides`);
      await reload();
      onChange?.();
    } catch (e: any) {
      toast(e.message, 'error');
    } finally {
      setBusy(false);
    }
  };
  if (!data) return null;
  if (compact) {
    return has ? (
      <Button variant="secondary" loading={busy} onClick={() => run('remove')} data-testid="sample-remove"><Trash2 className="h-4 w-4" /> Remove sample content</Button>
    ) : (
      <Button variant="secondary" loading={busy} onClick={() => run('add')} data-testid="sample-add"><ImagePlus className="h-4 w-4" /> Load sample content</Button>
    );
  }
  return (
    <section className="flex flex-wrap items-center justify-between gap-3 rounded-2xl border border-zinc-800 bg-zinc-900/50 p-4" data-testid="sample-content">
      <div className="min-w-0">
        <p className="font-semibold">Sample content</p>
        <p className="text-sm text-zinc-400">
          {has
            ? `${data.videos} sample videos and ${data.slides} hero slides are on the site. Remove them when you’re done looking.`
            : 'See how the site looks when it’s full: adds about 64 videos with photos in 8 categories, plus 4 hero slides. Hidden from search engines; removable in one click.'}
        </p>
      </div>
      {has ? (
        <Button variant="secondary" loading={busy} onClick={() => run('remove')} data-testid="sample-remove"><Trash2 className="h-4 w-4" /> Remove sample content</Button>
      ) : (
        <Button loading={busy} onClick={() => run('add')} data-testid="sample-add"><ImagePlus className="h-4 w-4" /> Load sample content</Button>
      )}
    </section>
  );
}
