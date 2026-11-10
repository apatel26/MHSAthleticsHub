import 'server-only';
import { db } from '@/lib/db';
import { encrypt, encryptJson } from '@/lib/crypto';

export interface AuditActor {
  id: string;
  username: string;
}

/**
 * Append to the audit trail. Who/what details are encrypted. A failure to write the log never blocks the
 * action itself, but it is reported to the server log so it does not go unnoticed.
 */
export async function audit(
  actor: AuditActor | null,
  action: string,
  entity?: string,
  entityId?: string,
  details?: Record<string, unknown>,
): Promise<void> {
  try {
    const res = await db().from('ath_audit_log').insert({
      user_id: actor?.id ?? null,
      username_enc: actor ? encrypt(actor.username, 'ath_audit_log.username') : null,
      action,
      entity: entity ?? null,
      entity_id: entityId ?? null,
      details_enc: details ? encryptJson(details, 'ath_audit_log.details') : null,
    });
    if (res.error) console.error('[audit] write failed:', res.error.message);
  } catch (e) {
    console.error('[audit] write failed:', e instanceof Error ? e.message : e);
  }
}
