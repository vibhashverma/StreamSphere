'use client';
import { useState, type FormEvent } from 'react';
import { Badge, ErrorBox, Field, formatDate, Load, money, Page, Pager, send, useAction, useApi } from '@/components/ui';
import { api } from '@/services/api';
import { ROLES } from '@streamsphere/shared';

/** Protected operations ask for the password again and send the short-lived step-up token. */
function useProtected() {
  const [password, setPassword] = useState('');
  const [reasonText, setReason] = useState('');
  const action = useAction<{ path: string; method: 'PUT' | 'PATCH'; body: object }>(async ({ path, method, body }) => {
    const step = await api('/auth/step-up', { method: 'POST', body: { password } });
    await send(path, { method, body: { ...body, reason: reasonText }, headers: { 'x-step-up': step.stepUpToken } });
  });
  const form = (
    <fieldset className="card grid gap-3 md:grid-cols-2">
      <legend className="px-1 text-sm font-semibold">Confirm protected changes</legend>
      <Field label="Your password">
        {(i) => <input id={i} type="password" className="input" value={password} onChange={(e) => setPassword(e.target.value)} autoComplete="current-password" />}
      </Field>
      <Field label="Reason (recorded in the audit log)">{(i) => <input id={i} className="input" value={reasonText} onChange={(e) => setReason(e.target.value)} />}</Field>
      <div className="md:col-span-2">
        <ErrorBox error={action.error} />
        {action.isSuccess && (
          <p role="status" className="text-sm text-emerald-300">
            Change applied
          </p>
        )}
      </div>
    </fieldset>
  );
  return { action, form };
}

