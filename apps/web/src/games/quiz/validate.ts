import type { QuizConfig } from '@mg/quiz';

export type DraftQuestion = QuizConfig['questions'][number];
export type DraftQuiz = { questions: DraftQuestion[] };

/** Returns [i18nKey, questionNumber] pairs for every problem that blocks saving. */
export function validateQuizDraft(config: unknown): string[][] {
  const quiz = config as DraftQuiz;
  const problems: string[][] = [];
  (quiz?.questions ?? []).forEach((q, i) => {
    const n = String(i + 1);
    if (!q.text?.trim()) problems.push(['editor.problemText', n]);
    if (q.type === 'single' || q.type === 'multiple') {
      if (q.options.some((o) => !o.trim())) problems.push(['editor.problemOption', n]);
      const ok = q.type === 'single' ? q.correct >= 0 && q.correct < q.options.length : q.correct.length > 0;
      if (!ok) problems.push(['editor.problemCorrect', n]);
    }
    if (q.type === 'order' && q.items.some((it) => !it.trim())) problems.push(['editor.problemItems', n]);
  });
  return problems;
}
