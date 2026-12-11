import { randomUUID, timingSafeEqual } from 'node:crypto';
import type { Server, Socket } from 'socket.io';
import { z } from 'zod';
import type { Config } from '../config';
import type { Db } from '../db/client';
import { readCookie, SESSION_COOKIE, userFromToken } from '../auth/session';
import { cleanNickname, hmac, isNicknameAllowed, randomToken } from '../util';
import type { RoomManager } from './manager';
import type { Logger } from './room';

const pinSchema = z.object({ pin: z.string().regex(/^\d{6}$/) });
const joinSchema = pinSchema.extend({ nickname: z.string().max(60) });
const resumeSchema = z.object({ sessionId: z.string().uuid(), playerId: z.string().uuid(), token: z.string().min(10).max(100) });
const sessionIdSchema = z.object({ sessionId: z.string().uuid() });
const kickSchema = z.object({ playerId: z.string().uuid() });

export const NICKNAME_MAX = 20;

type Ack = (res: unknown) => void;
type SocketData = { roomId?: string; role?: 'host' | 'player'; playerId?: string };

/** Fixed-window counter per key. */
class WindowLimiter {
  private readonly hits = new Map<string, { count: number; resetAt: number }>();
  constructor(
    private readonly max: number,
    private readonly windowMs: number,
  ) {}
  allow(key: string): boolean {
    const now = Date.now();
    const entry = this.hits.get(key);
    if (!entry || entry.resetAt <= now) {
      this.hits.set(key, { count: 1, resetAt: now + this.windowMs });
      if (this.hits.size > 10_000) this.prune(now);
      return true;
    }
    entry.count++;
    return entry.count <= this.max;
  }
  private prune(now: number) {
    for (const [k, v] of this.hits) if (v.resetAt <= now) this.hits.delete(k);
  }
}

function clientIp(socket: Socket): string {
  const cf = socket.handshake.headers['cf-connecting-ip'];
  if (typeof cf === 'string') return cf;
  const fwd = socket.handshake.headers['x-forwarded-for'];
  if (typeof fwd === 'string') return fwd.split(',')[0]!.trim();
  return socket.handshake.address;
}

