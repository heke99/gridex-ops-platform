import { createEdielMessageEvent } from "@/lib/ediel/db";
import { TEST_ENVIRONMENT_STORE_AND_ACKNOWLEDGE_ONLY, TEST_SYSTEM_STORE_AND_ACKNOWLEDGE_ONLY } from "@/lib/ediel/inbound/environmentGate";
import { Z04DReferenceDecisionHold } from "@/lib/ediel/prodat/receivedZ04DReferenceLookup";
import type { EdielMessageRow } from "@/lib/ediel/types";

export async function recordTestEnvironmentGate(params: { actorUserId: string; message: EdielMessageRow; createdAckMessageIds: string[] }) {
  const testSystem = params.message.environment === "production";
  await createEdielMessageEvent({
    actorUserId: params.actorUserId,
    edielMessageId: params.message.id,
    eventType: "validated",
    eventStatus: "info",
    message: testSystem ? "Testsystemet 91100: originalet är lagrat och besvarat som ett aktörstest. Inga affärseffekter."
      : "Testmiljö: originalet är lagrat och kvitterat. Inga affärseffekter.",
    payload: { inboundEnvironmentGate: testSystem ? TEST_SYSTEM_STORE_AND_ACKNOWLEDGE_ONLY : TEST_ENVIRONMENT_STORE_AND_ACKNOWLEDGE_ONLY, createdAckMessageIds: params.createdAckMessageIds,
      authorizesBusinessEffects: false },
  });
}

/** PM.13: the saved decision about field 319 is missing or belongs to other bytes.
 * Nothing is answered. The message says why, and the error itself is unchanged. */
export async function noteReferenceHold(actorUserId:string,message:EdielMessageRow,error:unknown):Promise<void>{
  if(!(error instanceof Z04DReferenceDecisionHold))return;
  await createEdielMessageEvent({actorUserId,edielMessageId:message.id,eventType:'manual_note',eventStatus:'error',
    message:'Behandlingen är stoppad. Det sparade beslutet om fält 319 saknas eller hör inte till originalet. En handläggare måste granska meddelandet. Inget nytt svar skapas.',
    payload:{productionReferenceDecision:'held',authorizesBusinessEffects:false}}).catch(()=>null);
}
