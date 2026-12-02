/** Resumable chunked upload with per-chunk and whole-file SHA-256. */
import { api, ApiFailure, newKey } from '@/services/api';

export const CHUNK_SIZE = 512 * 1024;
export const MAX_BYTES = 500 * 1024 * 1024;

export async function sha256Hex(data: Blob): Promise<string> {
  const digest = await crypto.subtle.digest('SHA-256', await data.arrayBuffer());
  return Array.from(new Uint8Array(digest), (b) => b.toString(16).padStart(2, '0')).join('');
}

export function checkFile(file: { name: string; size: number } | null | undefined): string | null {
  if (!file) return 'Choose a video file';
  if (!/\.(mp4|mov|mkv|webm)$/i.test(file.name)) return 'Choose a .mp4, .mov, .mkv or .webm file';
  if (file.size === 0) return 'The file is empty';
  if (file.size > MAX_BYTES) return 'The file is larger than 500 MB';
  return null;
}

export interface UploadHandle {
  uploadId?: string;
}

/** Pass the same handle again after a failure to resume: only missing chunks are sent. */
export async function uploadFile(titleId: string, file: File, handle: UploadHandle, onProgress: (fraction: number) => void) {
  let received: number[] = [];
  let chunkSize = CHUNK_SIZE;
  if (handle.uploadId) {
    const state = await api(`/media/uploads/${handle.uploadId}`);
    received = state.receivedChunks;
    chunkSize = state.chunkSize;
  } else {
    const created = await api('/media/uploads', {
      method: 'POST',
      idempotencyKey: newKey(),
      body: { titleId, filename: file.name.replace(/[\\/]/g, '_').slice(-180), sizeBytes: file.size, sha256: await sha256Hex(file), chunkSize },
    });
    handle.uploadId = created.uploadId;
  }
  const total = Math.ceil(file.size / chunkSize);
  for (let index = 0; index < total; index += 1) {
    if (!received.includes(index)) {
      const part = file.slice(index * chunkSize, (index + 1) * chunkSize);
      const digest = await sha256Hex(part);
      for (let attempt = 1; ; attempt += 1) {
        try {
          await api(`/media/uploads/${handle.uploadId}/chunks/${index}`, { method: 'PUT', raw: part, headers: { 'x-chunk-sha256': digest } });
          break;
        } catch (error) {
          const status = (error as ApiFailure).status;
          if (attempt >= 3 || (status >= 400 && status < 500 && status !== 422)) throw error;
          await new Promise((r) => setTimeout(r, attempt * 500));
        }
      }
    }
    onProgress((index + 1) / total);
  }
  return api(`/media/uploads/${handle.uploadId}/complete`, { method: 'POST', idempotencyKey: `complete-${handle.uploadId}` });
}
