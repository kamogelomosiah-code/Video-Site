import React, { lazy, Suspense } from 'react';
import { Navigate, Route, Routes, useLocation } from 'react-router-dom';
import { useAuth } from './lib/auth';
import { useSettings } from './lib/settings';
import Layout from './components/Layout';
import { Spinner } from './components/ui';
import FingerprintOffer from './components/FingerprintOffer';
import Home from './pages/Home';
import { MaintenancePage, NotFoundPage } from './pages/Misc';

// Only the home page ships in the first download; other pages load when visited.
const VideoPage = lazy(() => import('./pages/VideoPage'));
const LoginPage = lazy(() => import('./pages/AuthPages').then((m) => ({ default: m.LoginPage })));
const RegisterPage = lazy(() => import('./pages/AuthPages').then((m) => ({ default: m.RegisterPage })));
const ForgotPasswordPage = lazy(() => import('./pages/AuthPages').then((m) => ({ default: m.ForgotPasswordPage })));
const AccountPage = lazy(() => import('./pages/Account'));
const AdvertisePage = lazy(() => import('./pages/Advertise'));
const ActorsPage = lazy(() => import('./pages/Actors'));
const SearchPage = lazy(() => import('./pages/SearchPage'));
const ExternalCatalogPage = lazy(() => import('./pages/ExternalCatalogPage'));
const TrendingPage = lazy(() => import('./pages/TrendingPage'));
const LegalPage = lazy(() => import('./pages/Misc').then((m) => ({ default: m.LegalPage })));
const page = (el: React.ReactNode) => <Suspense fallback={<div className="min-h-[100svh]" />}>{el}</Suspense>;

const AdminApp = lazy(() => import('./admin/AdminApp'));
const MeApp = lazy(() => import('./me/MeApp'));

/** Old addresses (?page=…) still work. Old video links go straight to the original site. */
function legacyTarget(search: string): string | null {
  const p = new URLSearchParams(search);
  const page = p.get('page');
  if (!page) return null;
  if (page === 'view' && p.get('mediaId')) return `/v/${encodeURIComponent(p.get('mediaId')!)}`;
  const map: Record<string, string> = {
    media: '/',
    directory: '/',
    auth: '/login',
    'admin-dashboard': '/admin',
    'reset-password': '/forgot-password',
    search: `/?q=${encodeURIComponent(p.get('q') || '')}`,
    profile: '/account',
  };
  return map[page] ?? '/';
}

export default function App() {
  const { loading, isAdmin } = useAuth();
  const { settings, loaded } = useSettings();
  const loc = useLocation();

  const legacy = legacyTarget(loc.search);
  if (legacy?.startsWith('/go/')) {
    // A full-page redirect, because /go/ is served by the server.
    window.location.replace(legacy);
    return <Spinner className="min-h-screen items-center" />;
  }
  if (legacy) return <Navigate to={legacy} replace />;
  if (loading || !loaded) return <Spinner className="min-h-screen items-center" />;

  // Maintenance mode: visitors see a holding page; admins and the sign-in page still work.
  if (settings.maintenanceMode && !isAdmin && !['/login', '/forgot-password'].includes(loc.pathname)) {
    return <MaintenancePage />;
  }

  return (
    <>
    <FingerprintOffer />
    <Routes>
      <Route
        path="/admin/*"
        element={
          <Suspense fallback={<Spinner className="min-h-screen items-center" />}>
            <AdminApp />
          </Suspense>
        }
      />
      <Route path="/me/*" element={<Suspense fallback={<div className="min-h-[100svh] bg-zinc-950" />}><MeApp /></Suspense>} />
      <Route element={<Layout />}>
        <Route index element={<Home />} />
        <Route path="v/:id" element={page(<VideoPage />)} />
        <Route path="v/:id/:slug" element={page(<VideoPage />)} />
        <Route path="c/:slug" element={<Home />} />
        <Route path="tag/:tag" element={<Home />} />
        <Route path="actor/:actor" element={<Home />} />
        <Route path="actors" element={page(<ActorsPage />)} />
        <Route path="search" element={page(<SearchPage />)} />
        <Route path="catalog" element={page(<ExternalCatalogPage />)} />
        <Route path="trending" element={page(<TrendingPage />)} />
        <Route path="login" element={page(<LoginPage />)} />
        <Route path="register" element={page(<RegisterPage />)} />
        <Route path="forgot-password" element={page(<ForgotPasswordPage />)} />
        <Route path="reset-password" element={<Navigate to="/forgot-password" replace />} />
        <Route path="account" element={page(<AccountPage />)} />
        <Route path="advertise" element={page(<AdvertisePage />)} />
        <Route path="privacy" element={page(<LegalPage kind="privacy" />)} />
        <Route path="terms" element={page(<LegalPage kind="terms" />)} />
        <Route path="*" element={<NotFoundPage />} />
      </Route>
    </Routes>
    </>
  );
}
