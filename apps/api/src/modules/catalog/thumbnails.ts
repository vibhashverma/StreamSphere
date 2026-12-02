/** Thumbnails are private too: short-lived image tokens scoped to one asset's thumbnail folder. */
import { signPlaybackToken } from '@streamsphere/shared/server';
import type { Context } from '../../context';

const TTL_SECONDS = 600;

export function signedThumbnails(ctx: Context, outputPrefix: string, count: number): string[] {
  if (!count) return [];
  const iat = Math.floor(ctx.clock.now().getTime() / 1000);
  const token = signPlaybackToken({ knd: 'image', pfx: `${outputPrefix}/thumbs/`, iat, exp: iat + TTL_SECONDS }, ctx.config.keys, ctx.config.activeKid);
  return Array.from({ length: count }, (_, i) => `/media/t/${token}/thumb_${i}.jpg`);
}
