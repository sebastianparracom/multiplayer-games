import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { io as connect, type Socket } from 'socket.io-client';
import type { AddressInfo } from 'node:net';
import { buildApp, type AppHandle } from '../src/app';
import { loadConfig } from '../src/config';

let handle: AppHandle;
let base: string;

beforeAll(async () => {
  const config = loadConfig({
    NODE_ENV: 'test',
    DATABASE_URL: 'pglite:memory',
    APP_ORIGIN: 'http://localhost:5173',
    SUPERADMIN_EMAIL: 'root@example.test',
    SUPERADMIN_PASSWORD: 'root-password-123',
  });
  handle = await buildApp(config, { timerScale: 0.02, logger: false });
  await handle.app.listen({ port: 0, host: '127.0.0.1' });
  base = `http://127.0.0.1:${(handle.app.server.address() as AddressInfo).port}`;
}, 30_000);

afterAll(async () => {
  await handle?.close();
});

async function api(method: string, path: string, body?: unknown, cookie?: string) {
  const res = await fetch(base + path, {
    method,
    headers: { ...(body ? { 'content-type': 'application/json' } : {}), ...(cookie ? { cookie } : {}) },
    body: body ? JSON.stringify(body) : undefined,
  });
  const text = await res.text();
  const setCookie = res.headers.get('set-cookie');
  let json: any = null;
  try {
    json = JSON.parse(text);
  } catch {
    json = text;
  }
  return { status: res.status, json, cookie: setCookie?.split(';')[0] };
}

async function register(org: string, email: string) {
  const r = await api('POST', '/api/auth/register', { organizationName: org, name: 'Owner', email, password: 'password-1234' });
  expect(r.status).toBe(201);
  return r.cookie!;
}

function socket(cookie?: string): Promise<Socket> {
  return new Promise((resolve, reject) => {
    const s = connect(base, { transports: ['websocket'], extraHeaders: cookie ? { cookie } : {}, forceNew: true });
    s.once('connect', () => resolve(s));
    s.once('connect_error', reject);
  });
}

const emit = (s: Socket, event: string, payload?: unknown): Promise<any> =>
  new Promise((resolve) => s.emit(event, payload ?? {}, resolve));

function waitForState(s: Socket, event: string, pred: (p: any) => boolean, timeoutMs = 5000): Promise<any> {
  return new Promise((resolve, reject) => {
    const t = setTimeout(() => {
      s.off(event, on);
      reject(new Error(`timeout waiting for ${event}`));
    }, timeoutMs);
    const on = (p: any) => {
      if (pred(p)) {
        clearTimeout(t);
        s.off(event, on);
        resolve(p);
      }
    };
    s.on(event, on);
  });
}

const quiz = {
  questions: [
    { id: 'q1', type: 'single', text: 'Most moons?', options: ['Jupiter', 'Saturn', 'Uranus', 'Neptune'], correct: 1, timeLimitSec: 10 },
    { id: 'q2', type: 'multiple', text: 'Gas giants?', options: ['Earth', 'Jupiter', 'Saturn'], correct: [1, 2], timeLimitSec: 10 },
    { id: 'q3', type: 'truefalse', text: 'Sun is a star', correct: true, timeLimitSec: 10 },
    { id: 'q4', type: 'order', text: 'From the sun', items: ['Mercury', 'Venus', 'Earth'], timeLimitSec: 10 },
  ],
};
const right = [{ choice: 1 }, { choices: [1, 2] }, { choice: 0 }, { order: [0, 1, 2] }];
const wrong = [{ choice: 0 }, { choices: [1] }, { choice: 1 }, { order: [2, 1, 0] }];

