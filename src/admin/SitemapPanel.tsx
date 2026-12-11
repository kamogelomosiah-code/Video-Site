import { useEffect, useState } from 'react';
import { Check, Copy, Download, ExternalLink, Megaphone, RefreshCw } from 'lucide-react';
import { api } from '../lib/api';
import { timeAgo } from '../lib/utils';
import { Alert, Button, cx, useToast } from '../components/ui';

type Info = {
  url: string; builtAt: string; total: number; videos: number; pages: number;
  files: Array<{ name: string; url: string; count: number; bytes: number }>;
  single: { url: string; bytes: number } | null;
  index: string; robots: string;
};

const size = (b: number) => (b > 1e6 ? `${(b / 1e6).toFixed(1)} MB` : `${Math.max(1, Math.round(b / 1e3))} KB`);
const pathOf = (u: string) => { try { return new URL(u).pathname; } catch { return u; } };

/** The site's sitemap: its address, what's in it, downloads, and how to send it to search engines. */
export function SitemapPanel() {
  const { toast } = useToast();
  const [info, setInfo] = useState<Info | null>(null);
  const [error, setError] = useState('');
  const [busy, setBusy] = useState<'' | 'rebuild' | 'announce'>('');
  const [copied, setCopied] = useState(false);
  const [note, setNote] = useState<{ ok: boolean; message: string } | null>(null);

  useEffect(() => { api.get<Info>('/admin/sitemap').then(setInfo).catch((e) => setError(e.message)); }, []);

  const copy = async () => {
    if (!info) return;
    try { await navigator.clipboard.writeText(info.url); } catch { /* older browsers: the address is shown anyway */ }
    setCopied(true); setTimeout(() => setCopied(false), 1500);
  };
  const rebuild = async () => {
    setBusy('rebuild');
    try { setInfo(await api.post<Info>('/admin/sitemap/rebuild', {})); toast('Sitemap rebuilt'); }
    catch (e: any) { setError(e.message); }
    finally { setBusy(''); }
  };
  const announce = async () => {
    setBusy('announce'); setNote(null);
    try { setNote(await api.post<{ ok: boolean; message: string }>('/admin/sitemap/announce', {})); }
    catch (e: any) { setNote({ ok: false, message: e.message }); }
    finally { setBusy(''); }
  };

  if (error) return <Alert>{error}</Alert>;
  if (!info) return <div className="skeleton h-40 rounded-2xl" />;
  const origin = info.url.replace(/\/sitemap\.xml$/, '');

  return (
    <div className="space-y-4" data-testid="sitemap-panel">
      {/* The address */}
      <div>
        <p className="mb-1.5 text-sm font-medium">Your sitemap</p>
        <div className="flex flex-wrap items-center gap-2">
          <code className="w-full min-w-0 break-all rounded-xl bg-zinc-900 px-3 py-2.5 text-sm text-zinc-200 sm:w-auto sm:flex-1 sm:truncate sm:break-normal" data-testid="sitemap-url">{info.url}</code>
          <Button type="button" variant="secondary" onClick={copy} aria-label="Copy sitemap address">{copied ? <Check className="h-4 w-4" /> : <Copy className="h-4 w-4" />} {copied ? 'Copied' : 'Copy'}</Button>
          <a href={pathOf(info.url)} target="_blank" rel="noopener noreferrer" className="ripple inline-flex h-11 items-center gap-1.5 rounded-full bg-white/[.06] px-4 text-sm sm:h-10 hover:bg-white/[.1]"><ExternalLink className="h-4 w-4" /> Open</a>
          <a href={pathOf(info.url)} download="sitemap.xml" className="ripple inline-flex h-11 items-center gap-1.5 rounded-full bg-white/[.06] px-4 text-sm sm:h-10 hover:bg-white/[.1]" data-testid="sitemap-download"><Download className="h-4 w-4" /> Download</a>
        </div>
      </div>

      {/* What's in it */}
      <div className="grid grid-cols-3 gap-2 text-center">
        {[['Addresses', info.total], ['Videos', info.videos], ['Other pages', info.pages]].map(([label, n]) => (
          <div key={label as string} className="rounded-xl bg-zinc-900/70 px-2 py-3">
            <div className="text-xl font-semibold tabular-nums">{Number(n).toLocaleString()}</div>
            <div className="text-xs text-zinc-500">{label}</div>
          </div>
        ))}
      </div>
      <p className="text-xs text-zinc-500">Other pages are the home page, each category, each topic with 2+ videos and the advertise page. Hidden videos are left out. Videos include their thumbnail so they can appear in Google Images.</p>

      <div className="overflow-hidden rounded-xl bg-zinc-900/50">
        <table className="w-full text-left text-sm">
          <thead className="bg-zinc-900/60 text-xs text-zinc-500"><tr><th className="px-3 py-2 font-medium">File</th><th className="px-3 py-2 text-right font-medium">Addresses</th><th className="hidden px-3 py-2 text-right font-medium sm:table-cell">Size</th><th className="px-3 py-2" /></tr></thead>
          <tbody className="divide-y divide-white/[.06]" data-testid="sitemap-files">
            <tr>
              <td className="px-3 py-2 font-mono text-xs">sitemap.xml <span className="font-sans text-zinc-500">(index: submit this one)</span></td>
              <td className="px-3 py-2 text-right tabular-nums text-zinc-400">{info.files.length} files</td>
              <td className="hidden px-3 py-2 text-right text-zinc-500 sm:table-cell">{size(new Blob([info.index]).size)}</td>
              <td className="px-3 py-2 text-right"><a href="/sitemap.xml" download className="inline-flex h-11 w-11 items-center justify-center rounded-full text-zinc-400 hover:text-zinc-200 sm:h-9 sm:w-9" aria-label="Download sitemap.xml"><Download className="h-4 w-4" /></a></td>
            </tr>
            {info.files.map((f) => (
              <tr key={f.name}>
                <td className="px-3 py-2 font-mono text-xs"><a href={pathOf(f.url)} target="_blank" rel="noopener noreferrer" className="inline-flex min-h-9 items-center hover:underline">{f.name}</a></td>
                <td className="px-3 py-2 text-right tabular-nums">{f.count.toLocaleString()}</td>
                <td className="hidden px-3 py-2 text-right text-zinc-500 sm:table-cell">{size(f.bytes)}</td>
                <td className="px-3 py-2 text-right"><a href={pathOf(f.url)} download className="inline-flex h-11 w-11 items-center justify-center rounded-full text-zinc-400 hover:text-zinc-200 sm:h-9 sm:w-9" aria-label={`Download ${f.name}`}><Download className="h-4 w-4" /></a></td>
              </tr>
            ))}
            {info.single && (
              <tr>
                <td className="px-3 py-2 font-mono text-xs">sitemap-all.xml <span className="font-sans text-zinc-500">(everything in one file)</span></td>
                <td className="px-3 py-2 text-right tabular-nums">{info.total.toLocaleString()}</td>
                <td className="hidden px-3 py-2 text-right text-zinc-500 sm:table-cell">{size(info.single.bytes)}</td>
                <td className="px-3 py-2 text-right"><a href="/sitemap-all.xml" download className="inline-flex h-11 w-11 items-center justify-center rounded-full text-zinc-400 hover:text-zinc-200 sm:h-9 sm:w-9" aria-label="Download sitemap-all.xml" data-testid="sitemap-all"><Download className="h-4 w-4" /></a></td>
              </tr>
            )}
          </tbody>
        </table>
      </div>

      <div className="flex flex-wrap items-center gap-2 text-sm">
        <span className="text-zinc-500">Updated {timeAgo(info.builtAt)}. It refreshes by itself every 10 minutes and whenever videos change.</span>
        <Button type="button" variant="ghost" onClick={rebuild} loading={busy === 'rebuild'} data-testid="sitemap-rebuild"><RefreshCw className="h-4 w-4" /> Rebuild now</Button>
      </div>

      {/* Sending it to search engines */}
      <div className="rounded-xl bg-zinc-900/50 p-4 text-sm">
        <p className="font-medium">Send it to search engines</p>
        <ol className="mt-2 list-decimal space-y-1.5 pl-5 text-zinc-400">
          <li>
            <b className="text-zinc-200">Google:</b> open{' '}
            <a href={`https://search.google.com/search-console/sitemaps?resource_id=${encodeURIComponent(origin + '/')}`} target="_blank" rel="noopener noreferrer" className="text-brand-300 hover:underline">Search Console → Sitemaps</a>, type <code className="text-zinc-200">sitemap.xml</code> and press Submit.
          </li>
          <li>
            <b className="text-zinc-200">Bing:</b> open{' '}
            <a href="https://www.bing.com/webmasters/sitemaps" target="_blank" rel="noopener noreferrer" className="text-brand-300 hover:underline">Bing Webmaster Tools → Sitemaps</a> and submit <code className="break-all text-zinc-200">{info.url}</code>.
          </li>
          <li>Search engines also find it on their own: it's listed in <a href="/robots.txt" target="_blank" rel="noopener noreferrer" className="text-brand-300 hover:underline">robots.txt</a>.</li>
        </ol>
        <div className="mt-3 flex flex-wrap items-center gap-3">
          <Button type="button" variant="secondary" onClick={announce} loading={busy === 'announce'} data-testid="sitemap-announce"><Megaphone className="h-4 w-4" /> Tell Bing & others now</Button>
          <span className="text-xs text-zinc-500">Sends every address to IndexNow (Bing, Yandex, Seznam, Naver). New videos are sent automatically.</span>
        </div>
        {note && <p className={cx('mt-2 text-sm', note.ok ? 'text-emerald-300' : 'text-amber-300')} data-testid="sitemap-note">{note.message}</p>}
      </div>

      <details className="rounded-xl bg-zinc-900/50">
        <summary className="flex min-h-11 cursor-pointer items-center px-3 text-sm text-zinc-400 hover:text-zinc-200">Show sitemap.xml</summary>
        <pre className="max-h-72 overflow-auto whitespace-pre-wrap break-all border-t border-white/[.06] p-3 text-[11px] leading-relaxed text-zinc-300" data-testid="sitemap-xml">{info.index.replace(/></g, '>\n<')}</pre>
      </details>
    </div>
  );
}
