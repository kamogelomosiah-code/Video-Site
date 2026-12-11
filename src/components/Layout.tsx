import { useEffect, useRef, useState, type FormEvent } from 'react';
import { Link, NavLink, Outlet, useLocation, useNavigate } from 'react-router-dom';
import { Flame, Home as HomeIcon, LogOut, Search, Shield, User as UserIcon, X } from 'lucide-react';
import { useAuth } from '../lib/auth';
import { useSettings } from '../lib/settings';
import AgeGate from './AgeGate';
import ConsentBar from './ConsentBar';
import { AdSlot } from './Media';
import SiteSearch from './SiteSearch';
import { trackPage } from '../lib/track';
import { cx } from './ui';
import { api } from '../lib/api';
import { useFetch } from '../lib/utils';
import { categoryPath } from '../../shared/seo';
import type { Category } from '../../shared/types';

const NAV = [
  { to: '/', label: 'Videos', end: true },
  { to: '/trending', label: 'Trending', end: false },
  { to: '/actors', label: 'Performers', end: false },
];

export function Logo() {
  const { settings } = useSettings();
  return (
    <Link to="/" className="flex min-h-11 shrink-0 items-center gap-2" aria-label={`${settings.siteName} home`}>
      <img src={settings.siteIcon || '/peach-svgrepo-com.svg'} alt="" className="h-8 w-8 rounded-lg object-contain" />
      <span className="text-lg font-bold tracking-tight">{settings.siteName}</span>
    </Link>
  );
}

function AccountMenu() {
  const { user, isAdmin, logout } = useAuth();
  const navigate = useNavigate();
  const [open, setOpen] = useState(false);
  const ref = useRef<HTMLDivElement>(null);
  useEffect(() => {
    const close = (e: MouseEvent) => ref.current && !ref.current.contains(e.target as Node) && setOpen(false);
    document.addEventListener('mousedown', close);
    return () => document.removeEventListener('mousedown', close);
  }, []);

  if (!user) {
    return (
      <div className="flex shrink-0 items-center gap-2">
        <Link to="/login" className="inline-flex min-h-11 items-center rounded-full px-4 text-sm font-medium text-zinc-300 hover:bg-white/[.06] hover:text-white sm:min-h-10">Sign in</Link>
        <Link to="/register" className="hidden min-h-10 items-center rounded-full bg-brand-500 px-5 text-sm font-semibold text-[var(--on-accent)] hover:bg-brand-400 sm:inline-flex">
          Join
        </Link>
      </div>
    );
  }
  const initial = (user.name || '?').charAt(0).toUpperCase();
  return (
    <div className="relative shrink-0" ref={ref}>
      <button
        type="button"
        onClick={() => setOpen((o) => !o)}
        className="flex min-h-11 items-center gap-2 rounded-full p-1 pr-3 hover:bg-zinc-800 sm:min-h-10"
        aria-haspopup="menu"
        aria-expanded={open}
      >
        {user.avatarUrl ? (
          <img src={user.avatarUrl} alt="" className="h-8 w-8 rounded-full object-cover" />
        ) : (
          <span className="flex h-8 w-8 items-center justify-center rounded-full bg-brand-500 text-sm font-bold text-[var(--on-accent)]">{initial}</span>
        )}
        <span className="hidden max-w-32 truncate text-sm sm:block">{user.name}</span>
      </button>
      {open && (
        <div role="menu" className="absolute right-0 z-50 mt-2 w-52 overflow-hidden rounded-lg border border-zinc-800 bg-zinc-950 py-1 shadow-xl animate-fade-in">
          {isAdmin && (
            <Link role="menuitem" to="/admin" onClick={() => setOpen(false)} className="flex min-h-11 items-center gap-2 px-4 text-sm text-brand-400 hover:bg-zinc-900 sm:min-h-10">
              <Shield className="h-4 w-4" /> Admin panel
            </Link>
          )}
          <Link role="menuitem" to="/account" onClick={() => setOpen(false)} className="flex min-h-11 items-center gap-2 px-4 text-sm hover:bg-zinc-900 sm:min-h-10">
            <UserIcon className="h-4 w-4" /> My account
          </Link>
          <button
            role="menuitem"
            type="button"
            onClick={async () => {
              setOpen(false);
              await logout();
              navigate('/');
            }}
            className="flex min-h-11 w-full items-center gap-2 px-4 text-left text-sm hover:bg-zinc-900 sm:min-h-10"
          >
            <LogOut className="h-4 w-4" /> Sign out
          </button>
        </div>
      )}
    </div>
  );
}

