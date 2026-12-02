'use client';
import { useRouter } from 'next/navigation';
import { Badge, ErrorBox, formatDate, Load, money, Page, send, useAction, useApi } from '@/components/ui';

export function Account() {
  const router = useRouter();
  const plans = useApi('/plans');
  const mine = useApi('/me/subscription');
  const devices = useApi('/me/devices');
  const sessions = useApi('/me/sessions', { refetchInterval: 8000 });
  const notes = useApi('/me/notifications?limit=8');
  const checkout = useAction<{ path: string; body?: object }>(
    ({ path, body }) => send(path, { body }),
    (r: any) => r?.paymentRef && router.push(`/account/checkout/${r.paymentRef}`),
  );
  const remove = useAction<string>((path) => send(path, { method: 'DELETE' }));
  const sub = mine.data?.subscription;
  const live = sub && ['active', 'grace'].includes(sub.status);
  return (
    <Page title="Account">
      <ErrorBox error={checkout.error ?? remove.error} />
      <section className="card space-y-3" aria-label="Subscription">
        <h2 className="font-semibold">Subscription</h2>
        <Load query={mine}>
          {() =>
            sub ? (
              <>
                <p>
                  {sub.planName} <Badge value={sub.status} /> · {money(sub.priceMinor, sub.currency)}
                </p>
                <p className="text-sm text-slate-400">
                  {sub.status === 'grace' ? `Grace period until ${formatDate(sub.graceUntil)}` : `Current period ends ${formatDate(sub.currentPeriodEnd)}`}
                  {sub.cancelAtPeriodEnd && ' · will cancel at period end'}
                </p>
                {live && (
                  <div className="flex flex-wrap gap-2">
                    <button className="btn" onClick={() => checkout.mutate({ path: '/subscriptions/renew' })}>
                      Renew
                    </button>
                    {sub.cancelAtPeriodEnd ? (
                      <button className="btn-quiet" onClick={() => checkout.mutate({ path: '/subscriptions/resume' })}>
                        Keep subscription
                      </button>
                    ) : (
                      <button className="btn-quiet" onClick={() => checkout.mutate({ path: '/subscriptions/cancel', body: { immediately: false } })}>
                        Cancel at period end
                      </button>
                    )}
                    <button
                      className="btn-danger"
                      onClick={() => window.confirm('End access now?') && checkout.mutate({ path: '/subscriptions/cancel', body: { immediately: true } })}
                    >
                      Cancel now
                    </button>
                  </div>
                )}
              </>
            ) : (
              <p>You have no subscription.</p>
            )
          }
        </Load>
        {!live && (
          <div className="grid gap-3 md:grid-cols-2">
            {plans.data?.data.map((p: any) => (
              <div key={p.id} className="card">
                <h3 className="font-semibold">{p.name}</h3>
                <p>
                  {money(p.priceMinor, p.currency)} / {p.periodDays} days
                </p>
                <p className="text-sm text-slate-400">
                  {p.maxStreams} stream(s), {p.maxDevices} devices
                </p>
                <button className="btn mt-2" onClick={() => checkout.mutate({ path: '/subscriptions/checkout', body: { planCode: p.code } })}>
                  Choose {p.name}
                </button>
              </div>
            ))}
          </div>
        )}
      </section>
      <section className="card space-y-2" aria-label="Active playback">
        <h2 className="font-semibold">Playing now</h2>
        <Load query={sessions} empty={(d: any) => !d.data.length && 'Nothing is playing'}>
          {(d: any) =>
            d.data.map((s: any) => (
              <p key={s.id} className="flex justify-between gap-2 text-sm">
                <span>
                  {s.title} on {s.device}
                </span>
                <button className="btn-danger" onClick={() => remove.mutate(`/playback/sessions/${s.id}`)}>
                  Stop
                </button>
              </p>
            ))
          }
        </Load>
      </section>
      <section className="card space-y-2" aria-label="Devices">
        <h2 className="font-semibold">Devices</h2>
        <Load query={devices}>
          {(d: any) => (
            <table className="table">
              <thead>
                <tr>
                  <th>Device</th>
                  <th>Last seen</th>
                  <th>Counts to limit</th>
                  <th></th>
                </tr>
              </thead>
              <tbody>
                {d.data.map((dev: any) => (
                  <tr key={dev.id}>
                    <td>
                      {dev.name} {dev.current && <Badge value="this device" />}
                    </td>
                    <td>{formatDate(dev.lastSeenAt)}</td>
                    <td>{dev.countsTowardsLimit ? 'Yes' : 'No'}</td>
                    <td>
                      {!dev.current && (
                        <button className="btn-danger" onClick={() => remove.mutate(`/me/devices/${dev.id}`)}>
                          Sign out
                        </button>
                      )}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          )}
        </Load>
      </section>
      <section className="card space-y-2" aria-label="Notifications">
        <div className="flex justify-between">
          <h2 className="font-semibold">Notifications</h2>
          <button className="btn-quiet" onClick={() => checkout.mutate({ path: '/me/notifications/read' })}>
            Mark all read
          </button>
        </div>
        <Load query={notes} empty={(d: any) => !d.data.length && 'No notifications'}>
          {(d: any) =>
            d.data.map((n: any) => (
              <p key={n.id} className={`text-sm ${n.readAt ? 'text-slate-500' : ''}`}>
                {n.title}: {n.body} <span className="text-xs text-slate-500">{formatDate(n.createdAt)}</span>
              </p>
            ))
          }
        </Load>
      </section>
    </Page>
  );
}

export function Checkout({ paymentRef }: { paymentRef: string }) {
  const router = useRouter();
  const pay = useAction<'succeed' | 'fail'>(
    (outcome) => send(`/sandbox/payments/${paymentRef}/complete`, { body: { outcome } }),
    () => router.push('/account'),
  );
  return (
    <Page title="Payment sandbox">
      <div className="card max-w-md space-y-3">
        <p className="rounded bg-amber-950 p-2 text-sm text-amber-200">This is a mock payment provider. No money moves and no card details are asked for or stored.</p>
        <p className="text-sm">Choose the outcome the sandbox should report through its signed webhook.</p>
        <ErrorBox error={pay.error} />
        <div className="flex gap-3">
          <button className="btn" disabled={pay.isPending} onClick={() => pay.mutate('succeed')}>
            Simulate successful payment
          </button>
          <button className="btn-danger" disabled={pay.isPending} onClick={() => pay.mutate('fail')}>
            Simulate failure
          </button>
        </div>
      </div>
    </Page>
  );
}
