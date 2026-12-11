import {
  rankResults,
  type GameContext,
  type GameDefinition,
  type PlayerResult,
  type ResponseRecord,
} from '@mg/game-sdk';
import {
  quizConfigSchema,
  quizHostCommandSchema,
  quizPlayerActionSchema,
  type Answer,
  type Question,
  type QuizConfig,
  type QuizHostCommand,
  type QuizPlayerAction,
} from './schema';

export const COUNTDOWN_MS = 3000;
/** Answers arriving this long after the deadline still count (network jitter). */
export const GRACE_MS = 500;
export const BASE_POINTS = 500;
export const SPEED_BONUS_MAX = 500;
export const LEADERBOARD_SIZE = 5;

export type QuizPhase = 'lobby' | 'countdown' | 'question' | 'reveal' | 'leaderboard' | 'finished';

interface AnswerRec {
  playerId: string;
  q: number;
  answer: Answer | null;
  isCorrect: boolean;
  responseMs: number | null;
  points: number;
  receivedAt: number;
}

export interface QuizState {
  config: QuizConfig;
  phase: QuizPhase;
  qIndex: number;
  phaseEndsAt: number | null;
  questionStartedAt: number | null;
  /** For order questions: display order of item ids, per question index. */
  shuffles: Record<number, number[]>;
  /** playerId → server time the phone confirmed it showed the current question. */
  shown: Record<string, number>;
  answers: AnswerRec[];
  /** Nicknames seen, so results survive disconnects. */
  nicknames: Record<string, string>;
}

// ---------- scoring ----------

export function computePoints(isCorrect: boolean, responseMs: number, limitMs: number): number {
  if (!isCorrect) return 0;
  const ratio = Math.min(Math.max(responseMs / limitMs, 0), 1);
  return BASE_POINTS + Math.round(SPEED_BONUS_MAX * (1 - ratio));
}

export function isAnswerCorrect(q: Question, answer: Answer): boolean {
  switch (q.type) {
    case 'single':
      return 'choice' in answer && answer.choice === q.correct;
    case 'truefalse':
      return 'choice' in answer && answer.choice === (q.correct ? 0 : 1);
    case 'multiple': {
      if (!('choices' in answer)) return false;
      const picked = new Set(answer.choices);
      if (picked.size !== answer.choices.length) return false;
      const correct = new Set(q.correct);
      return picked.size === correct.size && [...picked].every((c) => correct.has(c));
    }
    case 'order':
      return (
        'order' in answer &&
        answer.order.length === q.items.length &&
        answer.order.every((itemId, pos) => itemId === pos)
      );
  }
}

function isAnswerShapeValid(q: Question, answer: Answer): boolean {
  switch (q.type) {
    case 'single':
      return 'choice' in answer && answer.choice < q.options.length;
    case 'truefalse':
      return 'choice' in answer && answer.choice <= 1;
    case 'multiple':
      return 'choices' in answer && answer.choices.length > 0 && answer.choices.every((c) => c < q.options.length);
    case 'order': {
      if (!('order' in answer) || answer.order.length !== q.items.length) return false;
      return new Set(answer.order).size === q.items.length && answer.order.every((c) => c < q.items.length);
    }
  }
}

// ---------- helpers ----------

function current(state: QuizState): Question | undefined {
  return state.config.questions[state.qIndex];
}

function shuffleItems(n: number, random: () => number): number[] {
  const ids = Array.from({ length: n }, (_, i) => i);
  for (let attempt = 0; attempt < 5; attempt++) {
    for (let i = ids.length - 1; i > 0; i--) {
      const j = Math.floor(random() * (i + 1));
      [ids[i], ids[j]] = [ids[j]!, ids[i]!];
    }
    if (ids.some((id, pos) => id !== pos)) return ids;
  }
  // Fallback: rotate so it is never already solved.
  return Array.from({ length: n }, (_, i) => (i + 1) % n);
}

function rememberNicknames(state: QuizState, ctx: GameContext): QuizState {
  const nicknames = { ...state.nicknames };
  for (const p of ctx.players()) nicknames[p.id] = p.nickname;
  return { ...state, nicknames };
}

