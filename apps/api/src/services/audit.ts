import type { Queryable } from '../db/index';
import type { Principal } from '../http/types';

export async function audit(
  db: Queryable,
  entry: {
    actor?: Principal;
    action: string;
    entityType: string;
    entityId: string;
    reason?: string;
    detail?: Record<string, unknown>;
    requestId?: string;
  },
): Promise<void> {
  await db.query('INSERT INTO audit_logs(actor_id, actor_roles, action, entity_type, entity_id, reason, detail, request_id) VALUES ($1,$2,$3,$4,$5,$6,$7,$8)', [
    entry.actor?.id ?? null,
    entry.actor?.roles ?? [],
    entry.action,
    entry.entityType,
    entry.entityId,
    entry.reason ?? null,
    JSON.stringify(entry.detail ?? {}),
    entry.requestId ?? null,
  ]);
}
