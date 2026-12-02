'use client';
/**
 * HLS player. Every media request carries the device key and the newest token; heartbeats
 * renew the token. When the server refuses renewal, playback stops and says why.
 */
import Hls from 'hls.js';
import Link from 'next/link';
import { useCallback, useEffect, useRef, useState, type KeyboardEvent } from 'react';
import { formatTime } from '@/components/ui';
import { api, ApiFailure, newKey, storedDevice } from '@/services/api';

export interface Grant {
  sessionId: string;
  token: string;
  manifestUrl: string;
  heartbeatSeconds: number;
  resumePositionMs: number;
  durationMs: number;
}

export const withToken = (url: string, token: string) => url.replace(/\/media\/t\/[^/]+\//, `/media/t/${token}/`);

export function explain(error: ApiFailure | Error): { title: string; plans?: boolean; retry: boolean } {
  const failure = error as ApiFailure;
  const code = failure.code === 'session_revoked' ? failure.details?.reason : failure.code;
  if (['subscription_required', 'subscription_expired', 'plan_upgrade_required'].includes(code)) return { title: 'Subscription needed', plans: true, retry: false };
  if (code === 'stream_limit') return { title: 'Too many screens', retry: true };
  if (code === 'device_limit') return { title: 'Device limit reached', plans: true, retry: false };
  if (['outside_availability_window', 'title_unavailable'].includes(code)) return { title: 'Not available', retry: false };
  if (code === 'session_ended' || code === 'heartbeat_timeout') return { title: 'Session ended', retry: true };
  return { title: 'Playback interrupted', retry: true };
}

export function PlayerError({ error, onRetry }: { error: ApiFailure | Error; onRetry: () => void }) {
  const { title, plans, retry } = explain(error);
  const live = (error as ApiFailure).code === 'stream_limit' ? ((error as ApiFailure).details as { device: string }[]) : null;
  return (
    <div role="alert" className="card mx-auto max-w-lg space-y-3 text-center">
      <h2 className="text-xl font-semibold">{title}</h2>
      <p>{error.message}</p>
      {live && <p className="text-sm text-slate-400">Playing on: {live.map((s) => s.device).join(', ')}</p>}
      <div className="flex justify-center gap-3">
        {retry && (
          <button className="btn" onClick={onRetry}>
            Try again
          </button>
        )}
        {plans && (
          <Link className="btn" href="/account">
            Manage account
          </Link>
        )}
        <Link className="btn-quiet" href="/">
          Back to home
        </Link>
      </div>
    </div>
  );
}

export function Player({ titleId }: { titleId: string }) {
  const video = useRef<HTMLVideoElement>(null);
  const [grant, setGrant] = useState<Grant | null>(null);
  const [error, setError] = useState<ApiFailure | Error | null>(null);
  const [attempt, setAttempt] = useState(0);
  const [synced, setSynced] = useState('');

  useEffect(() => {
    let stopped = false;
    let hls: Hls | null = null;
    let session: Grant | null = null;
    let token = '';
    let seq = 0;
    let recoveries = 0;
    const timers: ReturnType<typeof setInterval>[] = [];
    const element = video.current;

    function halt(reason: Error) {
      if (stopped) return;
      stopped = true;
      timers.forEach(clearInterval);
      hls?.destroy();
      if (element) {
        element.pause();
        element.removeAttribute('src');
        element.load();
      }
      setError(reason);
    }
    async function heartbeat() {
      try {
        const next = await api<Grant>(`/playback/sessions/${session!.sessionId}/heartbeat`, { method: 'POST' });
        token = next.token;
      } catch (e) {
        const failure = e as ApiFailure;
        // Network blips are tolerated until the session times out; a refusal stops playback now.
        if (failure.status >= 400 && failure.status < 500) halt(failure);
        else setSynced('Reconnecting…');
      }
    }
    async function saveProgress(keepalive = false) {
      if (!session || !element || element.currentTime <= 0) return;
      seq += 1;
      try {
        const saved = await api(`/playback/sessions/${session.sessionId}/progress`, {
          method: 'PUT',
          keepalive,
          body: { positionMs: Math.round(element.currentTime * 1000), seq },
        });
        setSynced(`Progress saved at ${formatTime(saved.positionMs)}`);
      } catch {
        setSynced('Progress will be saved when the connection returns');
      }
    }
    const onPause = () => void saveProgress();

    (async () => {
      try {
        session = await api<Grant>('/playback/authorize', { method: 'POST', body: { titleId }, idempotencyKey: newKey() });
        if (stopped || !element) {
          void api(`/playback/sessions/${session.sessionId}`, { method: 'DELETE', keepalive: true }).catch(() => undefined);
          return;
        }
        token = session.token;
        setGrant(session);
        if (!Hls.isSupported()) return halt(new Error('This browser cannot play protected streams. Use a current Chrome, Edge or Firefox'));
        hls = new Hls({
          startPosition: session.resumePositionMs / 1000,
          maxBufferLength: 12,
          // Fail over to our own recovery quickly; hls.js defaults can retry for minutes.
          fragLoadPolicy: {
            default: {
              maxTimeToFirstByteMs: 8000,
              maxLoadTimeMs: 30000,
              timeoutRetry: { maxNumRetry: 2, retryDelayMs: 500, maxRetryDelayMs: 2000 },
              errorRetry: { maxNumRetry: 2, retryDelayMs: 500, maxRetryDelayMs: 2000 },
            },
          },
          xhrSetup: (xhr, url) => {
            xhr.open('GET', withToken(url, token), true);
            xhr.setRequestHeader('X-Device-Key', storedDevice().key ?? '');
          },
        });
        hls.on(Hls.Events.ERROR, (_event, data) => {
          if (!data.fatal) return;
          recoveries += 1;
          if (recoveries > 2) return halt(new Error('The video stream stopped responding. Your position is saved'));
          void heartbeat().then(() => {
            if (stopped) return;
            if (data.type === Hls.ErrorTypes.MEDIA_ERROR) hls?.recoverMediaError();
            else if (data.details === Hls.ErrorDetails.MANIFEST_LOAD_ERROR) hls?.loadSource(withToken(session!.manifestUrl, token));
            else hls?.startLoad();
          });
        });
        hls.on(Hls.Events.FRAG_LOADED, () => (recoveries = 0));
        hls.loadSource(session.manifestUrl);
        hls.attachMedia(element);
        hls.on(Hls.Events.MANIFEST_PARSED, () => void element.play().catch(() => undefined));
        element.addEventListener('pause', onPause);
        timers.push(setInterval(heartbeat, session.heartbeatSeconds * 1000));
        timers.push(setInterval(() => !element.paused && void saveProgress(), 5000));
      } catch (e) {
        halt(e as Error);
      }
    })();

    return () => {
      const wasStopped = stopped;
      element?.removeEventListener('pause', onPause);
      if (!wasStopped && session) {
        const id = session.sessionId;
        void saveProgress(true).finally(() => api(`/playback/sessions/${id}`, { method: 'DELETE', keepalive: true }).catch(() => undefined));
      }
      stopped = true;
      timers.forEach(clearInterval);
      hls?.destroy();
    };
  }, [titleId, attempt]);

  const keys = useCallback((event: KeyboardEvent) => {
    const v = video.current;
    if (!v) return;
    const action: Record<string, () => void> = {
      k: () => void (v.paused ? v.play() : v.pause()),
      j: () => (v.currentTime -= 10),
      l: () => (v.currentTime += 10),
      m: () => (v.muted = !v.muted),
      f: () => void v.requestFullscreen?.(),
    };
    if (action[event.key]) {
      event.preventDefault();
      action[event.key]!();
    }
  }, []);

  return (
    <div className="space-y-3">
      {error && <PlayerError error={error} onRetry={() => (setError(null), setGrant(null), setAttempt((a) => a + 1))} />}
      <div hidden={Boolean(error)} onKeyDown={keys}>
        <video ref={video} controls muted playsInline tabIndex={0} aria-label="Video player" className="aspect-video w-full rounded-xl bg-black" />
        <p className="mt-2 flex justify-between text-xs text-slate-400">
          <span role="status">{grant ? synced || (grant.resumePositionMs ? `Resumed from ${formatTime(grant.resumePositionMs)}` : 'Playing') : 'Authorising playback…'}</span>
          <span>Keys: K play/pause · J/L seek 10 s · M mute · F full screen</span>
        </p>
      </div>
    </div>
  );
}