describe('auth and tenancy', () => {
  it('rejects bad logins and keeps organizations apart', async () => {
    const a = await register('Org A', 'a@example.test');
    const b = await register('Org B', 'b@example.test');
    expect((await api('POST', '/api/auth/login', { email: 'a@example.test', password: 'nope-nope' })).status).toBe(401);
    expect((await api('POST', '/api/auth/register', { organizationName: 'XY', name: 'X', email: 'a@example.test', password: 'password-1234' })).status).toBe(409);

    const created = await api('POST', '/api/activities', { title: 'Secret quiz' }, a);
    expect(created.status).toBe(201);
    const id = created.json.activity.id;
    expect((await api('GET', `/api/activities/${id}`, undefined, b)).status).toBe(404);
    expect((await api('GET', '/api/activities', undefined, b)).json.activities).toHaveLength(0);
    expect((await api('POST', `/api/activities/${id}/host`, undefined, b)).status).toBe(404);
    expect((await api('GET', '/api/activities', undefined)).status).toBe(401);
  });

  it('blocks cross-site writes', async () => {
    const res = await fetch(base + '/api/auth/login', {
      method: 'POST',
      headers: { 'content-type': 'application/json', origin: 'https://evil.example' },
      body: JSON.stringify({ email: 'a@example.test', password: 'password-1234' }),
    });
    expect(res.status).toBe(403);
  });

  it('validates quiz configs', async () => {
    const c = await api('POST', '/api/auth/login', { email: 'a@example.test', password: 'password-1234' });
    const act = await api('POST', '/api/activities', { title: 'Bad' }, c.cookie);
    const bad = await api('PUT', `/api/activities/${act.json.activity.id}`, { title: 'Bad', config: { questions: [{ id: 'x', type: 'single', text: 'q', options: ['a'], correct: 0 }] } }, c.cookie);
    expect(bad.status).toBe(400);
    expect(bad.json.error).toBe('invalid_config');
  });
});

