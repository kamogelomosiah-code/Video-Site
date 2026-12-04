import { useState } from 'react';
import { Check, Copy, Database, KeyRound, Trash2 } from 'lucide-react';
import { api } from '../lib/api';
import { useAuth } from '../lib/auth';
import { ago, useLoad } from './shared';

type Key = { id: string; name: string; prefix: string; scopes: string[]; createdAt: string; lastUsedAt?: string; uses?: number };
const field = 'h-10 w-full rounded-xl border border-white/[.08] bg-zinc-950 px-3 text-sm text-zinc-100 outline-none focus:border-brand-400/60';

function CopyBox({ text, label }: { text: string; label?: string }) {
  const [done, setDone] = useState(false);
  return (
    <div className="relative">
      {label && <p className="mb-1 text-xs font-semibold text-zinc-400">{label}</p>}
      <pre className="overflow-x-auto rounded-2xl bg-black/60 p-3 pr-12 text-xs leading-relaxed text-zinc-200 ring-1 ring-white/[.06]"><code>{text}</code></pre>
      <button type="button" onClick={() => { navigator.clipboard?.writeText(text); setDone(true); setTimeout(() => setDone(false), 1200); }} className="absolute right-2 top-[calc(50%)] grid h-8 w-8 -translate-y-1/2 place-items-center rounded-lg bg-white/[.06] hover:bg-white/[.12]" style={label ? { top: 'calc(50% + 10px)' } : undefined} aria-label="Copy">{done ? <Check className="h-4 w-4 text-emerald-300" /> : <Copy className="h-4 w-4" />}</button>
    </div>
  );
}

