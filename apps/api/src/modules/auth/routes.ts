import { sha256 } from '@streamsphere/shared/server';
import type { Response } from 'express';
import { randomBytes, randomUUID } from 'node:crypto';
import { z } from 'zod';
import type { Context } from '../../context';
import { one, tx, type Queryable } from '../../db/index';
import { AppError, conflict, unauthenticated } from '../../http/errors';
import { route } from '../../http/types';
import { uuid } from '../../http/validate';
import { audit } from '../../services/audit';
import { hashPassword, issueAccessToken, issueStepUp, verifyPassword } from './tokens';

const COOKIE = 'ss_refresh';
/** Must equal the path the browser uses (through the Next.js proxy too), or the cookie is not sent back. */
export const COOKIE_PATH = '/api/v1/auth';
const REFRESH_DAYS = 14;
const REUSE_GRACE_MS = 10_000;

const email = z
  .email()
  .max(200)
  .transform((v) => v.toLowerCase());
const password = z.string().min(10, 'use at least 10 characters').max(200);
const device = z.object({
  id: uuid.optional(),
  key: z.string().min(20).max(100).optional(),
  name: z.string().trim().min(1).max(80),
  platform: z.enum(['web', 'mobile', 'tv', 'other']).default('web'),
});

function setCookie(ctx: Context, res: Response, value: string) {
  res.cookie(COOKIE, value, {
    httpOnly: true,
    secure: ctx.config.production || ctx.config.webOrigin.startsWith('https://'),
    sameSite: 'strict',
    path: COOKIE_PATH,
    maxAge: REFRESH_DAYS * 86400_000,
  });
}

async function newRefresh(ctx: Context, db: Queryable, userId: string, familyId: string, deviceId: string) {
  const token = randomBytes(32).toString('base64url');
  await db.query('INSERT INTO refresh_tokens(user_id,family_id,device_id,token_hash,expires_at) VALUES ($1,$2,$3,$4,$5)', [
    userId,
    familyId,
    deviceId,
    sha256(token),
    new Date(ctx.clock.now().getTime() + REFRESH_DAYS * 86400_000),
  ]);
  return token;
}

/** Reuses the caller's device when it proves possession of its key; otherwise registers a new one. */
async function resolveDevice(db: Queryable, userId: string, input: z.infer<typeof device>) {
  if (input.id && input.key) {
    const known = await one(db, 'UPDATE devices SET last_seen_at = now() WHERE id=$1 AND user_id=$2 AND key_hash=$3 AND revoked_at IS NULL RETURNING id', [
      input.id,
      userId,
      sha256(input.key),
    ]);
    if (known) return { id: known.id as string, key: input.key };
  }
  const key = randomBytes(32).toString('base64url');
  const created = await one(db, 'INSERT INTO devices(user_id,name,platform,key_hash) VALUES ($1,$2,$3,$4) RETURNING id', [userId, input.name, input.platform, sha256(key)]);
  return { id: created!.id as string, key };
}

async function startLogin(ctx: Context, res: Response, userId: string, input: z.infer<typeof device>) {
  const result = await tx(ctx.db, async (client) => {
    const dev = await resolveDevice(client, userId, input);
    const family = randomUUID();
    return { dev, family, refresh: await newRefresh(ctx, client, userId, family, dev.id) };
  });
  setCookie(ctx, res, result.refresh);
  return { accessToken: issueAccessToken(ctx, userId, result.family, result.dev.id), device: result.dev };
}

export async function revokeFamily(db: Queryable, familyId: string) {
  await db.query('UPDATE refresh_tokens SET revoked_at = now() WHERE family_id=$1 AND revoked_at IS NULL', [familyId]);
}

