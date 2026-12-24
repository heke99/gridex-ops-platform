// Webbansökans sista steg efter ett tecknat avtal: den bestående starten av automatiken och svaret till anroparen.
// Steget görs direkt efter signeringen. Har avtalet väntat på bolagets aktörstest (NY.68) görs samma steg när det är tecknat.
import type { WebsiteEarlyStartRequest } from "./earlyStart";
import { recordEarlyStartRequest } from "@/lib/customer-legal/earlyStartRequest";
import { supabaseService } from "@/lib/supabase/service";
import { legalAcceptanceTypeForModule } from "@/lib/website/publicContracts";
import { transitionCustomerApplicationWorkflow } from "@/lib/website/applicationWorkflow";
import { commitApplicationProvisioning } from "@/lib/website/provisioningSaga";
import { contractLegalMailEvidenceReady } from "./customerApplicationLegal";
import type { WebsiteLegalAcceptanceVersion } from "./customerApplicationLegal";
import { WEBSITE_APPLICATION_SIGNED_CONTRACT_STATUS, WebsiteApplicationError, clean, isObject, stage } from "./customerApplicationShared";

export const WAITING_COMPANY_APPROVAL_STEP = "waiting_company_approval";
export const WAITING_COMPANY_APPROVAL_MESSAGE =
  "Beställningen är mottagen och sparad. Avtalet är inte tecknat ännu, eftersom elhandelsbolaget väntar på ett godkännande. Avtalet tecknas när godkännandet är klart. Kunden behöver inte beställa igen och kan ångra sig under tiden.";

export type WebsiteApplicationCommit = {
  earlyStartRequest?: WebsiteEarlyStartRequest;
  provisioning: Parameters<typeof commitApplicationProvisioning>[0];
  responsePayload: Record<string, unknown>;
  warnings: string[];
};

/** Startar automatiken och sparar svaret. Får köras igen: starten är bunden till ansökan. */
export async function commitWebsiteApplication(input: WebsiteApplicationCommit): Promise<Record<string, unknown>> {
  const { companyId, applicationId } = input.provisioning;
  // This is the durable commit point. No external grid-owner or Ediel automation
  // is allowed before all internal references, legal state and workflow metadata
  // are atomically verified in PostgreSQL.
  const workflow = await stage("application_workflow", () => commitApplicationProvisioning(input.provisioning));

  if (!workflow.continuationJobId) {
    throw new WebsiteApplicationError({
      message:
        "Kundansökan är committad men fortsättningsjobbet saknas. Kör migrationen för canonical customer_application_continuation innan API-kanalen används.",
      status: 503,
      code: "customer_application_continuation_not_ready",
      stage: "application_workflow_committed",
      details: {
        application_id: applicationId,
        workflow_id: workflow.workflowId,
        operation_id: workflow.operationId,
      },
    });
  }

  const processingResponsePayload: Record<string, unknown> = {
    ...input.responsePayload,
    application_id: applicationId,
    workflow_id: workflow.workflowId,
    workflow_state: "canonical_data_committed",
    continuation_job_id: workflow.continuationJobId,
    status: "accepted",
    next_step: "automatic_processing",
    next_action: {
      code: "automatic_processing",
      message:
        "Ansökan är mottagen och OPS fortsätter automatiskt med utskick, anläggningsuppgifter och leverantörsbyte.",
    },
    communication: {
      triggered: [],
      queued: [],
      sent: [],
      failed: [],
      pending: true,
      source_of_truth: "communication_logs",
    },
  };

  await stage("application_workflow_committed", () =>
    transitionCustomerApplicationWorkflow({
      companyId,
      applicationId,
      state: "canonical_data_committed",
      eventCode: "workflow.canonical_data_committed",
      idempotencyKey: `workflow.canonical_data_committed:${applicationId}`,
      snapshotPatch: {
        next_action: "customer_application_continuation",
        continuation_job_id: workflow.continuationJobId,
        initial_readiness_state: workflow.state,
      },
    }),
  );

  const { error: processingUpdateError } = await supabaseService
    .from("website_customer_applications")
    .update({
      status: "processing",
      next_step: "automatic_processing",
      response_payload: processingResponsePayload,
      warnings: input.warnings,
      updated_at: new Date().toISOString(),
    })
    .eq("id", applicationId)
    .eq("company_id", companyId);
  if (processingUpdateError) throw processingUpdateError;

  const { customerId, contractId } = input.provisioning;
  const request = input.earlyStartRequest;
  if (customerId && contractId && input.responsePayload.contract_status === WEBSITE_APPLICATION_SIGNED_CONTRACT_STATUS &&
      request?.requested === true && Number.isSafeInteger(request.version) && request.version > 0) {
    try {
      await recordEarlyStartRequest({
        companyId, customerId, contractId, source: "website", reference: applicationId, version: request.version,
      });
    } catch {
      // Det frivilliga valet får inte stoppa ansökan. Utan registrering kvarstår varningen.
    }
  }

  return processingResponsePayload;
}

