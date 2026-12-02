import { randomBytes, scrypt, timingSafeEqual } from 'node:crypto';
import { promisify } from 'node:util';
import jwt from 'jsonwebtoken';
import type { Context } from '../../context';
import { one } from '../../db/index';
import { unauthenticated } from '../../http/errors';
import type { Principal } from '../../http/types';

const derive = promisify(scrypt) as (password: string, salt: Buffer, length: number) => Promise<Buffer>;

export async function hashPassword(password: string): Promise<string> {
  const salt = randomBytes(16);
  return `scrypt$${salt.toString('base64')}$${(await derive(password, salt, 32)).toString('base64')}`;
}

export async function verifyPassword(password: string, stored: string): Promise<boolean> {
  const [, salt, hash] = stored.split('$');
  if (!salt || !hash) return false;
  const expected = Buffer.from(hash, 'base64');
  return timingSafeEqual(await derive(password, Buffer.from(salt, 'base64'), expected.length), expected);
}

const epoch = (ctx: Context) => Math.floor(ctx.clock.now().getTime() / 1000);

export function issueAccessToken(ctx: Context, userId: string, familyId: string, deviceId: string): string {
  const iat = epoch(ctx);
  return jwt.sign({ sub: userId, fam: familyId, did: deviceId, typ: 'access', iat, exp: iat + ctx.config.accessTtlSeconds }, ctx.config.jwtSecret, { algorithm: 'HS256' });
}

export function issueStepUp(ctx: Context, user: Principal): string {
  const iat = epoch(ctx);
  return jwt.sign({ sub: user.id, fam: user.familyId, typ: 'step_up', iat, exp: iat + 300 }, ctx.config.jwtSecret, { algorithm: 'HS256' });
}

function decode(ctx: Context, token: string): jwt.JwtPayload | null {
  try {
    return jwt.verify(token, ctx.config.jwtSecret, {
      algorithms: ['HS256'],
      clockTimestamp: epoch(ctx),
      clockTolerance: ctx.config.skewSeconds,
    }) as jwt.JwtPayload;
  } catch {
    return null;
  }
}

export function verifyStepUp(ctx: Context, user: Principal, token: string | undefined): boolean {
  const claims = token ? decode(ctx, token) : null;
  return claims?.typ === 'step_up' && claims.sub === user.id && claims.fam === user.familyId;
}

/** Verifies the bearer token and re-checks user, device and login family, so revocation is immediate. */
export async function authenticate(ctx: Context, header: string | undefined): Promise<Principal> {
  const claims = header?.startsWith('Bearer ') ? decode(ctx, header.slice(7)) : null;
  if (!claims || claims.typ !== 'access') throw unauthenticated();
  const row = await one(
    ctx.db,
    `SELECT u.id, u.email, u.display_name,
            COALESCE(array_agg(DISTINCT ur.role) FILTER (WHERE ur.role IS NOT NULL), '{}') AS roles,
            COALESCE(array_agg(DISTINCT rp.permission) FILTER (WHERE rp.permission IS NOT NULL), '{}') AS permissions
     FROM users u
     JOIN devices d ON d.id = $2 AND d.user_id = u.id AND d.revoked_at IS NULL
     LEFT JOIN user_roles ur ON ur.user_id = u.id
     LEFT JOIN role_permissions rp ON rp.role = ur.role
     WHERE u.id = $1 AND u.status = 'active'
       AND EXISTS (SELECT 1 FROM refresh_tokens t WHERE t.family_id = $3 AND t.user_id = u.id AND t.revoked_at IS NULL)
     GROUP BY u.id`,
    [claims.sub, claims.did, claims.fam],
  );
  if (!row) throw unauthenticated('Your session is no longer valid');
  return {
    id: row.id,
    email: row.email,
    displayName: row.display_name,
    roles: row.roles,
    permissions: row.permissions,
    deviceId: claims.did,
    familyId: claims.fam,
  };
}
