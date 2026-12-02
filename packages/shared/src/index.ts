/** Types shared by the web app and the services. Browser safe: no Node imports. */
export const ROLES = ['viewer', 'content_editor', 'media_ops', 'support', 'admin'] as const;
export type Role = (typeof ROLES)[number];

export type TitleStatus = 'draft' | 'published' | 'unpublished';
export type AssetStatus = 'uploading' | 'uploaded' | 'processing' | 'ready' | 'failed';
export type JobStatus = 'queued' | 'running' | 'succeeded' | 'failed' | 'dead' | 'cancelled';
export type SubscriptionStatus = 'pending' | 'active' | 'grace' | 'cancelled' | 'expired' | 'refunded' | 'failed';
export type SessionStatus = 'authorized' | 'active' | 'ended' | 'expired' | 'revoked';

export interface ApiError {
  error: { code: string; message: string; details?: unknown; requestId: string };
}
export interface Page<T> {
  data: T[];
  page: { limit: number; offset: number; total: number };
}

/** Fraction of the duration after which a title counts as watched. */
export const COMPLETION_THRESHOLD = 0.9;
