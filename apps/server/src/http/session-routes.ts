import { and, asc, count, desc, eq, isNull, sql } from 'drizzle-orm';
import type { FastifyInstance } from 'fastify';
import { z } from 'zod';
import type { Db } from '../db/client';
import { gameSessions, participants, results } from '../db/schema';
import type { RoomManager } from '../realtime/manager';
import { csvEscape } from '../util';
import { makeRequireUser } from './auth-routes';

const idParam = z.object({ id: z.string().uuid() });

export function registerSessionRoutes(app: FastifyInstance, deps: { db: Db; manager: RoomManager }) {
  const { db, manager } = deps;
  const requireUser = makeRequireUser(db);

  const findOwned = async (orgId: string, id: string) => {
    const [row] = await db
      .select()
      .from(gameSessions)
      .where(and(eq(gameSessions.id, id), eq(gameSessions.organizationId, orgId)))
      .limit(1);
    return row;
  };

  const ranking = (sessionId: string) =>
    db
      .select({
        participantId: participants.id,
        nickname: participants.nickname,
        rank: results.rank,
        totalPoints: results.totalPoints,
        correctCount: results.correctCount,
        incorrectCount: results.incorrectCount,
      })
      .from(results)
      .innerJoin(participants, eq(participants.id, results.participantId))
      .where(eq(results.gameSessionId, sessionId))
      .orderBy(asc(results.rank), asc(participants.nickname));

  app.get('/api/game-sessions', { preHandler: requireUser }, async (req) => {
    const playerCount = db
      .select({ sessionId: participants.gameSessionId, n: count().as('n') })
      .from(participants)
      .where(isNull(participants.kickedAt))
      .groupBy(participants.gameSessionId)
      .as('pc');
    const rows = await db
      .select({
        id: gameSessions.id,
        title: gameSessions.title,
        gameType: gameSessions.gameType,
        pin: gameSessions.pin,
        status: gameSessions.status,
        createdAt: gameSessions.createdAt,
        startedAt: gameSessions.startedAt,
        finishedAt: gameSessions.finishedAt,
        playerCount: sql<number>`coalesce(${playerCount.n}, 0)`.mapWith(Number),
      })
      .from(gameSessions)
      .leftJoin(playerCount, eq(playerCount.sessionId, gameSessions.id))
      .where(eq(gameSessions.organizationId, req.user!.organizationId))
      .orderBy(desc(gameSessions.createdAt))
      .limit(200);
    return { sessions: rows.map((r) => ({ ...r, live: !!manager.get(r.id)?.isOpen() })) };
  });

  app.get('/api/game-sessions/:id', { preHandler: requireUser }, async (req, reply) => {
    const params = idParam.safeParse(req.params);
    if (!params.success) return reply.code(404).send({ error: 'not_found' });
    const s = await findOwned(req.user!.organizationId, params.data.id);
    if (!s) return reply.code(404).send({ error: 'not_found' });
    const total = (s.configSnapshot as { questions?: unknown[] })?.questions?.length ?? null;
    return {
      session: {
        id: s.id,
        title: s.title,
        gameType: s.gameType,
        pin: s.pin,
        status: s.status,
        createdAt: s.createdAt,
        startedAt: s.startedAt,
        finishedAt: s.finishedAt,
        questionCount: total,
        live: !!manager.get(s.id)?.isOpen(),
      },
      results: await ranking(s.id),
    };
  });

  app.get('/api/game-sessions/:id/results.csv', { preHandler: requireUser }, async (req, reply) => {
    const params = idParam.safeParse(req.params);
    if (!params.success) return reply.code(404).send({ error: 'not_found' });
    const s = await findOwned(req.user!.organizationId, params.data.id);
    if (!s) return reply.code(404).send({ error: 'not_found' });
    const rows = await ranking(s.id);
    const lines = [
      ['rank', 'nickname', 'total_points', 'correct', 'incorrect'].join(','),
      ...rows.map((r) => [r.rank, r.nickname, r.totalPoints, r.correctCount, r.incorrectCount].map(csvEscape).join(',')),
    ];
    const safeTitle = s.title.replace(/[^\w\- ]+/g, '').trim().replace(/\s+/g, '-').slice(0, 60) || 'results';
    return reply
      .header('content-type', 'text/csv; charset=utf-8')
      .header('content-disposition', `attachment; filename="${safeTitle}-${s.pin}.csv"`)
      .send('﻿' + lines.join('\r\n') + '\r\n');
  });

  app.post('/api/game-sessions/:id/abort', { preHandler: requireUser }, async (req, reply) => {
    const params = idParam.safeParse(req.params);
    if (!params.success) return reply.code(404).send({ error: 'not_found' });
    const s = await findOwned(req.user!.organizationId, params.data.id);
    if (!s) return reply.code(404).send({ error: 'not_found' });
    const room = manager.get(s.id);
    if (room) {
      room.abort();
      await room.flush();
      manager.close(room);
    } else if (s.status === 'lobby' || s.status === 'running') {
      await db.update(gameSessions).set({ status: 'aborted', finishedAt: new Date() }).where(eq(gameSessions.id, s.id));
    }
    return { ok: true };
  });

  app.delete('/api/game-sessions/:id', { preHandler: requireUser }, async (req, reply) => {
    const params = idParam.safeParse(req.params);
    if (!params.success) return reply.code(404).send({ error: 'not_found' });
    const s = await findOwned(req.user!.organizationId, params.data.id);
    if (!s) return reply.code(404).send({ error: 'not_found' });
    const room = manager.get(s.id);
    if (room?.isOpen()) return reply.code(409).send({ error: 'session_live' });
    if (room) manager.close(room);
    await db.delete(gameSessions).where(eq(gameSessions.id, s.id));
    return { ok: true };
  });
}
