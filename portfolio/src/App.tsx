import { lazy, Suspense, useEffect, useState } from 'react';
import { ArrowUpRight, Briefcase, Github, GraduationCap, Mail, MapPin, MessageCircle, Moon, Phone, Sun } from 'lucide-react';
import me from '../me.json';
import type { Profile } from './answers';
import Art from './Art';
import { applyTheme, magnet, themeForNow, tilt, useAuroraPointer, useReveal } from './motion';

const Chat = lazy(() => import('./Chat'));
const loadChat = () => void import('./Chat');

const profile = me as Profile;
const first = profile.nickname || profile.name.split(' ')[0];
const initials = profile.name.split(' ').map((w) => w[0]).slice(0, 2).join('');

function Section({ id, title, children }: { id: string; title: string; children: React.ReactNode }) {
  return (
    <section id={id} className="py-12 sm:py-16">
      <h2 data-reveal className="title mb-6 text-sm font-semibold uppercase tracking-[.12em] text-primary">{title}</h2>
      {children}
    </section>
  );
}

export default function App() {
  // Follows the time of day; tapping the switch overrides it for this visit.
  const [manual, setManual] = useState<'light' | 'dark' | null>(() => {
    try { const t = sessionStorage.getItem('portfolio-theme'); return t === 'light' || t === 'dark' ? t : null; } catch { return null; }
  });
  const [auto, setAuto] = useState(themeForNow);
  const dark = (manual || auto) === 'dark';
  const [chatOpen, setChatOpen] = useState(false);

  useEffect(() => {
    const id = setInterval(() => setAuto(themeForNow()), 60_000);
    return () => clearInterval(id);
  }, []);
  useEffect(() => { if (!manual) applyTheme(auto); }, [auto, manual]);
  const toggleTheme = (e: React.MouseEvent) => {
    const next = dark ? 'light' : 'dark';
    setManual(next);
    try { sessionStorage.setItem('portfolio-theme', next); } catch {}
    applyTheme(next, { x: e.clientX, y: e.clientY });
  };
  useAuroraPointer();

  const github = profile.links.find((l) => /github/i.test(l.url));
  useReveal([]);

  return (
    <div className="min-h-svh">
      <div className="progress" aria-hidden />
      {/* Top app bar */}
      <header className="sticky top-0 z-30 border-b border-outline-variant/60 bg-surface/85 backdrop-blur-xl">
        <div className="mx-auto flex h-16 max-w-5xl items-center gap-2 px-4 sm:px-6">
          <a href="#top" className="flex items-center gap-3 font-semibold">
            <span className="flex h-9 w-9 items-center justify-center rounded-full bg-primary text-sm font-bold text-on-primary">{initials}</span>
            <span className="hidden sm:inline">{profile.name}</span>
          </a>
          <nav className="ml-auto hidden items-center gap-1 md:flex" aria-label="Sections">
            {[['About', '#about'], ['Projects', '#projects'], ['Experience', '#experience'], ['Contact', '#contact']].map(([l, h]) => (
              <a key={h} href={h} className="state rounded-full px-4 py-2 text-sm font-medium text-on-surface-variant hover:text-on-surface">{l}</a>
            ))}
          </nav>
          <button type="button" onClick={toggleTheme} aria-label={dark ? 'Light theme' : 'Dark theme'} className="state ml-auto flex h-10 w-10 items-center justify-center rounded-full text-on-surface-variant md:ml-1">
            {dark ? <Sun size={20} /> : <Moon size={20} />}
          </button>
        </div>
      </header>

      <main id="top" className="mx-auto max-w-5xl px-4 sm:px-6">
        {/* Hero */}
        <section className="relative isolate pb-6 pt-14 sm:pt-24">
          <div className="aurora" aria-hidden><span /><span /><span /></div>
          <span className="rise inline-flex items-center gap-2 rounded-full bg-tertiary-container px-3 py-1.5 text-xs font-semibold text-on-tertiary-container">
            <span className="breathe h-2 w-2 rounded-full bg-emerald-500" /> Open to work
          </span>
          <h1 className="mt-5 max-w-3xl text-4xl font-bold leading-[1.1] tracking-tight sm:text-6xl" aria-label={`Hi, I'm ${first}. ${profile.profession}.`}>
            {`Hi, I'm ${first}.`.split(' ').map((w, i) => <span key={i} aria-hidden className="word" style={{ ['--i' as any]: i }}>{w}&nbsp;</span>)}
            <span className="text-primary">
              {`${profile.profession}.`.split(' ').map((w, i, a) => <span key={i} aria-hidden className="word" style={{ ['--i' as any]: i + 3 }}>{w}{i < a.length - 1 ? '\u00a0' : ''}</span>)}
            </span>
          </h1>
          <p className="rise mt-5 max-w-2xl text-lg leading-relaxed text-on-surface-variant" style={{ animationDelay: '.7s' }}>{profile.overview}</p>
          <p className="rise mt-3 inline-flex items-center gap-1.5 text-sm text-on-surface-variant" style={{ animationDelay: '.8s' }}><MapPin size={16} />{profile.location}</p>
          <div className="rise mt-8 flex flex-wrap gap-3" style={{ animationDelay: '.9s' }}>
            <button type="button" {...magnet} onClick={() => setChatOpen(true)} className="magnet state inline-flex h-12 items-center gap-2 rounded-full bg-primary px-6 text-sm font-semibold text-on-primary shadow-md">
              <MessageCircle size={18} /> Ask me anything
            </button>
            <a href={`mailto:${profile.email}`} {...magnet} className="magnet state inline-flex h-12 items-center gap-2 rounded-full bg-secondary-container px-6 text-sm font-semibold text-on-secondary-container">
              <Mail size={18} /> Email me
            </a>
            {github && (
              <a href={github.url} target="_blank" rel="noopener noreferrer" {...magnet} className="magnet state inline-flex h-12 items-center gap-2 rounded-full border border-outline px-6 text-sm font-semibold text-primary">
                <Github size={18} /> GitHub
              </a>
            )}
          </div>
        </section>

        <Section id="about" title="About">
          <div className="grid gap-4 sm:grid-cols-2">
            <div data-reveal className="rounded-3xl bg-surface-low p-6">
              <p className="leading-relaxed text-on-surface-variant">{profile.availability}</p>
            </div>
            <div data-reveal style={{ ['--i' as any]: 1 }} className="rounded-3xl bg-surface-low p-6">
              <h3 className="mb-3 text-sm font-semibold">Skills</h3>
              <div className="flex flex-wrap gap-2">
                {profile.skills.flatMap((s) => s.split(/,\s*|:\s*/)).filter((x) => x.length < 30).slice(0, 18).map((s) => (
                  <span key={s} className="rounded-lg border border-outline-variant px-3 py-1.5 text-xs font-medium text-on-surface-variant">{s}</span>
                ))}
              </div>
            </div>
          </div>
        </Section>

        <Section id="projects" title="Projects">
          <div className="grid gap-4 sm:grid-cols-2" data-testid="projects">
            {profile.projects.map((p, i) => (
              <div key={p.name} data-reveal style={{ ['--i' as any]: i % 2 }}>
              <article {...tilt} data-art className="tilt relative flex h-full flex-col overflow-hidden rounded-3xl bg-surface-container">
                <div className="aspect-[40/22] overflow-hidden">
                  <Art name={p.name} />
                </div>
                <div className="flex flex-1 flex-col p-6">
                <h3 className="text-xl font-semibold">{p.name}</h3>
                <p className="mt-2 flex-1 leading-relaxed text-on-surface-variant">{p.description}</p>
                {p.stack && <div className="mt-4 flex flex-wrap gap-1.5">
                  {p.stack.split(/,\s*/).map((t) => <span key={t} className="rounded-full bg-primary-container px-2.5 py-1 text-[11px] font-semibold text-on-primary-container">{t}</span>)}
                </div>}
                {p.url && (
                  <a href={p.url} target="_blank" rel="noopener noreferrer" className="state -ml-3 mt-4 inline-flex h-10 items-center gap-1 self-start rounded-full px-3 text-sm font-semibold text-primary">
                    Visit <ArrowUpRight size={16} />
                  </a>
                )}
                </div>
              </article>
              </div>
            ))}
          </div>
        </Section>

        <Section id="experience" title="Experience & education">
          <div className="grid gap-4 sm:grid-cols-2">
            {[
              ...profile.experience.map((e) => ({ icon: Briefcase, title: e.title, at: e.company, when: e.year, details: e.details })),
              ...profile.education.map((e) => ({ icon: GraduationCap, title: e.degree, at: e.institution, when: e.years, details: e.details })),
            ].map((x, i) => (
              <div key={x.title + x.at} data-reveal style={{ ['--i' as any]: i % 2 }} className="flex gap-4 rounded-3xl bg-surface-low p-5">
                <span className="flex h-11 w-11 shrink-0 items-center justify-center rounded-2xl bg-secondary-container text-on-secondary-container"><x.icon size={20} /></span>
                <div>
                  <h3 className="font-semibold leading-snug">{x.title}</h3>
                  <p className="text-sm text-on-surface-variant">{x.at} · {x.when}</p>
                  {x.details && <p className="mt-2 text-sm leading-relaxed text-on-surface-variant">{x.details}</p>}
                </div>
              </div>
            ))}
          </div>
        </Section>

        <Section id="contact" title="Contact">
          <div data-reveal className="relative overflow-hidden rounded-[2rem] bg-primary-container p-8 text-on-primary-container sm:p-12">
            <h3 className="text-2xl font-bold tracking-tight sm:text-3xl">Let&apos;s work together.</h3>
            <p className="mt-2 max-w-xl opacity-80">The quickest way to reach me is email. I usually reply within a day.</p>
            <div className="mt-6 flex flex-wrap gap-3">
              <a href={`mailto:${profile.email}`} {...magnet} className="magnet state inline-flex h-12 items-center gap-2 rounded-full bg-primary px-6 text-sm font-semibold text-on-primary"><Mail size={18} />{profile.email}</a>
              {profile.phone && <a href={`tel:${profile.phone.split('/')[0].replace(/\s/g, '')}`} className="state inline-flex h-12 items-center gap-2 rounded-full border border-current/30 px-6 text-sm font-semibold"><Phone size={18} />{profile.phone.split('/')[0].trim()}</a>}
            </div>
          </div>
        </Section>
      </main>

      <footer className="mx-auto max-w-5xl px-4 pb-28 pt-4 text-sm text-on-surface-variant sm:px-6">© {new Date().getFullYear()} {profile.name}</footer>

      {/* Chat button */}
      {!chatOpen && (
        <button type="button" onClick={() => setChatOpen(true)} data-testid="chat-fab" onPointerEnter={loadChat} onFocus={loadChat} className="fab state fixed bottom-5 right-5 z-40 inline-flex h-14 items-center gap-2 rounded-2xl bg-primary-container px-5 font-semibold text-on-primary-container shadow-xl">
          <MessageCircle size={20} /> Ask me
        </button>
      )}
      {chatOpen && <Suspense fallback={null}><Chat profile={profile} onClose={() => setChatOpen(false)} /></Suspense>}
    </div>
  );
}
