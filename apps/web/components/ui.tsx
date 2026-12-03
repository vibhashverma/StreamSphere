'use client';
import { useMutation, useQuery, useQueryClient, type UseQueryResult } from '@tanstack/react-query';
import Link from 'next/link';
import { useId, type ReactNode } from 'react';
import { api, type Options } from '@/services/api';

export function useApi<T = any>(path: string | null, extra: { refetchInterval?: number } = {}) {
  return useQuery<T, Error>({ queryKey: [path], queryFn: () => api<T>(path!), enabled: path !== null, ...extra });
}

/** A mutation that refreshes every query on success. */
export function useAction<V = void>(run: (value: V) => Promise<unknown>, onDone?: (result: any) => void) {
  const client = useQueryClient();
  return useMutation({
    mutationFn: run,
    onSuccess: async (result) => {
      await client.invalidateQueries();
      onDone?.(result);
    },
  });
}
/** A write request. POST unless a method is given; an explicitly `undefined` method must not turn it into a GET. */
export const send = (path: string, options: Options = {}) => api(path, { ...options, method: options.method ?? 'POST' });

export const Loading = ({ label = 'Loading' }: { label?: string }) => (
  <p role="status" className="animate-pulse py-8 text-center text-slate-400">
    {label}…
  </p>
);

export function ErrorBox({ error, onRetry }: { error: Error | null | undefined; onRetry?: () => void }) {
  if (!error) return null;
  const details = (error as { details?: { field?: string; message?: string }[] }).details;
  return (
    <div role="alert" className="rounded-md border border-rose-800 bg-rose-950/60 p-3 text-sm text-rose-200">
      <p>{error.message}</p>
      {Array.isArray(details) && details[0]?.message && (
        <ul className="mt-1 list-inside list-disc">
          {details.map((d, i) => (
            <li key={i}>
              {d.field}: {d.message}
            </li>
          ))}
        </ul>
      )}
      {onRetry && (
        <button className="btn-quiet mt-2" onClick={onRetry}>
          Try again
        </button>
      )}
    </div>
  );
}

/** Loading, error and empty states in one place. */
export function Load<T>({ query, empty, children }: { query: UseQueryResult<T, Error>; empty?: (data: T) => string | false; children: (data: T) => ReactNode }) {
  if (query.isPending) return <Loading />;
  if (query.isError) return <ErrorBox error={query.error} onRetry={() => void query.refetch()} />;
  const message = empty?.(query.data);
  if (message) return <p className="card text-center text-slate-400">{message}</p>;
  return <>{children(query.data)}</>;
}

export function Page({ title, actions, children }: { title: string; actions?: ReactNode; children: ReactNode }) {
  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <h1 className="text-2xl font-bold">{title}</h1>
        {actions}
      </div>
      {children}
    </div>
  );
}

export function Field({ label, error, children }: { label: string; error?: string; children: (id: string) => ReactNode }) {
  const id = useId();
  return (
    <div className="space-y-1">
      <label htmlFor={id} className="block text-sm text-slate-300">
        {label}
      </label>
      {children(id)}
      {error && (
        <p role="alert" className="text-xs text-rose-300">
          {error}
        </p>
      )}
    </div>
  );
}

const TONES: Record<string, string> = {
  active: 'bg-emerald-900 text-emerald-200',
  ready: 'bg-emerald-900 text-emerald-200',
  published: 'bg-emerald-900 text-emerald-200',
  succeeded: 'bg-emerald-900 text-emerald-200',
  grace: 'bg-amber-900 text-amber-200',
  processing: 'bg-amber-900 text-amber-200',
  running: 'bg-amber-900 text-amber-200',
  queued: 'bg-amber-900 text-amber-200',
  pending: 'bg-amber-900 text-amber-200',
  authorized: 'bg-amber-900 text-amber-200',
  failed: 'bg-rose-900 text-rose-200',
  dead: 'bg-rose-900 text-rose-200',
  revoked: 'bg-rose-900 text-rose-200',
  expired: 'bg-rose-900 text-rose-200',
  refunded: 'bg-rose-900 text-rose-200',
};
export const Badge = ({ value }: { value: string }) => (
  <span className={`inline-block rounded-full px-2 py-0.5 text-xs font-medium ${TONES[value] ?? 'bg-slate-800 text-slate-300'}`}>{value}</span>
);

export function Pager({ page, onChange }: { page: { limit: number; offset: number; total: number }; onChange: (offset: number) => void }) {
  if (page.total <= page.limit) return null;
  return (
    <nav aria-label="Pagination" className="flex items-center gap-3 text-sm">
      <button className="btn-quiet" disabled={page.offset === 0} onClick={() => onChange(Math.max(page.offset - page.limit, 0))}>
        Previous
      </button>
      <span>
        {page.offset + 1}–{Math.min(page.offset + page.limit, page.total)} of {page.total}
      </span>
      <button className="btn-quiet" disabled={page.offset + page.limit >= page.total} onClick={() => onChange(page.offset + page.limit)}>
        Next
      </button>
    </nav>
  );
}

export const planBadge = (tier: number) => (tier === 0 ? 'Free' : tier === 1 ? 'Basic' : 'Premium');

export function TitleCard({ title, note }: { title: any; note?: string }) {
  return (
    <Link href={`/titles/${title.slug}`} className="group block w-56 shrink-0 space-y-1">
      <div className="relative aspect-video overflow-hidden rounded-lg bg-slate-800">
        {title.thumbnails?.[1] ? (
          <img src={title.thumbnails[1]} alt="" className="h-full w-full object-cover transition group-hover:scale-105" />
        ) : (
          <span aria-hidden="true" className="flex h-full items-center justify-center px-3 text-center text-sm font-semibold text-slate-400">
            {title.name}
          </span>
        )}
        <span className="absolute right-1 top-1 rounded bg-black/70 px-1.5 text-xs">{planBadge(title.minTier)}</span>
      </div>
      <p className="truncate text-sm font-medium">{title.name}</p>
      {note && <p className="truncate text-xs text-slate-400">{note}</p>}
    </Link>
  );
}

export const formatTime = (ms: number) => `${Math.floor(ms / 60000)}:${String(Math.floor(ms / 1000) % 60).padStart(2, '0')}`;
export const formatDate = (value: string | null | undefined) => (value ? new Date(value).toLocaleString() : '—');
export const money = (minor: number, currency: string) => new Intl.NumberFormat(undefined, { style: 'currency', currency }).format(minor / 100);
