'use client';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { useState, type FormEvent } from 'react';
import { z } from 'zod';
import { Badge, ErrorBox, Field, formatDate, Load, Page, Pager, planBadge, send, useAction, useApi } from '@/components/ui';

export const titleSchema = z.object({
  slug: z.string().regex(/^[a-z0-9-]{1,80}$/, 'Use lowercase letters, digits and hyphens'),
  name: z.string().trim().min(1, 'Enter a name').max(200),
});

export function Studio() {
  const router = useRouter();
  const [offset, setOffset] = useState(0);
  const [q, setQ] = useState('');
  const [errors, setErrors] = useState<Record<string, string>>({});
  const titles = useApi(`/editor/titles?limit=15&offset=${offset}${q ? `&q=${encodeURIComponent(q)}` : ''}`);
  const create = useAction<object>(
    (body) => send('/editor/titles', { body }),
    (r: any) => router.push(`/studio/${r.id}`),
  );
  function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const values = Object.fromEntries(new FormData(event.currentTarget));
    const parsed = titleSchema.safeParse(values);
    if (!parsed.success) return setErrors(Object.fromEntries(parsed.error.issues.map((i) => [String(i.path[0]), i.message])));
    setErrors({});
    create.mutate({ ...parsed.data, kind: 'movie', minTier: 1 });
  }
  return (
    <Page title="Content studio">
      <form onSubmit={submit} noValidate className="card grid gap-3 md:grid-cols-3">
        <Field label="Name" error={errors.name}>
          {(id) => <input id={id} name="name" className="input" />}
        </Field>
        <Field label="Slug" error={errors.slug}>
          {(id) => <input id={id} name="slug" className="input" />}
        </Field>
        <button className="btn self-end">Create draft title</button>
      </form>
      <ErrorBox error={create.error} />
      <input
        type="search"
        aria-label="Search all titles"
        placeholder="Search all titles"
        className="input max-w-xs"
        value={q}
        onChange={(e) => (setQ(e.target.value), setOffset(0))}
      />
      <Load query={titles} empty={(d: any) => !d.data.length && 'No titles'}>
        {(d: any) => (
          <>
            <table className="table">
              <thead>
                <tr>
                  <th>Title</th>
                  <th>Kind</th>
                  <th>State</th>
                  <th>Media</th>
                  <th>Plan</th>
                  <th>Version</th>
                </tr>
              </thead>
              <tbody>
                {d.data.map((t: any) => (
                  <tr key={t.id}>
                    <td>
                      <Link className="underline" href={`/studio/${t.id}`}>
                        {t.name}
                      </Link>
                    </td>
                    <td>{t.kind}</td>
                    <td>
                      <Badge value={t.status} />
                    </td>
                    <td>{t.assetStatus ? <Badge value={t.assetStatus} /> : '—'}</td>
                    <td>{planBadge(t.minTier)}</td>
                    <td>v{t.version}</td>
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

const localInput = (iso: string | null) => (iso ? new Date(new Date(iso).getTime() - new Date().getTimezoneOffset() * 60000).toISOString().slice(0, 16) : '');
const toIso = (value: FormDataEntryValue | null) => (value ? new Date(String(value)).toISOString() : null);

export function TitleEditor({ id }: { id: string }) {
  const title = useApi(`/editor/titles/${id}`);
  const taxonomy = useApi('/catalog/taxonomy');
  const act = useAction<{ path: string; method?: 'PUT' | 'POST'; body?: object }>(({ path, method, body }) => send(`/editor/titles/${id}${path}`, { method, body }));

  function saveMetadata(event: FormEvent<HTMLFormElement>, t: any) {
    event.preventDefault();
    const f = new FormData(event.currentTarget);
    act.mutate({
      path: '/metadata',
      method: 'PUT',
      body: {
        baseVersion: t.version,
        name: f.get('name'),
        synopsis: f.get('synopsis'),
        releaseYear: Number(f.get('releaseYear')) || null,
        rating: f.get('rating'),
        language: f.get('language'),
        editorialPick: f.get('pick') === 'on',
        categories: f.getAll('categories'),
        genres: f.getAll('genres'),
      },
    });
  }
  function saveWindow(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const f = new FormData(event.currentTarget);
    const startsAt = toIso(f.get('startsAt'));
    if (!startsAt) return;
    act.mutate({ path: '/availability', method: 'PUT', body: { windows: [{ startsAt, endsAt: toIso(f.get('endsAt')) }] } });
  }

  return (
    <Load query={title}>
      {(t: any) => (
        <Page
          title={t.metadata.name}
          actions={
            <div className="flex items-center gap-2">
              <Badge value={t.status} />
              {t.status === 'published' ? (
                <>
                  <Link className="btn-quiet" href={`/titles/${t.slug}`}>
                    Preview
                  </Link>
                  <button className="btn-danger" onClick={() => act.mutate({ path: '/unpublish' })}>
                    Unpublish
                  </button>
                </>
              ) : (
                <button className="btn" onClick={() => act.mutate({ path: '/publish' })}>
                  Publish
                </button>
              )}
            </div>
          }
        >
          <ErrorBox error={act.error} />
          {act.isSuccess && (
            <p role="status" className="text-sm text-emerald-300">
              Saved
            </p>
          )}
          <div className="grid gap-4 lg:grid-cols-2">
            <form key={t.version} onSubmit={(e) => saveMetadata(e, t)} className="card space-y-3">
              <h2 className="font-semibold">Metadata (version {t.version})</h2>
              <Field label="Name">{(i) => <input id={i} name="name" required className="input" defaultValue={t.metadata.name} />}</Field>
              <Field label="Synopsis">{(i) => <textarea id={i} name="synopsis" rows={3} className="input" defaultValue={t.metadata.synopsis} />}</Field>
              <div className="grid grid-cols-3 gap-2">
                <Field label="Year">{(i) => <input id={i} name="releaseYear" type="number" className="input" defaultValue={t.metadata.releaseYear ?? ''} />}</Field>
                <Field label="Rating">
                  {(i) => (
                    <select id={i} name="rating" className="input" defaultValue={t.metadata.rating}>
                      {['U', 'U/A 7+', 'U/A 13+', 'U/A 16+', 'A'].map((r) => (
                        <option key={r}>{r}</option>
                      ))}
                    </select>
                  )}
                </Field>
                <Field label="Language">{(i) => <input id={i} name="language" className="input" defaultValue={t.metadata.language} />}</Field>
              </div>
              {(['categories', 'genres'] as const).map((group) => (
                <fieldset key={group} className="text-sm">
                  <legend className="capitalize text-slate-300">{group}</legend>
                  {taxonomy.data?.[group].map((c: any) => (
                    <label key={c.slug} className="mr-3 inline-flex items-center gap-1">
                      <input type="checkbox" name={group} value={c.slug} defaultChecked={t[group].includes(c.slug)} /> {c.name}
                    </label>
                  ))}
                </fieldset>
              ))}
              <label className="flex items-center gap-2 text-sm">
                <input type="checkbox" name="pick" defaultChecked={t.metadata.editorialPick} /> Editor’s pick
              </label>
              <button className="btn" disabled={!taxonomy.data}>
                Save new version
              </button>
            </form>
            <div className="space-y-4">
              <form key={JSON.stringify(t.windows)} onSubmit={saveWindow} className="card space-y-3">
                <h2 className="font-semibold">Availability window</h2>
                <Field label="Starts">
                  {(i) => <input id={i} name="startsAt" type="datetime-local" required className="input" defaultValue={localInput(t.windows[0]?.startsAt ?? null)} />}
                </Field>
                <Field label="Ends (optional)">
                  {(i) => <input id={i} name="endsAt" type="datetime-local" className="input" defaultValue={localInput(t.windows[0]?.endsAt ?? null)} />}
                </Field>
                <button className="btn">Save window</button>
              </form>
              <div className="card space-y-2">
                <h2 className="font-semibold">Plan requirement</h2>
                <select
                  aria-label="Minimum plan"
                  className="input"
                  value={t.minTier}
                  onChange={(e) => act.mutate({ path: '/requirements', method: 'PUT', body: { minTier: Number(e.target.value) } })}
                >
                  <option value={0}>Free</option>
                  <option value={1}>Basic or higher</option>
                  <option value={2}>Premium only</option>
                </select>
              </div>
              <div className="card text-sm">
                <h2 className="font-semibold">Media</h2>
                {t.assets.length === 0 && <p>No media yet. Media operations uploads it.</p>}
                {t.assets.map((a: any) => (
                  <p key={a.id}>
                    <Badge value={a.status} /> profile v{a.profileVersion} {a.transcoder && `· ${a.transcoder}`} {a.isActive && '· active'}
                  </p>
                ))}
              </div>
              <div className="card text-sm">
                <h2 className="font-semibold">Version history</h2>
                {t.versions.map((v: any) => (
                  <p key={v.version}>
                    v{v.version}: {v.name} — {v.createdBy ?? 'system'}, {formatDate(v.createdAt)}
                  </p>
                ))}
              </div>
            </div>
          </div>
        </Page>
      )}
    </Load>
  );
}
