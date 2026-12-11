import { randomUUID } from 'node:crypto';
import { PutObjectCommand, S3Client } from '@aws-sdk/client-s3';
import { getSignedUrl } from '@aws-sdk/s3-request-presigner';
import type { FastifyInstance } from 'fastify';
import { z } from 'zod';
import type { Config } from '../config';
import type { Db } from '../db/client';
import { media } from '../db/schema';
import { badRequest, makeRequireUser } from './auth-routes';

export const MAX_IMAGE_BYTES = 5 * 1024 * 1024;
const TYPES: Record<string, string> = { 'image/jpeg': 'jpg', 'image/png': 'png', 'image/webp': 'webp' };

const uploadSchema = z.object({
  contentType: z.enum(['image/jpeg', 'image/png', 'image/webp']),
  bytes: z.number().int().min(1).max(MAX_IMAGE_BYTES),
});

export function registerMediaRoutes(app: FastifyInstance, deps: { db: Db; config: Config }) {
  const { db, config } = deps;
  const requireUser = makeRequireUser(db);
  const s3 = config.mediaEnabled
    ? new S3Client({
        region: 'auto',
        endpoint: `https://${config.R2_ACCOUNT_ID}.r2.cloudflarestorage.com`,
        credentials: { accessKeyId: config.R2_ACCESS_KEY_ID!, secretAccessKey: config.R2_SECRET_ACCESS_KEY! },
        // Path-style URLs (account host + /bucket/key) match the CSP connect-src;
        // the default puts the bucket in the hostname and the browser blocks the upload.
        forcePathStyle: true,
        // Don't sign a checksum of an empty body into the URL; the browser uploads the real file.
        requestChecksumCalculation: 'WHEN_REQUIRED',
      })
    : null;

  app.post('/api/media/upload-url', { preHandler: requireUser, config: { rateLimit: { max: 30, timeWindow: '1 minute' } } }, async (req, reply) => {
    if (!s3) return reply.code(503).send({ error: 'media_disabled' });
    const parsed = uploadSchema.safeParse(req.body);
    if (!parsed.success) return badRequest(reply, 'invalid_image');
    const { contentType, bytes } = parsed.data;
    const key = `org/${req.user!.organizationId}/${randomUUID()}.${TYPES[contentType]}`;
    const uploadUrl = await getSignedUrl(
      s3,
      new PutObjectCommand({
        Bucket: config.R2_BUCKET,
        Key: key,
        ContentType: contentType,
        ContentLength: bytes,
      }),
      { expiresIn: 300, signableHeaders: new Set(['content-type', 'content-length']) },
    );
    await db.insert(media).values({ organizationId: req.user!.organizationId, r2Key: key, mime: contentType, bytes });
    return {
      uploadUrl,
      publicUrl: `${config.MEDIA_BASE_URL}/${key}`,
      headers: { 'Content-Type': contentType },
    };
  });
}