function Announcement() {
  const { settings } = useSettings();
  const [hidden, setHidden] = useState(false);
  const text = settings.announcementBanner.trim();
  useEffect(() => setHidden(false), [text]);
  if (!text || hidden) return null;
  const link = settings.announcementLink;
  const isExternal = /^https?:/i.test(link);
  return (
    <div className="relative bg-brand-500 px-10 py-2 text-center text-sm font-medium text-[var(--on-accent)]" data-testid="announcement">
      {link ? (
        isExternal ? (
          <a href={link} target="_blank" rel="noopener noreferrer" className="underline underline-offset-2">{text}</a>
        ) : (
          <Link to={link} className="underline underline-offset-2">{text}</Link>
        )
      ) : (
        text
      )}
      <button type="button" onClick={() => setHidden(true)} className="absolute right-1 top-1/2 flex h-9 w-9 -translate-y-1/2 items-center justify-center rounded-full hover:bg-black/10" aria-label="Dismiss announcement">
        <X className="h-4 w-4" />
      </button>
    </div>
  );
}

/** "https://x.com/mysite" → "X", "https://www.instagram.com/…" → "Instagram". */
function socialName(u: string): string {
  let host = '';
  try { host = new URL(u).hostname.replace(/^(www|m)\./, ''); } catch { return u; }
  const known: Record<string, string> = { 'x.com': 'X', 'twitter.com': 'X', 'instagram.com': 'Instagram', 'facebook.com': 'Facebook', 'tiktok.com': 'TikTok', 'youtube.com': 'YouTube', 'reddit.com': 'Reddit', 't.me': 'Telegram', 'pinterest.com': 'Pinterest', 'tumblr.com': 'Tumblr', 'bsky.app': 'Bluesky', 'onlyfans.com': 'OnlyFans', 'discord.gg': 'Discord', 'threads.net': 'Threads' };
  return known[host] || host.split('.').slice(-2, -1)[0].replace(/^./, (c) => c.toUpperCase());
}

function Footer() {
  const { settings } = useSettings();
  const { data: cats } = useFetch(() => api.get<Category[]>('/categories'), []);
  return (
    <footer className="mt-16 border-t border-zinc-900 px-4 py-10 text-sm text-zinc-500">
      {!!cats?.length && (
        // Links to every category on every page: helps people browse and search engines find them.
        <nav className="mx-auto mb-8 max-w-screen-2xl" aria-label="Browse categories">
          <p className="mb-3 text-xs font-semibold uppercase tracking-wider text-zinc-400">Browse</p>
          <ul className="flex flex-wrap gap-x-5 gap-y-2">
            {cats.map((c) => (
              <li key={c.slug}><Link to={categoryPath(c.slug)} className="inline-flex items-center py-2 hover:text-zinc-300">{c.name} videos</Link></li>
            ))}
            <li><Link to="/actors" className="inline-flex items-center py-2 font-medium text-zinc-400 hover:text-zinc-300">All performers</Link></li>
          </ul>
        </nav>
      )}
      <div className="mx-auto flex max-w-screen-2xl flex-col gap-4 sm:flex-row sm:items-center sm:justify-between">
        <div>
          <p>{settings.footerText || `© ${new Date().getFullYear()} ${settings.siteName}. All rights reserved.`}</p>
          <p className="mt-1 text-xs text-zinc-600">All models were 18 years of age or older at the time of depiction.</p>
        </div>
        <nav className="flex flex-wrap gap-x-5 gap-y-2" aria-label="Legal">
          <Link to="/privacy" className="inline-flex items-center py-2 hover:text-zinc-300">Privacy</Link>
          <Link to="/terms" className="inline-flex items-center py-2 hover:text-zinc-300">Terms</Link>
          {settings.contactEmail && <a href={`mailto:${settings.contactEmail}`} className="inline-flex items-center py-2 hover:text-zinc-300">Contact</a>}
          {/* The site's own social pages (Settings → Search engines): links both ways tell search engines they belong together. */}
          {String(settings.socialLinks || '').split(/\s+/).filter((u) => /^https:\/\//i.test(u)).map((u) => (
            <a key={u} href={u} target="_blank" rel="me noopener" className="inline-flex items-center py-2 hover:text-zinc-300" data-testid="social-link">{socialName(u)}</a>
          ))}
        </nav>
      </div>
    </footer>
  );
}

/**
 * The Material navigation bar for phones: four destinations, a pill behind the active one.
 * It slides away while you scroll down to read, and comes back as soon as you scroll up.
 */
