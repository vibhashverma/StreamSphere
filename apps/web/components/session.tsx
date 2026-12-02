'use client';
import { QueryClient, QueryClientProvider, useQuery } from '@tanstack/react-query';
import Link from 'next/link';
import { usePathname, useRouter } from 'next/navigation';
import { createContext, useContext, useEffect, useState, type ReactNode } from 'react';
import { api, forget, type Me } from '@/services/api';
import { Loading } from './ui';

export function Providers({ children }: { children: ReactNode }) {
  const [client] = useState(() => new QueryClient({ defaultOptions: { queries: { retry: false, refetchOnWindowFocus: false, staleTime: 5000 } } }));
  return <QueryClientProvider client={client}>{children}</QueryClientProvider>;
}

const MeContext = createContext<Me | null>(null);
export const useMe = () => useContext(MeContext)!;

export const NAV: { href: string; label: string; permission?: string }[] = [
  { href: '/', label: 'Home' },
  { href: '/browse', label: 'Browse' },
  { href: '/playlists', label: 'Playlists' },
  { href: '/history', label: 'History' },
  { href: '/studio', label: 'Content studio', permission: 'catalog:write' },
  { href: '/operations', label: 'Media operations', permission: 'media:operate' },
  { href: '/support', label: 'Support', permission: 'subscriptions:read_any' },
  { href: '/analytics', label: 'Analytics', permission: 'analytics:read' },
  { href: '/admin', label: 'Admin', permission: 'admin:manage' },
  { href: '/account', label: 'Account' },
];

/** Navigation follows permissions for convenience only; the API enforces every one of them. */
export const visibleNav = (permissions: string[]) => NAV.filter((n) => !n.permission || permissions.includes(n.permission));

export function Shell({ children }: { children: ReactNode }) {
  const router = useRouter();
  const path = usePathname();
  const me = useQuery<Me, Error>({ queryKey: ['me'], queryFn: () => api<Me>('/auth/me') });
  useEffect(() => {
    if ((me.error as { status?: number } | null)?.status === 401) router.replace('/login');
  }, [me.error, router]);
  if (me.isPending) return <Loading label="Signing you in" />;
  if (me.isError) {
    return (
      <p role="alert" className="p-8 text-center">
        {me.error.message}.{' '}
        <Link className="underline" href="/login">
          Go to sign in
        </Link>
      </p>
    );
  }
  const required = NAV.find((n) => n.permission && path.startsWith(n.href))?.permission;
  const allowed = !required || me.data.permissions.includes(required);
  async function signOut() {
    await api('/auth/logout', { method: 'POST' }).catch(() => undefined);
    forget();
    window.location.assign('/login');
  }
  return (
    <MeContext.Provider value={me.data}>
      <a href="#main" className="sr-only focus:not-sr-only focus:absolute focus:bg-sky-500 focus:p-2 focus:text-black">
        Skip to content
      </a>
      <header className="border-b border-slate-800 bg-slate-900/80">
        <div className="mx-auto flex max-w-6xl flex-wrap items-center gap-x-5 gap-y-2 px-4 py-3">
          <Link href="/" className="text-lg font-bold text-sky-400">
            StreamSphere
          </Link>
          <nav aria-label="Main" className="flex flex-1 flex-wrap gap-x-4 gap-y-1 text-sm">
            {visibleNav(me.data.permissions).map((n) => (
              <Link key={n.href} href={n.href} aria-current={path === n.href ? 'page' : undefined} className="text-slate-300 hover:text-white aria-[current=page]:text-sky-400">
                {n.label}
              </Link>
            ))}
          </nav>
          <span className="text-xs text-slate-400">
            {me.data.displayName} · {me.data.roles.join(', ')}
          </span>
          <button className="btn-quiet" onClick={signOut}>
            Sign out
          </button>
        </div>
      </header>
      <main id="main" className="mx-auto max-w-6xl px-4 py-8">
        {allowed ? (
          children
        ) : (
          <p role="alert" className="card">
            You do not have access to this page.
          </p>
        )}
      </main>
    </MeContext.Provider>
  );
}
