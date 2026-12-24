import { createEdielMessageEvent, getEdielMessageById } from "@/lib/ediel/db";
import { inboundBusinessEffectsSuppressed } from "@/lib/ediel/inbound/environmentGate";
import { assertEdielTenantActor } from "@/lib/ediel/services/authorization";
import type { EdielMessageRow } from "@/lib/ediel/types";
import { formatErrorMessage } from "@/lib/errors";
import { supabaseService } from "@/lib/supabase/service";

/** NY.02, KQ7: no installation of a received PRODAT may lack both an answer and a task. When the processing ends, also with
 * an error, the database compares the original with the answers in the outbox and gives a person one task with the answer
 * time for the lines without one. A task that cannot be created is an error on the message and of the call. */
export async function recordAnswerReview(actorUserId: string, messageId: string): Promise<void> {
  const message = await getEdielMessageById(messageId);
  if (message?.direction !== 'inbound' || message.message_standard !== 'edifact' || message.message_family !== 'PRODAT'
    || !message.company_id || inboundBusinessEffectsSuppressed(message)) return;
  const rpc = supabaseService.rpc.bind(supabaseService) as unknown as (name: string, args: Record<string, unknown>) => PromiseLike<{ data: unknown; error: { message?: string } | null }>;
  const { data, error } = await rpc('ediel_record_prodat_answer_review_v1', { p_company_id: message.company_id, p_message_id: message.id });
  if (!error && data) return;
  await createEdielMessageEvent({ actorUserId, edielMessageId: message.id, eventType: 'manual_note', eventStatus: 'error',
    message: `Uppgiften om svar till handläggare kunde inte skapas: ${formatErrorMessage(error, 'okänt fel')}`, payload: { answerReviewTask: 'failed' } });
  throw new Error('prodat_answer_review_failed', { cause: error });
}

/** The task before a long processing: it is closed when the answers are in the outbox. Only for an actor who may answer. */
export async function recordAnswerReviewBeforeWait(actorUserId: string, message: EdielMessageRow | null): Promise<void> {
  if (message?.message_family !== 'PRODAT' || !message.company_id) return;
  try {
    await assertEdielTenantActor({ companyId: message.company_id, actorUserId, permissionAnyOf: message.environment === 'test' ? ['communication.write', 'ediel_testing.write'] : ['communication.write'] });
    await recordAnswerReview(actorUserId, message.id);
  } catch { /* The processing itself refuses the actor, and makes the task again when it ends. */ }
}
