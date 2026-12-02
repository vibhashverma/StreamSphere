/** Private object storage behind one interface: local filesystem or any S3-compatible bucket. */
import { createReadStream } from 'node:fs';
import { mkdir, readFile, rm, stat, writeFile, rename } from 'node:fs/promises';
import { dirname, join, resolve, sep } from 'node:path';
import type { Readable } from 'node:stream';
import { DeleteObjectCommand, GetObjectCommand, HeadBucketCommand, PutObjectCommand, S3Client } from '@aws-sdk/client-s3';

export class StorageUnavailableError extends Error {}

export interface ObjectStorage {
  readonly driver: 'fs' | 's3';
  put(key: string, body: Buffer): Promise<void>;
  /** Returns null when the object does not exist; throws StorageUnavailableError on outage. */
  open(key: string): Promise<{ stream: Readable; size: number } | null>;
  get(key: string): Promise<Buffer | null>;
  remove(key: string): Promise<void>;
  healthy(): Promise<boolean>;
}

export function assertSafeKey(key: string): void {
  const segments = key.split('/');
  if (key.length > 512 || !/^[A-Za-z0-9_./-]+$/.test(key) || segments.some((s) => s === '' || s === '.' || s === '..')) {
    throw new Error('Unsafe storage key');
  }
}

export class FsStorage implements ObjectStorage {
  readonly driver = 'fs' as const;
  private readonly root: string;
  constructor(root: string) {
    this.root = resolve(root);
  }
  private path(key: string): string {
    assertSafeKey(key);
    const full = resolve(join(this.root, key));
    if (!full.startsWith(this.root + sep)) throw new Error('Unsafe storage key');
    return full;
  }
  /** The root must already exist: a missing root means the volume is not mounted. */
  private async assertMounted(): Promise<void> {
    try {
      await stat(this.root);
    } catch {
      throw new StorageUnavailableError('Storage volume is not available');
    }
  }
  async put(key: string, body: Buffer): Promise<void> {
    await this.assertMounted();
    const target = this.path(key);
    await mkdir(dirname(target), { recursive: true });
    const temp = `${target}.${process.pid}.${Date.now()}.tmp`;
    await writeFile(temp, body);
    await rename(temp, target);
  }
  async open(key: string) {
    await this.assertMounted();
    const target = this.path(key);
    try {
      const info = await stat(target);
      return info.isFile() ? { stream: createReadStream(target), size: info.size } : null;
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code === 'ENOENT') return null;
      throw new StorageUnavailableError('Storage read failed');
    }
  }
  async get(key: string): Promise<Buffer | null> {
    await this.assertMounted();
    try {
      return await readFile(this.path(key));
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code === 'ENOENT') return null;
      throw new StorageUnavailableError('Storage read failed');
    }
  }
  async remove(key: string): Promise<void> {
    await rm(this.path(key), { force: true });
  }
  async healthy(): Promise<boolean> {
    return this.assertMounted().then(
      () => true,
      () => false,
    );
  }
}

export interface S3Options {
  endpoint: string;
  bucket: string;
  accessKey: string;
  secretKey: string;
  region: string;
}

export class S3Storage implements ObjectStorage {
  readonly driver = 's3' as const;
  private readonly client: S3Client;
  constructor(private readonly options: S3Options) {
    this.client = new S3Client({
      endpoint: options.endpoint,
      region: options.region,
      forcePathStyle: true,
      maxAttempts: 3,
      requestHandler: { connectionTimeout: 2000, requestTimeout: 10000 },
      credentials: { accessKeyId: options.accessKey, secretAccessKey: options.secretKey },
    });
  }
  async put(key: string, body: Buffer): Promise<void> {
    assertSafeKey(key);
    await this.client.send(new PutObjectCommand({ Bucket: this.options.bucket, Key: key, Body: body })).catch(() => {
      throw new StorageUnavailableError('Storage write failed');
    });
  }
  async open(key: string) {
    assertSafeKey(key);
    try {
      const out = await this.client.send(new GetObjectCommand({ Bucket: this.options.bucket, Key: key }));
      return { stream: out.Body as Readable, size: Number(out.ContentLength ?? 0) };
    } catch (error) {
      if ((error as { name?: string }).name === 'NoSuchKey') return null;
      throw new StorageUnavailableError('Storage read failed');
    }
  }
  async get(key: string): Promise<Buffer | null> {
    const object = await this.open(key);
    if (!object) return null;
    const chunks: Buffer[] = [];
    for await (const chunk of object.stream) chunks.push(chunk as Buffer);
    return Buffer.concat(chunks);
  }
  async remove(key: string): Promise<void> {
    assertSafeKey(key);
    await this.client.send(new DeleteObjectCommand({ Bucket: this.options.bucket, Key: key }));
  }
  async healthy(): Promise<boolean> {
    return this.client.send(new HeadBucketCommand({ Bucket: this.options.bucket })).then(
      () => true,
      () => false,
    );
  }
}

export function storageFromEnv(env: NodeJS.ProcessEnv, repoRoot: string): ObjectStorage {
  if (env.STORAGE_DRIVER === 's3') {
    return new S3Storage({
      endpoint: env.S3_ENDPOINT ?? '',
      bucket: env.S3_BUCKET ?? '',
      accessKey: env.S3_ACCESS_KEY ?? '',
      secretKey: env.S3_SECRET_KEY ?? '',
      region: env.S3_REGION || 'us-east-1',
    });
  }
  return new FsStorage(resolve(repoRoot, env.STORAGE_FS_ROOT || '.local/storage'));
}