function startCountdown(state: QuizState, qIndex: number, ctx: GameContext): QuizState {
  const q = state.config.questions[qIndex]!;
  const shuffles = { ...state.shuffles };
  if (q.type === 'order' && !shuffles[qIndex]) shuffles[qIndex] = shuffleItems(q.items.length, () => ctx.random());
  ctx.setTimer('countdown', COUNTDOWN_MS);
  return {
    ...state,
    phase: 'countdown',
    qIndex,
    shuffles,
    shown: {},
    questionStartedAt: null,
    phaseEndsAt: ctx.now() + COUNTDOWN_MS,
  };
}

function startQuestion(state: QuizState, ctx: GameContext): QuizState {
  const q = current(state)!;
  const limitMs = q.timeLimitSec * 1000;
  ctx.setTimer('question', limitMs + GRACE_MS);
  const now = ctx.now();
  return { ...state, phase: 'question', questionStartedAt: now, phaseEndsAt: now + limitMs, shown: {} };
}

/** Closes the current question: players without an answer get an incorrect record. */
function closeQuestion(state: QuizState, ctx: GameContext): QuizState {
  ctx.clearTimer('question');
  const answered = new Set(state.answers.filter((a) => a.q === state.qIndex).map((a) => a.playerId));
  const missing: AnswerRec[] = ctx
    .players()
    .filter((p) => !answered.has(p.id))
    .map((p) => ({
      playerId: p.id,
      q: state.qIndex,
      answer: null,
      isCorrect: false,
      responseMs: null,
      points: 0,
      receivedAt: ctx.now(),
    }));
  return { ...rememberNicknames(state, ctx), phase: 'reveal', phaseEndsAt: null, answers: [...state.answers, ...missing] };
}

function maybeCloseEarly(state: QuizState, ctx: GameContext): QuizState {
  if (state.phase !== 'question') return state;
  const connected = ctx.players().filter((p) => p.connected);
  if (connected.length === 0) return state;
  const answered = new Set(state.answers.filter((a) => a.q === state.qIndex).map((a) => a.playerId));
  return connected.every((p) => answered.has(p.id)) ? closeQuestion(state, ctx) : state;
}

function finish(state: QuizState, ctx: GameContext): QuizState {
  ctx.clearTimer('countdown');
  ctx.clearTimer('question');
  return { ...rememberNicknames(state, ctx), phase: 'finished', phaseEndsAt: null };
}

interface Score {
  playerId: string;
  nickname: string;
  score: number;
  correctCount: number;
  incorrectCount: number;
}

function scoreboard(state: QuizState, ctx: GameContext): (Score & { rank: number })[] {
  const active = ctx.players();
  const rows: Score[] = active.map((p) => ({
    playerId: p.id,
    nickname: p.nickname,
    score: 0,
    correctCount: 0,
    incorrectCount: 0,
  }));
  const byId = new Map(rows.map((r) => [r.playerId, r]));
  for (const a of state.answers) {
    const row = byId.get(a.playerId);
    if (!row) continue;
    row.score += a.points;
    if (a.isCorrect) row.correctCount++;
    else row.incorrectCount++;
  }
  return rankResults(rows).sort((a, b) => a.rank - b.rank || a.nickname.localeCompare(b.nickname));
}

// ---------- public question shapes ----------

export type PublicQuestion =
  | { type: 'single' | 'multiple'; text: string; imageUrl: string | null; timeLimitSec: number; options: string[] }
  | { type: 'truefalse'; text: string; imageUrl: string | null; timeLimitSec: number }
  | { type: 'order'; text: string; imageUrl: string | null; timeLimitSec: number; items: { id: number; text: string }[] };

export type CorrectAnswer =
  | { type: 'single' | 'truefalse'; choice: number }
  | { type: 'multiple'; choices: number[] }
  | { type: 'order'; items: { id: number; text: string }[] };

function publicQuestion(state: QuizState, qIndex: number): PublicQuestion {
  const q = state.config.questions[qIndex]!;
  const common = { text: q.text, imageUrl: q.imageUrl ?? null, timeLimitSec: q.timeLimitSec };
  switch (q.type) {
    case 'single':
    case 'multiple':
      return { type: q.type, ...common, options: q.options };
    case 'truefalse':
      return { type: 'truefalse', ...common };
    case 'order': {
      const order = state.shuffles[qIndex] ?? q.items.map((_, i) => i);
      return { type: 'order', ...common, items: order.map((id) => ({ id, text: q.items[id]! })) };
    }
  }
}

