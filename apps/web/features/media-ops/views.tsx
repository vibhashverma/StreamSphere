'use client';
import { useQueryClient } from '@tanstack/react-query';
import Link from 'next/link';
import { useRef, useState, type FormEvent } from 'react';
import { Badge, ErrorBox, Field, formatDate, formatTime, Load, Page, Pager, send, useAction, useApi } from '@/components/ui';
import { api } from '@/services/api';
import { checkFile, uploadFile, type UploadHandle } from './upload';

function Upload() {
  const client = useQueryClient();
  const handle = useRef<UploadHandle>({});
  const [fileError, setFileError] = useState('');
  const [progress, setProgress] = useState<number | null>(null);
  const [failure, setFailure] = useState<Error | null>(null);
  const [done, setDone] = useState('');

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const form = new FormData(event.currentTarget);
    const file = form.get('file') as File;
    const titleId = String(form.get('titleId') || '');
    const problem = checkFile(file.name ? file : null) ?? (titleId ? null : 'Choose the title this media belongs to');
    setFileError(problem ?? '');
    if (problem) return;
    setFailure(null);
    setDone('');
    setProgress(0);
    try {
      // Media operations cannot edit the catalog, so an upload targets an existing title.
      await uploadFile(titleId, file, handle.current, setProgress);
      handle.current = {};
      setDone('Upload verified. Processing job queued.');
      await client.invalidateQueries();
    } catch (error) {
      setFailure(error as Error);
    }
  }
  const targets = useApi('/media/upload-targets');
  return (
    <form onSubmit={submit} className="card space-y-3" noValidate>
      <h2 className="font-semibold">Upload test media</h2>
      <Field label="Title">
        {(id) => (
          <select id={id} name="titleId" className="input" onChange={() => (handle.current = {})}>
            <option value="">Choose a title</option>
            {targets.data?.data.map((t: any) => (
              <option key={t.id} value={t.id}>
                {t.name} ({t.status})
              </option>
            ))}
          </select>
        )}
      </Field>
      <Field label="Video file" error={fileError}>
        {(id) => <input id={id} name="file" type="file" accept=".mp4,.mov,.mkv,.webm" className="input" onChange={() => (handle.current = {})} />}
      </Field>
      <button className="btn">{handle.current.uploadId && failure ? 'Resume upload' : 'Upload'}</button>
      {progress !== null && <progress aria-label="Upload progress" className="w-full" value={progress} max={1} />}
      {done && (
        <p role="status" className="text-sm text-emerald-300">
          {done}
        </p>
      )}
      <ErrorBox error={failure} />
    </form>
  );
}

