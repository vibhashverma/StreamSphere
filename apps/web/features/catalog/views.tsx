'use client';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { useState } from 'react';
import { ErrorBox, formatDate, formatTime, Load, Page, Pager, planBadge, send, TitleCard, useAction, useApi } from '@/components/ui';

const Rail = ({ name, children }: { name: string; children: React.ReactNode }) => (
  <section aria-label={name} className="space-y-2">
    <h2 className="text-lg font-semibold">{name}</h2>
    <div className="flex gap-4 overflow-x-auto pb-2">{children}</div>
  </section>
);

export function Home() {
  const home = useApi('/catalog/home');
  const resume = useApi('/me/continue-watching');
  const recommended = useApi('/me/recommendations');
  return (
    <Page title="Home">
      {resume.data?.data.length > 0 && (
        <Rail name="Continue watching">
          {resume.data.data.map((r: any) => (
            <Link key={r.titleId} href={`/watch/${r.titleId}`} className="card w-56 shrink-0">
              <p className="truncate font-medium">{r.name}</p>
              <p className="text-xs text-slate-400">
                {formatTime(r.positionMs)} of {formatTime(r.durationMs)}
              </p>
              <progress className="mt-2 h-1 w-full" value={r.positionMs} max={r.durationMs} aria-label={`Progress in ${r.name}`} />
            </Link>
          ))}
        </Rail>
      )}
      <Load query={recommended} empty={(d: any) => !d.data.length && 'No suggestions yet'}>
        {(d: any) => (
          <Rail name={d.strategy === 'cold_start' ? 'Popular picks for new viewers' : 'Recommended for you'}>
            {d.data.map((t: any) => (
              <TitleCard key={t.id} title={t} note={t.reasons.join(' · ')} />
            ))}
          </Rail>
        )}
      </Load>
      {recommended.data && recommended.data.source !== 'service' && <p className="text-xs text-amber-300">Personalised ranking is temporarily unavailable; showing a fallback.</p>}
      <Load query={home} empty={(d: any) => !d.rails[0].titles.length && 'The catalog is empty'}>
        {(d: any) => (
          <>
            {d.rails.map((rail: any) => (
              <Rail key={rail.slug} name={rail.name}>
                {rail.titles.map((t: any) => (
                  <TitleCard key={t.id} title={t} />
                ))}
              </Rail>
            ))}
          </>
        )}
      </Load>
    </Page>
  );
}

export function Browse({ category: fixed }: { category?: string }) {
  const [q, setQ] = useState('');
  const [category, setCategory] = useState(fixed ?? '');
  const [genre, setGenre] = useState('');
  const [offset, setOffset] = useState(0);
  const taxonomy = useApi('/catalog/taxonomy');
  const params = new URLSearchParams({ limit: '12', offset: String(offset), ...(q.trim() && { q: q.trim() }), ...(category && { category }), ...(genre && { genre }) });
  const titles = useApi(`/catalog/titles?${params}`);
  const select = (label: string, value: string, set: (v: string) => void, options: any[] = []) => (
    <select aria-label={label} className="input w-auto" value={value} onChange={(e) => (set(e.target.value), setOffset(0))}>
      <option value="">All {label.toLowerCase()}</option>
      {options.map((o) => (
        <option key={o.slug} value={o.slug}>
          {o.name}
        </option>
      ))}
    </select>
  );
  const heading = fixed ? (taxonomy.data?.categories.find((c: any) => c.slug === fixed)?.name ?? 'Category') : 'Browse';
  return (
    <Page title={heading}>
      <div role="search" className="flex flex-wrap gap-3">
        <input
          type="search"
          aria-label="Search titles"
          placeholder="Search titles"
          maxLength={100}
          className="input max-w-xs"
          value={q}
          onChange={(e) => (setQ(e.target.value), setOffset(0))}
        />
        {select('Categories', category, setCategory, taxonomy.data?.categories)}
        {select('Genres', genre, setGenre, taxonomy.data?.genres)}
      </div>
      {!fixed && (
        <p className="flex flex-wrap gap-2 text-sm">
          {taxonomy.data?.categories.map((c: any) => (
            <Link key={c.slug} className="btn-quiet" href={`/categories/${c.slug}`}>
              {c.name}
            </Link>
          ))}
        </p>
      )}
      <Load query={titles} empty={(d: any) => !d.data.length && 'No titles match your search'}>
        {(d: any) => (
          <>
            <div className="flex flex-wrap gap-4">
              {d.data.map((t: any) => (
                <TitleCard key={t.id} title={t} />
              ))}
            </div>
            <Pager page={d.page} onChange={setOffset} />
          </>
        )}
      </Load>
    </Page>
  );
}

