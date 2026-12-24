import { syncActorTestingForMessage } from "@/lib/ediel/actorTestingEngine";
import { createEdielMessageEvent } from "@/lib/ediel/db";
import { formatErrorMessage } from "@/lib/errors";
import type { EdielMessageRow } from "@/lib/ediel/types";

/** Anroparen har redan avgjort att meddelandet hör till ett aktörstest. */
export async function syncActorTestingGlobally(params: {
  actorUserId: string;
  message: EdielMessageRow;
  phase:
    | "pre_business_processing"
    | "post_ack_processing"
    | "post_generic_processing";
  autoRespond?: boolean;
  autoSend?: boolean;
}): Promise<boolean> {
  try {
    const synced = await syncActorTestingForMessage({
      actorUserId: params.actorUserId,
      edielMessage: params.message,
      autoRespond: params.autoRespond,
      autoSend: params.autoSend,
    });

    if (!synced) return false;

    await createEdielMessageEvent({
      actorUserId: params.actorUserId,
      edielMessageId: params.message.id,
      eventType: "linked",
      eventStatus: "success",
      message:
        "Meddelandet synkades automatiskt till Aktörstest & Produktionssättning.",
      payload: {
        actorTestingGlobalHook: true,
        phase: params.phase,
        companyId: synced.companyId,
        testKey: synced.testKey,
        status: synced.status,
        // The AGT engine can also return earlier responses that it reattached.
        linkedAckMessageIds: synced.createdAckMessages.map(
          (message) => message.id,
        ),
      },
    });

    return true;
  } catch (error) {
    await createEdielMessageEvent({
      actorUserId: params.actorUserId,
      edielMessageId: params.message.id,
      eventType: "manual_note",
      eventStatus: "warning",
      message:
        "Aktörstest-synk kunde inte köras automatiskt för inbound-meddelandet.",
      payload: {
        actorTestingGlobalHook: true,
        phase: params.phase,
        error: formatErrorMessage(error, "Aktörstest-synk misslyckades."),
      },
    }).catch(() => null);

    return false;
  }
}