/** Accepternas id per villkorsversion, och per den äldre typen, ur signeringens svar. */
export function websiteAcceptanceIds(value: unknown, legalVersions: WebsiteLegalAcceptanceVersion[]): Record<string, string> {
  const exactAcceptanceIds = isObject(value)
    ? Object.fromEntries(
        Object.entries(value)
          .filter((entry): entry is [string, string] =>
            typeof entry[1] === "string",
          ),
      )
    : {};
  const acceptanceIds = { ...exactAcceptanceIds };
  for (const legalVersion of legalVersions) {
    const id = exactAcceptanceIds[legalVersion.id];
    if (!id) continue;
    const legacyType = legalAcceptanceTypeForModule(
      legalVersion.module_key ?? legalVersion.type,
    );
    if (!acceptanceIds[legacyType]) acceptanceIds[legacyType] = id;
  }
  return acceptanceIds;
}

/** Avtalet väntar. Fortsättningen sparas, och den som beställde får veta att avtalet inte är tecknat. */
export async function holdWebsiteApplication(input: WebsiteApplicationCommit & {
  waitingId: string;
  legalVersions: WebsiteLegalAcceptanceVersion[];
  confirmationExpected: boolean;
}): Promise<Record<string, unknown>> {
  const { companyId, applicationId } = input.provisioning;
  const responsePayload: Record<string, unknown> = {
    ...input.responsePayload,
    application_id: applicationId,
    status: "received",
    next_step: WAITING_COMPANY_APPROVAL_STEP,
    next_action: { code: WAITING_COMPANY_APPROVAL_STEP, message: WAITING_COMPANY_APPROVAL_MESSAGE },
  };
  await stage("application_workflow", async () => {
    // Svaret sparas före fortsättningen. Går avtalet vidare under tiden skrivs det nya svaret över detta.
    const { error } = await supabaseService
      .from("website_customer_applications")
      .update({
        status: "pending_review",
        next_step: WAITING_COMPANY_APPROVAL_STEP,
        response_payload: responsePayload,
        warnings: input.warnings,
        updated_at: new Date().toISOString(),
      })
      .eq("id", applicationId)
      .eq("company_id", companyId);
    if (error) throw error;
    const rpc = supabaseService.rpc.bind(supabaseService) as unknown as (
      name: string, args: Record<string, unknown>,
    ) => PromiseLike<{ data: unknown; error: { message: string } | null }>;
    const saved = await rpc("gridex_save_waiting_continuation_v1", {
      p_company_id: companyId,
      p_waiting_id: input.waitingId,
      p_continuation: {
        commit: { earlyStartRequest: input.earlyStartRequest, provisioning: input.provisioning, responsePayload: input.responsePayload, warnings: input.warnings },
        legalVersions: input.legalVersions,
        confirmationExpected: input.confirmationExpected,
      },
    });
    if (saved.error) throw new Error(saved.error.message);
  });
  return responsePayload;
}

/** Avtalet är tecknat efter väntan. Ansökan går vidare med signeringens uppgifter i stället för beställningens. */
export async function continueReleasedWebsiteApplication(companyId: string, continuation: Record<string, unknown>): Promise<void> {
  const commit = continuation.commit as WebsiteApplicationCommit | undefined;
  const signature = isObject(continuation.signature) ? continuation.signature : null;
  const legalVersions = Array.isArray(continuation.legalVersions) ? continuation.legalVersions as WebsiteLegalAcceptanceVersion[] : [];
  if (!commit || !signature || commit.provisioning.companyId !== companyId) throw new Error("waiting_continuation_invalid");
  const acceptanceIds = websiteAcceptanceIds(signature.acceptance_ids, legalVersions);
  const confirmation = continuation.confirmationExpected === true && contractLegalMailEvidenceReady({ acceptanceIds, legalVersions });
  await commitWebsiteApplication({
    earlyStartRequest: commit.earlyStartRequest,
    warnings: commit.warnings,
    responsePayload: {
      ...commit.responsePayload,
      contract_status: WEBSITE_APPLICATION_SIGNED_CONTRACT_STATUS,
      signed_at: clean(signature.signed_at),
      withdrawal_deadline_at: clean(signature.withdrawal_deadline_at),
      signature_snapshot_sha256: clean(signature.signature_snapshot_sha256),
      legal_acceptances: acceptanceIds,
      can_send_agreement_confirmation: confirmation,
    },
    provisioning: {
      ...commit.provisioning,
      snapshot: { ...commit.provisioning.snapshot, legal_acceptance_ids: acceptanceIds, agreement_confirmation_eligible: confirmation },
    },
  });
}
