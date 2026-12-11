// Members sign in with a 6-digit PIN. If they forget it, they answer the one-word questions they chose
// when they joined. These rules are shared by the server (which enforces them) and the sign-up and
// reset forms (which show the problem right away).

export const PIN_LENGTH = 6;
export const QUESTIONS_NEEDED = 3;

const COMMON_PINS = new Set([
  '123456', '654321', '123123', '112233', '121212', '101010', '123321', '159753', '147258', '258369',
  '696969', '007007', '111222', '123654', '520520', '666999', '789456', '000001', '100000', '200000',
  '202020', '121314', '131313', '246810', '135790', '987654', '123789', '456789', '234567', '345678',
]);

/** Why this PIN is not allowed, or null when it is fine. */
export function pinProblem(pin: string): string | null {
  if (!/^\d{6}$/.test(pin)) return `Your PIN must be exactly ${PIN_LENGTH} digits.`;
  const d = pin.split('').map(Number);
  const step = d.slice(1).map((n, i) => n - d[i]);
  const same = d.every((n) => n === d[0]);
  const run = step.every((s) => s === 1) || step.every((s) => s === -1);
  const pairs = pin.slice(0, 2) === pin.slice(2, 4) && pin.slice(2, 4) === pin.slice(4, 6);
  const triples = pin.slice(0, 3) === pin.slice(3, 6);
  if (same || run || pairs || triples || COMMON_PINS.has(pin)) return 'That PIN is too easy to guess. Pick numbers that aren’t a pattern.';
  return null;
}

export interface SecurityQuestion {
  id: string;
  text: string;
}

/** Questions with a one-word answer that only the person would know. People pick three at sign-up. */
export const SECURITY_QUESTIONS: SecurityQuestion[] = [
  { id: 'pet', text: 'First pet’s name?' },
  { id: 'town', text: 'Town or city you were born in?' },
  { id: 'nickname', text: 'Your childhood nickname?' },
  { id: 'teacher', text: 'Surname of a teacher you remember?' },
  { id: 'friend', text: 'First name of your best friend as a child?' },
  { id: 'grandma', text: 'First name of one of your grandparents?' },
  { id: 'toy', text: 'A toy you loved as a child?' },
  { id: 'street', text: 'Name of the street you grew up on? (just the main word)' },
  { id: 'car', text: 'Make of the first car you rode in or owned?' },
  { id: 'meal', text: 'Meal you always asked for as a child?' },
];

export const DEFAULT_QUESTION_IDS = ['pet', 'town', 'nickname'];

export const questionText = (id: string) => SECURITY_QUESTIONS.find((q) => q.id === id)?.text || '';

/**
 * Answers are compared without capitals, accents, spaces or punctuation, so "Fluffy", "fluffy " and
 * "Flüffy" all match. (Letters and digits of any alphabet are kept.)
 */
export function normalizeAnswer(raw: string): string {
  return String(raw || '')
    .normalize('NFKD')
    .replace(/\p{M}/gu, '')
    .toLowerCase()
    .replace(/[^\p{L}\p{N}]/gu, '');
}

/** Why this answer is not allowed (it must be a single word), or null when it is fine. */
export function answerProblem(raw: string): string | null {
  const a = String(raw || '').trim();
  if (!a) return 'Type your answer.';
  if (/\s/.test(a)) return 'One word only, please.';
  const n = normalizeAnswer(a);
  if (n.length < 2) return 'That answer is too short.';
  if (n.length > 30) return 'That answer is too long.';
  return null;
}
