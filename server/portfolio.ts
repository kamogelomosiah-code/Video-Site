/**
 * Portfolio (/portfolio): one page about me, my projects, and a small chat. Moved here from the separate Portfolio repo.
 * The page itself is portfolio/index.html (built to dist/portfolio/index.html); this is its chat.
 *
 * Settings (optional): HF_TOKEN (shared with /me) for AI answers; PORTFOLIO_HF_MODEL for a different model.
 * Without HF_TOKEN, or if Hugging Face does not answer, the chat gives simple built-in answers.
 */
import { Router } from 'express';
import { simpleAnswer, type Profile } from '../portfolio/src/answers';
import me from '../portfolio/me.json';
import { clientIp, hit } from './auth';

const profile = me as Profile;
const HF_TOKEN = (process.env.HF_TOKEN || '').trim();
const HF_BASE = (process.env.HF_BASE_URL || 'https://router.huggingface.co/v1').replace(/\/+$/, '');
const MODELS = [(process.env.PORTFOLIO_HF_MODEL || 'meta-llama/Llama-3.2-3B-Instruct').trim(), 'Qwen/Qwen2.5-7B-Instruct'];

const SYSTEM = [
  `You are a friendly assistant on ${profile.name}'s portfolio website. Answer visitors' questions about ${profile.nickname}.`,
  'Keep every answer short and simple: one to three sentences, plain words. Only use the facts below. If you do not know, say so and suggest emailing.',
  '',
  `Name: ${profile.name} (${profile.nickname}). Role: ${profile.profession}. Location: ${profile.location}.`,
  `About: ${profile.overview}`,
  `Availability: ${profile.availability}`,
  `Email: ${profile.email}.`,
  `Projects: ${profile.projects.map((p) => `${p.name}${p.stack ? ` (${p.stack})` : ''}${p.url ? `, live at ${p.url}` : ''}: ${p.description}`).join(' | ')}`,
  `Experience: ${profile.experience.map((e) => `${e.title} at ${e.company} (${e.year})`).join(' | ')}`,
  `Education: ${profile.education.map((e) => `${e.degree}, ${e.institution} (${e.years})`).join(' | ')}`,
  `Skills: ${profile.skills.join('; ')}`,
].join('\n');

async function askModel(model: string, messages: Array<{ role: string; content: string }>): Promise<string> {
  const r = await fetch(`${HF_BASE}/chat/completions`, {
    method: 'POST',
    headers: { Authorization: `Bearer ${HF_TOKEN}`, 'Content-Type': 'application/json' },
    body: JSON.stringify({ model, messages, max_tokens: 220, temperature: 0.4 }),
    signal: AbortSignal.timeout(25_000),
  });
  if (!r.ok) throw new Error(`${model}: ${r.status}`);
  const text = String(((await r.json()) as any)?.choices?.[0]?.message?.content || '').trim();
  if (!text) throw new Error(`${model}: empty`);
  return text;
}

export const portfolioRouter = Router();

portfolioRouter.post('/chat', async (req, res) => {
  const message = typeof req.body?.message === 'string' ? req.body.message.trim().slice(0, 1000) : '';
  if (!message) return res.status(400).json({ error: 'Type a message first.' });
  if (hit(`portfolio-chat:${clientIp(req)}`, 15, 60_000)) return res.status(429).json({ error: 'Too many messages. Please wait a minute.' });

  if (HF_TOKEN) {
    const history = (Array.isArray(req.body?.history) ? req.body.history : [])
      .filter((m: any) => (m?.role === 'user' || m?.role === 'assistant') && typeof m.content === 'string')
      .slice(-4)
      .map((m: any) => ({ role: m.role, content: m.content.slice(0, 600) }));
    const messages = [{ role: 'system', content: SYSTEM }, ...history, { role: 'user', content: message }];
    for (const model of MODELS) {
      try {
        return res.json({ reply: await askModel(model, messages), ai: true });
      } catch (e: any) {
        console.warn('[portfolio chat]', e.message);
      }
    }
  }
  res.json({ reply: simpleAnswer(message, profile), ai: false });
});