export function attachRealtime(io: Server, deps: { db: Db; manager: RoomManager; config: Config; log: Logger }) {
  const { db, manager, config, log } = deps;
  const pinLimiter = new WindowLimiter(150, 60_000);
  const tokenHash = (token: string) => hmac(config.SESSION_SECRET, token);

  io.on('connection', (socket: Socket) => {
    const data = socket.data as SocketData;
    const ip = clientIp(socket);
    const eventLimiter = new WindowLimiter(40, 5_000);

    const on = (event: string, handler: (payload: unknown, ack: Ack) => unknown) => {
      socket.on(event, async (payload: unknown, maybeAck?: unknown) => {
        const ack: Ack = typeof maybeAck === 'function' ? (maybeAck as Ack) : () => {};
        if (!eventLimiter.allow('e')) return ack({ ok: false, error: 'rate_limited' });
        try {
          await handler(payload, ack);
        } catch (err) {
          log.error({ err, event }, 'socket handler failed');
          ack({ ok: false, error: 'server_error' });
        }
      });
    };

    const room = () => (data.roomId ? manager.get(data.roomId) : undefined);

    const leaveCurrent = () => {
      const r = room();
      if (r) r.detachSocket(socket.id);
      if (data.roomId) void socket.leave(data.roomId);
      data.roomId = undefined;
      data.role = undefined;
      data.playerId = undefined;
    };

    on('time:sync', (_p, ack) => ack({ serverNow: Date.now() }));

    on('player:check', (payload, ack) => {
      if (!pinLimiter.allow(ip)) return ack({ ok: false, error: 'rate_limited' });
      const parsed = pinSchema.safeParse(payload);
      if (!parsed.success) return ack({ ok: false, error: 'invalid_pin' });
      const r = manager.getByPin(parsed.data.pin);
      if (!r || !r.isOpen()) return ack({ ok: false, error: 'not_found' });
      ack({ ok: true, title: r.title, gameType: r.def.id });
    });

    on('player:join', async (payload, ack) => {
      if (!pinLimiter.allow(ip)) return ack({ ok: false, error: 'rate_limited' });
      const parsed = joinSchema.safeParse(payload);
      if (!parsed.success) return ack({ ok: false, error: 'invalid_pin' });
      const r = manager.getByPin(parsed.data.pin);
      if (!r || !r.isOpen()) return ack({ ok: false, error: 'not_found' });
      const nickname = cleanNickname(parsed.data.nickname);
      if (nickname.length < 1 || nickname.length > NICKNAME_MAX) return ack({ ok: false, error: 'nickname_length' });
      if (!isNicknameAllowed(nickname)) return ack({ ok: false, error: 'nickname_blocked' });
      if (r.nicknameTaken(nickname)) return ack({ ok: false, error: 'nickname_taken' });
      if (r.players.size >= 200) return ack({ ok: false, error: 'room_full' });

      const playerId = randomUUID();
      const token = randomToken(24);
      await r.addPlayer({ id: playerId, nickname, tokenHash: tokenHash(token) });
      leaveCurrent();
      data.roomId = r.id;
      data.role = 'player';
      data.playerId = playerId;
      await socket.join(r.id);
      ack({ ok: true, sessionId: r.id, playerId, token });
      r.attachPlayerSocket(playerId, socket.id);
    });

    on('player:resume', async (payload, ack) => {
      const parsed = resumeSchema.safeParse(payload);
      if (!parsed.success) return ack({ ok: false, error: 'invalid' });
      const r = manager.get(parsed.data.sessionId);
      if (!r) return ack({ ok: false, error: 'not_found' });
      if (r.kicked.has(parsed.data.playerId)) return ack({ ok: false, error: 'kicked' });
      const p = r.players.get(parsed.data.playerId);
      const expected = p ? Buffer.from(p.tokenHash) : null;
      const given = Buffer.from(tokenHash(parsed.data.token));
      if (!p || !expected || expected.length !== given.length || !timingSafeEqual(expected, given)) {
        return ack({ ok: false, error: 'invalid' });
      }
      leaveCurrent();
      data.roomId = r.id;
      data.role = 'player';
      data.playerId = p.id;
      await socket.join(r.id);
      ack({ ok: true, sessionId: r.id, playerId: p.id });
      r.attachPlayerSocket(p.id, socket.id);
    });

    on('player:action', (payload, ack) => {
      const r = room();
      if (!r || data.role !== 'player' || !data.playerId) return ack({ ok: false, error: 'not_joined' });
      ack({ ok: r.playerAction(data.playerId, payload) });
    });

    on('player:leave', (_p, ack) => {
      leaveCurrent();
      ack({ ok: true });
    });

    on('host:attach', async (payload, ack) => {
      const parsed = sessionIdSchema.safeParse(payload);
      if (!parsed.success) return ack({ ok: false, error: 'invalid' });
      const user = await userFromToken(db, readCookie(socket.handshake.headers.cookie, SESSION_COOKIE));
      if (!user) return ack({ ok: false, error: 'unauthorized' });
      const r = manager.get(parsed.data.sessionId);
      if (!r || r.organizationId !== user.organizationId) return ack({ ok: false, error: 'not_found' });
      leaveCurrent();
      data.roomId = r.id;
      data.role = 'host';
      await socket.join(r.id);
      ack({ ok: true });
      r.attachHost(socket.id);
    });

    on('host:command', (payload, ack) => {
      const r = room();
      if (!r || data.role !== 'host') return ack({ ok: false, error: 'not_host' });
      ack({ ok: r.hostCommand(payload) });
    });

    on('host:kick', async (payload, ack) => {
      const r = room();
      const parsed = kickSchema.safeParse(payload);
      if (!r || data.role !== 'host' || !parsed.success) return ack({ ok: false, error: 'not_host' });
      await r.kick(parsed.data.playerId);
      ack({ ok: true });
    });

    socket.on('disconnect', () => {
      const r = room();
      if (r) r.detachSocket(socket.id);
    });
  });
}
