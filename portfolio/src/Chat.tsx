import { useEffect, useRef, useState } from 'react';
import { ArrowUp, X } from 'lucide-react';
import { simpleAnswer, type Profile } from './answers';

interface Msg { role: 'user' | 'assistant'; content: string }

/** A small chat window. The server answers with a Hugging Face model (or simple answers); offline, the page answers itself. */
export default function Chat({ profile, onClose }: { profile: Profile; onClose: () => void }) {
  const first = profile.nickname || profile.name.split(' ')[0];
  const [msgs, setMsgs] = useState<Msg[]>(() => {
    try { return JSON.parse(sessionStorage.getItem('portfolio-chat') || '[]'); } catch { return []; }
  });
  const [text, setText] = useState('');
  const [busy, setBusy] = useState(false);
  const list = useRef<HTMLDivElement>(null);
  const input = useRef<HTMLInputElement>(null);

  useEffect(() => { input.current?.focus(); }, []);
  useEffect(() => {
    try { sessionStorage.setItem('portfolio-chat', JSON.stringify(msgs.slice(-20))); } catch {}
    list.current?.scrollTo({ top: list.current.scrollHeight, behavior: 'smooth' });
  }, [msgs, busy]);
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => e.key === 'Escape' && onClose();
    addEventListener('keydown', onKey);
    return () => removeEventListener('keydown', onKey);
  }, [onClose]);

  async function send(q: string) {
    q = q.trim();
    if (!q || busy) return;
    const history = msgs.slice(-4);
    setMsgs((m) => [...m, { role: 'user', content: q }]);
    setText('');
    setBusy(true);
    let reply = '';
    try {
      if (navigator.onLine === false) throw new Error('offline');
      const r = await fetch('/api/portfolio/chat', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ message: q, history }),
        signal: AbortSignal.timeout(40_000),
      });
      const data = await r.json().catch(() => null);
      reply = data?.reply || data?.error || '';
    } catch {
      /* answered below */
    }
    setMsgs((m) => [...m, { role: 'assistant', content: reply || simpleAnswer(q, profile) }]);
    setBusy(false);
  }

  return (
    <div role="dialog" aria-label={`Chat about ${first}`} data-testid="chat" className="sheet fixed inset-x-3 bottom-3 z-50 flex max-h-[min(640px,calc(100svh-1.5rem))] flex-col overflow-hidden rounded-[28px] bg-surface-high shadow-2xl ring-1 ring-outline-variant/50 sm:inset-x-auto sm:right-5 sm:bottom-5 sm:w-[400px]">
      <div className="flex items-center gap-3 px-5 pb-3 pt-4">
        <div className="flex-1">
          <p className="font-semibold">Ask about {first}</p>
          <p className="text-xs text-on-surface-variant">Short, simple answers</p>
        </div>
        <button type="button" onClick={onClose} aria-label="Close chat" className="state flex h-10 w-10 items-center justify-center rounded-full text-on-surface-variant"><X size={20} /></button>
      </div>

      <div ref={list} className="min-h-[220px] flex-1 space-y-3 overflow-y-auto px-4 pb-2">
        {!msgs.length && (
          <div className="flex flex-wrap gap-2 pt-1">
            {[`Who is ${first}?`, 'What has he built?', 'Is he available?', 'How do I contact him?'].map((s) => (
              <button key={s} type="button" onClick={() => send(s)} className="state rounded-lg border border-outline-variant px-3 py-2 text-left text-sm text-on-surface-variant">{s}</button>
            ))}
          </div>
        )}
        {msgs.map((m, i) => (
          <div key={i} className={`flex ${m.role === 'user' ? 'justify-end' : ''}`}>
            <p data-testid={m.role === 'assistant' ? 'reply' : undefined} className={`bubble max-w-[85%] whitespace-pre-wrap rounded-3xl px-4 py-2.5 text-sm leading-relaxed ${m.role === 'user' ? 'rounded-br-md bg-primary text-on-primary' : 'rounded-bl-md bg-surface text-on-surface'}`}>{m.content}</p>
          </div>
        ))}
        {busy && (
          <div className="flex gap-1 px-2 py-2">
            {[0, 1, 2].map((i) => <span key={i} className="h-2 w-2 animate-bounce rounded-full bg-on-surface-variant/60" style={{ animationDelay: `${i * 120}ms` }} />)}
          </div>
        )}
      </div>

      <form onSubmit={(e) => { e.preventDefault(); send(text); }} className="flex items-center gap-2 p-3">
        <input ref={input} value={text} onChange={(e) => setText(e.target.value)} placeholder="Type a question…" maxLength={1000} className="h-12 min-w-0 flex-1 rounded-full bg-surface px-5 text-sm outline-none ring-1 ring-outline-variant focus:ring-2 focus:ring-primary" />
        <button type="submit" disabled={!text.trim() || busy} aria-label="Send" className="state flex h-12 w-12 shrink-0 items-center justify-center rounded-full bg-primary text-on-primary disabled:opacity-40"><ArrowUp size={20} /></button>
      </form>
    </div>
  );
}