export const authRoutes = [
  route({
    method: 'post',
    path: '/auth/register',
    tag: 'Authentication',
    summary: 'Create a viewer account',
    auth: 'public',
    rateLimit: 'login',
    status: 201,
    body: z.object({ email, password, displayName: z.string().trim().min(1).max(80), device }),
    errors: ['email_taken'],
    handler: async ({ ctx, res, body }) => {
      const hash = await hashPassword(body.password);
      const userId = await tx(ctx.db, async (client) => {
        const user = await one(client, 'INSERT INTO users(email,password_hash,display_name) VALUES ($1,$2,$3) ON CONFLICT (email) DO NOTHING RETURNING id', [
          body.email,
          hash,
          body.displayName,
        ]);
        if (!user) throw conflict('email_taken', 'An account with this e-mail already exists');
        await client.query("INSERT INTO user_roles(user_id,role) VALUES ($1,'viewer')", [user.id]);
        return user.id as string;
      });
      return startLogin(ctx, res, userId, body.device);
    },
  }),
  route({
    method: 'post',
    path: '/auth/login',
    tag: 'Authentication',
    summary: 'Sign in and bind the login to a device',
    auth: 'public',
    rateLimit: 'login',
    body: z.object({ email, password: z.string().min(1).max(200), device }),
    errors: ['invalid_credentials', 'rate_limited'],
    handler: async ({ ctx, res, body, requestId }) => {
      const user = await one(ctx.db, 'SELECT id, password_hash, status FROM users WHERE email=$1', [body.email]);
      // Hash even when the account does not exist so timing does not reveal it.
      const ok = await verifyPassword(body.password, user?.password_hash ?? 'scrypt$AAAAAAAAAAAAAAAAAAAAAA==$AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA=');
      if (!user || !ok || user.status !== 'active') {
        await audit(ctx.db, { action: 'auth.login_failed', entityType: 'user', entityId: user?.id ?? 'unknown', requestId });
        throw new AppError(401, 'invalid_credentials', 'E-mail or password is incorrect');
      }
      return startLogin(ctx, res, user.id, body.device);
    },
  }),
  route({
    method: 'post',
    path: '/auth/refresh',
    tag: 'Authentication',
    summary: 'Rotate the refresh cookie and get a new access token; reuse of a rotated token revokes the login',
    auth: 'public',
    errors: ['unauthenticated'],
    handler: async ({ ctx, req, res }) => {
      const origin = req.get('origin');
      if (origin && !ctx.config.webOrigin.split(',').includes(origin)) throw new AppError(403, 'forbidden', 'Origin not allowed');
      const presented = req.cookies?.[COOKIE];
      if (!presented) throw unauthenticated();
      const outcome = await tx(ctx.db, async (client) => {
        const row = await one(
          client,
          `SELECT t.*, u.status AS user_status, d.revoked_at AS device_revoked FROM refresh_tokens t
           JOIN users u ON u.id=t.user_id JOIN devices d ON d.id=t.device_id WHERE token_hash=$1 FOR UPDATE OF t`,
          [sha256(presented)],
        );
        if (!row || row.revoked_at || row.expires_at <= ctx.clock.now() || row.user_status !== 'active' || row.device_revoked) {
          return null;
        }
        if (row.rotated_at) {
          // Two tabs refreshing at once is tolerated briefly; later reuse means the token leaked.
          if (ctx.clock.now().getTime() - row.rotated_at.getTime() > REUSE_GRACE_MS) {
            await revokeFamily(client, row.family_id);
            await audit(client, { action: 'auth.refresh_reuse', entityType: 'user', entityId: row.user_id });
          }
          return null;
        }
        await client.query('UPDATE refresh_tokens SET rotated_at=$2 WHERE id=$1', [row.id, ctx.clock.now()]);
        return { row, next: await newRefresh(ctx, client, row.user_id, row.family_id, row.device_id) };
      });
      if (!outcome) throw unauthenticated();
      setCookie(ctx, res, outcome.next);
      return {
        accessToken: issueAccessToken(ctx, outcome.row.user_id, outcome.row.family_id, outcome.row.device_id),
        deviceId: outcome.row.device_id,
      };
    },
  }),
  route({
    method: 'post',
    path: '/auth/logout',
    tag: 'Authentication',
    summary: 'Revoke this login and end its playback sessions',
    auth: 'user',
    status: 204,
    handler: async ({ ctx, res, user }) => {
      await revokeFamily(ctx.db, user.familyId);
      await ctx.db.query("UPDATE playback_sessions SET status='ended', ended_at=$2, end_reason='signed_out' WHERE device_id=$1 AND status IN ('authorized','active')", [
        user.deviceId,
        ctx.clock.now(),
      ]);
      res.clearCookie(COOKIE, { path: COOKIE_PATH });
    },
  }),
  route({
    method: 'get',
    path: '/auth/me',
    tag: 'Authentication',
    summary: 'Current user, roles and permissions',
    auth: 'user',
    handler: async ({ user }) => ({
      id: user.id,
      email: user.email,
      displayName: user.displayName,
      roles: user.roles,
      permissions: user.permissions,
      deviceId: user.deviceId,
    }),
  }),
  route({
    method: 'post',
    path: '/auth/step-up',
    tag: 'Authentication',
    summary: 'Re-enter the password to get a 5 minute token for protected admin operations',
    auth: 'user',
    rateLimit: 'login',
    body: z.object({ password: z.string().min(1).max(200) }),
    errors: ['invalid_credentials'],
    handler: async ({ ctx, user, body }) => {
      const row = await one(ctx.db, 'SELECT password_hash FROM users WHERE id=$1', [user.id]);
      if (!(await verifyPassword(body.password, row!.password_hash))) {
        throw new AppError(401, 'invalid_credentials', 'Password is incorrect');
      }
      return { stepUpToken: issueStepUp(ctx, user), expiresInSeconds: 300 };
    },
  }),
];
