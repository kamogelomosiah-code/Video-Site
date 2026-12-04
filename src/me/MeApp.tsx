import { lazy, Suspense } from 'react';
import { Link, NavLink, Route, Routes, useLocation } from 'react-router-dom';
import { Activity, Braces, FolderGit2, HardDrive, Sparkles, LogIn, ShieldCheck } from 'lucide-react';
import { useAuth } from '../lib/auth';
import Overview from './Overview';

const ProjectPage = lazy(() => import('./ProjectPage'));
const Drive = lazy(() => import('./Drive'));
const Ask = lazy(() => import('./Ask'));
const Tracker = lazy(() => import('./Tracker'));
const ApiPage = lazy(() => import('./ApiPage'));

const ALL_TABS = [
  { to: '/me', label: 'Projects', icon: FolderGit2, end: true, owner: false },
  { to: '/me/track', label: 'Tracker', icon: Activity, end: false, owner: true },
  { to: '/me/drive', label: 'Drive', icon: HardDrive, end: false, owner: false },
  { to: '/me/api', label: 'API', icon: Braces, end: false, owner: true },
  { to: '/me/ask', label: 'Ask', icon: Sparkles, end: false, owner: false },
];

/** Kamo's projects: its own simple shell, separate from the video site. */
export default function MeApp() {
  const { isAdmin } = useAuth();
  const loc = useLocation();
  const TABS = ALL_TABS.filter((t) => isAdmin || !t.owner);
  const tab = (active: boolean) =>
    `ripple inline-flex h-10 items-center gap-2 rounded-full px-4 text-sm transition-colors ${active ? 'bg-brand-500/15 font-semibold text-brand-300' : 'text-zinc-400 hover:bg-white/[.05] hover:text-white'}`;
  return (
    <div className="min-h-[100svh] bg-zinc-950 text-zinc-100">
      <header className="sticky top-0 z-30 border-b border-white/[.06] bg-zinc-950/85 backdrop-blur-xl">
        <div className="mx-auto flex h-16 max-w-6xl items-center gap-3 px-4">
          <Link to="/me" className="flex items-center gap-2.5 font-semibold tracking-tight">
            <span className="flex h-9 w-9 items-center justify-center rounded-xl bg-brand-500 text-sm font-bold text-[var(--on-accent)]">K</span>
            <span className="hidden sm:inline">Kamo · Projects</span>
          </Link>
          <nav className="ml-4 hidden items-center gap-1 md:flex" aria-label="Sections">
            {TABS.map((t) => (
              <NavLink key={t.to} to={t.to} end={t.end} className={({ isActive }) => tab(isActive)}>
                <t.icon className="h-4 w-4" /> {t.label}
              </NavLink>
            ))}
          </nav>
          <div className="ml-auto">
            {isAdmin ? (
              <span className="inline-flex h-9 items-center gap-1.5 rounded-full bg-emerald-500/10 px-3 text-xs font-medium text-emerald-300" data-testid="owner-badge">
                <ShieldCheck className="h-4 w-4" /> Owner view
              </span>
            ) : (
              <Link to="/login" state={{ from: loc.pathname }} className="ripple inline-flex h-9 items-center gap-1.5 rounded-full px-3 text-xs text-zinc-400 hover:bg-white/[.05] hover:text-white">
                <LogIn className="h-4 w-4" /> Owner sign-in
              </Link>
            )}
          </div>
        </div>
      </header>

      <main className="mx-auto max-w-6xl px-4 pb-28 pt-6 md:pb-12">
        <Suspense fallback={<div className="min-h-[60vh]" />}>
          <Routes>
            <Route index element={<Overview />} />
            <Route path="p/:name" element={<ProjectPage />} />
            <Route path="drive" element={<Drive />} />
            <Route path="ask" element={<Ask />} />
            <Route path="track" element={<Tracker />} />
            <Route path="api" element={<ApiPage />} />
            <Route path="*" element={<Overview />} />
          </Routes>
        </Suspense>
      </main>

      {/* Phone navigation */}
      <nav className="fixed inset-x-0 bottom-0 z-30 border-t border-white/[.06] bg-zinc-950/95 pb-[env(safe-area-inset-bottom)] backdrop-blur-xl md:hidden" aria-label="Sections">
        <div className="grid" style={{ gridTemplateColumns: `repeat(${TABS.length}, minmax(0, 1fr))` }}>
          {TABS.map((t) => (
            <NavLink key={t.to} to={t.to} end={t.end} className={({ isActive }) => `flex h-16 flex-col items-center justify-center gap-1 text-[11px] ${isActive ? 'font-semibold text-brand-300' : 'text-zinc-400'}`}>
              {({ isActive }) => (
                <>
                  <span className={`flex h-8 w-14 items-center justify-center rounded-full transition-colors ${isActive ? 'bg-brand-500/15' : ''}`}><t.icon className="h-5 w-5" /></span>
                  {t.label}
                </>
              )}
            </NavLink>
          ))}
        </div>
      </nav>
    </div>
  );
}
