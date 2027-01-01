import { useMemo, useRef, useState } from 'react';
import { FileUp } from 'lucide-react';
import { normalizeVideo, parseVideoFile } from '../../shared/video';
import { api } from '../lib/api';
import { Alert, Button, Modal, Select } from '../components/ui';

type ImportMode = 'skip' | 'update' | 'add';
type ImportResult = { created: number; updated: number; skipped: number; failedCount: number; failed: Array<{ row: number; title: string; error: string }> };
type BatchResult = Omit<ImportResult, 'failed'> & { failed?: ImportResult['failed'] };

const MAX_FILE_SIZE = 20 * 1024 * 1024;
const BATCH_SIZE = 1000;

export default function VideoCsvImport({ open, onClose, onDone }: { open: boolean; onClose: () => void; onDone: () => void }) {
  const input = useRef<HTMLInputElement>(null);
  const [rows, setRows] = useState<unknown[]>([]);
  const [filename, setFilename] = useState('');
  const [mode, setMode] = useState<ImportMode>('skip');
  const [busy, setBusy] = useState(false);
  const [progress, setProgress] = useState('');
  const [error, setError] = useState('');
  const [result, setResult] = useState<ImportResult | null>(null);
  const validCount = useMemo(() => rows.filter((row) => normalizeVideo(row).ok).length, [rows]);
  const close = () => { if (!busy) { onClose(); reset(); } };
  const reset = () => {
    setRows([]);
    setFilename('');
    setMode('skip');
    setProgress('');
    setError('');
    setResult(null);
    if (input.current) input.current.value = '';
  };

  const readFile = async (file?: File) => {
    reset();
    if (!file) return;
    if (!/\.csv$/i.test(file.name)) { setError('Choose a .csv file.'); return; }
    if (file.size > MAX_FILE_SIZE) { setError('CSV files must be 20 MB or smaller.'); return; }
    try {
      const parsed = parseVideoFile(await file.text());
      setRows(parsed);
      setFilename(file.name);
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Could not read this CSV file.');
    }
  };

  const importRows = async () => {
    if (!rows.length || busy) return;
    setBusy(true);
    setError('');
    setResult(null);
    const totals: ImportResult = { created: 0, updated: 0, skipped: 0, failedCount: 0, failed: [] };
    const batchStart = Date.now();
    try {
      for (let offset = 0; offset < rows.length; offset += BATCH_SIZE) {
        const batch = rows.slice(offset, offset + BATCH_SIZE);
        setProgress(`Importing ${Math.min(offset + batch.length, rows.length).toLocaleString()} of ${rows.length.toLocaleString()}…`);
        const response = await api.post<BatchResult>('/admin/videos/import', {
          items: batch,
          mode,
          createCategories: true,
          offset,
          batchStart,
        });
        totals.created += response.created;
        totals.updated += response.updated;
        totals.skipped += response.skipped;
        totals.failedCount += response.failedCount;
        if (response.failed) totals.failed.push(...response.failed.slice(0, Math.max(0, 200 - totals.failed.length)));
      }
      setResult(totals);
      setProgress('');
      onDone();
    } catch (e) {
      setResult(totals);
      setProgress('');
      setError(`Import stopped after ${totals.created + totals.updated + totals.skipped + totals.failedCount} row(s): ${e instanceof Error ? e.message : 'Request failed'}`);
      onDone();
    } finally {
      setBusy(false);
    }
  };

  return (
    <Modal open={open} onClose={close} title="Import videos from CSV" wide>
      <div className="space-y-4 p-4 sm:p-6">
        <p className="text-sm text-zinc-400">
          Import video metadata from a CSV with a header row. Common columns include title, link, thumbnail, description, category, tags, actors, duration, creator, views and published. Quoted commas and multiline values are supported.
        </p>
        <input ref={input} type="file" accept=".csv,text/csv" className="sr-only" onChange={(e) => void readFile(e.currentTarget.files?.[0])} data-testid="video-csv-file" />
        <Button variant="secondary" onClick={() => input.current?.click()} disabled={busy} data-testid="choose-video-csv">
          <FileUp className="h-4 w-4" /> {filename || 'Choose CSV file'}
        </Button>
        {rows.length > 0 && (
          <>
            <div className="grid gap-3 sm:grid-cols-2">
              <div className="rounded-xl bg-zinc-900/70 p-3 text-sm">
                <p className="font-medium">{rows.length.toLocaleString()} rows read</p>
                <p className="mt-1 text-xs text-zinc-400">{validCount.toLocaleString()} valid · {(rows.length - validCount).toLocaleString()} need a title and valid link</p>
              </div>
              <label className="space-y-1 text-sm">
                <span className="font-medium">If a video already exists</span>
                <Select value={mode} onChange={(e) => setMode(e.target.value as ImportMode)} disabled={busy} aria-label="Duplicate handling">
                  <option value="skip">Skip existing videos</option>
                  <option value="update">Update existing videos</option>
                  <option value="add">Add all as new</option>
                </Select>
              </label>
            </div>
            <p className="text-xs text-zinc-500">Blocked safety terms are still enforced. Videos matched by the safety rule are saved unpublished.</p>
          </>
        )}
        {progress && <p className="text-sm text-zinc-300" role="status">{progress}</p>}
        {error && <Alert>{error}</Alert>}
        {result && (
          <Alert kind={result.failedCount ? 'info' : 'success'}>
            Imported {result.created.toLocaleString()} new, updated {result.updated.toLocaleString()}, skipped {result.skipped.toLocaleString()}, and rejected {result.failedCount.toLocaleString()} row(s).
            {result.failed.length > 0 && (
              <ul className="mt-2 max-h-32 list-disc space-y-1 overflow-y-auto pl-5">
                {result.failed.slice(0, 10).map((failure, i) => <li key={`${failure.row}-${i}`}>Record {failure.row}: {failure.error}</li>)}
              </ul>
            )}
          </Alert>
        )}
        <div className="flex flex-wrap justify-end gap-2 border-t border-white/[.06] pt-4">
          <Button variant="secondary" onClick={close} disabled={busy}>Close</Button>
          <Button onClick={importRows} loading={busy} disabled={!rows.length || validCount === 0} data-testid="import-video-csv">Import videos</Button>
        </div>
      </div>
    </Modal>
  );
}
