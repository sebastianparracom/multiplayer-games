import { eq } from 'drizzle-orm';
import type { FastifyInstance, FastifyReply, FastifyRequest } from 'fastify';
import { z } from 'zod';
import type { Config } from '../config';
import type { Db } from '../db/client';
import { organizations, users } from '../db/schema';
import { hashPassword, verifyPassword } from '../auth/password';
import {
  createSession,
  deleteSession,
  SESSION_COOKIE,
  SESSION_TTL_MS,
  userFromToken,
  type AuthUser,
} from '../auth/session';

declare module 'fastify' {
  interface FastifyRequest {
    user?: AuthUser;
  }
}

export const PASSWORD_MIN = 8;

const email = z.string().trim().toLowerCase().email().max(200);
const password = z.string().min(PASSWORD_MIN).max(200);

const registerSchema = z.object({
  organizationName: z.string().trim().min(2).max(100),
  name: z.string().trim().min(1).max(100),
  email,
  password,
});
const loginSchema = z.object({ email, password: z.string().min(1).max(200) });
const meSchema = z.object({ locale: z.enum(['en', 'es']).optional(), name: z.string().trim().min(1).max(100).optional() });
const changePasswordSchema = z.object({ currentPassword: z.string().min(1).max(200), newPassword: password });

export function badRequest(reply: FastifyReply, error: string, issues?: unknown) {
  return reply.code(400).send({ error, issues });
}

export function makeRequireUser(db: Db) {
  return async function requireUser(req: FastifyRequest, reply: FastifyReply) {
    const user = await userFromToken(db, req.cookies[SESSION_COOKIE]);
    if (!user) return reply.code(401).send({ error: 'unauthorized' });
    req.user = user;
  };
}

function publicUser(u: AuthUser) {
  return {
    user: { id: u.id, email: u.email, name: u.name, role: u.role, isSuperadmin: u.isSuperadmin, locale: u.locale },
    organization: { id: u.organizationId, name: u.organizationName },
  };
}

export function registerAuthRoutes(app: FastifyInstance, deps: { db: Db; config: Config }) {
  const { db, config } = deps;
  const requireUser = makeRequireUser(db);
  const authRateLimit = { rateLimit: { max: 10, timeWindow: '1 minute' } };

  const setCookie = (reply: FastifyReply, token: string) =>
    reply.setCookie(SESSION_COOKIE, token, {
      path: '/',
      httpOnly: true,
      secure: config.isProd,
      sameSite: 'lax',
      maxAge: Math.floor(SESSION_TTL_MS / 1000),
    });

  app.post('/api/auth/register', { config: authRateLimit }, async (req, reply) => {
    const parsed = registerSchema.safeParse(req.body);
    if (!parsed.success) return badRequest(reply, 'invalid_input', parsed.error.issues);
    const { organizationName, name, email: mail, password: pass } = parsed.data;
    const existing = await db.select({ id: users.id }).from(users).where(eq(users.email, mail)).limit(1);
    if (existing.length > 0) return reply.code(409).send({ error: 'email_taken' });
    const passwordHash = await hashPassword(pass);
    const userId = await db.transaction(async (tx) => {
      const [org] = await tx.insert(organizations).values({ name: organizationName }).returning({ id: organizations.id });
      const [user] = await tx
        .insert(users)
        .values({ organizationId: org!.id, email: mail, passwordHash, name, role: 'owner' })
        .returning({ id: users.id });
      return user!.id;
    });
    const { token } = await createSession(db, userId);
    setCookie(reply, token);
    const user = await userFromToken(db, token);
    return reply.code(201).send(publicUser(user!));
  });

  app.post('/api/auth/login', { config: authRateLimit }, async (req, reply) => {
    const parsed = loginSchema.safeParse(req.body);
    if (!parsed.success) return badRequest(reply, 'invalid_input');
    const [row] = await db.select().from(users).where(eq(users.email, parsed.data.email)).limit(1);
    // Hash even when the user does not exist, so timing does not reveal registered emails.
    const ok = row
      ? await verifyPassword(parsed.data.password, row.passwordHash)
      : (await hashPassword(parsed.data.password), false);
    if (!row || !ok) return reply.code(401).send({ error: 'invalid_credentials' });
    const { token } = await createSession(db, row.id);
    setCookie(reply, token);
    const user = await userFromToken(db, token);
    return publicUser(user!);
  });

  app.post('/api/auth/logout', async (req, reply) => {
    const token = req.cookies[SESSION_COOKIE];
    if (token) await deleteSession(db, token);
    reply.clearCookie(SESSION_COOKIE, { path: '/' });
    return { ok: true };
  });

  app.get('/api/auth/me', { preHandler: requireUser }, async (req) => publicUser(req.user!));

  app.patch('/api/auth/me', { preHandler: requireUser }, async (req, reply) => {
    const parsed = meSchema.safeParse(req.body);
    if (!parsed.success) return badRequest(reply, 'invalid_input');
    if (Object.keys(parsed.data).length > 0) await db.update(users).set(parsed.data).where(eq(users.id, req.user!.id));
    return publicUser({ ...req.user!, ...parsed.data });
  });

  app.post('/api/auth/password', { preHandler: requireUser, config: authRateLimit }, async (req, reply) => {
    const parsed = changePasswordSchema.safeParse(req.body);
    if (!parsed.success) return badRequest(reply, 'invalid_input');
    const [row] = await db.select().from(users).where(eq(users.id, req.user!.id)).limit(1);
    if (!row || !(await verifyPassword(parsed.data.currentPassword, row.passwordHash))) {
      return reply.code(401).send({ error: 'invalid_credentials' });
    }
    await db.update(users).set({ passwordHash: await hashPassword(parsed.data.newPassword) }).where(eq(users.id, row.id));
    return { ok: true };
  });
}

/** Creates the platform superadmin on first boot; never overwrites an existing password. */
export async function ensureSuperadmin(db: Db, mail: string | undefined, pass: string | undefined) {
  if (!mail || !pass) return;
  const normalized = mail.trim().toLowerCase();
  const [existing] = await db.select().from(users).where(eq(users.email, normalized)).limit(1);
  if (existing) {
    if (!existing.isSuperadmin) await db.update(users).set({ isSuperadmin: true }).where(eq(users.id, existing.id));
    return;
  }
  const passwordHash = await hashPassword(pass);
  await db.transaction(async (tx) => {
    const [org] = await tx.insert(organizations).values({ name: 'Platform' }).returning({ id: organizations.id });
    await tx.insert(users).values({
      organizationId: org!.id,
      email: normalized,
      passwordHash,
      name: 'Platform admin',
      role: 'owner',
      isSuperadmin: true,
    });
  });
}
