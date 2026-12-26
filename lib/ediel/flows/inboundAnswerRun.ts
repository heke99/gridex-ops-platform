import { readInTurn, watchAnswers } from "@/lib/ediel/core/interruptedAnswers";
import { getEdielMessageById } from "@/lib/ediel/db";
import { recordAnswerReview } from "@/lib/ediel/flows/prodatAnswerReview";
import { ensureActorUserId } from "@/lib/ediel/flows/shared";
import { assertEdielTenantActor } from "@/lib/ediel/services/authorization";
import type { EdielMessageRow } from "@/lib/ediel/types";
import type { PolledE66RequestScope } from "@/lib/inbound-mail/e66RequestRetry";
import { SAME_MAIL_DEADLINE } from "@/lib/inbound-mail/interchangeReferenceReuse";

/** The task before a long processing: it is closed when the answers are in the outbox. Only for an actor who may answer. */
async function recordAnswerReviewBeforeWait(actorUserId: string, message: EdielMessageRow | null): Promise<void> {
  if (message?.message_family !== 'PRODAT' || !message.company_id) return;
  try {
    await assertEdielTenantActor({ companyId: message.company_id, actorUserId, permissionAnyOf: message.environment === 'test' ? ['communication.write', 'ediel_testing.write'] : ['communication.write'] });
    await recordAnswerReview(actorUserId, message.id);
  } catch { /* The processing itself refuses the actor, and makes the task again when it ends. */ }
}

export type InboundProcessing = { actorUserId: string; edielMessageId: string; polledE66RequestScope?: PolledE66RequestScope;
  checkTime?: () => void;
  /** Samma mejl kom till brevlådan som kan svara. Bara överföringen besvaras; innehållet är redan behandlat. */ answerOnly?: true };

/** Reads one message, processes it when it is its turn and then records the task for what has no answer. */
export async function withAnswerReview(input: InboundProcessing, work: (params: InboundProcessing & { message: EdielMessageRow | null }) => Promise<EdielMessageRow>): Promise<EdielMessageRow> {
  const actorUserId = ensureActorUserId(input.actorUserId);
  const checkTime = input.answerOnly ? input.checkTime : undefined;
  return watchAnswers(() => readInTurn(
    () => { checkTime?.(); return getEdielMessageById(input.edielMessageId); },
    (message) => { checkTime?.(); return recordAnswerReviewBeforeWait(actorUserId, message); },
    (message) => { checkTime?.(); return work({ ...input, actorUserId, message }); },
  ), async (result) => {
    // När kopian får vänta lämnas ärendet orört. Låt watchAnswers rapportera även fel som bara blev en händelse.
    try { checkTime?.(); }
    catch (error) {
      if (error === SAME_MAIL_DEADLINE) return;
      throw error;
    }
    await recordAnswerReview(actorUserId, result?.id ?? input.edielMessageId);
  });
}

/** Without one accepted installation there is no case to review; the rejections already sent are then the whole result. */
export const noCaseWhenAllAreRejected = (hasOwnNegative: boolean) => (error: unknown): null => {
  if (hasOwnNegative && error instanceof Error && error.message === 'structural_apply_complete_own_application_required') return null;
  throw error;
};
