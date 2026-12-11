import { describe, expect, it } from 'vitest';
import type { GameContext, PlayerInfo } from '@mg/game-sdk';
import { computePoints, quizGame, type QuizState, type QuizHostView, type QuizPlayerView } from './logic';
import { quizConfigSchema, type QuizConfig } from './schema';

function fakeCtx(playerNames: string[]) {
  let now = 1_000_000;
  const timers = new Map<string, number>();
  const players: PlayerInfo[] = playerNames.map((n, i) => ({ id: `p${i}`, nickname: n, connected: true }));
  let seed = 42;
  const ctx: GameContext = {
    now: () => now,
    setTimer: (id, ms) => timers.set(id, now + ms),
    clearTimer: (id) => timers.delete(id),
    players: () => players,
    random: () => {
      seed = (seed * 16807) % 2147483647;
      return seed / 2147483647;
    },
  };
  return {
    ctx,
    players,
    timers,
    advance(ms: number) {
      now += ms;
    },
    /** Advance to a timer and fire it. */
    fire(state: QuizState, id: string): QuizState {
      const at = timers.get(id);
      if (at === undefined) throw new Error(`timer ${id} not set`);
      now = at;
      timers.delete(id);
      return quizGame.onTimer(state, id, ctx);
    },
  };
}

const config: QuizConfig = quizConfigSchema.parse({
  questions: [
    { id: 'q1', type: 'single', text: 'Planet with most moons?', options: ['Jupiter', 'Saturn', 'Uranus', 'Neptune'], correct: 1, timeLimitSec: 20 },
    { id: 'q2', type: 'multiple', text: 'Gas giants?', options: ['Earth', 'Jupiter', 'Saturn', 'Mars'], correct: [1, 2], timeLimitSec: 10 },
    { id: 'q3', type: 'truefalse', text: 'The sun is a star', correct: true, timeLimitSec: 10 },
    { id: 'q4', type: 'order', text: 'Order from the sun', items: ['Mercury', 'Venus', 'Earth', 'Mars'], timeLimitSec: 15 },
  ],
});

function toQuestion(f: ReturnType<typeof fakeCtx>, s: QuizState): QuizState {
  return f.fire(s, 'countdown');
}

describe('scoring', () => {
  it('gives 1000 for instant, 500 at the deadline, 0 when wrong', () => {
    expect(computePoints(true, 0, 20000)).toBe(1000);
    expect(computePoints(true, 20000, 20000)).toBe(500);
    expect(computePoints(true, 10000, 20000)).toBe(750);
    expect(computePoints(false, 0, 20000)).toBe(0);
  });
});

describe('config validation', () => {
  it('rejects a correct option out of range', () => {
    const bad = { questions: [{ id: 'a', type: 'single', text: 'x', options: ['a', 'b'], correct: 3 }] };
    expect(quizConfigSchema.safeParse(bad).success).toBe(false);
  });
  it('defaults the time limit to 20 s', () => {
    const ok = quizConfigSchema.parse({ questions: [{ id: 'a', type: 'truefalse', text: 'x', correct: false }] });
    expect(ok.questions[0]!.timeLimitSec).toBe(20);
  });
});

