import { useEffect, useState } from 'react';
import { CheckCircle2, CircleAlert, CircleDashed, ExternalLink, RefreshCw } from 'lucide-react';
import { api } from '../lib/api';
import { Alert, Button, cx } from '../components/ui';

type Check = { id: string; ok: boolean | null; title: string; detail: string; fix?: string; link?: string };
type Report = { checks: Check[]; score: number; tests: Array<{ label: string; url: string }>; samplePage: string };

/** The steps outside the site that decide how well it ranks (the site can't do these by itself). */
const OUTSIDE: Array<{ title: string; text: string; link?: string }> = [
  { title: 'Get your own domain', text: 'A short .com (or your country’s ending) that you own. Set PUBLIC_URL to it.' },
  { title: 'Submit the sitemap in Google Search Console', text: 'Verify the site with the code field above, then Sitemaps → type sitemap.xml → Submit.', link: 'https://search.google.com/search-console' },
  { title: 'Add the site to Bing Webmaster Tools', text: 'It can import everything from Search Console in one click. Bing also feeds DuckDuckGo and Yahoo.', link: 'https://www.bing.com/webmasters' },
  { title: 'Create social pages that link to the site', text: 'Then add them under “Social pages” above, so the links go both ways.' },
  { title: 'Share new videos and earn links', text: 'Post new videos on your social pages, and ask related sites, forums and directories to link to you. Links from real sites matter most for ranking.' },
  { title: 'Test your pages', text: 'Run the tests below after big changes: rich results for video pages, PageSpeed for speed and phones.' },
];

/** What helps the site rank: automatic checks of this site, the outside steps, and links to Google's own tests. */
export function SeoPanel() {
  const [r, setR] = useState<Report | null>(null);
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const load = () => {
    setBusy(true);
    api.get<Report>('/admin/seo/check').then(setR).catch((e) => setError(e.message)).finally(() => setBusy(false));
  };
  useEffect(load, []);

  if (error) return <Alert>{error}</Alert>;
  if (!r) return <div className="skeleton h-40 rounded-2xl" />;
  const todo = r.checks.filter((c) => c.ok === false);
  return (
    <div className="space-y-4" data-testid="seo-panel">
      <div className="flex flex-wrap items-center gap-3">
        <div className={cx('grid h-14 w-14 place-items-center rounded-2xl text-lg font-bold tabular-nums', r.score >= 80 ? 'bg-emerald-500/15 text-emerald-300' : r.score >= 50 ? 'bg-amber-500/15 text-amber-300' : 'bg-red-500/15 text-red-300')} data-testid="seo-score">{r.score}</div>
        <div className="min-w-0 flex-1">
          <p className="font-medium">SEO checklist</p>
          <p className="text-xs text-zinc-500">{todo.length ? `${todo.length} thing${todo.length === 1 ? '' : 's'} to do. ` : 'Everything the site can check is done. '}No site can be promised the top spot on Google: these are the things that help it rank.</p>
        </div>
        <Button type="button" variant="ghost" onClick={load} loading={busy}><RefreshCw className="h-4 w-4" /> Check again</Button>
      </div>

      <ul className="divide-y divide-zinc-900 overflow-hidden rounded-xl border border-zinc-900" data-testid="seo-checks">
        {r.checks.map((c) => (
          <li key={c.id} className="flex gap-3 px-3 py-2.5 text-sm" data-check={c.id} data-ok={String(c.ok)}>
            {c.ok ? <CheckCircle2 className="mt-0.5 h-4 w-4 shrink-0 text-emerald-400" /> : c.ok === false ? <CircleAlert className="mt-0.5 h-4 w-4 shrink-0 text-amber-400" /> : <CircleDashed className="mt-0.5 h-4 w-4 shrink-0 text-zinc-500" />}
            <div className="min-w-0">
              <p className="font-medium text-zinc-200">{c.title}</p>
              <p className="break-words text-xs text-zinc-500">{c.detail}</p>
              {c.ok === false && c.fix && (
                <p className="mt-1 text-xs text-zinc-300">
                  {c.fix}{' '}
                  {c.link && <a href={c.link} target="_blank" rel="noopener noreferrer" className="inline-flex items-center gap-0.5 text-brand-300 hover:underline">Open <ExternalLink className="h-3 w-3" /></a>}
                </p>
              )}
            </div>
          </li>
        ))}
      </ul>

      <div className="rounded-xl bg-zinc-900/50 p-4 text-sm">
        <p className="font-medium">Outside the site</p>
        <ol className="mt-2 list-decimal space-y-1.5 pl-5 text-zinc-400">
          {OUTSIDE.map((o) => (
            <li key={o.title}>
              <b className="text-zinc-200">{o.title}.</b> {o.text}{' '}
              {o.link && <a href={o.link} target="_blank" rel="noopener noreferrer" className="text-brand-300 hover:underline">Open</a>}
            </li>
          ))}
        </ol>
      </div>

      <div>
        <p className="mb-2 text-sm font-medium">Test your pages</p>
        <div className="flex flex-wrap gap-2" data-testid="seo-tests">
          {r.tests.map((t) => (
            <a key={t.label} href={t.url} target="_blank" rel="noopener noreferrer" className="ripple inline-flex h-11 items-center gap-1.5 rounded-full bg-white/[.06] px-4 text-sm hover:bg-white/[.1] sm:h-9 sm:px-3.5 sm:text-xs">
              <ExternalLink className="h-3.5 w-3.5" /> {t.label}
            </a>
          ))}
        </div>
        <p className="mt-2 text-xs text-zinc-500">Google’s tests can only open the site once it is online at a public address.</p>
      </div>
    </div>
  );
}
