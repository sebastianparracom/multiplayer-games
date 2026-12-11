import { randomInt } from 'node:crypto';
import { and, desc, eq, isNull } from 'drizzle-orm';
import type { FastifyInstance } from 'fastify';
import { z } from 'zod';
import type { GameRegistry } from '@mg/game-sdk';
import type { Config } from '../config';
import type { Db } from '../db/client';
import { activities, gameSessions } from '../db/schema';
import type { RoomManager } from '../realtime/manager';
import { badRequest, makeRequireUser } from './auth-routes';

const idParam = z.object({ id: z.string().uuid() });
const createSchema = z.object({ title: z.string().trim().min(1).max(120), gameType: z.string().default('quiz') });
const updateSchema = z.object({ title: z.string().trim().min(1).max(120), config: z.unknown() });

/** A new quiz starts with one valid example question so it can be hosted right away. */
function starterConfig(gameType: string): unknown {
  if (gameType === 'quiz') {
    return {
      questions: [{ id: 'q1', type: 'truefalse', text: 'This is my first question', correct: true, timeLimitSec: 20, imageUrl: null }],
    };
  }
  return {};
}

function countQuestions(config: unknown): number {
  const qs = (config as { questions?: unknown[] } | null)?.questions;
  return Array.isArray(qs) ? qs.length : 0;
}

/** Collects every imageUrl in a config, whatever the game. */
function imageUrls(value: unknown, out: string[] = []): string[] {
  if (Array.isArray(value)) value.forEach((v) => imageUrls(v, out));
  else if (value && typeof value === 'object') {
    for (const [k, v] of Object.entries(value)) {
      if (k === 'imageUrl' && typeof v === 'string') out.push(v);
      else imageUrls(v, out);
    }
  }
  return out;
}

export function registerActivityRoutes(
  app: FastifyInstance,
  deps: { db: Db; registry: GameRegistry; manager: RoomManager; config: Config },
) {
  const { db, registry, manager, config } = deps;
  const requireUser = makeRequireUser(db);

  const findOwned = async (orgId: string, id: string) => {
    const [row] = await db
      .select()
      .from(activities)
      .where(and(eq(activities.id, id), eq(activities.organizationId, orgId), isNull(activities.archivedAt)))
      .limit(1);
    return row;
  };

  app.get('/api/activities', { preHandler: requireUser }, async (req) => {
    const rows = await db
      .select()
      .from(activities)
      .where(and(eq(activities.organizationId, req.user!.organizationId), isNull(activities.archivedAt)))
      .orderBy(desc(activities.updatedAt));
    return {
      activities: rows.map((a) => ({
        id: a.id,
        title: a.title,
        gameType: a.gameType,
        questionCount: countQuestions(a.config),
        updatedAt: a.updatedAt,
      })),
    };
  });

  app.post('/api/activities', { preHandler: requireUser }, async (req, reply) => {
    const parsed = createSchema.safeParse(req.body);
    if (!parsed.success || !registry.has(parsed.data.gameType)) return badRequest(reply, 'invalid_input');
    const [row] = await db
      .insert(activities)
      .values({
        organizationId: req.user!.organizationId,
        createdBy: req.user!.id,
        gameType: parsed.data.gameType,
        title: parsed.data.title,
        config: starterConfig(parsed.data.gameType),
      })
      .returning();
    return reply.code(201).send({ activity: row });
  });

  app.get('/api/activities/:id', { preHandler: requireUser }, async (req, reply) => {
    const params = idParam.safeParse(req.params);
    if (!params.success) return reply.code(404).send({ error: 'not_found' });
    const row = await findOwned(req.user!.organizationId, params.data.id);
    if (!row) return reply.code(404).send({ error: 'not_found' });
    return { activity: row };
  });

  app.put('/api/activities/:id', { preHandler: requireUser }, async (req, reply) => {
    const params = idParam.safeParse(req.params);
    const body = updateSchema.safeParse(req.body);
    if (!params.success) return reply.code(404).send({ error: 'not_found' });
    if (!body.success) return badRequest(reply, 'invalid_input', body.error.issues);
    const row = await findOwned(req.user!.organizationId, params.data.id);
    if (!row) return reply.code(404).send({ error: 'not_found' });
    const def = registry.get(row.gameType);
    const cfg = def.configSchema.safeParse(body.data.config);
    if (!cfg.success) return badRequest(reply, 'invalid_config', cfg.error.issues);
    if (config.MEDIA_BASE_URL && imageUrls(cfg.data).some((u) => !u.startsWith(`${config.MEDIA_BASE_URL}/`))) {
      return badRequest(reply, 'invalid_image');
    }
    const [updated] = await db
      .update(activities)
      .set({ title: body.data.title, config: cfg.data, updatedAt: new Date() })
      .where(eq(activities.id, row.id))
      .returning();
    return { activity: updated };
  });

  app.post('/api/activities/:id/duplicate', { preHandler: requireUser }, async (req, reply) => {
    const params = idParam.safeParse(req.params);
    if (!params.success) return reply.code(404).send({ error: 'not_found' });
    const row = await findOwned(req.user!.organizationId, params.data.id);
    if (!row) return reply.code(404).send({ error: 'not_found' });
    const [copy] = await db
      .insert(activities)
      .values({
        organizationId: row.organizationId,
        createdBy: req.user!.id,
        gameType: row.gameType,
        title: `${row.title} (copy)`.slice(0, 120),
        config: row.config,
      })
      .returning();
    return reply.code(201).send({ activity: copy });
  });

  app.delete('/api/activities/:id', { preHandler: requireUser }, async (req, reply) => {
    const params = idParam.safeParse(req.params);
    if (!params.success) return reply.code(404).send({ error: 'not_found' });
    const row = await findOwned(req.user!.organizationId, params.data.id);
    if (!row) return reply.code(404).send({ error: 'not_found' });
    await db.update(activities).set({ archivedAt: new Date() }).where(eq(activities.id, row.id));
    return { ok: true };
  });

  /** Launches a live session from an activity. */
  app.post('/api/activities/:id/host', { preHandler: requireUser }, async (req, reply) => {
    const params = idParam.safeParse(req.params);
    if (!params.success) return reply.code(404).send({ error: 'not_found' });
    const row = await findOwned(req.user!.organizationId, params.data.id);
    if (!row) return reply.code(404).send({ error: 'not_found' });
    const def = registry.get(row.gameType);
    const cfg = def.configSchema.safeParse(row.config);
    if (!cfg.success) return badRequest(reply, 'invalid_config', cfg.error.issues);
    const pin = manager.allocatePin();
    const seed = randomInt(0, 2 ** 31 - 1);
    const [session] = await db
      .insert(gameSessions)
      .values({
        organizationId: row.organizationId,
        activityId: row.id,
        hostUserId: req.user!.id,
        gameType: row.gameType,
        title: row.title,
        pin,
        seed,
        configSnapshot: cfg.data,
      })
      .returning({ id: gameSessions.id });
    manager.open({
      id: session!.id,
      organizationId: row.organizationId,
      pin,
      title: row.title,
      gameType: row.gameType,
      config: cfg.data,
      seed,
    });
    return reply.code(201).send({ sessionId: session!.id, pin });
  });
}