function Users() {
  const [offset, setOffset] = useState(0);
  const [q, setQ] = useState('');
  const users = useApi(`/admin/users?limit=10&offset=${offset}&q=${encodeURIComponent(q)}`);
  const { action, form } = useProtected();
  return (
    <div className="space-y-3">
      {form}
      <input type="search" aria-label="Search users" placeholder="Search users" className="input max-w-xs" value={q} onChange={(e) => (setQ(e.target.value), setOffset(0))} />
      <Load query={users}>
        {(d: any) => (
          <>
            <table className="table">
              <thead>
                <tr>
                  <th>User</th>
                  <th>Roles</th>
                  <th>Status</th>
                  <th>Change</th>
                </tr>
              </thead>
              <tbody>
                {d.data.map((u: any) => (
                  <tr key={u.id}>
                    <td>
                      {u.displayName}
                      <br />
                      <span className="text-xs text-slate-400">{u.email}</span>
                    </td>
                    <td>{u.roles.join(', ')}</td>
                    <td>
                      <Badge value={u.status} />
                    </td>
                    <td className="space-x-1">
                      <select
                        aria-label={`Add a role to ${u.displayName}`}
                        className="input w-auto"
                        value=""
                        onChange={(e) =>
                          e.target.value && action.mutate({ path: `/admin/users/${u.id}/roles`, method: 'PUT', body: { roles: [...new Set(['viewer', e.target.value])] } })
                        }
                      >
                        <option value="">Set role…</option>
                        {ROLES.map((r) => (
                          <option key={r} value={r}>
                            {r}
                          </option>
                        ))}
                      </select>
                      <button
                        className="btn-danger"
                        onClick={() => action.mutate({ path: `/admin/users/${u.id}/status`, method: 'PUT', body: { status: u.status === 'active' ? 'disabled' : 'active' } })}
                      >
                        {u.status === 'active' ? 'Disable' : 'Enable'}
                      </button>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
            <Pager page={d.page} onChange={setOffset} />
          </>
        )}
      </Load>
    </div>
  );
}

function Plans() {
  const plans = useApi('/plans');
  const policies = useApi('/admin/device-policies');
  const { action, form } = useProtected();
  function save(event: FormEvent<HTMLFormElement>, id: string) {
    event.preventDefault();
    const body = Object.fromEntries([...new FormData(event.currentTarget)].map(([k, v]) => [k, Number(v)]));
    action.mutate({ path: `/admin/device-policies/${id}`, method: 'PUT', body });
  }
  return (
    <div className="space-y-3">
      {form}
      <p className="text-sm">{plans.data?.data.map((p: any) => `${p.name}: ${money(p.priceMinor, p.currency)}`).join(' · ')}</p>
      <Load query={policies}>
        {(d: any) =>
          d.data.map((p: any) => (
            <form key={p.id} onSubmit={(e) => save(e, p.id)} className="card grid gap-2 md:grid-cols-6">
              <strong className="self-center">{p.plan}</strong>
              {(
                [
                  ['maxDevices', 'Devices'],
                  ['maxStreams', 'Streams'],
                  ['sessionTimeoutSeconds', 'Timeout (s)'],
                  ['heartbeatSeconds', 'Heartbeat (s)'],
                ] as const
              ).map(([name, label]) => (
                <Field key={name} label={label}>
                  {(i) => <input id={i} name={name} type="number" className="input" defaultValue={p[name]} />}
                </Field>
              ))}
              <button className="btn self-end">Save</button>
            </form>
          ))
        }
      </Load>
    </div>
  );
}

function Audit() {
  const [offset, setOffset] = useState(0);
  const log = useApi(`/admin/audit?limit=20&offset=${offset}`);
  return (
    <Load query={log} empty={(d: any) => !d.data.length && 'No audit entries'}>
      {(d: any) => (
        <>
          <table className="table">
            <thead>
              <tr>
                <th>When</th>
                <th>Who</th>
                <th>Action</th>
                <th>Entity</th>
                <th>Reason</th>
              </tr>
            </thead>
            <tbody>
              {d.data.map((a: any) => (
                <tr key={a.id}>
                  <td>{formatDate(a.at)}</td>
                  <td>{a.actor ?? 'system'}</td>
                  <td>{a.action}</td>
                  <td>{a.entityType}</td>
                  <td>{a.reason}</td>
                </tr>
              ))}
            </tbody>
          </table>
          <Pager page={d.page} onChange={setOffset} />
        </>
      )}
    </Load>
  );
}

function Overview() {
  const overview = useApi('/admin/overview', { refetchInterval: 5000 });
  return (
    <Load query={overview}>
      {(d: any) => (
        <div className="space-y-4">
          <dl className="grid gap-3 md:grid-cols-4">
            {Object.entries(d.counts).map(([k, v]) => (
              <div key={k} className="card">
                <dt className="text-xs uppercase text-slate-400">{k.replace(/([A-Z])/g, ' $1')}</dt>
                <dd className="text-2xl font-bold">{String(v)}</dd>
              </div>
            ))}
          </dl>
          <div className="card text-sm">
            <p>
              Storage: <Badge value={d.dependencies.storage ? 'ready' : 'failed'} /> · Cache: {d.dependencies.cache.kind}
            </p>
            <p>
              Integrations:{' '}
              {Object.entries(d.integrations)
                .map(([k, v]) => `${k}: ${v}`)
                .join(' · ')}
            </p>
            <a className="underline" href="/api/v1/docs/">
              API documentation (Swagger UI)
            </a>
          </div>
        </div>
      )}
    </Load>
  );
}

export function Admin() {
  const tabs = { Overview, Users, 'Plans and devices': Plans, 'Audit log': Audit };
  const [tab, setTab] = useState<keyof typeof tabs>('Overview');
  const Active = tabs[tab];
  return (
    <Page title="Administration">
      <div role="tablist" className="flex flex-wrap gap-2">
        {(Object.keys(tabs) as (keyof typeof tabs)[]).map((name) => (
          <button key={name} role="tab" aria-selected={tab === name} className={tab === name ? 'btn' : 'btn-quiet'} onClick={() => setTab(name)}>
            {name}
          </button>
        ))}
      </div>
      <Active />
    </Page>
  );
}

export function Analytics() {
  const [days, setDays] = useState(30);
  const data = useApi(`/analytics/viewing?days=${days}`);
  return (
    <Page
      title="Viewing analytics"
      actions={
        <select aria-label="Period" className="input w-auto" value={days} onChange={(e) => setDays(Number(e.target.value))}>
          <option value={7}>7 days</option>
          <option value={30}>30 days</option>
          <option value={365}>1 year</option>
        </select>
      }
    >
      <Load query={data} empty={(d: any) => !d.views && 'No views in this period'}>
        {(d: any) => (
          <>
            <dl className="grid gap-3 md:grid-cols-4">
              {(
                [
                  ['Views', d.views],
                  ['Unique viewers', d.uniqueViewers],
                  ['Watch time (min)', d.watchTimeMinutes],
                  ['Completion rate', `${Math.round(d.completionRate * 100)}%`],
                ] as const
              ).map(([k, v]) => (
                <div key={k} className="card">
                  <dt className="text-xs uppercase text-slate-400">{k}</dt>
                  <dd className="text-2xl font-bold">{v}</dd>
                </div>
              ))}
            </dl>
            <h2 className="font-semibold">Top titles</h2>
            <table className="table">
              <thead>
                <tr>
                  <th>Title</th>
                  <th>Views</th>
                  <th>Watch time (min)</th>
                  <th>Completion</th>
                </tr>
              </thead>
              <tbody>
                {d.topTitles.map((t: any) => (
                  <tr key={t.titleId}>
                    <td>{t.title}</td>
                    <td>{t.views}</td>
                    <td>{t.watchTimeMinutes}</td>
                    <td>{Math.round(t.completionRate * 100)}%</td>
                  </tr>
                ))}
              </tbody>
            </table>
            <h2 className="font-semibold">Device mix</h2>
            {Object.entries(d.deviceMix as Record<string, number>).map(([platform, count]) => (
              <p key={platform} className="flex items-center gap-3 text-sm">
                <span className="w-16">{platform}</span>
                <meter className="w-64" min={0} max={d.views} value={count}>
                  {count}
                </meter>
                {count}
              </p>
            ))}
          </>
        )}
      </Load>
    </Page>
  );
}
