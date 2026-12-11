import { count, desc, eq } from 'drizzle-orm';
import type { FastifyInstance, FastifyReply, FastifyRequest } from 'fastify';
import { z } from 'zod';
import type { Db } from '../db/client';
import { activities, gameSessions, organizations, users } from '../db/schema';
import { hashPassword } from '../auth/password';
import { authSessions } from '../db/schema';
import { badRequest, makeRequireUser, PASSWORD_MIN } from './auth-routes';

const resetSchema = z.object({ email: z.string().trim().toLowerCase().email(), password: z.string().min(PASSWORD_MIN).max(200) });

/** Platform-level tools, only for superadmins. */
export function registerAdminRoutes(app: FastifyInstance, deps: { db: Db }) {
  const { db } = deps;
  const requireUser = makeRequireUser(db);
  const requireSuperadmin = async (req: FastifyRequest, reply: FastifyReply) => {
    await requireUser(req, reply);
    if (reply.sent) return;
    if (!req.user?.isSuperadmin) return reply.code(403).send({ error: 'forbidden' });
  };

  app.get('/api/admin/organizations', { preHandler: requireSuperadmin }, async () => {
    const orgs = await db.select().from(organizations).orderBy(desc(organizations.createdAt)).limit(500);
    const userCounts = await db.select({ org: users.organizationId, n: count() }).from(users).groupBy(users.organizationId);
    const activityCounts = await db
      .select({ org: activities.organizationId, n: count() })
      .from(activities)
      .groupBy(activities.organizationId);
    const sessionCounts = await db
      .select({ org: gameSessions.organizationId, n: count() })
      .from(gameSessions)
      .groupBy(gameSessions.organizationId);
    const owners = await db
      .select({ org: users.organizationId, email: users.email, name: users.name })
      .from(users)
      .where(eq(users.role, 'owner'));
    const by = (rows: { org: string; n: number }[]) => new Map(rows.map((r) => [r.org, Number(r.n)]));
    const u = by(userCounts);
    const a = by(activityCounts);
    const s = by(sessionCounts);
    return {
      organizations: orgs.map((o) => ({
        id: o.id,
        name: o.name,
        createdAt: o.createdAt,
        users: u.get(o.id) ?? 0,
        activities: a.get(o.id) ?? 0,
        sessions: s.get(o.id) ?? 0,
        owners: owners.filter((w) => w.org === o.id).map((w) => ({ email: w.email, name: w.name })),
      })),
    };
  });

  app.post('/api/admin/reset-password', { preHandler: requireSuperadmin }, async (req, reply) => {
    const parsed = resetSchema.safeParse(req.body);
    if (!parsed.success) return badRequest(reply, 'invalid_input');
    const [user] = await db.select().from(users).where(eq(users.email, parsed.data.email)).limit(1);
    if (!user) return reply.code(404).send({ error: 'not_found' });
    await db.update(users).set({ passwordHash: await hashPassword(parsed.data.password) }).where(eq(users.id, user.id));
    await db.delete(authSessions).where(eq(authSessions.userId, user.id));
    return { ok: true };
  });
}
