'use client';
import Link from 'next/link';
import { useState, type FormEvent } from 'react';
import { Badge, ErrorBox, formatDate, formatTime, Load, Page, Pager, send, useAction, useApi } from '@/components/ui';

export function Playlists() {
  const lists = useApi('/me/playlists');
  const [open, setOpen] = useState<string | null>(null);
  const create = useAction<string>((name) => send('/me/playlists', { body: { name } }));
  const remove = useAction<string>(
    (id) => send(`/me/playlists/${id}`, { method: 'DELETE' }),
    () => setOpen(null),
  );
  function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const form = event.currentTarget;
    const name = String(new FormData(form).get('name')).trim();
    if (name) create.mutate(name, { onSuccess: () => form.reset() });
  }
  return (
    <Page title="Playlists">
      <form onSubmit={submit} className="flex gap-2">
        <input name="name" aria-label="New playlist name" placeholder="New playlist name" required maxLength={80} className="input max-w-xs" />
        <button className="btn">Create</button>
      </form>
      <ErrorBox error={create.error ?? remove.error} />
      <Load query={lists} empty={(d: any) => !d.data.length && 'You have no playlists yet'}>
        {(d: any) => (
          <div className="grid gap-3 md:grid-cols-3">
            {d.data.map((l: any) => (
              <div key={l.id} className="card flex items-center justify-between">
                <button className="text-left font-medium underline-offset-4 hover:underline" aria-expanded={open === l.id} onClick={() => setOpen(open === l.id ? null : l.id)}>
                  {l.name} <span className="text-xs text-slate-400">({l.itemCount})</span>
                </button>
                <button className="btn-danger" onClick={() => remove.mutate(l.id)}>
                  Delete
                </button>
              </div>
            ))}
          </div>
        )}
      </Load>
      {open && <Items id={open} />}
    </Page>
  );
}

function Items({ id }: { id: string }) {
  const list = useApi(`/me/playlists/${id}`);
  const remove = useAction<string>((titleId) => send(`/me/playlists/${id}/items/${titleId}`, { method: 'DELETE' }));
  const reorder = useAction<string[]>((titleIds) => send(`/me/playlists/${id}/order`, { method: 'PUT', body: { titleIds } }));
  return (
    <Load query={list} empty={(d: any) => !d.items.length && 'This playlist is empty. Add titles from their detail page'}>
      {(d: any) => (
        <ol className="space-y-2">
          {d.items.map((item: any, index: number) => (
            <li key={item.titleId} className="card flex flex-wrap items-center gap-3">
              <Link href={`/titles/${item.slug}`} className="flex-1">
                {index + 1}. {item.name}
              </Link>
              {!item.available && <Badge value="unavailable" />}
              <button
                className="btn-quiet"
                aria-label={`Move ${item.name} up`}
                disabled={index === 0}
                onClick={() => {
                  const ids = d.items.map((i: any) => i.titleId);
                  [ids[index - 1], ids[index]] = [ids[index], ids[index - 1]];
                  reorder.mutate(ids);
                }}
              >
                ↑
              </button>
              <button className="btn-danger" onClick={() => remove.mutate(item.titleId)}>
                Remove
              </button>
            </li>
          ))}
        </ol>
      )}
    </Load>
  );
}

export function History() {
  const [offset, setOffset] = useState(0);
  const history = useApi(`/me/history?limit=15&offset=${offset}`);
  return (
    <Page title="Watch history">
      <Load query={history} empty={(d: any) => !d.data.length && 'Nothing watched yet'}>
        {(d: any) => (
          <>
            <table className="table">
              <thead>
                <tr>
                  <th>Title</th>
                  <th>Watched to</th>
                  <th>Status</th>
                  <th>Device</th>
                  <th>When</th>
                </tr>
              </thead>
              <tbody>
                {d.data.map((h: any) => (
                  <tr key={h.id}>
                    <td>
                      <Link className="underline" href={`/titles/${h.slug}`}>
                        {h.name}
                      </Link>
                    </td>
                    <td>{formatTime(h.watchedMs)}</td>
                    <td>
                      <Badge value={h.completed ? 'completed' : 'in progress'} />
                    </td>
                    <td>{h.platform}</td>
                    <td>{formatDate(h.watchedAt)}</td>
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
