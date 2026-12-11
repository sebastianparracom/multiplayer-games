import { z } from 'zod';

export const QUESTION_TYPES = ['single', 'multiple', 'truefalse', 'order'] as const;
export type QuestionType = (typeof QUESTION_TYPES)[number];

export const TIME_LIMIT_MIN = 5;
export const TIME_LIMIT_MAX = 120;
export const TIME_LIMIT_DEFAULT = 20;

const text = (max: number) => z.string().trim().min(1).max(max);

const base = {
  id: z.string().min(1).max(40),
  text: text(300),
  timeLimitSec: z.number().int().min(TIME_LIMIT_MIN).max(TIME_LIMIT_MAX).default(TIME_LIMIT_DEFAULT),
  imageUrl: z.string().url().max(500).nullable().optional(),
};

export const singleQuestionSchema = z.object({
  ...base,
  type: z.literal('single'),
  options: z.array(text(120)).min(2).max(4),
  correct: z.number().int().min(0),
});

export const multipleQuestionSchema = z.object({
  ...base,
  type: z.literal('multiple'),
  options: z.array(text(120)).min(2).max(4),
  correct: z.array(z.number().int().min(0)).min(1),
});

export const trueFalseQuestionSchema = z.object({
  ...base,
  type: z.literal('truefalse'),
  correct: z.boolean(),
});

/** Items are authored in the correct order; players see them shuffled. */
export const orderQuestionSchema = z.object({
  ...base,
  type: z.literal('order'),
  items: z.array(text(120)).min(2).max(6),
});

export const questionSchema = z.discriminatedUnion('type', [
  singleQuestionSchema,
  multipleQuestionSchema,
  trueFalseQuestionSchema,
  orderQuestionSchema,
]);

export const quizConfigSchema = z
  .object({
    questions: z.array(questionSchema).min(1).max(100),
  })
  .superRefine((cfg, ctx) => {
    cfg.questions.forEach((q, i) => {
      if (q.type === 'single' && q.correct >= q.options.length) {
        ctx.addIssue({ code: 'custom', path: ['questions', i, 'correct'], message: 'Correct option out of range' });
      }
      if (q.type === 'multiple') {
        const unique = new Set(q.correct);
        if (unique.size !== q.correct.length || q.correct.some((c) => c >= q.options.length)) {
          ctx.addIssue({ code: 'custom', path: ['questions', i, 'correct'], message: 'Invalid correct options' });
        }
      }
    });
    const ids = new Set(cfg.questions.map((q) => q.id));
    if (ids.size !== cfg.questions.length) {
      ctx.addIssue({ code: 'custom', path: ['questions'], message: 'Question ids must be unique' });
    }
  });

export type Question = z.infer<typeof questionSchema>;
export type QuizConfig = z.infer<typeof quizConfigSchema>;

/** An answer as the phone sends it. True/false uses choice 0 = true, 1 = false. */
export const answerSchema = z.union([
  z.object({ choice: z.number().int().min(0).max(5) }),
  z.object({ choices: z.array(z.number().int().min(0).max(5)).max(6) }),
  z.object({ order: z.array(z.number().int().min(0).max(5)).max(6) }),
]);
export type Answer = z.infer<typeof answerSchema>;

export const quizPlayerActionSchema = z.discriminatedUnion('type', [
  z.object({ type: z.literal('shown'), q: z.number().int().min(0) }),
  z.object({ type: z.literal('answer'), q: z.number().int().min(0), answer: answerSchema }),
]);
export type QuizPlayerAction = z.infer<typeof quizPlayerActionSchema>;

export const quizHostCommandSchema = z.discriminatedUnion('type', [
  z.object({ type: z.literal('start') }),
  z.object({ type: z.literal('next') }),
  z.object({ type: z.literal('end') }),
]);
export type QuizHostCommand = z.infer<typeof quizHostCommandSchema>;
