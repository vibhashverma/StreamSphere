/** Writes docs/api/openapi.json and a Postman collection (placeholders only, no real tokens). */
import { REPO_ROOT } from '@streamsphere/shared/server';
import { mkdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { API_PREFIX, allRoutes } from '../routes';
import { buildOpenApi } from './build';

const sample = (s: any): unknown => {
  if (!s) return undefined;
  if (s.default !== undefined) return s.default;
  if (s.enum) return s.enum[0];
  if (s.anyOf) return sample(s.anyOf[0]);
  if (s.type === 'object') return Object.fromEntries((s.required ?? []).map((k: string) => [k, sample(s.properties[k])]));
  if (s.type === 'array') return [];
  if (s.type === 'integer' || s.type === 'number') return s.minimum && s.minimum > 0 ? s.minimum : 1;
  if (s.type === 'boolean') return false;
  if (s.format === 'uuid') return '00000000-0000-4000-8000-000000000000';
  if (s.format === 'email') return 'viewer@example.test';
  if (s.format === 'date-time') return '2026-01-01T00:00:00Z';
  return 'example';
};

const spec = buildOpenApi() as any;
const folders = new Map<string, object[]>();
for (const def of allRoutes) {
  const op = spec.paths[def.path.replace(/:(\w+)/g, '{$1}')][def.method];
  const headers = (op.parameters ?? [])
    .filter((p: any) => p.in === 'header')
    .map((p: any) => ({ key: p.name, value: p.name === 'Idempotency-Key' ? '{{$guid}}' : `{{${p.name}}}` }));
  const token = { user: 'accessToken', worker: 'workerToken', edge: 'edgeToken' }[def.auth as 'user'];
  if (token) headers.push({ key: 'Authorization', value: `Bearer {{${token}}}` });
  const body = op.requestBody?.content['application/json']?.schema;
  if (body) headers.push({ key: 'Content-Type', value: 'application/json' });
  const url = `{{baseUrl}}${API_PREFIX}${def.path}`;
  const items = folders.get(def.tag) ?? [];
  items.push({
    name: `${def.method.toUpperCase()} ${def.path}`,
    request: {
      method: def.method.toUpperCase(),
      header: headers,
      url: url.replace(/:(\w+)/g, '{{$1}}'),
      description: `${def.summary}\n\n${op.description}`,
      ...(body ? { body: { mode: 'raw', raw: JSON.stringify(sample(body), null, 2) } } : {}),
    },
  });
  folders.set(def.tag, items);
}
const collection = {
  info: { name: 'StreamSphere API', schema: 'https://schema.getpostman.com/json/collection/v2.1.0/collection.json' },
  variable: [
    { key: 'baseUrl', value: 'http://127.0.0.1:4600' },
    { key: 'accessToken', value: 'paste-from-login-response' },
  ],
  item: [...folders].map(([name, item]) => ({ name, item })),
};

const dir = join(REPO_ROOT, 'docs/api');
mkdirSync(dir, { recursive: true });
writeFileSync(join(dir, 'openapi.json'), `${JSON.stringify(spec, null, 2)}\n`);
writeFileSync(join(dir, 'postman_collection.json'), `${JSON.stringify(collection, null, 2)}\n`);
console.log(`Documented ${allRoutes.length} operations in docs/api`);