function correctAnswer(q: Question): CorrectAnswer {
  switch (q.type) {
    case 'single':
      return { type: 'single', choice: q.correct };
    case 'truefalse':
      return { type: 'truefalse', choice: q.correct ? 0 : 1 };
    case 'multiple':
      return { type: 'multiple', choices: [...q.correct].sort() };
    case 'order':
      return { type: 'order', items: q.items.map((text, id) => ({ id, text })) };
  }
}

function distribution(state: QuizState): number[] {
  const q = current(state)!;
  const answers = state.answers.filter((a) => a.q === state.qIndex && a.answer);
  if (q.type === 'order') {
    const right = answers.filter((a) => a.isCorrect).length;
    return [right, answers.length - right];
  }
  const size = q.type === 'truefalse' ? 2 : q.options.length;
  const counts = Array.from({ length: size }, () => 0);
  for (const a of answers) {
    const ans = a.answer!;
    if ('choice' in ans) counts[ans.choice] = (counts[ans.choice] ?? 0) + 1;
    if ('choices' in ans) for (const c of ans.choices) counts[c] = (counts[c] ?? 0) + 1;
  }
  return counts;
}

export interface QuizHostView {
  game: 'quiz';
  phase: QuizPhase;
  qIndex: number;
  total: number;
  endsAt: number | null;
  players: { id: string; nickname: string; connected: boolean }[];
  question: PublicQuestion | null;
  answeredCount: number;
  reveal: { correct: CorrectAnswer; distribution: number[]; answeredCount: number } | null;
  leaderboard: { nickname: string; score: number; rank: number }[] | null;
  final: { nickname: string; score: number; rank: number; correctCount: number; incorrectCount: number }[] | null;
}

export interface QuizPlayerView {
  game: 'quiz';
  phase: QuizPhase;
  qIndex: number;
  total: number;
  endsAt: number | null;
  question: PublicQuestion | null;
  answered: boolean;
  score: number;
  rank: number | null;
  playerCount: number;
  result: { answered: boolean; correct: boolean; points: number; correctAnswer: CorrectAnswer } | null;
  final: { rank: number; score: number; correctCount: number; incorrectCount: number } | null;
}

// ---------- the game definition ----------