describe('a full live game with 20 players', () => {
  it('plays every question type and stores the ranking', async () => {
    const cookie = await register('Game Org', 'host@example.test');
    const act = await api('POST', '/api/activities', { title: 'Space quiz' }, cookie);
    const activityId = act.json.activity.id;
    expect((await api('PUT', `/api/activities/${activityId}`, { title: 'Space quiz', config: quiz }, cookie)).status).toBe(200);

    const hosted = await api('POST', `/api/activities/${activityId}/host`, undefined, cookie);
    expect(hosted.status).toBe(201);
    const { sessionId, pin } = hosted.json;

    // Host attaches; a player socket cannot.
    const host = await socket(cookie);
    expect((await emit(host, 'host:attach', { sessionId })).ok).toBe(true);
    const intruder = await socket();
    expect((await emit(intruder, 'host:attach', { sessionId })).ok).toBe(false);
    intruder.close();

    expect((await emit(host, 'host:command', { type: 'start' })).ok).toBe(true); // ignored: no players yet

    // 20 players join.
    const players: { s: Socket; good: boolean; id: string; token: string }[] = [];
    for (let i = 0; i < 20; i++) {
      const s = await socket();
      expect((await emit(s, 'player:check', { pin })).ok).toBe(true);
      const res = await emit(s, 'player:join', { pin, nickname: `Player ${i}` });
      expect(res.ok).toBe(true);
      players.push({ s, good: i % 2 === 0, id: res.playerId, token: res.token });
    }
    const dup = await socket();
    expect((await emit(dup, 'player:join', { pin, nickname: 'player 3' })).error).toBe('nickname_taken');
    expect((await emit(dup, 'player:join', { pin, nickname: 'puta' })).error).toBe('nickname_blocked');
    expect((await emit(dup, 'player:check', { pin: '000000' })).ok).toBe(false);
    dup.close();

    // Player 19 drops and comes back with its token.
    players[19]!.s.close();
    const back = await socket();
    expect((await emit(back, 'player:resume', { sessionId, playerId: players[19]!.id, token: players[19]!.token })).ok).toBe(true);
    expect((await emit(back, 'player:resume', { sessionId, playerId: players[19]!.id, token: 'wrong-token-xxxxx' })).ok).toBe(false);
    players[19]!.s = back;

    // Answer every question as it appears.
    for (const p of players) {
      p.s.on('player:state', (st: any) => {
        const v = st.view;
        if (v.phase === 'question' && !v.answered && !(p as any)[`a${v.qIndex}`]) {
          (p as any)[`a${v.qIndex}`] = true;
          p.s.emit('player:action', { type: 'shown', q: v.qIndex });
          p.s.emit('player:action', { type: 'answer', q: v.qIndex, answer: (p.good ? right : wrong)[v.qIndex] });
        }
      });
    }

    // Start listening before each command: the new state arrives before the command's ack.
    const send = async (type: string, pred: (st: any) => boolean) => {
      const waiting = waitForState(host, 'host:state', pred);
      await emit(host, 'host:command', { type });
      return waiting;
    };
    const finalP = waitForState(host, 'host:state', (st) => st.view.phase === 'finished', 15000);
    let reveal = await send('start', (st) => st.view.phase === 'reveal' && st.view.qIndex === 0);
    for (let q = 0; q < quiz.questions.length; q++) {
      expect(reveal.view.reveal.answeredCount).toBe(20);
      if (q === quiz.questions.length - 1) break;
      const board = await send('next', (st) => st.view.phase === 'leaderboard');
      expect(board.view.leaderboard.length).toBe(5);
      reveal = await send('next', (st) => st.view.phase === 'reveal' && st.view.qIndex === q + 1);
    }
    await emit(host, 'host:command', { type: 'next' });
    const final = await finalP;
    expect(final.view.final).toHaveLength(20);
    expect(final.view.final[0].correctCount).toBe(4);

    const winnerView = await new Promise<any>((resolve) => {
      players[0]!.s.once('player:state', resolve);
      players[0]!.s.emit('player:leave', {}, () => {});
      void emit(players[0]!.s, 'player:resume', { sessionId, playerId: players[0]!.id, token: players[0]!.token });
    });
    expect(winnerView.view.final.correctCount).toBe(4);

    // Results are stored.
    await handle.manager.get(sessionId)!.flush();
    const report = await api('GET', `/api/game-sessions/${sessionId}`, undefined, cookie);
    expect(report.json.session.status).toBe('finished');
    expect(report.json.results).toHaveLength(20);
    const good = report.json.results.filter((r: any) => r.correctCount === 4);
    const bad = report.json.results.filter((r: any) => r.incorrectCount === 4);
    expect(good).toHaveLength(10);
    expect(bad).toHaveLength(10);
    expect(bad.every((r: any) => r.totalPoints === 0)).toBe(true);
    expect(good.every((r: any) => r.totalPoints >= 2000)).toBe(true);
    expect(report.json.results[0].rank).toBe(1);

    const csv = await api('GET', `/api/game-sessions/${sessionId}/results.csv`, undefined, cookie);
    expect(csv.status).toBe(200);
    expect(String(csv.json).split('\r\n').filter(Boolean)).toHaveLength(21);

    const list = await api('GET', '/api/game-sessions', undefined, cookie);
    expect(list.json.sessions[0]).toMatchObject({ id: sessionId, playerCount: 20, status: 'finished' });

    host.close();
    for (const p of players) p.s.close();
  }, 30_000);

  it('lets the host kick a player', async () => {
    const cookie = (await api('POST', '/api/auth/login', { email: 'host@example.test', password: 'password-1234' })).cookie!;
    const list = await api('GET', '/api/activities', undefined, cookie);
    const hosted = await api('POST', `/api/activities/${list.json.activities[0].id}/host`, undefined, cookie);
    const host = await socket(cookie);
    await emit(host, 'host:attach', { sessionId: hosted.json.sessionId });
    const p = await socket();
    const joined = await emit(p, 'player:join', { pin: hosted.json.pin, nickname: 'Troll' });
    const kicked = new Promise((resolve) => p.once('player:kicked', resolve));
    expect((await emit(host, 'host:kick', { playerId: joined.playerId })).ok).toBe(true);
    await kicked;
    const again = await socket();
    expect((await emit(again, 'player:resume', { sessionId: hosted.json.sessionId, playerId: joined.playerId, token: joined.token })).error).toBe('kicked');
    again.close();
    host.close();
  });
});

describe('superadmin', () => {
  it('is seeded and can list organizations', async () => {
    const login = await api('POST', '/api/auth/login', { email: 'root@example.test', password: 'root-password-123' });
    expect(login.status).toBe(200);
    expect(login.json.user.isSuperadmin).toBe(true);
    const orgs = await api('GET', '/api/admin/organizations', undefined, login.cookie);
    expect(orgs.json.organizations.length).toBeGreaterThanOrEqual(3);
    const regular = (await api('POST', '/api/auth/login', { email: 'a@example.test', password: 'password-1234' })).cookie;
    expect((await api('GET', '/api/admin/organizations', undefined, regular)).status).toBe(403);
  });
});
