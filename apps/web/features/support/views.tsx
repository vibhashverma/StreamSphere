'use client';
import Link from 'next/link';
import { useState, type FormEvent } from 'react';
import { z } from 'zod';
import { Badge, ErrorBox, Field, formatDate, Load, Page, Pager, send, useAction, useApi } from '@/components/ui';

export function SupportSearch() {
  const [q, setQ] = useState('');
  const [offset, setOffset] = useState(0);
  const users = useApi(`/support/users?limit=15&offset=${offset}&q=${encodeURIComponent(q)}`);
  return (
    <Page title="Subscription support">
      <input
        type="search"
        aria-label="Search customers"
        placeholder="Search by e-mail or name"
        className="input max-w-sm"
        value={q}
        onChange={(e) => (setQ(e.target.value), setOffset(0))}
      />
      <Load query={users} empty={(d: any) => !d.data.length && 'No matching customers'}>
        {(d: any) => (
          <>
            <table className="table">
              <thead>
                <tr>
                  <th>Customer</th>
                  <th>E-mail</th>
                  <th>Subscription</th>
                </tr>
              </thead>
              <tbody>
                {d.data.map((u: any) => (
                  <tr key={u.id}>
                    <td>
                      <Link className="underline" href={`/support/${u.id}`}>
                        {u.displayName}
                      </Link>
                    </td>
                    <td>{u.email}</td>
                    <td>{u.subscriptionStatus ? <Badge value={u.subscriptionStatus} /> : 'none'}</td>
                  </tr>
                ))}
              </tbody>
            </table>
            <Pager page={d.page} onChange={setOffset} />
          </>
        )}
      </Load>
    </Page>
  );
}

export const supportSchema = z.object({
  action: z.enum(['extend_grace', 'revoke_sessions', 'resync_entitlements']),
  days: z.coerce.number().int().min(1).max(14),
  reason: z.string().trim().min(10, 'Give a reason of at least 10 characters').max(500),
});

export function SupportUser({ id }: { id: string }) {
  const detail = useApi(`/support/users/${id}`);
  const [errors, setErrors] = useState<Record<string, string>>({});
  const act = useAction<object>((body) => send(`/support/users/${id}/actions`, { body }));
  const simulate = useAction<{ sub: string; event: string }>(({ sub, event }) => send(`/sandbox/subscriptions/${sub}/simulate`, { body: { event } }));
  function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const parsed = supportSchema.safeParse(Object.fromEntries(new FormData(event.currentTarget)));
    if (!parsed.success) return setErrors(Object.fromEntries(parsed.error.issues.map((i) => [String(i.path[0]), i.message])));
    setErrors({});
    const { action, days, reason } = parsed.data;
    act.mutate({ action, reason, ...(action === 'extend_grace' && { days }) });
  }
  return (
    <Load query={detail}>
      {(d: any) => (
        <Page
          title={d.user.displayName}
          actions={
            <span>
              Entitled tier: <Badge value={String(d.entitledTier)} />
            </span>
          }
        >
          <p className="text-sm text-slate-400">{d.user.email} · no payment card data is stored</p>
          <div className="grid gap-4 lg:grid-cols-2">
            <section className="card space-y-2" aria-label="Subscriptions">
              <h2 className="font-semibold">Subscriptions</h2>
              {d.subscriptions.length === 0 && <p className="text-sm">None</p>}
              {d.subscriptions.map((s: any) => (
                <div key={s.id} className="text-sm">
                  <p>
                    {s.plan} <Badge value={s.status} /> ends {formatDate(s.graceUntil ?? s.currentPeriodEnd)}
                  </p>
                  {['active', 'grace'].includes(s.status) && (
                    <p className="mt-1 flex flex-wrap gap-1">
                      <span className="text-amber-300">Sandbox:</span>
                      {['lapse', 'renewal_failed', 'refund'].map((e) => (
                        <button key={e} className="btn-quiet" onClick={() => simulate.mutate({ sub: s.id, event: e })}>
                          Simulate {e.replace('_', ' ')}
                        </button>
                      ))}
                    </p>
                  )}
                </div>
              ))}
            </section>
            <form onSubmit={submit} noValidate className="card space-y-3">
              <h2 className="font-semibold">Support action (audited)</h2>
              <Field label="Action">
                {(i) => (
                  <select id={i} name="action" className="input">
                    <option value="extend_grace">Extend grace period</option>
                    <option value="revoke_sessions">Stop all playback sessions</option>
                    <option value="resync_entitlements">Rebuild entitlements</option>
                  </select>
                )}
              </Field>
              <Field label="Days (grace only)" error={errors.days}>
                {(i) => <input id={i} name="days" type="number" min={1} max={14} defaultValue={3} className="input" />}
              </Field>
              <Field label="Reason" error={errors.reason}>
                {(i) => <textarea id={i} name="reason" rows={2} className="input" />}
              </Field>
              <button className="btn">Apply</button>
              {act.isSuccess && (
                <p role="status" className="text-sm text-emerald-300">
                  Action applied and recorded
                </p>
              )}
              <ErrorBox error={act.error ?? simulate.error} />
            </form>
          </div>
          <section aria-label="Timeline">
            <h2 className="font-semibold">Subscription and entitlement timeline</h2>
            <table className="table">
              <thead>
                <tr>
                  <th>When</th>
                  <th>Event</th>
                  <th>Change</th>
                </tr>
              </thead>
              <tbody>
                {d.timeline.map((e: any) => (
                  <tr key={e.id}>
                    <td>{formatDate(e.at)}</td>
                    <td>{e.type}</td>
                    <td>
                      {e.from ?? '—'} → {e.to}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </section>
          <section aria-label="Sessions">
            <h2 className="font-semibold">Playback sessions</h2>
            <table className="table">
              <thead>
                <tr>
                  <th>Started</th>
                  <th>Device</th>
                  <th>State</th>
                  <th>Reason</th>
                </tr>
              </thead>
              <tbody>
                {d.sessions.map((s: any) => (
                  <tr key={s.id}>
                    <td>{formatDate(s.startedAt)}</td>
                    <td>{s.device}</td>
                    <td>
                      <Badge value={s.status} />
                    </td>
                    <td>{s.endReason}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </section>
          <section aria-label="Support history" className="card text-sm">
            <h2 className="font-semibold">Previous support actions</h2>
            {d.actions.length === 0 && <p>None</p>}
            {d.actions.map((a: any, i: number) => (
              <p key={i}>
                {formatDate(a.at)} · {a.action} · “{a.reason}”
              </p>
            ))}
          </section>
        </Page>
      )}
    </Load>
  );
}