/** Your own API: keys, what's stored, and how to call it. */
export default function ApiPage() {
  const { isAdmin } = useAuth();
  const keys = useLoad<Key[]>('/me/keys', [isAdmin]);
  const cols = useLoad<Array<{ name: string; count: number }>>('/v1/data', [isAdmin]);
  const health = useLoad<{ storage: string; db: boolean }>('/health');
  const [name, setName] = useState('My app');
  const [write, setWrite] = useState(true);
  const [fresh, setFresh] = useState<string>('');
  const [col, setCol] = useState('');
  const records = useLoad<{ items: any[]; total: number }>(col ? `/v1/data/${col}?limit=20` : '/health', [col]);
  const [newRec, setNewRec] = useState('{\n  "title": "Hello",\n  "done": false\n}');
  const [msg, setMsg] = useState('');
  if (!isAdmin) return <p className="py-20 text-center text-sm text-zinc-400">Sign in as the owner to manage your API.</p>;
  const origin = window.location.origin;
  const K = fresh || 'kp_YOUR_KEY';

  const create = async () => {
    const r = await api.post<Key & { secret: string }>('/me/keys', { name, scopes: write ? ['read', 'write'] : ['read'] });
    setFresh(r.secret); keys.reload();
  };
  const add = async () => {
    setMsg('');
    try { const target = col || 'notes'; await api.post(`/v1/data/${target}`, JSON.parse(newRec)); setCol(target); records.reload(); cols.reload(); setMsg('Saved'); }
    catch (e: any) { setMsg(e.message.includes('JSON') ? 'That is not valid JSON' : e.message); }
  };

  return (
    <div className="animate-page max-w-4xl space-y-8" data-testid="api-page">
      <div>
        <h1 className="text-2xl font-semibold tracking-tight">Your API</h1>
        <p className="text-sm text-zinc-400">Store and read your own data from any project, plus your drive files and GitHub stats. Everything is kept in your MongoDB database.</p>
        {health.data && <p className="mt-2 inline-flex items-center gap-2 rounded-full bg-white/[.05] px-3 py-1 text-xs" data-testid="storage"><Database className="h-3.5 w-3.5" />Storage: <b className={health.data.storage === 'mongodb' ? 'text-emerald-300' : 'text-amber-300'}>{health.data.storage === 'mongodb' ? 'MongoDB' : 'local file (MONGODB_URI not set)'}</b></p>}
      </div>

      <section className="rounded-3xl bg-white/[.03] p-5 ring-1 ring-white/[.06]">
        <h2 className="flex items-center gap-2 font-semibold"><KeyRound className="h-4 w-4" /> API keys</h2>
        <p className="mt-1 text-sm text-zinc-400">A key is shown once, then stored only as a fingerprint. Use read-only keys for websites, read + write for your own servers.</p>
        <div className="mt-4 flex flex-wrap items-center gap-2">
          <input value={name} onChange={(e) => setName(e.target.value)} className={field + ' max-w-56'} aria-label="Key name" />
          <label className="flex items-center gap-2 text-sm text-zinc-300"><input type="checkbox" checked={write} onChange={(e) => setWrite(e.target.checked)} className="accent-brand-500" /> Can write</label>
          <button type="button" onClick={create} className="ripple h-10 rounded-full bg-white px-4 text-sm font-semibold text-zinc-950" data-testid="create-key">Create key</button>
        </div>
        {fresh && <div className="mt-4 rounded-2xl bg-emerald-500/10 p-3 ring-1 ring-emerald-500/30" data-testid="new-key"><p className="mb-2 text-sm text-emerald-200">Copy this key now. It won't be shown again.</p><CopyBox text={fresh} /></div>}
        <ul className="mt-4 divide-y divide-white/[.06]" data-testid="keys">
          {(keys.data || []).map((k) => (
            <li key={k.id} className="flex flex-wrap items-center gap-3 py-2.5 text-sm">
              <code className="rounded bg-white/[.06] px-2 py-0.5 text-xs">{k.prefix}…</code>
              <span className="flex-1">{k.name} <span className="text-xs text-zinc-500">· {k.scopes.join(' + ')} · {k.lastUsedAt ? `used ${ago(k.lastUsedAt)}` : 'never used'}</span></span>
              <button type="button" onClick={async () => { if (confirm(`Revoke “${k.name}”? Apps using it stop working.`)) { await api.del(`/me/keys/${k.id}`); keys.reload(); } }} className="grid h-9 w-9 place-items-center rounded-full text-red-300 hover:bg-red-500/10" aria-label={`Revoke ${k.name}`}><Trash2 className="h-4 w-4" /></button>
            </li>
          ))}
          {keys.data && !keys.data.length && <li className="py-2 text-sm text-zinc-500">No keys yet.</li>}
        </ul>
      </section>

      <section className="rounded-3xl bg-white/[.03] p-5 ring-1 ring-white/[.06]" data-testid="data-browser">
        <h2 className="flex items-center gap-2 font-semibold"><Database className="h-4 w-4" /> Your data</h2>
        <p className="mt-1 text-sm text-zinc-400">Collections are created the first time you save to them. Any JSON object can be a record.</p>
        <div className="mt-4 flex flex-wrap gap-2">
          {(cols.data || []).map((c) => <button key={c.name} type="button" onClick={() => setCol(c.name)} className={`h-9 rounded-full px-3.5 text-sm ${col === c.name ? 'bg-brand-500 text-[var(--on-accent)]' : 'bg-white/[.06] text-zinc-300'}`}>{c.name} <span className="opacity-70">{c.count}</span></button>)}
          <input value={col} onChange={(e) => setCol(e.target.value.toLowerCase().replace(/[^a-z0-9_-]/g, ''))} placeholder="collection name" className={field + ' max-w-48'} aria-label="Collection" data-testid="collection" />
        </div>
        <div className="mt-4 grid gap-4 md:grid-cols-2">
          <div>
            <p className="mb-1 text-xs font-semibold text-zinc-400">Add a record to “{col || 'notes'}”</p>
            <textarea value={newRec} onChange={(e) => setNewRec(e.target.value)} rows={6} className="w-full rounded-2xl border border-white/[.08] bg-zinc-950 p-3 font-mono text-xs" aria-label="Record JSON" data-testid="record-json" />
            <button type="button" onClick={add} className="ripple mt-2 h-9 rounded-full bg-white px-4 text-xs font-semibold text-zinc-950" data-testid="add-record">Save record</button>
            {msg && <span className="ml-3 text-xs text-emerald-300">{msg}</span>}
          </div>
          <div>
            <p className="mb-1 text-xs font-semibold text-zinc-400">{col ? `Latest in “${col}” (${(records.data as any)?.total ?? 0})` : 'Pick a collection'}</p>
            <div className="max-h-64 space-y-2 overflow-y-auto" data-testid="records">
              {col && ((records.data as any)?.items || []).map((r: any) => (
                <div key={r.id} className="group relative rounded-xl bg-black/40 p-2.5 font-mono text-[11px] text-zinc-300">
                  <pre className="whitespace-pre-wrap break-all">{JSON.stringify(r, null, 1)}</pre>
                  <button type="button" onClick={async () => { await api.del(`/v1/data/${col}/${r.id}`); records.reload(); cols.reload(); }} className="absolute right-1.5 top-1.5 grid h-7 w-7 place-items-center rounded-lg text-red-300 opacity-0 hover:bg-red-500/10 group-hover:opacity-100" aria-label="Delete record"><Trash2 className="h-3.5 w-3.5" /></button>
                </div>
              ))}
            </div>
          </div>
        </div>
      </section>

      <section className="space-y-4" data-testid="api-docs">
        <h2 className="font-semibold">How to call it</h2>
        <p className="text-sm text-zinc-400">Base address <code className="rounded bg-white/[.06] px-1.5">{origin}/api/v1</code>. Send the key in the <code className="rounded bg-white/[.06] px-1.5">Authorization</code> header. Works from any website (CORS is open), but put write keys only on servers.</p>
        <CopyBox label="Check your key" text={`curl ${origin}/api/v1 \\\n  -H "Authorization: Bearer ${K}"`} />
        <CopyBox label="Save a record (collection is created automatically)" text={`curl -X POST ${origin}/api/v1/data/notes \\\n  -H "Authorization: Bearer ${K}" \\\n  -H "Content-Type: application/json" \\\n  -d '{"title":"Buy milk","done":false}'`} />
        <CopyBox label="List records (newest first, search with q)" text={`curl "${origin}/api/v1/data/notes?limit=20&q=milk" \\\n  -H "Authorization: Bearer ${K}"`} />
        <CopyBox label="Update or delete one" text={`curl -X PATCH ${origin}/api/v1/data/notes/RECORD_ID -H "Authorization: Bearer ${K}" -H "Content-Type: application/json" -d '{"done":true}'\ncurl -X DELETE ${origin}/api/v1/data/notes/RECORD_ID -H "Authorization: Bearer ${K}"`} />
        <CopyBox label="JavaScript (browser or Node 18+)" text={`const API = '${origin}/api/v1';\nconst KEY = '${K}';\nconst call = (path, opts = {}) =>\n  fetch(API + path, { ...opts, headers: { Authorization: 'Bearer ' + KEY, 'Content-Type': 'application/json', ...opts.headers } })\n    .then(async (r) => { const b = await r.json(); if (!r.ok) throw new Error(b.error); return b; });\n\nawait call('/data/notes', { method: 'POST', body: JSON.stringify({ title: 'Hello' }) });\nconst { items } = await call('/data/notes?limit=10');`} />
        <CopyBox label="Python" text={`import requests\nAPI = "${origin}/api/v1"\nH = {"Authorization": "Bearer ${K}"}\nrequests.post(f"{API}/data/notes", json={"title": "Hello"}, headers=H)\nprint(requests.get(f"{API}/data/notes", headers=H).json())`} />
        <CopyBox label="Files and projects" text={`curl -F file=@photo.jpg -F folder=Photos ${origin}/api/v1/files -H "Authorization: Bearer ${K}"\ncurl ${origin}/api/v1/files -H "Authorization: Bearer ${K}"\ncurl ${origin}/api/v1/projects -H "Authorization: Bearer ${K}"\ncurl ${origin}/api/v1/projects/Video-Site/history -H "Authorization: Bearer ${K}"`} />
        <div className="overflow-x-auto rounded-2xl ring-1 ring-white/[.06]">
          <table className="w-full text-left text-sm">
            <thead className="bg-white/[.04] text-xs text-zinc-400"><tr><th className="px-3 py-2">Method</th><th className="px-3 py-2">Path</th><th className="px-3 py-2">What it does</th><th className="px-3 py-2">Key needs</th></tr></thead>
            <tbody className="divide-y divide-white/[.05]">
              {[
                ['GET', '/data', 'Your collections and record counts', 'read'], ['GET', '/data/:collection', 'Records (?limit, skip, q, sort=createdAt|-createdAt|updatedAt)', 'read'],
                ['POST', '/data/:collection', 'Add a record (JSON object, up to 256 KB)', 'write'], ['GET', '/data/:collection/:id', 'One record', 'read'],
                ['PUT', '/data/:collection/:id', 'Replace a record', 'write'], ['PATCH', '/data/:collection/:id', 'Change some fields', 'write'], ['DELETE', '/data/:collection/:id', 'Delete a record', 'write'],
                ['GET', '/files', 'Drive files', 'read'], ['POST', '/files', 'Upload (multipart: file, folder, public)', 'write'], ['GET', '/files/:id', 'Download a file', 'read'],
                ['GET', '/projects', 'GitHub projects with stats and live status', 'read'], ['GET', '/projects/:name/history', 'Snapshots and change log', 'read'],
              ].map((r) => <tr key={r[0] + r[1]}><td className="px-3 py-2 font-mono text-xs text-brand-300">{r[0]}</td><td className="px-3 py-2 font-mono text-xs">{r[1]}</td><td className="px-3 py-2 text-zinc-300">{r[2]}</td><td className="px-3 py-2 text-xs text-zinc-400">{r[3]}</td></tr>)}
            </tbody>
          </table>
        </div>
        <p className="text-xs text-zinc-500">Limits: 600 requests a minute per address; files up to 25 MB. Errors come back as <code>{'{"error": "…"}'}</code> with a matching status code.</p>
      </section>
    </div>
  );
}
