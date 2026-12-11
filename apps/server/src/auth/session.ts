import { and, eq, gt } from 'drizzle-orm';
import type { Db } from '../db/client';
import { authSessions, organizations, users } from '../db/schema';
import { randomToken, sha256 } from '../util';

export const SESSION_COOKIE = 'mg_sid';
export const SESSION_TTL_MS = 30 * 24 * 60 * 60 * 1000;

export interface AuthUser {
  id: string;
  email: string;
  name: string;
  role: 'owner' | 'admin';
  isSuperadmin: boolean;
  locale: 'en' | 'es';
  organizationId: string;
  organizationName: string;
}

export async function createSession(db: Db, userId: string): Promise<{ token: string; expiresAt: Date }> {
  const token = randomToken();
  const expiresAt = new Date(Date.now() + SESSION_TTL_MS);
  await db.insert(authSessions).values({ id: sha256(token), userId, expiresAt });
  return { token, expiresAt };
}

export async function deleteSession(db: Db, token: string): Promise<void> {
  await db.delete(authSessions).where(eq(authSessions.id, sha256(token)));
}

export async function userFromToken(db: Db, token: string | undefined): Promise<AuthUser | null> {
  if (!token) return null;
  const rows = await db
    .select({
      id: users.id,
      email: users.email,
      name: users.name,
      role: users.role,
      isSuperadmin: users.isSuperadmin,
      locale: users.locale,
      organizationId: users.organizationId,
      organizationName: organizations.name,
    })
    .from(authSessions)
    .innerJoin(users, eq(users.id, authSessions.userId))
    .innerJoin(organizations, eq(organizations.id, users.organizationId))
    .where(and(eq(authSessions.id, sha256(token)), gt(authSessions.expiresAt, new Date())))
    .limit(1);
  return rows[0] ?? null;
}

/** Reads one cookie from a raw Cookie header (used by the socket handshake). */
export function readCookie(header: string | undefined, name: string): string | undefined {
  if (!header) return undefined;
  for (const part of header.split(';')) {
    const idx = part.indexOf('=');
    if (idx === -1) continue;
    if (part.slice(0, idx).trim() === name) return decodeURIComponent(part.slice(idx + 1).trim());
  }
  return undefined;
}
