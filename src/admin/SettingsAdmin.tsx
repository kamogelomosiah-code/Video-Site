import { useEffect, useId, useRef, useState, type FormEvent, type ReactNode } from 'react';
import type { SiteSettings } from '../../shared/types';
import { api } from '../lib/api';
import { useSettings, usePageTitle } from '../lib/settings';
import { useFetch } from '../lib/utils';
import { Check, ChevronDown, Monitor, Moon, Sun } from 'lucide-react';
import { Alert, Button, Field, Input, Spinner, Textarea, Toggle, cx, useToast } from '../components/ui';
import { SitemapPanel } from './SitemapPanel';
import { SeoPanel } from './SeoPanel';
import { ACCENT_PRESETS, applyTheme, textOn, type ThemeMode } from '../lib/theme';

/** Light / dark / device, and the accent colour, with a live preview while you choose. */
function Appearance({ mode, accent, onMode, onAccent }: { mode: ThemeMode; accent: string; onMode: (m: ThemeMode) => void; onAccent: (hex: string) => void }) {
  const [hex, setHex] = useState(accent);
  useEffect(() => setHex(accent), [accent]);
  const modes: Array<{ id: ThemeMode; label: string; hint: string; icon: typeof Sun }> = [
    { id: 'dark', label: 'Dark', hint: 'Dark background', icon: Moon },
    { id: 'light', label: 'Light', hint: 'Light background', icon: Sun },
    { id: 'auto', label: 'Match device', hint: "Follows each visitor's setting", icon: Monitor },
  ];
  return (
    <div className="space-y-5" data-testid="appearance">
      <div>
        <p className="mb-2 text-sm font-medium text-zinc-300">Colour mode</p>
        <div className="grid gap-2 sm:grid-cols-3" role="radiogroup" aria-label="Colour mode">
          {modes.map((m) => (
            <button
              key={m.id}
              type="button"
              role="radio"
              aria-checked={mode === m.id}
              onClick={() => onMode(m.id)}
              className={cx('ripple flex items-center gap-3 rounded-xl p-3.5 text-left transition-colors', mode === m.id ? 'bg-brand-500/15 ring-1 ring-brand-500/60' : 'bg-zinc-900/50 hover:bg-zinc-900')}
            >
              <span className={cx('flex h-9 w-9 shrink-0 items-center justify-center rounded-full', mode === m.id ? 'bg-brand-500 text-[var(--on-accent)]' : 'bg-zinc-900 text-zinc-400')}><m.icon className="h-4 w-4" /></span>
              <span className="min-w-0"><span className="block text-sm font-semibold">{m.label}</span><span className="block text-xs text-zinc-500">{m.hint}</span></span>
            </button>
          ))}
        </div>
      </div>
      <div>
        <p className="mb-2 text-sm font-medium text-zinc-300">Accent colour</p>
        <div className="flex flex-wrap items-center gap-2.5" role="radiogroup" aria-label="Accent colour">
          {ACCENT_PRESETS.map((p) => {
            const on = accent.toLowerCase() === p.hex;
            return (
              <button key={p.hex} type="button" role="radio" aria-checked={on} aria-label={p.name} title={p.name} onClick={() => onAccent(p.hex)}
                className={cx('flex h-11 w-11 items-center justify-center rounded-full ring-offset-2 sm:h-10 sm:w-10 ring-offset-[var(--color-zinc-950)]', on && 'ring-2 ring-zinc-200')}
                style={{ background: p.hex, color: textOn(p.hex) }}>
                {on && <Check className="h-4 w-4" />}
              </button>
            );
          })}
          <label className="ml-1 flex items-center gap-2 rounded-full bg-zinc-900/50 py-1 pl-1 pr-3 text-sm text-zinc-300">
            <input type="color" value={accent} onChange={(e) => onAccent(e.target.value)} className="h-11 w-11 cursor-pointer rounded-full border-0 bg-transparent p-0 sm:h-8 sm:w-8" aria-label="Custom accent colour" />
            <input value={hex} onChange={(e) => { setHex(e.target.value); if (/^#[0-9a-f]{6}$/i.test(e.target.value)) onAccent(e.target.value.toLowerCase()); }} className="min-h-11 w-24 bg-transparent font-mono text-sm uppercase sm:min-h-8 sm:w-20 sm:text-xs outline-none" aria-label="Accent colour code" maxLength={7} />
          </label>
        </div>
      </div>
      <div className="rounded-xl bg-[var(--page-bg)] p-4" aria-label="Preview">
        <p className="mb-3 text-xs font-medium uppercase tracking-wide text-zinc-500">Preview</p>
        <div className="flex flex-wrap items-center gap-3">
          <Button>Primary button</Button>
          <Button variant="secondary">Secondary</Button>
          <span className="rounded-full bg-brand-500/15 px-3 py-1 text-xs font-semibold text-brand-300">Trending</span>
          <a className="inline-flex min-h-9 items-center text-sm text-brand-400 underline" href="#preview" onClick={(e) => e.preventDefault()}>A link</a>
        </div>
      </div>
      <p className="text-xs text-zinc-500">You see the change straight away. Save to make it live for everyone.</p>
    </div>
  );
}

/** On a phone every section starts closed (except the first) so the page is short; on a computer they all start open. */
const wide = () => typeof window !== 'undefined' && !!window.matchMedia?.('(min-width: 768px)').matches;

function Section({ title, description, children, first }: { title: string; description?: string; children: ReactNode; first?: boolean }) {
  const [open, setOpen] = useState(() => !!first || wide());
  const id = useId();
  return (
    <section className="rounded-2xl bg-zinc-900/50">
      <h2>
        <button type="button" onClick={() => setOpen((o) => !o)} aria-expanded={open} aria-controls={id} className="flex min-h-14 w-full items-center gap-3 rounded-2xl p-5 text-left sm:px-6" data-testid="settings-section">
          <span className="min-w-0 flex-1">
            <span className="block font-semibold">{title}</span>
            {description && <span className="mt-0.5 block text-sm font-normal text-zinc-500">{description}</span>}
          </span>
          <ChevronDown className={cx('h-5 w-5 shrink-0 text-zinc-500 transition-transform', open && 'rotate-180')} aria-hidden />
        </button>
      </h2>
      <div id={id} hidden={!open} className="space-y-4 px-5 pb-5 sm:px-6 sm:pb-6">{children}</div>
    </section>
  );
}

export default function SettingsAdmin() {
  usePageTitle('Admin · Site settings');
  const { refresh, settings: live } = useSettings();
  const { toast } = useToast();
  const { data, loading } = useFetch(() => api.get<SiteSettings>('/admin/settings'), []);
  const [s, setS] = useState<SiteSettings | null>(null);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState('');
  useEffect(() => {
    if (data) setS(data);
  }, [data]);
  // Preview colours while choosing; put the saved ones back when leaving without saving.
  useEffect(() => { if (s) applyTheme(s.themeMode, s.accentColor); }, [s?.themeMode, s?.accentColor]); // eslint-disable-line react-hooks/exhaustive-deps
  const liveRef = useRef(live);
  liveRef.current = live;
  useEffect(() => () => applyTheme(liveRef.current.themeMode, liveRef.current.accentColor), []);

  if (loading || !s) return <Spinner />;
  const set = <K extends keyof SiteSettings>(k: K, v: SiteSettings[K]) => setS({ ...s, [k]: v });
  const text = (k: keyof SiteSettings, label: string, hint?: string, placeholder?: string) => (
    <Field label={label} hint={hint}>
      <Input value={String(s[k] ?? '')} onChange={(e) => set(k, e.target.value as any)} placeholder={placeholder} />
    </Field>
  );
  const area = (k: keyof SiteSettings, label: string, hint?: string, rows = 4) => (
    <Field label={label} hint={hint}>
      <Textarea rows={rows} value={String(s[k] ?? '')} onChange={(e) => set(k, e.target.value as any)} />
    </Field>
  );

  const save = async (e: FormEvent) => {
    e.preventDefault();
    setSaving(true);
    setError('');
    try {
      setS(await api.put<SiteSettings>('/admin/settings', s));
      await refresh();
      toast('Settings saved — changes are live');
    } catch (x: any) {
      setError(x.message);
    } finally {
      setSaving(false);
    }
  };

  return (
    <form onSubmit={save} className="space-y-6">
      <div className="flex flex-wrap items-end justify-between gap-3">
        <div className="min-w-0">
          <h1 className="text-2xl font-bold">Site settings</h1>
          <p className="text-sm text-zinc-400">Everything here updates the live site as soon as you save.</p>
        </div>
        <Button type="submit" loading={saving} className="max-sm:hidden">Save settings</Button>
      </div>
      {error && <Alert>{error}</Alert>}

      <Section title="General" first>
        {text('siteName', 'Site name', 'Shown in the header, browser tab and emails.')}
        {text('contactEmail', 'Contact email', 'Shown in the footer and legal pages.', 'hello@yoursite.com')}
        {text('footerText', 'Footer text', 'Leave blank for “© year Site name”.')}
      </Section>

      <Section title="Appearance" description="How the whole site looks: light or dark, and the colour of buttons, links and highlights.">
        <Appearance mode={s.themeMode || 'dark'} accent={s.accentColor || '#f59e0b'} onMode={(m) => set('themeMode', m)} onAccent={(hex) => set('accentColor', hex)} />
        <Field label="Site icon" hint="Shown in the browser tab, next to the site name and on phone home screens. Square images work best (PNG, SVG, ICO, under 300 KB).">
          <div className="flex flex-wrap items-center gap-3" data-testid="site-icon">
            <img src={s.siteIcon || '/peach-svgrepo-com.svg'} alt="Current site icon" className="h-12 w-12 rounded-xl bg-zinc-900 object-contain p-1 ring-1 ring-white/10" />
            <label className="ripple inline-flex h-10 cursor-pointer items-center rounded-full bg-white/[.06] px-4 text-sm hover:bg-white/[.1]">
              Upload image
              <input type="file" accept="image/*,.ico" className="sr-only" data-testid="site-icon-file" onChange={(e) => {
                const f = e.target.files?.[0]; e.target.value = '';
                if (!f) return;
                if (f.size > 300_000) return setError('That icon is too big. Use an image under 300 KB.');
                const rd = new FileReader(); rd.onload = () => set('siteIcon', String(rd.result)); rd.readAsDataURL(f);
              }} />
            </label>
            <Input value={s.siteIcon?.startsWith('data:') ? '' : s.siteIcon || ''} onChange={(e) => set('siteIcon', e.target.value)} placeholder={s.siteIcon?.startsWith('data:') ? 'Uploaded image' : 'or paste an image link (https://…)'} className="min-w-0 flex-1" aria-label="Site icon link" />
            {s.siteIcon && <button type="button" onClick={() => set('siteIcon', '')} className="text-sm text-zinc-400 hover:text-zinc-200">Use default</button>}
          </div>
        </Field>
      </Section>

      <Section title="Home page" description="The top of the home page: rotating featured videos, then the search box.">
        <Toggle label="Rotating featured videos" hint="Big pictures of your Trending videos (the ones you pin first) that change every few seconds." checked={s.heroSlides} onChange={(v) => set('heroSlides', v)} />
        {text('heroCallout', 'Call-out label', 'The small badge on the pictures, e.g. “New today” or “Trending now”.', 'Trending now')}
        {text('heroHeadline', 'Headline', undefined, 'Find something to watch')}
        {area('heroSubtext', 'Text under the headline', undefined, 2)}
      </Section>

      <Section title="Announcement bar" description="A strip across the top of every page. Leave blank to hide it.">
        {text('announcementBanner', 'Announcement message', undefined, 'e.g. New drops every Friday!')}
        {text('announcementLink', 'Link (optional)', 'A page on this site like /login, or a full https:// address.')}
      </Section>

      <Section title="Access">
        <Toggle label="Maintenance mode" hint="Visitors see a “back soon” page. Admins can still use the whole site." checked={s.maintenanceMode} onChange={(v) => set('maintenanceMode', v)} />
        {area('maintenanceMessage', 'Maintenance message', undefined, 2)}
        <Toggle label="Allow new sign-ups" checked={s.allowRegistration} onChange={(v) => set('allowRegistration', v)} />
        <Toggle label="Sign up to watch" hint="Visitors create a free account (or sign in) before going to a video's original site. Browsing stays open to everyone." checked={s.requireSignupToWatch} onChange={(v) => set('requireSignupToWatch', v)} />
        <Toggle label="18+ age confirmation" hint="Strongly recommended for adult content." checked={s.ageGateEnabled} onChange={(v) => set('ageGateEnabled', v)} />
        {area('ageGateMessage', 'Age confirmation text', undefined, 3)}
      </Section>

      <Section title="Search engines" description="How the site appears in Google and when shared.">
        {text('metaTitle', 'Home page title', 'What Google shows as the link for your home page. Leave blank to use the site name and headline.')}
        {area('metaDescription', 'Home page description', 'The two lines under the link in Google (about 150 characters).', 2)}
        {text('googleSiteVerification', 'Google Search Console code', 'In Search Console choose “HTML tag” and paste the tag or just its code.')}
        {text('bingSiteVerification', 'Bing Webmaster code', 'In Bing Webmaster Tools choose “Meta tag” and paste the tag or just its code.')}
        {area('socialLinks', 'Social pages', 'Your site’s own pages on X, Reddit, Telegram and so on: one https:// link per line. They are linked in the footer and told to search engines as the same brand.', 3)}
        <SeoPanel />
      </Section>

      <Section title="Sitemap" description="The list of every page on your site that search engines read to find your videos. It builds itself; send its address to Google and Bing once.">
        <SitemapPanel />
      </Section>

      <Section title="Ads">
        <Toggle label="Show ads" hint="Master switch for every ad placement." checked={s.adsEnabled} onChange={(v) => set('adsEnabled', v)} />
        <Toggle label="Show “Advertise here” in empty ad spaces" hint="Lets visitors and advertisers see the spaces you have for sale." checked={s.adsShowPlaceholders} onChange={(v) => set('adsShowPlaceholders', v)} />
        {text('adsPlaceholderText', 'Text in empty ad spaces', undefined, 'Advertise here')}
        {text('adsContactLink', 'Where “Advertise here” links to', 'A page (/…), https:// link or mailto:you@example.com. Leave blank to use the built-in enquiry page (/advertise).')}
        {text('adsenseClientId', 'Google AdSense client ID', 'Needed for AdSense ads. Visitors are asked for cookie consent first.', 'ca-pub-…')}
        {area('adsTxtContent', 'ads.txt', 'Served at /ads.txt for ad networks.', 3)}
      </Section>

      <Section title="Legal pages" description="Leave blank to show the built-in default text.">
        {area('privacyPolicy', 'Privacy policy', undefined, 8)}
        {area('termsOfService', 'Terms of service', undefined, 8)}
      </Section>

      {/* One Save button, always in reach: pinned above the bottom edge on a phone. */}
      <div className="sticky bottom-0 -mx-4 border-t border-white/[.06] bg-black/95 px-4 pb-[max(0.75rem,env(safe-area-inset-bottom))] pt-3 sm:static sm:mx-0 sm:flex sm:justify-end sm:border-0 sm:bg-transparent sm:p-0">
        <Button type="submit" loading={saving} className="w-full sm:w-auto">Save settings</Button>
      </div>
    </form>
  );
}
