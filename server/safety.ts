// Blocks anything that presents performers as minors. Such videos are never shown.
const BLOCKED = /\b(teen\w*|pre-?teens?|school ?girls?|school ?boys?|under ?age\w*|jail ?bait|lolit?a?|shota|barely legal|little (girl|boy)s?|young (girl|boy)s?|child\w*|kids?)\b/i;

export const isBlocked = (d: any): boolean =>
  BLOCKED.test([d.title, d.description, d.category, ...(Array.isArray(d.tags) ? d.tags : [d.tags])].filter(Boolean).join(' '));
