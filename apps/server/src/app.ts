import { existsSync } from 'node:fs';
import path from 'node:path';
import Fastify, { type FastifyInstance } from 'fastify';
import cookie from '@fastify/cookie';
import rateLimit from '@fastify/rate-limit';
import fastifyStatic from '@fastify/static';
import { Server as IOServer } from 'socket.io';
import { GameRegistry } from '@mg/game-sdk';
import { quizGame } from '@mg/quiz';
import type { Config } from './config';
import { openDb, type DbHandle } from './db/client';
import { ensureSuperadmin, registerAuthRoutes } from './http/auth-routes';
import { registerActivityRoutes } from './http/activity-routes';
import { registerSessionRoutes } from './http/session-routes';
import { registerMediaRoutes } from './http/media-routes';
import { registerAdminRoutes } from './http/admin-routes';
import { RoomManager } from './realtime/manager';
import { attachRealtime } from './realtime/socket';

export function createRegistry(): GameRegistry {
  return new GameRegistry().register(quizGame);
}

export interface AppHandle {
  app: FastifyInstance;
  io: IOServer;
  manager: RoomManager;
  dbh: DbHandle;
  close(): Promise<void>;
}

function securityHeaders(config: Config): Record<string, string> {
  const media = config.MEDIA_BASE_URL ? ` ${config.MEDIA_BASE_URL}` : '';
  const r2 = config.R2_ACCOUNT_ID ? ` https://${config.R2_ACCOUNT_ID}.r2.cloudflarestorage.com` : '';
  return {
    'x-content-type-options': 'nosniff',
    'x-frame-options': 'DENY',
    'referrer-policy': 'strict-origin-when-cross-origin',
    'permissions-policy': 'camera=(), microphone=(), geolocation=()',
    'content-security-policy': [
      "default-src 'self'",
      `img-src 'self' data: blob:${media}`,
      `connect-src 'self' ws: wss:${r2}`,
      "style-src 'self' 'unsafe-inline'",
      "font-src 'self' data:",
      "script-src 'self'",
      "frame-ancestors 'none'",
      "base-uri 'self'",
      "form-action 'self'",
    ].join('; '),
  };
}

export async function buildApp(config: Config, opts: { timerScale?: number; logger?: boolean } = {}): Promise<AppHandle> {
  const dbh = await openDb(config.DATABASE_URL);
  const { db } = dbh;
  await ensureSuperadmin(db, config.SUPERADMIN_EMAIL, config.SUPERADMIN_PASSWORD);

  const app = Fastify({
    logger: opts.logger === false ? false : { level: config.isProd ? 'info' : 'debug', redact: ['req.headers.cookie'] },
    trustProxy: true,
    bodyLimit: 512 * 1024,
  });

  await app.register(cookie);
  await app.register(rateLimit, {
    global: false,
    keyGenerator: (req) => (req.headers['cf-connecting-ip'] as string | undefined) ?? req.ip,
  });

  // CSRF: state-changing API calls must come from our own origin.
  const allowedOrigins = new Set([new URL(config.APP_ORIGIN).origin]);
  app.addHook('onRequest', async (req, reply) => {
    if (!req.url.startsWith('/api/') || ['GET', 'HEAD', 'OPTIONS'].includes(req.method)) return;
    const origin = req.headers.origin;
    const self = `${req.protocol}://${req.headers.host}`;
    if (origin && !allowedOrigins.has(origin) && origin !== self) {
      return reply.code(403).send({ error: 'bad_origin' });
    }
  });

  const headers = securityHeaders(config);
  app.addHook('onSend', async (_req, reply) => {
    for (const [k, v] of Object.entries(headers)) reply.header(k, v);
  });

  const io = new IOServer(app.server, {
    path: '/socket.io',
    serveClient: false,
    pingInterval: 20_000,
    pingTimeout: 20_000,
    connectionStateRecovery: undefined,
    allowRequest: (req, callback) => {
      const origin = req.headers.origin;
      const host = req.headers.host;
      const ok =
        !origin ||
        allowedOrigins.has(origin) ||
        (host !== undefined && (origin === `https://${host}` || origin === `http://${host}`));
      callback(null, ok);
    },
  });

  const registry = createRegistry();
  const manager = new RoomManager({
    db,
    registry,
    log: app.log,
    timerScale: opts.timerScale,
    emitter: {
      emit: (sid, event, payload) => io.to(sid).emit(event, payload),
      disconnect: (sid) => io.sockets.sockets.get(sid)?.disconnect(true),
    },
  });
  attachRealtime(io, { db, manager, config, log: app.log });

  app.get('/healthz', async () => ({ ok: true, rooms: manager.activeRooms().length }));
  app.get('/api/config', async () => ({ mediaEnabled: config.mediaEnabled, gameTypes: registry.ids() }));

  registerAuthRoutes(app, { db, config });
  registerActivityRoutes(app, { db, registry, manager, config });
  registerSessionRoutes(app, { db, manager });
  registerMediaRoutes(app, { db, config });
  registerAdminRoutes(app, { db });

  if (config.WEB_DIST && existsSync(path.join(config.WEB_DIST, 'index.html'))) {
    await app.register(fastifyStatic, {
      root: path.resolve(config.WEB_DIST),
      // Look files up on each request, so a new build is served without a restart.
      wildcard: true,
      setHeaders(res, filePath) {
        res.header(
          'cache-control',
          filePath.includes(`${path.sep}assets${path.sep}`) ? 'public, max-age=31536000, immutable' : 'no-cache',
        );
      },
    });
    app.setNotFoundHandler((req, reply) => {
      const pathname = req.url.split('?')[0] ?? '';
      // Only page routes fall back to the app shell; a missing script or image is a real 404.
      const isPage = !pathname.startsWith('/api/') && !pathname.startsWith('/socket.io') && !/\.[a-z0-9]+$/i.test(pathname);
      if (req.method === 'GET' && isPage) {
        return reply.header('cache-control', 'no-cache').sendFile('index.html');
      }
      return reply.code(404).send({ error: 'not_found' });
    });
  }

  const restored = await manager.restore();
  if (restored > 0) app.log.info({ restored }, 'restored live sessions');
  manager.startSweeper();

  return {
    app,
    io,
    manager,
    dbh,
    async close() {
      await manager.shutdown();
      io.close();
      await app.close();
      await dbh.close();
    },
  };
}