export const quizGame: GameDefinition<QuizConfig, QuizState, QuizPlayerAction, QuizHostCommand> = {
  id: 'quiz',
  configSchema: quizConfigSchema,
  playerActionSchema: quizPlayerActionSchema,
  hostCommandSchema: quizHostCommandSchema,

  init(config) {
    return {
      config,
      phase: 'lobby',
      qIndex: -1,
      phaseEndsAt: null,
      questionStartedAt: null,
      shuffles: {},
      shown: {},
      answers: [],
      nicknames: {},
    };
  },

  onHostCommand(state, cmd, ctx) {
    switch (cmd.type) {
      case 'start':
        if (state.phase !== 'lobby' || ctx.players().length === 0) return state;
        return startCountdown(rememberNicknames(state, ctx), 0, ctx);
      case 'next':
        switch (state.phase) {
          case 'question':
            return closeQuestion(state, ctx);
          case 'reveal':
            if (state.qIndex >= state.config.questions.length - 1) return finish(state, ctx);
            return { ...state, phase: 'leaderboard', phaseEndsAt: null };
          case 'leaderboard':
            return startCountdown(state, state.qIndex + 1, ctx);
          default:
            return state;
        }
      case 'end': {
        if (state.phase === 'finished') return state;
        const closed = state.phase === 'question' ? closeQuestion(state, ctx) : state;
        return finish(closed, ctx);
      }
    }
  },

  onPlayerAction(state, playerId, action, ctx) {
    if (state.phase !== 'question' || action.q !== state.qIndex) return state;
    if (action.type === 'shown') {
      if (state.shown[playerId] !== undefined) return state;
      return { ...state, shown: { ...state.shown, [playerId]: ctx.now() } };
    }
    const q = current(state)!;
    const now = ctx.now();
    if (state.phaseEndsAt !== null && now > state.phaseEndsAt + GRACE_MS) return state;
    if (state.answers.some((a) => a.q === state.qIndex && a.playerId === playerId)) return state;
    if (!isAnswerShapeValid(q, action.answer)) return state;

    const limitMs = q.timeLimitSec * 1000;
    const start = state.shown[playerId] ?? state.questionStartedAt ?? now;
    const responseMs = Math.min(Math.max(now - start, 0), limitMs);
    const isCorrect = isAnswerCorrect(q, action.answer);
    const rec: AnswerRec = {
      playerId,
      q: state.qIndex,
      answer: action.answer,
      isCorrect,
      responseMs,
      points: computePoints(isCorrect, responseMs, limitMs),
      receivedAt: now,
    };
    return maybeCloseEarly({ ...state, answers: [...state.answers, rec] }, ctx);
  },

  onTimer(state, timerId, ctx) {
    if (timerId === 'countdown' && state.phase === 'countdown') return startQuestion(state, ctx);
    if (timerId === 'question' && state.phase === 'question') return closeQuestion(state, ctx);
    return state;
  },

  onPlayersChanged(state, ctx) {
    return maybeCloseEarly(rememberNicknames(state, ctx), ctx);
  },

  onRestore(state, ctx) {
    if (state.phase === 'countdown') return startCountdown(state, state.qIndex, ctx);
    if (state.phase === 'question') {
      const remaining = (state.phaseEndsAt ?? 0) + GRACE_MS - ctx.now();
      if (remaining <= 0) return closeQuestion(state, ctx);
      ctx.setTimer('question', remaining);
    }
    return state;
  },

  status(state) {
    if (state.phase === 'lobby') return 'lobby';
    if (state.phase === 'finished') return 'finished';
    return 'running';
  },

  hostView(state, ctx): QuizHostView {
    const showQuestion = ['question', 'reveal'].includes(state.phase);
    const board = ['leaderboard', 'finished'].includes(state.phase) ? scoreboard(state, ctx) : null;
    const answeredCount = state.answers.filter((a) => a.q === state.qIndex && a.answer).length;
    return {
      game: 'quiz',
      phase: state.phase,
      qIndex: state.qIndex,
      total: state.config.questions.length,
      endsAt: state.phaseEndsAt,
      players: ctx.players().map((p) => ({ id: p.id, nickname: p.nickname, connected: p.connected })),
      question: showQuestion ? publicQuestion(state, state.qIndex) : null,
      answeredCount,
      reveal:
        state.phase === 'reveal'
          ? { correct: correctAnswer(current(state)!), distribution: distribution(state), answeredCount }
          : null,
      leaderboard:
        state.phase === 'leaderboard' && board
          ? board.slice(0, LEADERBOARD_SIZE).map(({ nickname, score, rank }) => ({ nickname, score, rank }))
          : null,
      final:
        state.phase === 'finished' && board
          ? board.map(({ nickname, score, rank, correctCount, incorrectCount }) => ({
              nickname,
              score,
              rank,
              correctCount,
              incorrectCount,
            }))
          : null,
    };
  },

  playerView(state, playerId, ctx): QuizPlayerView {
    const board = scoreboard(state, ctx);
    const me = board.find((r) => r.playerId === playerId);
    const mine = state.answers.find((a) => a.q === state.qIndex && a.playerId === playerId);
    const q = current(state);
    return {
      game: 'quiz',
      phase: state.phase,
      qIndex: state.qIndex,
      total: state.config.questions.length,
      endsAt: state.phaseEndsAt,
      question: state.phase === 'question' || state.phase === 'reveal' ? publicQuestion(state, state.qIndex) : null,
      answered: !!mine?.answer,
      score: me?.score ?? 0,
      rank: state.phase === 'lobby' ? null : (me?.rank ?? null),
      playerCount: board.length,
      result:
        state.phase === 'reveal' && q
          ? {
              answered: !!mine?.answer,
              correct: mine?.isCorrect ?? false,
              points: mine?.points ?? 0,
              correctAnswer: correctAnswer(q),
            }
          : null,
      final:
        state.phase === 'finished' && me
          ? { rank: me.rank, score: me.score, correctCount: me.correctCount, incorrectCount: me.incorrectCount }
          : null,
    };
  },

  results(state, ctx): PlayerResult[] {
    return scoreboard(state, ctx).map(({ playerId, score, correctCount, incorrectCount }) => ({
      playerId,
      score,
      correctCount,
      incorrectCount,
    }));
  },

  responses(state): ResponseRecord[] {
    return state.answers.map((a) => ({
      playerId: a.playerId,
      roundIndex: a.q,
      answer: a.answer,
      isCorrect: a.isCorrect,
      responseMs: a.responseMs,
      points: a.points,
      receivedAt: a.receivedAt,
    }));
  },
};
