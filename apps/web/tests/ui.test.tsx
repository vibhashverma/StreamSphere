import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { visibleNav } from '@/components/session';
import { LoginForm } from '@/features/auth/LoginForm';
import { checkFile } from '@/features/media-ops/upload';
import { explain, PlayerError, withToken } from '@/features/player/Player';
import { SupportUser, supportSchema } from '@/features/support/views';
import { History } from '@/features/playlists/views';
import { api, ApiFailure } from '@/services/api';

const router = { replace: vi.fn(), push: vi.fn() };
vi.mock('next/navigation', () => ({ useRouter: () => router, usePathname: () => '/' }));

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});
const reply = (status: number, body: unknown) => new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } });
const wrap = (node: React.ReactNode) => render(<QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}>{node}</QueryClientProvider>);

describe('sign in form', () => {
  it('validates before calling the server', async () => {
    const fetch = vi.fn();
    vi.stubGlobal('fetch', fetch);
    wrap(<LoginForm />);
    fireEvent.click(screen.getByRole('button', { name: 'Sign in' }));
    expect(await screen.findByText('Enter a valid e-mail address')).toBeTruthy();
    expect(fetch).not.toHaveBeenCalled();
  });

  it('shows the server error without leaving the page', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn(async () => reply(401, { error: { code: 'invalid_credentials', message: 'E-mail or password is incorrect', requestId: 'r' } })),
    );
    wrap(<LoginForm />);
    fireEvent.change(screen.getByLabelText('E-mail'), { target: { value: 'a@example.test' } });
    fireEvent.change(screen.getByLabelText('Password'), { target: { value: 'wrong-password' } });
    fireEvent.click(screen.getByRole('button', { name: 'Sign in' }));
    expect(await screen.findByText('E-mail or password is incorrect')).toBeTruthy();
    expect(router.replace).not.toHaveBeenCalled();
  });
});

describe('player errors', () => {
  const failure = (code: string, details?: unknown) => new ApiFailure(403, code, 'message', details);

  it('offers plans, not retry, to an expired subscriber', () => {
    render(<PlayerError error={failure('session_revoked', { reason: 'subscription_expired' })} onRetry={() => undefined} />);
    expect(screen.getByText('Subscription needed')).toBeTruthy();
    expect(screen.queryByRole('button', { name: 'Try again' })).toBeNull();
    expect(screen.getByRole('link', { name: 'Manage account' })).toBeTruthy();
  });

  it('names the other screens when the stream limit is hit', () => {
    render(<PlayerError error={new ApiFailure(409, 'stream_limit', 'Too many', [{ device: 'Living room TV' }])} onRetry={() => undefined} />);
    expect(screen.getByText(/Living room TV/)).toBeTruthy();
  });

  it('lets a mid-stream failure be retried', () => {
    const retry = vi.fn();
    render(<PlayerError error={new Error('The video stream stopped responding')} onRetry={retry} />);
    fireEvent.click(screen.getByRole('button', { name: 'Try again' }));
    expect(retry).toHaveBeenCalled();
    expect(explain(failure('outside_availability_window')).retry).toBe(false);
  });

  it('swaps a renewed token into media URLs only', () => {
    expect(withToken('/media/t/old.token.x/240p/seg_001.ts', 'new')).toBe('/media/t/new/240p/seg_001.ts');
    expect(withToken('/api/v1/me', 'new')).toBe('/api/v1/me');
  });
});

describe('role-based navigation', () => {
  it('hides staff areas from viewers', () => {
    const labels = visibleNav(['self:manage']).map((n) => n.label);
    expect(labels).not.toContain('Admin');
    expect(labels).not.toContain('Content studio');
    expect(visibleNav(['media:operate']).map((n) => n.label)).toContain('Media operations');
  });
});

describe('client validation', () => {
  it('rejects unsuitable uploads and reasonless support actions', () => {
    expect(checkFile({ name: 'x.exe', size: 1 })).toMatch(/Choose a/);
    expect(checkFile({ name: 'x.mp4', size: 0 })).toBe('The file is empty');
    expect(checkFile({ name: 'x.mp4', size: 10 })).toBeNull();
    expect(supportSchema.safeParse({ action: 'extend_grace', days: 3, reason: 'short' }).success).toBe(false);
  });
});

describe('data states', () => {
  it('shows empty and error states', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn(async () => reply(200, { data: [], page: { limit: 15, offset: 0, total: 0 } })),
    );
    wrap(<History />);
    expect(await screen.findByText('Nothing watched yet')).toBeTruthy();
    cleanup();
    vi.stubGlobal(
      'fetch',
      vi.fn(async () => reply(403, { error: { code: 'forbidden', message: 'You do not have permission to do this', requestId: 'r' } })),
    );
    wrap(<SupportUser id="x" />);
    expect(await screen.findByRole('alert')).toHaveProperty('textContent', expect.stringContaining('permission'));
  });

  it('refreshes once and retries after an expired access token', async () => {
    const calls: string[] = [];
    vi.stubGlobal(
      'fetch',
      vi.fn(async (url: string) => {
        calls.push(url);
        if (url.endsWith('/auth/refresh')) return reply(200, { accessToken: 't' });
        return calls.filter((c) => c === url).length === 1 ? reply(401, { error: { code: 'unauthenticated', message: 'x' } }) : reply(200, { ok: true });
      }),
    );
    await Promise.all([api('/me/a'), api('/me/b')]);
    await waitFor(() => expect(calls.filter((c) => c.endsWith('/auth/refresh'))).toHaveLength(1));
  });

  it('turns a network failure into a readable error', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn(async () => Promise.reject(new TypeError('failed'))),
    );
    await expect(api('/me/a')).rejects.toMatchObject({ code: 'network_error' });
  });
});
