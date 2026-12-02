/** OpenAPI is generated from the same route definitions and zod schemas that serve requests. */
import { z, type ZodType } from 'zod';
import { API_PREFIX, allRoutes } from '../routes';
import type { RouteDef } from '../http/types';

const schema = (s: ZodType) => {
  const { $schema, ...out } = z.toJSONSchema(s, { io: 'input', unrepresentable: 'any' }) as Record<string, any>;
  return out;
};

const STATUS_FOR: Record<string, number> = {
  not_found: 404,
  title_unavailable: 404,
  unauthenticated: 401,
  invalid_credentials: 401,
  invalid_signature: 401,
  subscription_required: 403,
  subscription_expired: 403,
  plan_upgrade_required: 403,
  outside_availability_window: 403,
  session_revoked: 403,
  session_ended: 403,
  wrong_device: 403,
  step_up_required: 403,
  checksum_mismatch: 422,
  chunk_checksum_mismatch: 422,
  outputs_missing: 422,
  rate_limited: 429,
  payment_provider_error: 502,
  dependency_unavailable: 503,
};

function operation(def: RouteDef) {
  const errors: Record<number, string[]> = {};
  const add = (status: number, code: string) => (errors[status] ??= []).push(code);
  if (def.body || def.query || def.binary || def.idempotency) add(400, 'validation_failed');
  if (def.auth !== 'public') add(401, def.auth === 'webhook' ? 'invalid_signature' : 'unauthenticated');
  if (def.permission) add(403, 'forbidden');
  if (def.idempotency === 'key') add(422, 'idempotency_key_reused');
  if (def.rateLimit) add(429, 'rate_limited');
  for (const code of def.errors ?? []) add(STATUS_FOR[code] ?? 409, code);

  const parameters: object[] = [...def.path.matchAll(/:(\w+)/g)].map((m) => ({ name: m[1], in: 'path', required: true, schema: { type: 'string' } }));
  if (def.query) {
    const q = schema(def.query);
    for (const [name, s] of Object.entries(q.properties ?? {})) parameters.push({ name, in: 'query', required: false, schema: s });
  }
  if (def.idempotency) parameters.push({ name: 'Idempotency-Key', in: 'header', required: true, schema: { type: 'string', minLength: 8, maxLength: 100 } });
  if (def.stepUp) parameters.push({ name: 'X-Step-Up', in: 'header', required: true, schema: { type: 'string' } });
  if (def.binary) parameters.push({ name: 'x-chunk-sha256', in: 'header', required: true, schema: { type: 'string' } });

  const security = { public: [], user: [{ bearer: [] }], worker: [{ workerToken: [] }], edge: [{ edgeToken: [] }], webhook: [{ webhookSignature: [] }] }[def.auth];
  const success = def.status ?? 200;
  return {
    tags: [def.tag],
    summary: def.summary,
    description: [
      `Authentication: ${def.auth}.`,
      def.permission && `Requires permission \`${def.permission}\`.`,
      def.stepUp && 'Protected operation: step-up token required.',
      def.query && 'limit/offset paginate list results.',
    ]
      .filter(Boolean)
      .join(' '),
    security,
    parameters,
    ...(def.body ? { requestBody: { required: true, content: { 'application/json': { schema: schema(def.body) } } } } : {}),
    ...(def.binary ? { requestBody: { required: true, content: { 'application/octet-stream': { schema: { type: 'string', format: 'binary' } } } } } : {}),
    responses: {
      [success]: { description: success === 204 ? 'No content' : 'Success' },
      ...Object.fromEntries(
        Object.entries(errors).map(([status, codes]) => [
          status,
          { description: `Error codes: ${[...new Set(codes)].join(', ')}`, content: { 'application/json': { schema: { $ref: '#/components/schemas/Error' } } } },
        ]),
      ),
    },
  };
}

export function buildOpenApi() {
  const paths: Record<string, Record<string, unknown>> = {};
  for (const def of allRoutes) {
    const path = def.path.replace(/:(\w+)/g, '{$1}');
    (paths[path] ??= {})[def.method] = operation(def);
  }
  return {
    openapi: '3.1.0',
    info: {
      title: 'StreamSphere API',
      version: '1.0.0',
      description:
        'Educational OTT platform API. Payments, e-mail and CDN are sandbox/mock integrations. Playback URLs are short-lived signed access tokens, not DRM.\n\n' +
        'Playback session states: authorized -> active -> ended | expired | revoked.\n' +
        'Processing job states: queued -> running -> succeeded | failed | dead | cancelled (retryable failures return to queued).\n' +
        'Subscription states: pending -> active <-> grace -> expired | cancelled | refunded; pending -> failed.',
    },
    servers: [{ url: API_PREFIX }],
    components: {
      securitySchemes: {
        bearer: { type: 'http', scheme: 'bearer', bearerFormat: 'JWT' },
        workerToken: { type: 'http', scheme: 'bearer' },
        edgeToken: { type: 'http', scheme: 'bearer' },
        webhookSignature: { type: 'apiKey', in: 'header', name: 'x-sandbox-signature' },
      },
      schemas: {
        Error: {
          type: 'object',
          properties: { error: { type: 'object', properties: { code: { type: 'string' }, message: { type: 'string' }, details: {}, requestId: { type: 'string' } } } },
          example: { error: { code: 'subscription_expired', message: 'Your subscription has ended. Renew to keep watching', requestId: '00000000-0000-4000-8000-000000000000' } },
        },
      },
    },
    paths,
  };
}
