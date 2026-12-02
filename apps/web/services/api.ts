/** Typed fetch client. The access token lives in memory; the refresh token is an httpOnly cookie. */
import type { ApiError, Role } from '@streamsphere/shared';

export class ApiFailure extends Error {
  constructor(
    readonly status: number,
    readonly code: string,
    message: string,
    readonly details?: any,
  ) {
    super(message);
  }
}

export interface Me {
  id: string;
  email: string;
  displayName: string;
  roles: Role[];
  permissions: string[];
  deviceId: string;
}

const DEVICE_KEY = 'streamsphere.device';
let accessToken = '';
let refreshing: Promise<boolean> | null = null;

export function storedDevice(): { id?: string; key?: string } {
  try {
    return JSON.parse(localStorage.getItem(DEVICE_KEY) ?? '{}');
  } catch {
    return {};
  }
}
export const deviceInput = () => ({ ...storedDevice(), name: `Browser on ${navigator.platform || 'this computer'}`.slice(0, 80), platform: 'web' });

export function signedIn(result: { accessToken: string; device?: { id: string; key: string } }) {
  accessToken = result.accessToken;
  if (result.device) localStorage.setItem(DEVICE_KEY, JSON.stringify(result.device));
}
export function forget() {
  accessToken = '';
}

export const newKey = () => crypto.randomUUID();

export function refresh(): Promise<boolean> {
  // Single flight: parallel requests must not rotate the refresh token twice.
  refreshing ??= fetch('/api/v1/auth/refresh', { method: 'POST', credentials: 'same-origin' })
    .then(async (r) => {
      if (!r.ok) return false;
      accessToken = (await r.json()).accessToken;
      return true;
    })
    .catch(() => false)
    .finally(() => (refreshing = null));
  return refreshing;
}

export interface Options {
  method?: 'GET' | 'POST' | 'PUT' | 'PATCH' | 'DELETE';
  body?: unknown;
  raw?: Blob;
  headers?: Record<string, string>;
  idempotencyKey?: string;
  keepalive?: boolean;
}

export async function api<T = any>(path: string, options: Options = {}): Promise<T> {
  const method = options.method ?? 'GET';
  const idempotencyKey = options.idempotencyKey ?? (method === 'GET' ? undefined : newKey());
  const send = () =>
    fetch(`/api/v1${path}`, {
      method,
      credentials: 'same-origin',
      keepalive: options.keepalive,
      headers: {
        ...(accessToken ? { authorization: `Bearer ${accessToken}` } : {}),
        ...(options.body !== undefined ? { 'content-type': 'application/json' } : {}),
        ...(options.raw ? { 'content-type': 'application/octet-stream' } : {}),
        ...(idempotencyKey ? { 'idempotency-key': idempotencyKey } : {}),
        ...options.headers,
      },
      body: options.raw ?? (options.body !== undefined ? JSON.stringify(options.body) : undefined),
    });
  let response: Response;
  try {
    response = await send();
    if (response.status === 401 && !path.startsWith('/auth/log') && (await refresh())) response = await send();
  } catch {
    throw new ApiFailure(0, 'network_error', 'Cannot reach StreamSphere. Check your connection and try again');
  }
  if (response.status === 204) return undefined as T;
  const data = await response.json().catch(() => null);
  if (!response.ok) {
    const error = (data as ApiError | null)?.error;
    throw new ApiFailure(response.status, error?.code ?? 'unavailable', error?.message ?? 'The service is temporarily unavailable', error?.details);
  }
  return data as T;
}
