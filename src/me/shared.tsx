import { useEffect, useState, type ReactNode } from 'react';
import { api } from '../lib/api';

export interface Status { up: boolean; code: number; ms: number; checkedAt: string }
export interface Project {
  name: string; title: string; description: string; note: string; url: string; liveUrl: string;
  language: string; topics: string[]; stars: number; openIssues: number; private: boolean; archived: boolean;
  createdAt: string; updatedAt: string; pinned: boolean; hidden: boolean; status: Status | null;
}
export interface ProjectDetail extends Project {
  languages: Array<{ lang: string; pct: number }>;
  readme: string;
  releases: Array<{ name: string; tag: string; date: string; url: string }>;
  changelog: Array<{ sha: string; message: string; date: string; url: string }>;
}
export interface Profile {
  name: string; nickname: string; email: string; location?: string; availability?: string; profession: string;
  overview: string; links: Array<{ label: string; url: string }>; skills?: string[];
}

export function useLoad<T>(path: string, deps: unknown[] = []) {
  const [data, setData] = useState<T | null>(null);
  const [error, setError] = useState('');
  const [n, setN] = useState(0);
  useEffect(() => {
    let live = true;
    setError('');
    api.get<T>(path).then((d) => live && setData(d)).catch((e) => live && setError(e.message));
    return () => { live = false; };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [path, n, ...deps]);
  return { data, error, reload: () => setN((x) => x + 1), setData };
}

export function ago(iso?: string): string {
  if (!iso) return '';
  const s = (Date.now() - Date.parse(iso)) / 1000;
  if (s < 3600) return `${Math.max(1, Math.round(s / 60))} min ago`;
  if (s < 86400) return `${Math.round(s / 3600)} h ago`;
  const d = Math.round(s / 86400);
  if (d === 1) return 'yesterday';
  if (d < 30) return `${d} days ago`;
  if (d < 365) return `${Math.round(d / 30)} months ago`;
  return `${(d / 365).toFixed(1).replace(/\.0$/, '')} years ago`;
}
export const fmtDate = (iso?: string) => (iso ? new Date(iso).toLocaleDateString('en-ZA', { day: 'numeric', month: 'short', year: 'numeric' }) : '');

/** A picture of the live site; falls back to GitHub's project card. */
export function Preview({ p, className = '' }: { p: Project; className?: string }) {
  const owner = p.url.split('/').slice(-2, -1)[0];
  const gh = `https://opengraph.githubassets.com/1/${owner}/${p.name}`;
  const [src, setSrc] = useState(p.liveUrl ? `https://image.thum.io/get/width/800/crop/500/noanimate/${p.liveUrl}` : gh);
  return (
    <div className={`relative overflow-hidden bg-zinc-900 ${className}`}>
      <img src={src} alt="" loading="lazy" decoding="async" onError={() => src !== gh && setSrc(gh)} className="h-full w-full object-cover object-top" />
    </div>
  );
}

export function StatusDot({ s, withText = false }: { s: Status | null; withText?: boolean }) {
  const label = !s ? 'No live site' : s.up ? `Live · ${s.ms} ms` : 'Down';
  const color = !s ? 'bg-zinc-500' : s.up ? 'bg-emerald-400' : 'bg-red-500';
  return (
    <span className="inline-flex items-center gap-1.5 text-xs text-zinc-400" title={s ? `Checked ${ago(s.checkedAt)} · HTTP ${s.code || 'no answer'}` : ''}>
      <span className={`relative h-2 w-2 rounded-full ${color}`}>
        {s?.up && <span className="absolute inset-0 animate-ping rounded-full bg-emerald-400/60" />}
      </span>
      {withText && label}
    </span>
  );
}

export function Chip({ children }: { children: ReactNode }) {
  return <span className="inline-flex items-center rounded-full bg-white/[.06] px-2.5 py-1 text-[11px] font-medium text-zinc-300">{children}</span>;
}

/** Just enough Markdown for READMEs and AI answers: headings, lists, bold, code and links. */
export function Markdown({ text }: { text: string }) {
  const inline = (s: string, k: string) => {
    const out: ReactNode[] = [];
    const re = /(\*\*[^*]+\*\*|`[^`]+`|\[[^\]]+\]\((https?:\/\/[^)\s]+)\)|https?:\/\/[^\s)]+)/g;
    let last = 0, m: RegExpExecArray | null, i = 0;
    while ((m = re.exec(s))) {
      if (m.index > last) out.push(s.slice(last, m.index));
      const t = m[0];
      if (t.startsWith('**')) out.push(<strong key={k + i++} className="font-semibold text-white">{t.slice(2, -2)}</strong>);
      else if (t.startsWith('`')) out.push(<code key={k + i++} className="rounded bg-white/[.08] px-1 py-0.5 text-[0.9em]">{t.slice(1, -1)}</code>);
      else if (t.startsWith('[')) out.push(<a key={k + i++} href={m[2]} target="_blank" rel="noopener noreferrer" className="text-brand-400 underline-offset-2 hover:underline">{t.slice(1, t.indexOf(']'))}</a>);
      else out.push(<a key={k + i++} href={t} target="_blank" rel="noopener noreferrer" className="break-all text-brand-400 underline-offset-2 hover:underline">{t}</a>);
      last = m.index + t.length;
    }
    if (last < s.length) out.push(s.slice(last));
    return out;
  };
  const blocks: ReactNode[] = [];
  const lines = text.replace(/<[^>]+>/g, '').split('\n');
  let list: string[] = [];
  const flush = () => {
    if (list.length) blocks.push(<ul key={'u' + blocks.length} className="my-2 list-disc space-y-1 pl-5">{list.map((l, i) => <li key={i}>{inline(l, 'l' + blocks.length + i)}</li>)}</ul>);
    list = [];
  };
  let inCode = false;
  for (const raw of lines) {
    const line = raw.trimEnd();
    if (line.startsWith('```')) { inCode = !inCode; continue; }
    if (inCode) continue;
    const li = /^\s*[-*+]\s+(.*)$/.exec(line) || /^\s*\d+\.\s+(.*)$/.exec(line);
    if (li) { list.push(li[1]); continue; }
    flush();
    const h = /^(#{1,4})\s+(.*)$/.exec(line);
    if (h) blocks.push(<p key={blocks.length} className={`${h[1].length <= 2 ? 'mt-4 text-base' : 'mt-3 text-sm'} font-semibold text-white`}>{inline(h[2], 'h' + blocks.length)}</p>);
    else if (line.trim() && !/^!\[/.test(line.trim())) blocks.push(<p key={blocks.length} className="my-2">{inline(line, 'p' + blocks.length)}</p>);
  }
  flush();
  return <div className="text-sm leading-relaxed text-zinc-300">{blocks}</div>;
}
