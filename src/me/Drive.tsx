import { useRef, useState } from 'react';
import { Download, Eye, FileText, Film, Globe, Image as ImageIcon, Lock, Music, Trash2, Upload, File as FileIcon } from 'lucide-react';
import { api } from '../lib/api';
import { useAuth } from '../lib/auth';
import { fmtDate, useLoad } from './shared';

interface DriveFile { id: string; name: string; size: number; type: string; folder: string; public: boolean; createdAt: string }

const size = (b: number) => (b < 1024 ? `${b} B` : b < 1048576 ? `${(b / 1024).toFixed(0)} KB` : `${(b / 1048576).toFixed(1)} MB`);
const icon = (t: string) => (t.startsWith('image/') ? ImageIcon : t.startsWith('video/') ? Film : t.startsWith('audio/') ? Music : /pdf|text|word|document/.test(t) ? FileText : FileIcon);
const viewable = (t: string) => /^(image\/(png|jpe?g|gif|webp|avif)|application\/pdf|text\/plain|audio\/|video\/)/.test(t);

export default function Drive() {
  const { isAdmin } = useAuth();
  const { data, error, setData } = useLoad<DriveFile[]>('/me/files', [isAdmin]);
  const [folder, setFolder] = useState('All');
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState('');
  const [newFolder, setNewFolder] = useState('');
  const [makePublic, setMakePublic] = useState(false);
  const input = useRef<HTMLInputElement>(null);
  const files = data || [];
  const folders = ['All', ...[...new Set(files.map((f) => f.folder))].sort()];
  const shown = folder === 'All' ? files : files.filter((f) => f.folder === folder);
  // The download link carries the owner's sign-in only through the API, so private files open via a blob.
  const open = async (f: DriveFile, view: boolean) => {
    if (f.public) return window.open(`/api/me/files/${f.id}/download${view ? '?view=1' : ''}`, '_blank', 'noopener');
    const token = localStorage.getItem('elysian_token');
    const res = await fetch(`/api/me/files/${f.id}/download${view ? '?view=1' : ''}`, { headers: token ? { Authorization: `Bearer ${token}` } : {} });
    const url = URL.createObjectURL(new Blob([await res.blob()], { type: view ? f.type : 'application/octet-stream' }));
    const a = document.createElement('a');
    a.href = url;
    if (view) a.target = '_blank'; else a.download = f.name;
    a.click();
    setTimeout(() => URL.revokeObjectURL(url), 60_000);
  };

  async function upload(list: FileList | null) {
    if (!list?.length) return;
    setBusy(true); setMsg('');
    const added: DriveFile[] = [];
    for (const file of Array.from(list)) {
      const fd = new FormData();
      fd.append('file', file);
      fd.append('folder', newFolder.trim() || (folder !== 'All' ? folder : 'General'));
      fd.append('public', String(makePublic));
      try { added.push(await api.form<DriveFile>('/me/files', fd)); } catch (e: any) { setMsg(`${file.name}: ${e.message}`); }
    }
    setData([...added, ...files]);
    setBusy(false);
    if (input.current) input.current.value = '';
  }
  const patch = async (f: DriveFile, body: Partial<DriveFile>) => {
    const next = await api.patch<DriveFile>(`/me/files/${f.id}`, body);
    setData(files.map((x) => (x.id === f.id ? next : x)));
  };
  const remove = async (f: DriveFile) => {
    if (!confirm(`Delete “${f.name}”?`)) return;
    await api.del(`/me/files/${f.id}`);
    setData(files.filter((x) => x.id !== f.id));
  };

  return (
    <div className="animate-page" data-testid="drive">
      <div className="flex flex-col gap-1">
        <h1 className="text-2xl font-semibold tracking-tight">Drive</h1>
        <p className="text-sm text-zinc-400">{isAdmin ? 'Your files in the cloud. Public files are shown to visitors; private ones only to you.' : 'Documents and media shared by Kamo.'}</p>
      </div>

      {isAdmin && (
        <div
          className="mt-6 rounded-3xl border border-dashed border-white/[.12] bg-white/[.02] p-5"
          onDragOver={(e) => e.preventDefault()}
          onDrop={(e) => { e.preventDefault(); upload(e.dataTransfer.files); }}
        >
          <div className="flex flex-col gap-3 sm:flex-row sm:items-center">
            <button type="button" disabled={busy} onClick={() => input.current?.click()} className="ripple inline-flex h-11 items-center justify-center gap-2 rounded-full bg-brand-500 px-5 text-sm font-semibold text-[var(--on-accent)] disabled:opacity-50">
              <Upload className="h-4 w-4" />{busy ? 'Uploading…' : 'Upload files'}
            </button>
            <input ref={input} type="file" multiple hidden onChange={(e) => upload(e.target.files)} data-testid="drive-input" />
            <input value={newFolder} onChange={(e) => setNewFolder(e.target.value)} placeholder={`Folder (${folder !== 'All' ? folder : 'General'})`} className="h-11 rounded-full border border-white/[.08] bg-zinc-950 px-4 text-sm outline-none focus:border-brand-400/60 sm:w-48" />
            <label className="inline-flex cursor-pointer items-center gap-2 text-sm text-zinc-300">
              <input type="checkbox" checked={makePublic} onChange={(e) => setMakePublic(e.target.checked)} className="h-6 w-6 accent-brand-500 sm:h-4 sm:w-4" /> Public
            </label>
            <span className="text-xs text-zinc-500 sm:ml-auto">or drop files here · up to 25 MB each</span>
          </div>
          {msg && <p className="mt-3 text-sm text-red-300">{msg}</p>}
        </div>
      )}

      <div className="mt-6 flex gap-1.5 overflow-x-auto">
        {folders.map((f) => (
          <button key={f} type="button" onClick={() => setFolder(f)} className={`ripple h-11 shrink-0 rounded-full px-4 text-sm font-medium sm:h-9 sm:px-3.5 sm:text-xs ${folder === f ? 'bg-white text-zinc-950' : 'bg-white/[.05] text-zinc-300 hover:bg-white/[.09]'}`}>{f}</button>
        ))}
      </div>

      {error && <p className="mt-6 text-sm text-red-300">{error}</p>}
      <ul className="mt-4 divide-y divide-white/[.05] overflow-hidden rounded-3xl bg-white/[.02] ring-1 ring-white/[.06]">
        {data && !shown.length && <li className="px-5 py-10 text-center text-sm text-zinc-500">{isAdmin ? 'No files yet. Upload your CV, certificates or anything you want to keep.' : 'Nothing shared yet.'}</li>}
        {shown.map((f) => {
          const Icon = icon(f.type);
          return (
            <li key={f.id} className="flex items-center gap-3 px-4 py-3" data-testid="drive-file">
              <span className="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl bg-white/[.05] text-zinc-300"><Icon className="h-5 w-5" /></span>
              <div className="min-w-0 flex-1">
                <p className="truncate text-sm font-medium">{f.name}</p>
                <p className="text-xs text-zinc-500">{f.folder} · {size(f.size)} · {fmtDate(f.createdAt)}</p>
              </div>
              {isAdmin && (
                <button type="button" onClick={() => patch(f, { public: !f.public })} title={f.public ? 'Public: click to make private' : 'Private: click to make public'} className={`ripple inline-flex h-11 items-center gap-1 rounded-full px-3 text-xs sm:h-8 sm:text-[11px] ${f.public ? 'bg-emerald-500/10 text-emerald-300' : 'bg-white/[.05] text-zinc-400'}`}>
                  {f.public ? <Globe className="h-3.5 w-3.5" /> : <Lock className="h-3.5 w-3.5" />}<span className="hidden sm:inline">{f.public ? 'Public' : 'Private'}</span>
                </button>
              )}
              {viewable(f.type) && <button type="button" onClick={() => open(f, true)} aria-label={`View ${f.name}`} className="ripple flex h-11 w-11 items-center justify-center rounded-full sm:h-9 sm:w-9 text-zinc-400 hover:bg-white/[.06] hover:text-white"><Eye className="h-4 w-4" /></button>}
              <button type="button" onClick={() => open(f, false)} aria-label={`Download ${f.name}`} className="ripple flex h-11 w-11 items-center justify-center rounded-full sm:h-9 sm:w-9 text-zinc-400 hover:bg-white/[.06] hover:text-white"><Download className="h-4 w-4" /></button>
              {isAdmin && <button type="button" onClick={() => remove(f)} aria-label={`Delete ${f.name}`} className="ripple flex h-11 w-11 items-center justify-center rounded-full sm:h-9 sm:w-9 text-zinc-500 hover:bg-red-500/10 hover:text-red-300"><Trash2 className="h-4 w-4" /></button>}
            </li>
          );
        })}
      </ul>
    </div>
  );
}
