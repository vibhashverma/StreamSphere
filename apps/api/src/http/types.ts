import type { Role } from '@streamsphere/shared';
import type { Request, Response } from 'express';
import type { ZodType, z } from 'zod';
import type { Context } from '../context';

export interface Principal {
  id: string;
  email: string;
  displayName: string;
  roles: Role[];
  permissions: string[];
  deviceId: string;
  familyId: string;
}

export type AuthKind = 'public' | 'user' | 'worker' | 'edge' | 'webhook';

export interface HandlerInput<B, Q> {
  ctx: Context;
  req: Request;
  res: Response;
  user: Principal;
  params: Record<string, string>;
  body: B;
  query: Q;
  requestId: string;
  idempotencyKey: string;
}

export interface RouteDef<B extends ZodType = ZodType, Q extends ZodType = ZodType> {
  method: 'get' | 'post' | 'put' | 'patch' | 'delete';
  path: string;
  tag: string;
  summary: string;
  auth: AuthKind;
  permission?: string;
  stepUp?: boolean;
  /** key: Idempotency-Key required and the response is replayed; domain: required, handled by the module */
  idempotency?: 'key' | 'domain';
  rateLimit?: 'login' | 'authorize';
  body?: B;
  query?: Q;
  /** binary request body (upload chunks) */
  binary?: boolean;
  status?: number;
  errors?: string[];
  handler: (input: HandlerInput<z.infer<B>, z.infer<Q>>) => Promise<unknown>;
}

export const route = <B extends ZodType, Q extends ZodType>(def: RouteDef<B, Q>): RouteDef => def as unknown as RouteDef;
