/** Simple built-in answers: used by the chat when the AI is off, unreachable, or the visitor is offline. */
export interface Profile {
  name: string; nickname: string; email: string; phone?: string; location: string; availability: string;
  profession: string; overview: string;
  links: Array<{ label: string; url: string }>;
  education: Array<{ degree: string; years: string; institution: string; details?: string }>;
  experience: Array<{ title: string; year: string; company: string; details?: string }>;
  projects: Array<{ name: string; url?: string; stack?: string; description: string }>;
  skills: string[];
}

export function simpleAnswer(q: string, p: Profile): string {
  const s = q.toLowerCase();
  const first = p.nickname || p.name.split(' ')[0];
  if (/\b(contact|email|reach|phone|call|hire|touch)\b/.test(s)) return `You can email ${first} at ${p.email}${p.phone ? ` or call ${p.phone}` : ''}.`;
  if (/\b(available|availability|job|work with|open to|intern)/.test(s)) return p.availability;
  if (/\b(where|location|live|based|from)\b/.test(s)) return `${first} is based in ${p.location}.`;
  if (/\b(project|projects|built|build|made|portfolio|apps?)\b/.test(s))
    return `${first} has built ${p.projects.map((x) => x.name).join(', ')}. See the Projects section for details.`;
  if (/\b(skill|skills|stack|tech|languages?|tools?|know)\b/.test(s)) return `Main skills: ${p.skills.slice(0, 3).join('; ')}.`;
  if (/\b(study|studied|degree|education|university|school|qualif)/.test(s)) {
    const e = p.education[0];
    return e ? `${first} studied ${e.degree} at ${e.institution} (${e.years}).` : `Ask ${first} by email about education.`;
  }
  if (/\b(experience|worked|work history|job history)\b/.test(s))
    return `${first} has worked as ${p.experience.map((e) => `${e.title} at ${e.company}`).join(' and ')}.`;
  if (/\b(hi|hello|hey|howzit|good (morning|afternoon|evening))\b/.test(s)) return `Hi! Ask me anything about ${first}: projects, skills or how to get in touch.`;
  return `${p.name} is a ${p.profession} in ${p.location}. Ask about projects, skills, or how to get in touch.`;
}