describe('quiz flow', () => {
  it('does not start without players', () => {
    const f = fakeCtx([]);
    const s = quizGame.onHostCommand(quizGame.init(config, f.ctx), { type: 'start' }, f.ctx);
    expect(s.phase).toBe('lobby');
  });

  it('runs a full game, scores by speed and reports results', () => {
    const f = fakeCtx(['Ana', 'Beto']);
    let s = quizGame.init(config, f.ctx);
    s = quizGame.onHostCommand(s, { type: 'start' }, f.ctx);
    expect(s.phase).toBe('countdown');
    s = toQuestion(f, s);
    expect(s.phase).toBe('question');

    // Ana sees it and answers right after 2 s; Beto answers wrong.
    s = quizGame.onPlayerAction(s, 'p0', { type: 'shown', q: 0 }, f.ctx);
    f.advance(2000);
    s = quizGame.onPlayerAction(s, 'p0', { type: 'answer', q: 0, answer: { choice: 1 } }, f.ctx);
    expect(s.phase).toBe('question');
    s = quizGame.onPlayerAction(s, 'p1', { type: 'answer', q: 0, answer: { choice: 0 } }, f.ctx);
    expect(s.phase).toBe('reveal'); // everyone answered → closes early

    const reveal = quizGame.hostView(s, f.ctx) as QuizHostView;
    expect(reveal.reveal?.distribution).toEqual([1, 1, 0, 0]);
    const anaResult = quizGame.playerView(s, 'p0', f.ctx) as QuizPlayerView;
    expect(anaResult.result).toMatchObject({ correct: true, points: 950 });

    // Q2 multiple: Ana all-or-nothing partial → wrong; Beto exact → right. Timer runs out.
    s = quizGame.onHostCommand(s, { type: 'next' }, f.ctx);
    expect(s.phase).toBe('leaderboard');
    s = toQuestion(f, quizGame.onHostCommand(s, { type: 'next' }, f.ctx));
    s = quizGame.onPlayerAction(s, 'p0', { type: 'answer', q: 1, answer: { choices: [1] } }, f.ctx);
    s = quizGame.onPlayerAction(s, 'p1', { type: 'answer', q: 1, answer: { choices: [2, 1] } }, f.ctx);
    expect(s.phase).toBe('reveal');

    // Q3 true/false: nobody answers, timer closes it.
    s = toQuestion(f, quizGame.onHostCommand(quizGame.onHostCommand(s, { type: 'next' }, f.ctx), { type: 'next' }, f.ctx));
    s = f.fire(s, 'question');
    expect(s.phase).toBe('reveal');

    // Q4 order: Ana correct, Beto wrong.
    s = toQuestion(f, quizGame.onHostCommand(quizGame.onHostCommand(s, { type: 'next' }, f.ctx), { type: 'next' }, f.ctx));
    const view = quizGame.playerView(s, 'p0', f.ctx) as QuizPlayerView;
    expect(view.question?.type).toBe('order');
    s = quizGame.onPlayerAction(s, 'p0', { type: 'answer', q: 3, answer: { order: [0, 1, 2, 3] } }, f.ctx);
    s = quizGame.onPlayerAction(s, 'p1', { type: 'answer', q: 3, answer: { order: [1, 0, 2, 3] } }, f.ctx);
    s = quizGame.onHostCommand(s, { type: 'next' }, f.ctx);
    expect(s.phase).toBe('finished');

    const results = quizGame.results(s, f.ctx);
    const ana = results.find((r) => r.playerId === 'p0')!;
    const beto = results.find((r) => r.playerId === 'p1')!;
    expect(ana).toMatchObject({ correctCount: 2, incorrectCount: 2 });
    expect(beto).toMatchObject({ correctCount: 1, incorrectCount: 3 });
    expect(ana.score).toBe(950 + 1000);
    expect(quizGame.responses(s)).toHaveLength(8);
    expect(quizGame.status(s)).toBe('finished');
  });

  it('never leaks the correct answer before the reveal', () => {
    const f = fakeCtx(['Ana']);
    let s = quizGame.onHostCommand(quizGame.init(config, f.ctx), { type: 'start' }, f.ctx);
    const check = () => {
      const json = JSON.stringify([quizGame.hostView(s, f.ctx), quizGame.playerView(s, 'p0', f.ctx)]);
      expect(json).not.toContain('"correct"');
    };
    check();
    s = toQuestion(f, s);
    check();
  });

  it('ignores late, duplicate and malformed answers', () => {
    const f = fakeCtx(['Ana', 'Beto']);
    let s = toQuestion(f, quizGame.onHostCommand(quizGame.init(config, f.ctx), { type: 'start' }, f.ctx));
    s = quizGame.onPlayerAction(s, 'p0', { type: 'answer', q: 0, answer: { choice: 9 } }, f.ctx);
    expect(s.answers).toHaveLength(0);
    s = quizGame.onPlayerAction(s, 'p0', { type: 'answer', q: 0, answer: { choice: 1 } }, f.ctx);
    s = quizGame.onPlayerAction(s, 'p0', { type: 'answer', q: 0, answer: { choice: 2 } }, f.ctx);
    expect(s.answers).toHaveLength(1);
    f.advance(25_000);
    s = quizGame.onPlayerAction(s, 'p1', { type: 'answer', q: 0, answer: { choice: 1 } }, f.ctx);
    expect(s.answers).toHaveLength(1);
  });

  it('shuffles order questions so they are never already solved', () => {
    const f = fakeCtx(['Ana']);
    let s = quizGame.init(config, f.ctx);
    s = quizGame.onHostCommand(s, { type: 'start' }, f.ctx);
    s = { ...s, qIndex: 2, phase: 'leaderboard' };
    s = toQuestion(f, quizGame.onHostCommand(s, { type: 'next' }, f.ctx));
    const ids = s.shuffles[3]!;
    expect([...ids].sort()).toEqual([0, 1, 2, 3]);
    expect(ids).not.toEqual([0, 1, 2, 3]);
  });

  it('re-arms the question timer after a restart', () => {
    const f = fakeCtx(['Ana']);
    let s = toQuestion(f, quizGame.onHostCommand(quizGame.init(config, f.ctx), { type: 'start' }, f.ctx));
    f.timers.clear();
    f.advance(5000);
    s = quizGame.onRestore!(s, f.ctx);
    expect(f.timers.has('question')).toBe(true);
    expect(s.phase).toBe('question');
  });
});
