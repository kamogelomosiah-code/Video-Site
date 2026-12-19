import { useEffect, useState } from 'react';
import { Link, Navigate, NavLink, Route, Routes, useLocation } from 'react-router-dom';
import { Activity, BarChart3, GalleryHorizontal, ExternalLink, Film, Globe, LayoutDashboard, Megaphone, Menu, Settings, Tags, User, Users, X } from 'lucide-react';
import { useAuth } from '../lib/auth';
import { usePageTitle } from '../lib/settings';
import { Logo } from '../components/Layout';
import { cx } from '../components/ui';
import FullscreenButton from '../components/FullscreenButton';
import { AccountForms } from '../pages/Account';
import Overview from './Overview';
import Analytics from './Analytics';
import HeroAdmin from './HeroAdmin';
import VideosAdmin from './VideosAdmin';
import AddFromUrl from './AddFromUrl';
import { AdsAdmin, CategoriesAdmin } from './Taxonomy';
import ActorCoversAdmin from './ActorCoversAdmin';
import UsersAdmin from './UsersAdmin';
import SettingsAdmin from './SettingsAdmin';
import ActivityAdmin from './ActivityAdmin';

const NAV = [
  { to: '', label: 'Overview', icon: LayoutDashboard, end: true },
  { to: 'analytics', label: 'Analytics', icon: BarChart3 },
  { to: 'videos', label: 'Videos', icon: Film, end: true },
  { to: 'videos/scrape', label: 'Add from URL', icon: Globe },
  { to: 'hero', label: 'Home hero', icon: GalleryHorizontal },
  { to: 'categories', label: 'Categories', icon: Tags },
  { to: 'performers', label: 'Performers', icon: Users },
  { to: 'ads', label: 'Ads', icon: Megaphone },
  { to: 'users', label: 'Users', icon: Users },
  { to: 'settings', label: 'Site settings', icon: Settings },
  { to: 'activity', label: 'Activity log', icon: Activity },
  { to: 'account', label: 'My account', icon: User },
];

function AccountSection() {
  usePageTitle('Admin · My account');
  return (
    <div className="max-w-2xl">
      <h1 className="mb-5 text-2xl font-bold">My account</h1>
      <AccountForms />
    </div>
  );
}

export default function AdminApp() {
  const { user, isAdmin } = useAuth();
  const loc = useLocation();
  const [open, setOpen] = useState(false);
  useEffect(() => {
    if (!open) return;
    const onKey = (e: KeyboardEvent) => e.key === 'Escape' && setOpen(false);
    document.addEventListener('keydown', onKey);
    return () => document.removeEventListener('keydown', onKey);
  }, [open]);

  if (!user) return <Navigate to="/login" state={{ from: loc.pathname + loc.search }} replace />;
  if (!isAdmin) {
    return (
      <div className="flex min-h-screen flex-col items-center justify-center gap-3 p-6 text-center">
        <h1 className="text-xl font-semibold">Admins only</h1>
        <p className="text-sm text-zinc-400">Your account doesn't have access to the admin panel.</p>
        <Link to="/" className="text-brand-400 hover:underline">Back to the site</Link>
      </div>
    );
  }

  // The same links in the side menu (desktop) and the phone menu (two columns, big targets).
  const navLinks = (grid: boolean) => (
    <nav className={grid ? 'grid grid-cols-2 gap-1.5' : 'space-y-0.5'} aria-label="Admin" data-testid={grid ? 'admin-nav-phone' : 'admin-nav'}>
      {NAV.map((n) => (
        <NavLink
          key={n.to || 'overview'}
          to={n.to ? `/admin/${n.to}` : '/admin'}
          end={n.end}
          onClick={() => setOpen(false)}
          className={({ isActive }) =>
            cx('ripple flex items-center gap-3 rounded-2xl px-4 text-sm', grid ? 'min-h-12' : 'rounded-full py-2.5', isActive ? 'bg-brand-500/20 font-semibold text-brand-200' : grid ? 'bg-white/[.03] text-zinc-300 hover:bg-white/[.06] hover:text-white' : 'text-zinc-400 hover:bg-white/[.05] hover:text-white')
          }
        >
          <n.icon className="h-4 w-4 shrink-0" /> <span className="min-w-0 truncate">{n.label}</span>
        </NavLink>
      ))}
      <Link to="/" className={cx('ripple flex min-h-12 items-center gap-3 px-4 py-2.5 text-sm text-zinc-400 hover:bg-white/[.05] hover:text-white', grid ? 'col-span-2 rounded-2xl bg-zinc-900/50' : 'mt-4 rounded-full sm:min-h-10')}>
        <ExternalLink className="h-4 w-4" /> View site
      </Link>
    </nav>
  );

  return (
    <div className="flex min-h-screen">
      <aside className="sticky top-0 hidden h-screen w-60 shrink-0 flex-col gap-6 overflow-y-auto bg-zinc-950 p-4 lg:flex">
        <div className="flex items-center justify-between">
          <Logo />
          <span className="rounded bg-brand-500/15 px-1.5 py-0.5 text-[10px] font-bold uppercase text-brand-400">Admin</span>
        </div>
        {navLinks(false)}
      </aside>
      <div className="min-w-0 flex-1">
        <div className="sticky top-0 z-40 lg:hidden">
          <header className="relative z-10 flex h-[calc(3.5rem+env(safe-area-inset-top))] items-center gap-2 border-b border-white/[.06] bg-black px-3 pt-[env(safe-area-inset-top)]">
            <button type="button" onClick={() => setOpen((o) => !o)} className="ripple flex h-11 w-11 items-center justify-center rounded-full hover:bg-white/[.06]" aria-label={open ? 'Close menu' : 'Admin menu'} aria-expanded={open} data-testid="admin-menu">
              {open ? <X className="h-5 w-5" /> : <Menu className="h-5 w-5" />}
            </button>
            <Logo />
            <span className="text-xs font-bold uppercase text-brand-400">Admin</span>
            <FullscreenButton className="ml-auto" />
          </header>
          {open && (
            <>
              {/* Tapping anywhere outside the menu closes it. */}
              <div className="fixed inset-0 z-0 bg-black/60" onClick={() => setOpen(false)} aria-hidden data-testid="admin-menu-backdrop" />
              <div className="absolute inset-x-0 top-full z-10 max-h-[calc(100dvh-3.5rem-env(safe-area-inset-top))] overflow-y-auto border-b border-white/[.06] bg-black p-3 pb-[max(0.75rem,env(safe-area-inset-bottom))] shadow-2xl">{navLinks(true)}</div>
            </>
          )}
        </div>
        <main key={loc.pathname} className="mx-auto max-w-6xl p-4 pb-28 sm:p-6 lg:p-8">
          <Routes>
            <Route index element={<Overview />} />
            <Route path="analytics" element={<Analytics />} />
            <Route path="hero" element={<HeroAdmin />} />
            <Route path="videos" element={<VideosAdmin />} />
            <Route path="videos/import" element={<Navigate to="/admin/videos/scrape" replace />} />
            <Route path="videos/scrape" element={<AddFromUrl />} />
            <Route path="categories" element={<CategoriesAdmin />} />
            <Route path="performers" element={<ActorCoversAdmin />} />
            <Route path="ads" element={<AdsAdmin />} />
            <Route path="users" element={<UsersAdmin />} />
            <Route path="settings" element={<SettingsAdmin />} />
            <Route path="activity" element={<ActivityAdmin />} />
            <Route path="account" element={<AccountSection />} />
            <Route path="*" element={<Navigate to="/admin" replace />} />
          </Routes>
        </main>
      </div>
    </div>
  );
}
