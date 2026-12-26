import type { CanonicalResponsePlanItem } from '@/lib/ediel/core/runtimeDecision';
import { listBusinessAckMessagesForSource } from '@/lib/ediel/inbound/businessAckMessages';
import type { EdielMessageRow } from '@/lib/ediel/types';

export async function readCanonicalAckSnapshot(source: EdielMessageRow, actorUserId: string) {
  const ackMessages = await listBusinessAckMessagesForSource({
    companyId: source.company_id, sourceMessageId: source.id, actorUserId, environment: source.environment,
  });

  return {
    // Incoming sources own generated originals, not an aggregate incoming-ACK
    // result. Public status caches cannot turn their existence into acceptance.
    canonicalAckState: ackMessages.length > 0 ? 'ack_originals_qualified' : 'ack_status_unproven',
    ackMessages: ackMessages.map((row) => ({
      id: row.id,
      family: row.message_family,
      code: row.message_code,
      status: row.status,
      outcome: row.ack_outcome,
    })),
  };
}

export function canonicalResponsePlanFromMessage(
  message: EdielMessageRow,
): CanonicalResponsePlanItem[] {
  const report = message.validation_report ?? {};
  const direct = report.responsePlan;
  const nested = (
    report.canonicalRuntime as { responsePlan?: unknown } | undefined
  )?.responsePlan;
  const candidate = Array.isArray(direct)
    ? direct
    : Array.isArray(nested)
      ? nested
      : [];
  return candidate.filter((item): item is CanonicalResponsePlanItem => {
    if (!item || typeof item !== "object") return false;
    const family = (item as { family?: unknown }).family;
    return (
      family === "CONTRL" || family === "APERAK" || family === "UTILTS_ERR"
    );
  });
}

export function responsePlanItemFor(
  message: EdielMessageRow,
  family: "CONTRL" | "APERAK" | "UTILTS_ERR",
): CanonicalResponsePlanItem | null {
  return (
    canonicalResponsePlanFromMessage(message).find(
      (item) => item.family === family,
    ) ?? null
  );
}
