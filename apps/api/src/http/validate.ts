import { z } from 'zod';

export const uuid = z.uuid();
export const slug = z.string().regex(/^[a-z0-9-]{1,80}$/, 'lowercase letters, digits and hyphens only');
export const reason = z.string().trim().min(10, 'give a reason of at least 10 characters').max(500);
export const pageQuery = z.object({
  limit: z.coerce.number().int().min(1).max(100).default(20),
  offset: z.coerce.number().int().min(0).max(100000).default(0),
});

export const page = <T>(data: T[], total: number, query: { limit: number; offset: number }) => ({
  data,
  page: { limit: query.limit, offset: query.offset, total },
});

/** Escapes LIKE wildcards in user search input. */
export const likePattern = (value: string) => `%${value.replace(/[\\%_]/g, '\\$&')}%`;