function BottomNav({ onSearch, searchOpen }: { onSearch: () => void; searchOpen: boolean }) {
  const { user } = useAuth();
  const loc = useLocation();
  const [hidden, setHidden] = useState(false);
  useEffect(() => {
    let last = window.scrollY;
    const onScroll = () => {
      const y = window.scrollY;
      if (Math.abs(y - last) < 8) return;
      setHidden(y > last && y > 120);
      last = y;
    };
    window.addEventListener('scroll', onScroll, { passive: true });
    return () => window.removeEventListener('scroll', onScroll);
  }, []);
  const onHome = loc.pathname === '/';
  const items = [
    { key: 'home', label: 'Home', icon: HomeIcon, to: '/', active: onHome && !searchOpen },
    { key: 'search', label: 'Search', icon: Search, active: searchOpen || loc.pathname === '/search' },
    { key: 'trending', label: 'Trending', icon: Flame, to: '/trending', active: loc.pathname === '/trending' && !searchOpen },
    { key: 'you', label: user ? 'You' : 'Sign in', icon: UserIcon, to: user ? '/account' : '/login', active: ['/account', '/login', '/register'].includes(loc.pathname) && !searchOpen },
  ];
  return (
    <nav
      aria-label="Main"
      data-testid="bottom-nav"
      className={cx(
        'fixed inset-x-0 bottom-0 z-[120] border-t border-white/5 bg-zinc-900/95 pb-[env(safe-area-inset-bottom)] backdrop-blur-xl transition-transform duration-300 ease-emphasized md:hidden',
        hidden && !searchOpen && 'translate-y-full',
      )}
    >
      <ul className="mx-auto grid h-20 max-w-md grid-cols-4">
        {items.map(({ key, label, icon: Icon, to, active }) => {
          const inner = (
            <>
              <span className={cx('flex h-8 w-16 items-center justify-center rounded-full transition-[background-color,width] duration-300 ease-emphasized', active ? 'bg-brand-500/20 text-brand-300' : 'text-zinc-400')}>
                <Icon className={cx('h-[22px] w-[22px]', active && 'animate-pop')} strokeWidth={active ? 2.4 : 2} />
              </span>
              <span className={cx('text-xs', active ? 'font-semibold text-zinc-100' : 'text-zinc-400')}>{label}</span>
            </>
          );
          const cls = 'ripple flex h-full w-full flex-col items-center justify-center gap-1 rounded-2xl';
          return (
            <li key={key} className="flex">
              {to ? (
                <Link to={to} className={cls} aria-current={active ? 'page' : undefined}>{inner}</Link>
              ) : (
                <button type="button" onClick={onSearch} className={cls} aria-expanded={searchOpen}>{inner}</button>
              )}
            </li>
          );
        })}
      </ul>
    </nav>
  );
}

export default function Layout() {
  const [searchOpen, setSearchOpen] = useState(false);
  const loc = useLocation();
  // Count a page view for the site's analytics (anonymous; admins' pages aren't counted).
  useEffect(() => trackPage(loc.pathname, loc.search), [loc.pathname, loc.search]);
  const pageKey = loc.pathname.replace(/^(\/v\/[^/]+)\/.*$/, '$1'); // a video's slug fix-up is not a new page
  useEffect(() => {
    setSearchOpen(false);
    if (!loc.hash) window.scrollTo(0, 0);
  }, [pageKey, loc.search]); // eslint-disable-line react-hooks/exhaustive-deps

  return (
    <div className="flex min-h-screen flex-col">
      <AgeGate />
      <Announcement />
      <header className="sticky top-0 z-40 border-b border-white/5 bg-zinc-950/85 backdrop-blur-xl">
        <div className="mx-auto flex h-16 max-w-screen-2xl items-center gap-4 px-4">
          <Logo />
          <nav className="hidden items-center gap-1 md:flex" aria-label="Main">
            {NAV.map((n) => (
              <NavLink
                key={n.to}
                to={n.to}
                end={n.end}
                className={({ isActive }) => cx('ripple rounded-full px-4 py-2 text-sm transition-colors', isActive ? 'bg-white/[.06] text-white' : 'text-zinc-400 hover:bg-white/[.04] hover:text-white')}
              >
                {n.label}
              </NavLink>
            ))}
          </nav>
          <div className="mx-auto hidden w-full max-w-xl md:block">
            <SiteSearch />
          </div>
          <div className="ml-auto md:ml-0">
            <AccountMenu />
          </div>
        </div>
        {searchOpen && (
          <div className="flex items-center gap-2 border-t border-white/5 px-4 py-3 animate-fade-in md:hidden" data-testid="mobile-search">
            <SiteSearch autoFocus onDone={() => setSearchOpen(false)} />
            <button type="button" onClick={() => setSearchOpen(false)} className="ripple flex h-11 w-11 shrink-0 items-center justify-center rounded-full text-zinc-400 hover:bg-white/[.06]" aria-label="Close search">
              <X className="h-5 w-5" />
            </button>
          </div>
        )}
      </header>
      {/* Each page rises in as you arrive (keyed by the address, so search typing doesn't re-animate). */}
      <main key={pageKey} className="mx-auto w-full max-w-screen-2xl flex-1 px-4 py-6 animate-page">
        <Outlet />
      </main>
      <div className="mx-auto w-full max-w-3xl px-4">
        <AdSlot slot="footer" />
      </div>
      <Footer />
      {/* room for the phone navigation bar */}
      <div className="h-[calc(80px+env(safe-area-inset-bottom))] md:hidden" aria-hidden />
      <BottomNav searchOpen={searchOpen} onSearch={() => { setSearchOpen((o) => !o); window.scrollTo({ top: 0, behavior: 'smooth' }); }} />
      <ConsentBar />
    </div>
  );
}
