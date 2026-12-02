/** Built-in answers about Kamo and the projects: used by the server when the AI is not answering,
 * and by the browser when there is no connection. */
const ago = (iso: string) => {
  const d = Math.floor((Date.now() - Date.parse(iso)) / 86_400_000);
  return d <= 0 ? 'today' : d === 1 ? 'yesterday' : `${d} days ago`;
};

/** Answers without the AI: used when Hugging Face is not set up or not answering. */
export function localAnswer(q: string, profile: any, projects: any[], admin: boolean): string {
  const s = q.toLowerCase();
  const down = projects.filter((p) => p.liveUrl && p.status && !p.status.up);
  const stale = projects.filter((p) => Date.now() - Date.parse(p.updatedAt) > 60 * 86_400_000);
  const named = projects.find((p) => s.includes(p.name.toLowerCase()) || s.includes(p.title.toLowerCase()));
  if (named) {
    return `**${named.title}** — ${named.description || named.note || 'no description yet'}\n\n` +
      `- Language: ${named.language || 'n/a'}\n- Made: ${named.createdAt?.slice(0, 10)} · last update ${ago(named.updatedAt)}\n` +
      (named.liveUrl ? `- Live: ${named.liveUrl} (${named.status?.up ? `up, ${named.status.ms} ms` : 'down right now'})\n` : '') +
      `- Code: ${named.url}`;
  }
  if (/\b(down|up|live|status|health|working|broken|online|offline|monitor|slow)\b/.test(s)) {
    const live = projects.filter((p) => p.liveUrl);
    if (!live.length) return 'None of the projects has a live address set yet. Add one on a project page.';
    return down.length
      ? `**${down.length} of ${live.length} live sites are down:**\n${down.map((p) => `- ${p.title} (${p.liveUrl})`).join('\n')}`
      : `All ${live.length} live sites are up. Slowest: ${live.slice().sort((a, b) => (b.status?.ms || 0) - (a.status?.ms || 0))[0].title}.`;
  }
  if (admin && /\b(stale|old|inactive|neglect|todo|next|focus|priorit)/.test(s)) {
    return stale.length
      ? `Not touched for over two months:\n${stale.map((p) => `- ${p.title} (${ago(p.updatedAt)})`).join('\n')}\n\nConsider archiving them or adding a short README update.`
      : 'Every project was updated in the last two months.';
  }
  if (/\b(new|recent|latest|changed|changes|update)/.test(s)) {
    return `Most recently updated:\n${projects.slice(0, 5).map((p) => `- **${p.title}** ${ago(p.updatedAt)}`).join('\n')}`;
  }
  if (/\b(project|projects|built|work|portfolio|apps?)\b/.test(s)) {
    return `${profile.nickname} has ${projects.length} projects:\n${projects.slice(0, 10).map((p) => `- **${p.title}**${p.language ? ` (${p.language})` : ''}: ${p.description || 'no description'}`).join('\n')}`;
  }
  if (/\b(contact|email|hire|reach|phone|available)/.test(s)) {
    return `Email **${profile.email}**${profile.availability ? `\n\n${profile.availability}` : ''}`;
  }
  if (/\b(skill|stack|tech|languages?)\b/.test(s)) {
    const langs = [...new Set(projects.map((p) => p.language).filter(Boolean))];
    return `${(profile.skills || []).length ? `Skills: ${profile.skills.join(', ')}.\n\n` : ''}Languages used across projects: ${langs.join(', ') || 'n/a'}.`;
  }
  return `**${profile.name}** — ${profile.profession}, ${profile.location}.\n\n${profile.overview}\n\nAsk about the projects, what's live, or how to get in touch.`;
}