export function Operations() {
  const [offset, setOffset] = useState(0);
  const jobs = useApi(`/media/jobs?limit=10&offset=${offset}`, { refetchInterval: 3000 });
  const assets = useApi('/media/assets?limit=10', { refetchInterval: 5000 });
  const health = useApi('/media/storage-health', { refetchInterval: 8000 });
  const act = useAction<string>((path) => send(path));
  return (
    <Page title="Media operations">
      <div className="grid gap-4 md:grid-cols-2">
        <Upload />
        <div className="card space-y-2">
          <h2 className="font-semibold">Storage and queue health</h2>
          <Load query={health}>
            {(h: any) => (
              <>
                <p>
                  Storage ({h.driver}): <Badge value={h.healthy ? 'ready' : 'failed'} />
                </p>
                <p className="text-sm">{h.queue.map((q: any) => `${q.status}: ${q.count}`).join(' · ') || 'No jobs'}</p>
              </>
            )}
          </Load>
        </div>
      </div>
      <ErrorBox error={act.error} />
      <h2 className="text-lg font-semibold">Processing jobs</h2>
      <Load query={jobs} empty={(d: any) => !d.data.length && 'No processing jobs'}>
        {(d: any) => (
          <>
            <table className="table">
              <thead>
                <tr>
                  <th>Title</th>
                  <th>State</th>
                  <th>Attempts</th>
                  <th>Last error</th>
                  <th>Updated</th>
                  <th>Actions</th>
                </tr>
              </thead>
              <tbody>
                {d.data.map((j: any) => (
                  <tr key={j.id}>
                    <td>
                      <Link className="underline" href={`/operations/jobs/${j.id}`}>
                        {j.title}
                      </Link>{' '}
                      <span className="text-xs text-slate-500">v{j.profileVersion}</span>
                    </td>
                    <td>
                      <Badge value={j.status} />
                    </td>
                    <td>
                      {j.attempts}/{j.maxAttempts}
                    </td>
                    <td className="max-w-xs truncate text-xs">{j.lastError}</td>
                    <td>{formatDate(j.updatedAt)}</td>
                    <td className="space-x-1">
                      {['failed', 'dead', 'cancelled'].includes(j.status) && (
                        <button className="btn-quiet" onClick={() => act.mutate(`/media/jobs/${j.id}/retry`)}>
                          Retry
                        </button>
                      )}
                      {['queued', 'running'].includes(j.status) && (
                        <button className="btn-danger" onClick={() => act.mutate(`/media/jobs/${j.id}/cancel`)}>
                          Cancel
                        </button>
                      )}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
            <Pager page={d.page} onChange={setOffset} />
          </>
        )}
      </Load>
      <h2 className="text-lg font-semibold">Recent assets</h2>
      <Load query={assets} empty={(d: any) => !d.data.length && 'No assets'}>
        {(d: any) => d.data.map((a: any) => <Asset key={a.id} summary={a} />)}
      </Load>
    </Page>
  );
}

function Asset({ summary }: { summary: any }) {
  const [open, setOpen] = useState(false);
  const detail = useApi(open ? `/media/assets/${summary.id}` : null);
  const reprocess = useAction<void>(() => api(`/media/assets/${summary.id}/jobs`, { method: 'POST', body: { profileVersion: 2 } }));
  return (
    <div className="card space-y-2 text-sm">
      <button className="flex w-full flex-wrap justify-between gap-2" aria-expanded={open} onClick={() => setOpen(!open)}>
        <span>
          {summary.title} {summary.durationMs && `· ${formatTime(summary.durationMs)} · ${summary.width}×${summary.height}`}
        </span>
        <span>
          <Badge value={summary.status} /> {summary.transcoder}
        </span>
      </button>
      {open && detail.data && (
        <>
          <p>Renditions: {detail.data.renditions.map((r: any) => `${r.name} v${r.profileVersion} (${r.bitrateKbps} kbps, ${r.segmentCount} segments)`).join(', ') || 'none'}</p>
          <div className="flex gap-2">
            {detail.data.thumbnails.map((t: string, i: number) => (
              <img key={i} src={t} alt={`Thumbnail ${i + 1}`} className="w-32 rounded" />
            ))}
          </div>
          {detail.data.failureReason && <p className="text-rose-300">{detail.data.failureReason}</p>}
          {summary.status === 'ready' && (
            <button className="btn-quiet" onClick={() => reprocess.mutate()}>
              Reprocess with ladder v2
            </button>
          )}
          <ErrorBox error={reprocess.error} />
        </>
      )}
    </div>
  );
}

export function JobDetail({ id }: { id: string }) {
  const job = useApi(`/media/jobs/${id}`, { refetchInterval: 3000 });
  return (
    <Load query={job}>
      {(j: any) => (
        <Page title="Processing job" actions={<Badge value={j.status} />}>
          <p className="text-sm">
            Profile v{j.profileVersion} · attempts {j.attempts} of {j.maxAttempts}
          </p>
          {j.history.map((a: any) => (
            <div key={a.attempt} className="card text-sm">
              <p>
                Attempt {a.attempt} <Badge value={a.outcome ?? 'running'} /> on {a.worker} · {formatDate(a.startedAt)}
              </p>
              {a.error && <p className="text-rose-300">{a.error}</p>}
              {a.log && <pre className="mt-2 overflow-x-auto rounded bg-black/50 p-2 text-xs">{a.log}</pre>}
            </div>
          ))}
          <Link className="btn-quiet" href="/operations">
            Back
          </Link>
        </Page>
      )}
    </Load>
  );
}
