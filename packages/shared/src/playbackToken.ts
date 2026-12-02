/**
 * Short-lived playback tokens. The API signs; the edge verifier checks.
 * Format: v1.<keyId>.<base64url JSON claims>.<base64url HMAC-SHA256>
 * This is access control, not DRM: media segments are not encrypted.
 */
import { createHash, createHmac, timingSafeEqual } from 'node:crypto';

export interface MediaClaims {
  /** media: HLS manifests and segments; image: thumbnails only */
  knd: 'media' | 'image';
  /** storage prefix the token is scoped to, ending with "/" */
  pfx: string;
  iat: number;
  exp: number;
  sid?: string;
  uid?: string;
  did?: string;
  aid?: string;
  /** sha256 of the device key that must accompany media requests */
  dkh?: string;
}

export type KeyRing = ReadonlyMap<string, string>;

export type TokenFailure = 'malformed' | 'unknown_key' | 'bad_signature' | 'expired' | 'not_yet_valid';

export function parseKeyRing(spec: string): KeyRing {
  const ring = new Map<string, string>();
  for (const entry of spec.split(',').filter(Boolean)) {
    const at = entry.indexOf(':');
    const kid = entry.slice(0, at).trim();
    const secret = entry.slice(at + 1).trim();
    if (at < 1 || !/^[A-Za-z0-9_-]+$/.test(kid) || secret.length < 32) {
      throw new Error('PLAYBACK_SIGNING_KEYS entries must be kid:secret with a 32+ character secret');
    }
    ring.set(kid, secret);
  }
  if (ring.size === 0) throw new Error('PLAYBACK_SIGNING_KEYS is empty');
  return ring;
}

export const sha256 = (value: string | Buffer): string => createHash('sha256').update(value).digest('hex');

const mac = (secret: string, input: string): Buffer => createHmac('sha256', secret).update(input).digest();

export function signPlaybackToken(claims: MediaClaims, ring: KeyRing, kid: string): string {
  const secret = ring.get(kid);
  if (!secret) throw new Error(`Unknown active signing key ${kid}`);
  const head = `v1.${kid}.${Buffer.from(JSON.stringify(claims)).toString('base64url')}`;
  return `${head}.${mac(secret, head).toString('base64url')}`;
}

export function verifyPlaybackToken(
  token: string,
  ring: KeyRing,
  nowSeconds: number,
  skewSeconds: number,
): { ok: true; claims: MediaClaims } | { ok: false; reason: TokenFailure } {
  const parts = token.split('.');
  if (parts.length !== 4 || parts[0] !== 'v1') return { ok: false, reason: 'malformed' };
  const [version, kid, body, signature] = parts as [string, string, string, string];
  const secret = ring.get(kid);
  if (!secret) return { ok: false, reason: 'unknown_key' };
  const expected = mac(secret, `${version}.${kid}.${body}`);
  const given = Buffer.from(signature, 'base64url');
  // Compare the canonical encoding too, so altered padding bits are rejected.
  if (given.length !== expected.length || !timingSafeEqual(given, expected) || signature !== expected.toString('base64url')) {
    return { ok: false, reason: 'bad_signature' };
  }
  let claims: MediaClaims;
  try {
    claims = JSON.parse(Buffer.from(body, 'base64url').toString('utf8')) as MediaClaims;
  } catch {
    return { ok: false, reason: 'malformed' };
  }
  if (typeof claims.exp !== 'number' || typeof claims.pfx !== 'string') {
    return { ok: false, reason: 'malformed' };
  }
  if (nowSeconds >= claims.exp + skewSeconds) return { ok: false, reason: 'expired' };
  if (claims.iat > nowSeconds + skewSeconds) return { ok: false, reason: 'not_yet_valid' };
  return { ok: true, claims };
}