function AddToPlaylist({ titleId }: { titleId: string }) {
  const lists = useApi('/me/playlists');
  const [chosen, setChosen] = useState('');
  const add = useAction<void>(async () => {
    let id = chosen || lists.data?.data[0]?.id;
    id ??= ((await send('/me/playlists', { body: { name: 'My list' } })) as { id: string }).id;
    await send(`/me/playlists/${id}/items`, { body: { titleId } });
  });
  return (
    <div className="flex flex-wrap items-center gap-2">
      <select aria-label="Playlist" className="input w-auto" value={chosen} onChange={(e) => setChosen(e.target.value)}>
        {lists.data?.data.map((l: any) => (
          <option key={l.id} value={l.id}>
            {l.name}
          </option>
        ))}
        {!lists.data?.data.length && <option value="">New list</option>}
      </select>
      <button className="btn-quiet" onClick={() => add.mutate()} disabled={add.isPending}>
        Add to playlist
      </button>
      {add.isSuccess && (
        <span role="status" className="text-sm text-emerald-300">
          Added
        </span>
      )}
      <ErrorBox error={add.error} />
    </div>
  );
}

export function TitleDetail({ slug }: { slug: string }) {
  const title = useApi(`/catalog/titles/${encodeURIComponent(slug)}`);
  const router = useRouter();
  return (
    <Load query={title}>
      {(t: any) => (
        <Page title={t.name}>
          <div className="grid gap-6 md:grid-cols-2">
            <div className="aspect-video overflow-hidden rounded-xl bg-slate-800">
              {t.thumbnails[1] && <img src={t.thumbnails[1]} alt={`Still from ${t.name}`} className="h-full w-full object-cover" />}
            </div>
            <div className="space-y-3">
              <p className="text-sm text-slate-400">
                {t.releaseYear} · {t.rating} · {t.language.toUpperCase()} {t.durationMs && `· ${formatTime(t.durationMs)}`}
              </p>
              <p>
                <span className="rounded bg-sky-900 px-2 py-0.5 text-xs">{planBadge(t.minTier)} plan</span> {t.genres.map((g: any) => g.name).join(', ')}
              </p>
              <p>{t.synopsis}</p>
              <p className="text-xs text-slate-400">
                Available: {t.availability.map((w: any) => `${formatDate(w.startsAt)} – ${w.endsAt ? formatDate(w.endsAt) : 'no end'}`).join('; ')}
              </p>
              {t.access?.playable && (
                <button className="btn" onClick={() => router.push(`/watch/${t.id}`)}>
                  ▶ Play
                </button>
              )}
              {t.access && !t.access.playable && (
                <div role="alert" className="card border-amber-700">
                  <p>{t.access.message}</p>
                  {['subscription_required', 'subscription_expired', 'plan_upgrade_required'].includes(t.access.reason) && (
                    <Link className="btn mt-2" href="/account">
                      View plans
                    </Link>
                  )}
                </div>
              )}
              <AddToPlaylist titleId={t.id} />
            </div>
          </div>
          {t.kind === 'series' && (
            <section className="space-y-2">
              <h2 className="text-lg font-semibold">Episodes</h2>
              {t.episodes.length === 0 && <p className="card">No episodes are available yet.</p>}
              {t.episodes.map((e: any) => (
                <Link key={e.id} href={`/watch/${e.id}`} className="card flex justify-between hover:bg-slate-800">
                  <span>
                    S{e.season} E{e.episode} · {e.name}
                  </span>
                  <span className="text-slate-400">▶</span>
                </Link>
              ))}
            </section>
          )}
        </Page>
      )}
    </Load>
  );
}
