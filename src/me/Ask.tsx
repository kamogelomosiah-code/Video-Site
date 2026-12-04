import { useEffect, useRef, useState } from 'react';
import { ArrowUp, Sparkles, Trash2, WifiOff } from 'lucide-react';
import { api } from '../lib/api';
import { useAuth } from '../lib/auth';
import { localAnswer } from '../../shared/meAnswer';
import { Markdown, useLoad, type Profile, type Project } from './shared';

interface Msg { role: 'user' | 'assistant'; content: string; offline?: boolean }
const KEY = 'me_ask_chat';
const SNAP = 'me_snapshot';

/** One assistant, two jobs: visitors learn about Kamo; the owner manages and monitors projects. */
export default function Ask() {
  const { isAdmin } = useAuth();
  const profile = useLoad<Profile>('/me/profile');
  const projects = useLoad<{ items: Project[] }>('/me/projects', [isAdmin]);
  const [msgs, setMsgs] = useState<Msg[]>(() => { try { return JSON.parse(sessionStorage.getItem(KEY) || '[]'); } catch { return []; } });
  const [text, setText] = useState('');
  const [busy, setBusy] = useState(false);
  const end = useRef<HTMLDivElement>(null);

  // Keep a copy of the latest data so answers still work with no connection.
  useEffect(() => {
    if (profile.data && projects.data) try { localStorage.setItem(SNAP, JSON.stringify({ profile: profile.data, projects: projects.data.items })); } catch {}
  }, [profile.data, projects.data]);
  useEffect(() => {
    try { sessionStorage.setItem(KEY, JSON.stringify(msgs.slice(-30))); } catch {}
    end.current?.scrollIntoView({ behavior: 'smooth', block: 'end' });
  }, [msgs]);

  const suggestions = isAdmin
    ? ['Which of my sites are down or slow?', 'What did I change most recently?', 'Which projects need attention?', 'Summarise all my projects']
    : [`Who is ${profile.data?.nickname || 'Kamo'}?`, 'What projects has he built?', 'Which sites are live right now?', 'How can I get in touch?'];

  async function send(q: string) {
    q = q.trim();
    if (!q || busy) return;
    const history = msgs.slice(-6).map(({ role, content }) => ({ role, content }));
    setMsgs((m) => [...m, { role: 'user', content: q }]);
    setText('');
    setBusy(true);
    try {
      if (navigator.onLine === false) throw new Error('offline');
      const r = await api.post<{ reply: string; ai: boolean }>('/me/ask', { message: q, history });
      setMsgs((m) => [...m, { role: 'assistant', content: r.reply }]);
    } catch {
      let snap: any = null;
      try { snap = JSON.parse(localStorage.getItem(SNAP) || 'null'); } catch {}
      const reply = snap ? localAnswer(q, snap.profile, snap.projects, isAdmin) : "I can't reach the server and have nothing saved yet. Try again when you're online.";
      setMsgs((m) => [...m, { role: 'assistant', content: reply, offline: true }]);
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="mx-auto flex min-h-[calc(100svh-12rem)] max-w-3xl flex-col animate-page" data-testid="ask">
      <div className="flex items-center justify-between">
        <div>
          <h1 className="flex items-center gap-2 text-2xl font-semibold tracking-tight"><Sparkles className="h-5 w-5 text-brand-400" />Ask</h1>
          <p className="mt-1 text-sm text-zinc-400">{isAdmin ? 'Your project assistant: status, changes and what to do next.' : `Learn about ${profile.data?.name || 'Kamo'} and his work.`}</p>
        </div>
        {msgs.length > 0 && <button type="button" onClick={() => setMsgs([])} className="ripple inline-flex h-9 items-center gap-1.5 rounded-full px-3 text-xs text-zinc-400 hover:bg-white/[.05]"><Trash2 className="h-3.5 w-3.5" />Clear</button>}
      </div>

      <div className="mt-6 flex-1 space-y-5">
        {!msgs.length && (
          <div className="grid gap-2 sm:grid-cols-2">
            {suggestions.map((s) => (
              <button key={s} type="button" onClick={() => send(s)} className="ripple rounded-2xl bg-white/[.03] px-4 py-3.5 text-left text-sm text-zinc-200 ring-1 ring-white/[.06] hover:bg-white/[.06]">{s}</button>
            ))}
          </div>
        )}
        {msgs.map((m, i) =>
          m.role === 'user' ? (
            <div key={i} className="flex justify-end"><p className="max-w-[85%] rounded-3xl rounded-br-lg bg-brand-500/15 px-4 py-2.5 text-sm text-brand-100">{m.content}</p></div>
          ) : (
            <div key={i} className="max-w-[92%]" data-testid="answer">
              {m.offline && <span className="mb-1.5 inline-flex items-center gap-1 rounded-full bg-white/[.06] px-2 py-0.5 text-[11px] text-zinc-400"><WifiOff className="h-3 w-3" />Offline answer</span>}
              <Markdown text={m.content} />
            </div>
          ),
        )}
        {busy && <div className="flex gap-1.5 py-2">{[0, 1, 2].map((i) => <span key={i} className="h-2 w-2 animate-bounce rounded-full bg-zinc-500" style={{ animationDelay: `${i * 120}ms` }} />)}</div>}
        <div ref={end} />
      </div>

      <form onSubmit={(e) => { e.preventDefault(); send(text); }} className="sticky bottom-20 mt-6 flex items-end gap-2 rounded-[28px] bg-zinc-900 p-2 ring-1 ring-white/[.08] shadow-2xl shadow-black/50 md:bottom-4">
        <textarea
          value={text}
          onChange={(e) => setText(e.target.value)}
          onKeyDown={(e) => { if (e.key === 'Enter' && !e.shiftKey) { e.preventDefault(); send(text); } }}
          rows={1}
          placeholder={isAdmin ? 'Ask about your projects…' : 'Ask anything about Kamo…'}
          className="max-h-40 min-h-11 flex-1 resize-none bg-transparent px-3 py-2.5 text-sm outline-none placeholder:text-zinc-500"
        />
        <button type="submit" disabled={!text.trim() || busy} aria-label="Send" className="ripple flex h-11 w-11 shrink-0 items-center justify-center rounded-full bg-brand-500 text-[var(--on-accent)] disabled:opacity-40"><ArrowUp className="h-5 w-5" /></button>
      </form>
    </div>
  );
}
