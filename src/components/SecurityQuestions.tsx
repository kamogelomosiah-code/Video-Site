import { DEFAULT_QUESTION_IDS, QUESTIONS_NEEDED, SECURITY_QUESTIONS, answerProblem, normalizeAnswer } from '../../shared/pin';
import { Input, Select } from './ui';

export type QA = { id: string; answer: string };

export const newQuestions = (): QA[] => DEFAULT_QUESTION_IDS.slice(0, QUESTIONS_NEEDED).map((id) => ({ id, answer: '' }));

/** Why these questions can't be saved yet, or null when they are fine. */
export function questionsProblem(list: QA[]): string | null {
  const seen = new Set<string>();
  for (const q of list) {
    const bad = answerProblem(q.answer);
    if (bad) return `${SECURITY_QUESTIONS.find((x) => x.id === q.id)?.text || 'Question'} ${bad}`;
    const n = normalizeAnswer(q.answer);
    if (seen.has(n)) return 'Use a different answer for each question.';
    seen.add(n);
  }
  return null;
}

/**
 * Three questions with one-word answers, used to get back in if the PIN is forgotten. The questions are
 * already chosen (they can be swapped); the person only types three words.
 */
export default function SecurityQuestions({ value, onChange }: { value: QA[]; onChange: (v: QA[]) => void }) {
  const set = (i: number, patch: Partial<QA>) => onChange(value.map((q, j) => (j === i ? { ...q, ...patch } : q)));
  return (
    <div className="space-y-3" data-testid="security-questions">
      {value.map((q, i) => (
        <div key={i} className="space-y-2 rounded-xl border border-zinc-800 p-3">
          <Select value={q.id} onChange={(e) => set(i, { id: e.target.value })} aria-label={`Question ${i + 1}`}>
            {SECURITY_QUESTIONS.filter((x) => x.id === q.id || !value.some((v) => v.id === x.id)).map((x) => (
              <option key={x.id} value={x.id}>{x.text}</option>
            ))}
          </Select>
          <Input
            value={q.answer}
            onChange={(e) => set(i, { answer: e.target.value.replace(/\s/g, '').slice(0, 30) })}
            placeholder="One word"
            autoComplete="off"
            autoCapitalize="none"
            spellCheck={false}
            aria-label={`Answer ${i + 1}`}
            data-testid={`answer-${i}`}
          />
        </div>
      ))}
    </div>
  );
}
