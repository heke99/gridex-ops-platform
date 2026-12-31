import {heldProdatReply, requiresHeldPartition, type HeldProdatReply} from '@/lib/ediel/ack/heldProdatReply';
import { recordCanonicalProdatRuleLog } from '@/lib/ediel/measurement/loggMatning';
import {hasReceivedZ04HStructuralFieldRejection} from '@/lib/ediel/prodat/receivedZ04HStructuralFieldRejection'
import {hasReceivedZ05RejectedIdentityRejection} from '@/lib/ediel/prodat/receivedZ05RejectedIdentityRejection'
import {hasReceivedZ04HRequiredFieldRejection} from '@/lib/ediel/prodat/receivedZ04HRequiredFieldRejection'
import {hasReceivedZ04HRegisterRejection} from '@/lib/ediel/prodat/receivedZ04HRegisterRejection';
import { canonicalResponsePlanFromMessage, readCanonicalAckSnapshot, responsePlanItemFor } from '@/lib/ediel/flows/inboundAckPlan';
import {createReceivedSourceOwnerSession, type SourceOwnerSession} from '@/lib/ediel/sources/receivedSourceOwnerSession'
import type {SourceSwitchCommitObserver} from './sourceSwitchCommit'
import { recordReceivedSourceValidation } from '@/lib/ediel/core/receivedSourceValidationLedger';
import {captureFreshEdielSourceRulePackEvidence} from '@/lib/ediel/core/sourceRulePackEvidence';
import {hasReceivedZ04RequiredStartRejection,assertReceivedZ04RequiredStartActor} from '@/lib/ediel/prodat/receivedZ04RequiredStartRejection';
import {observeReceivedZ04RequiredStart} from '@/lib/ediel/rulebook/canonicalPolicyFieldValidator';
import {receivedOriginalRulePackWitness} from '@/lib/ediel/rulebook/canonicalRulePackRegistry';
import {validateEdifactSyntax} from '@/lib/ediel/core/syntaxValidator';
import {captureEdielTechnicalSyntaxAckEvidence,readEdielTechnicalSourceEndpoint,recordEdielTechnicalSyntaxDecision,technicalSyntaxAckQualification} from '@/lib/ediel/ack/technicalSyntaxAuthority';
import {createHash} from 'node:crypto';
import {readOutboundAckOriginals} from '@/lib/ediel/core/outboundAckOriginals';
import {prodatRegisterGroups} from '@/lib/ediel/prodat/prodatRegisterGroups';
import { repliedOutsideEdiel } from '@/lib/ediel/prodat/receivedOwnFacts';
import {assertEdielTenantActor} from '@/lib/ediel/services/authorization';
import {EdielExecutionFailure} from '@/lib/ediel/core/failureDisposition';
import {readCommittedInboundAck} from '@/lib/ediel/ack/committedInboundAck';
import {prepareSourceAckDraft} from '@/lib/ediel/ack/prepareSourceAckDraft';
import {readRetainedProdatDocumentHold} from '@/lib/ediel/ack/retainedProdatDocumentHold';
import { isInterchangeFile, isInterchangeFilePart } from '@/lib/ediel/ack/interchangeFile';
import {readUnattributedTechnicalIntake} from '@/lib/ediel/inbound/receptions';
import {createReceivedErrApplicationAcks} from '@/lib/ediel/flows/receivedErrApplicationAcks';
import {loadCustomerLifeEventValidationContext} from '@/lib/ediel/production/lifeEventSource';
import {applyInboundCustomerLifeEvent} from '@/lib/ediel/flows/inboundCustomerLifeEvent';
import {applySupplyMarketSource,supplyMarketHasBusinessEffects} from '@/lib/ediel/flows/supplyMarketTransition';
import {recordSupplyReception} from '@/lib/ediel/lastResort/noticeTask';
import {AREA_DECISION_PENDING} from '@/lib/ediel/lastResort/receivedArea';
import {ensureZ04DReferenceTask} from '@/lib/ediel/prodat/receivedZ04DReferenceLookup';
import {isReceivedProduction,noteWaitingProduction} from '@/lib/ediel/production/productionReceipt';
import { applicationReview } from '@/lib/ediel/lastResort/applicationReview';
import {readSupplyReceptionNotice,type SupplyAnswer,type SupplyReceptionState} from '@/lib/ediel/lastResort/supplyReception';
import {tenantSelect} from '@/lib/supabase/tenantQuery';
import {recordHeldAreaReplies,recordHeldSupplyReplies} from '@/lib/ediel/flows/heldSupplyReplyReview';
import { reviewMissingSenderTransport, SENDER_TRANSPORT_UNDECIDED } from '@/lib/ediel/prodat/receivedSenderTransport';
import { holdMissingPartyCountry } from '@/lib/ediel/flows/heldPartyCountry';
import {projectSupplyEndFollowup} from '@/lib/ediel/flows/supplyEndFollowup';
import {applyPermissionMarketSource,type PermissionMarketTransitionResult} from '@/lib/ediel/permissions/permissionMarketTransition';
import {publishSourceSwitchCommit} from '@/lib/ediel/flows/sourceSwitchCommit';
import {createReceivedProdatCommittedEffectAcks} from '@/lib/ediel/flows/receivedProdatStructuralAcks';
import { isInterruption, noteFailedAnswer } from "@/lib/ediel/core/interruptedAnswers";
import { noteReferenceHold, recordTestEnvironmentGate } from "@/lib/ediel/flows/inboundProcessingNotes";
import { noCaseWhenAllAreRejected, withAnswerReview, type InboundProcessing } from "@/lib/ediel/flows/inboundAnswerRun";
import {readReceivedProdatFinalResponsePlan} from '@/lib/ediel/core/receivedProdatFinalResponsePlan';
// lib/ediel/flows/inboundProcessing.ts
import {hasReceivedProdatHeaderRejection,isStoredWithSubtypeProblem} from '@/lib/ediel/prodat/receivedProdatHeaderRejection';
import {isQualifiedProdatApplicationError} from "@/lib/ediel/prodat/prodatDiagnosticProjection";
import {prodatSequenceRejection,prodatWholeMessageRejection} from '@/lib/ediel/prodat/prodatAckMessageFunction';
import {prodatHeaderFieldRejection} from "@/lib/ediel/prodat/prodatHeaderDateRejection";
import {tokenizeEdifact,segmentComposite} from "@/lib/ediel/core/edifactTokenizer";
import {prodatCharacteristicValues} from "@/lib/ediel/prodat/prodatCharacteristicFields";

import {
  createEdielMessageEvent,
  getEdielMessageById,
  getEdielRouteProfileByCommunicationRouteId,
  listEdielMessagesByIds,
} from "@/lib/ediel/db";
import type { EdielMessageRow } from "@/lib/ediel/types";
import {
  ACTIVE_EDIEL_MESSAGE_FAMILIES,
  isActiveEdielMessageFamily,
} from "@/lib/ediel/types";
import { runInboundEdielMailEngine, syncCompanyEdielMailbox } from "@/lib/inbound-mail/edielMailboxPoller";
import { ensureActorUserId } from "@/lib/ediel/flows/shared";
import { formatErrorMessage } from "@/lib/errors";
import { createSupplierSwitchEvent } from "@/lib/operations/db";
import { supabaseService } from "@/lib/supabase/service";
import {
  findMatchingSupplierSwitchRequest,
  matchMeteringPointForEdielMessage,
  matchSiteAndCustomerForMeteringPoint,
} from "@/lib/ediel/matching";
import { linkEdielMessage, updateEdielMessageStatus } from "@/lib/ediel/db";
import {
  getAutomaticAckPolicy,
  type EdielAperakApplicationError,
} from "@/lib/ediel/ack";
import { createCanonicalAckMessage } from "@/lib/ediel/core/kernel";
import { answerWrongRecipient } from '@/lib/ediel/ack/wrongRecipientAck'
import { holdE66WithSeveralSeries } from '@/lib/inbound-mail/e66Steps'
import { processInboundUtiltsMessage } from "@/lib/ediel/flows/utiltsDataRequest";
import { processInboundAckMessage } from "@/lib/ediel/flows/inboundAckProcessing";
import { syncActorTestingGlobally } from "./inboundActorTestingSync";
import {
  resolveCanonicalRuntimeDecisionWithRegistry,
  hasReceivedCanonicalProdatPartialOwner,
  readReceivedCanonicalProdatApplicationObjects,
  type CanonicalRuntimeDecision,
} from "@/lib/ediel/core/runtimeDecision";
import { buildSafeMasterdataProposal } from "@/lib/ediel/operationalVerification";
import { holdInboundSModeTransactions } from "@/lib/ediel/energySharing/sModeInbound";
import { createOrUpdateInboundProdatCase } from "@/lib/ediel/inboundCases";
import {
  applyInboundProdatZ02ToCustomerInfoRequest,
  applyInboundProdatZ14ToMeteringPermission,
} from "@/lib/onboarding/inboundEdielLinking";
import { resolveInboundTenantForMessage } from "@/lib/ediel/core/tenantResolver";
import { analyzeEdielProcessingPipeline } from "@/lib/ediel/orchestrator/edielProcessingPipeline";
import { createOutboxItem } from "@/lib/ediel/outbox/createOutboxItem";
import { applyInboundBusinessStateMachine } from "@/lib/ediel/flows/inboundBusinessStateMachine";
import { processAiBiInboundReconciliation } from "@/lib/ediel/aiBiInboundReconciliation";
import { inboundBusinessEffectsSuppressed } from "@/lib/ediel/inbound/environmentGate";
import { withActiveInboundServiceRejections, type InboundServiceFinding } from "@/lib/ediel/core/inboundServiceChecks";
import { inboundServiceModesForSource } from "@/lib/ediel/core/savedSyntaxDecision";
import { findInterchangeReferenceReuse, SAME_MAIL_DEADLINE } from "@/lib/inbound-mail/interchangeReferenceReuse";

class InterchangeLookupError extends Error {
  constructor() { super("interchange_reception_unproven"); }
}

async function findInboundInterchangeReuseForMessage(message: EdielMessageRow, checkTime?: () => void): Promise<InboundServiceFinding[]> {
  if (message.direction !== "inbound" || message.message_standard !== "edifact" || message.message_family === "CONTRL") return [];
  if (!message.inbound_email_message_id || (message.environment !== "test" && message.environment !== "production")) return [];
  return findInterchangeReferenceReuse({ inboundEmailMessageId: message.inbound_email_message_id, environment: message.environment,
    senderEdielId: message.sender_ediel_id, interchangeReference: message.interchange_reference, requireSuccessfulRead: true, checkTime })
    .catch((cause: unknown) => {
      if (cause === SAME_MAIL_DEADLINE) throw cause;
      throw new InterchangeLookupError();
    });
}

function shouldProcessInboundMessage(message: EdielMessageRow): boolean {
  return (
    message.direction === "inbound" &&
    message.message_standard === "edifact" &&
    message.status !== "cancelled"
  );
}

function hasInboundAckParties(message: EdielMessageRow): boolean {
  return Boolean(
    message.sender_ediel_id?.trim() && message.receiver_ediel_id?.trim(),
  );
}

function inboundActorRefusal(cause:unknown):EdielExecutionFailure {
  const failure=new EdielExecutionFailure({kind:'security_quarantine',code:'EDIEL_INBOUND_EXECUTION_ACTOR_FORBIDDEN'},
    'ediel_inbound_execution_actor_forbidden');
  Object.defineProperty(failure,'cause',{value:cause,enumerable:false,writable:true,configurable:true});
  return failure;
}

function technicalActorRefusal(error:unknown):EdielExecutionFailure|null {
  if(error instanceof EdielExecutionFailure && error.disposition.kind==='security_quarantine')return error;
  // Technical RPC adapters retain trusted PostgREST errors in Error.cause.
  // Public payloads, message text and outer error labels are not authority.
  const seen=new Set<object>();let current=error;
  for(let depth=0;depth<8;depth++){
    if(!(current instanceof Error)||seen.has(current))return null;
    seen.add(current);
    const property=Object.getOwnPropertyDescriptor(current,'cause');
    const cause:unknown=property&&'value' in property?property.value:undefined;
    if(!cause||typeof cause!=='object'||seen.has(cause))return null;
    if(Object.getOwnPropertyDescriptor(cause,'code')?.value==='42501')return inboundActorRefusal(error);
    current=cause;
  }
  return null;
}

async function createAckBlockedEvent(params: {
  checkTime?: () => void;
  actorUserId: string;
  sourceMessage: EdielMessageRow;
  ackFamily: "CONTRL" | "APERAK" | "UTILTS_ERR";
  reason: string;
  error?: unknown;
  details?: Record<string, unknown>;
}) {
  noteFailedAnswer(params.error);
  const record = () => createEdielMessageEvent({
    checkTime: params.checkTime,
    actorUserId: params.actorUserId,
    edielMessageId: params.sourceMessage.id,
    eventType: "manual_note",
    eventStatus: "warning",
    message: `${params.ackFamily} skapades inte: ${params.reason}`,
    payload: {
      blockedBy: "canonical_inbound_ack_guard",
      ackFamily: params.ackFamily,
      sourceMessageId: params.sourceMessage.id,
      messageFamily: params.sourceMessage.message_family,
      messageCode: params.sourceMessage.message_code,
      status: params.sourceMessage.status,
      senderEdielId: params.sourceMessage.sender_ediel_id,
      receiverEdielId: params.sourceMessage.receiver_ediel_id,
      ...params.details,
    },
  });
  try { params.checkTime?.(); await record(); }
  catch (error) {
    if (error !== SAME_MAIL_DEADLINE || params.error === undefined) throw error;
    // watchAnswers rapporterar redan avbrott. Ett annat fel får inte bytas ut mot en utgången tidsgräns.
    if (!isInterruption(params.error)) throw params.error;
  }
}

type CreateAckInput = {
  answerOnly?: true;
  checkTime?: () => void;
  heldReply?:HeldProdatReply;
  actorUserId: string;
  sourceMessage: EdielMessageRow;
  ackFamily: "CONTRL" | "APERAK" | "UTILTS_ERR";
  outcome?: "positive" | "negative";
  messageText?: string | null;
  applicationErrors?: readonly EdielAperakApplicationError[] | null;
  utiltsHeaderRejected?: boolean;
  relatedTransactionReference?:string;
  onProtectedExisting?:()=>void;
  onCreated?:(id:string)=>void;
};
/** Bara en CONTRL kan utebli: när originalet är en del av en fil. */
async function createAckIfMissing(params: CreateAckInput & { ackFamily: "APERAK" | "UTILTS_ERR" }): Promise<EdielMessageRow>;
async function createAckIfMissing(params: CreateAckInput): Promise<EdielMessageRow|null>;
async function createAckIfMissing(params: CreateAckInput): Promise<EdielMessageRow|null> {
  // NY.54, R5.20: filen besvaras med en enda CONTRL, från filens eget original. En del får ingen egen.
  if(params.ackFamily==='CONTRL'&&await isInterchangeFilePart(params.sourceMessage))return null;
  params.checkTime?.();
  const prepared=await prepareSourceAckDraft({actorUserId:params.actorUserId,sourceMessage:params.sourceMessage,
    ackFamily:params.ackFamily,outcome:params.outcome??(params.ackFamily==='UTILTS_ERR'?'negative':'positive'),
    messageText:params.messageText??null,applicationErrors:params.applicationErrors,heldReply:params.heldReply,
    utiltsHeaderRejected:params.utiltsHeaderRejected,relatedTransactionReference:params.relatedTransactionReference,leaveOtherProdatObjectsOpen:!params.heldReply});
  params.checkTime?.();
  // A protected immutable original is returned without a new ACK or blocked-event
  // audit. Its outbox entry is repaired insert-only as 'prepared' (OPS-1811B-22):
  // an existing queued/sending/sent/failed entry keeps its state and is never requeued.
  if(prepared.kind==='existing'){
    // Fynd 025 (#977): an own draft whose enqueue failed earlier has no outbox row; it
    // is queued insert-only. Failure is audited as blocked and propagated.
    if(prepared.queueRepair===true){
      const ack=prepared.message;
      try{await createOutboxItem({actorUserId:params.actorUserId,message:ack,sourceMessageId:params.sourceMessage.id,status:"queued",queueOnlyIfInserted:true,
        payload:{createdBy:"inbound_backend_automation",ackFamily:params.ackFamily,outcome:params.outcome??null,sourceMessageId:params.sourceMessage.id,
          messageFamily:params.sourceMessage.message_family,messageCode:params.sourceMessage.message_code}});}
      catch(error){
        if(!params.answerOnly)await createAckBlockedEvent({error,checkTime:params.checkTime,actorUserId:params.actorUserId,sourceMessage:params.sourceMessage,ackFamily:params.ackFamily,
          reason:`outbox queue misslyckades: ${formatErrorMessage(error, "okänt fel")}`,details:{ackMessageId:ack.id}});
        throw error;
      }
      return ack;
    }
    params.onProtectedExisting?.();
    await createOutboxItem({actorUserId:params.actorUserId,message:prepared.message,sourceMessageId:params.sourceMessage.id,status:'prepared'});
    return prepared.message;
  }
  const ack = await createCanonicalAckMessage({
    checkTime: params.checkTime,
    actorUserId: params.actorUserId,
    sourceMessage: params.sourceMessage,
    ackFamily: params.ackFamily,
    outcome: params.outcome,
    draft:prepared.draft,
  });

  params.checkTime?.();
  // Only a freshly prepared draft reaches this insertion-only queue branch.
  if (["draft", "prepared", "queued", "failed"].includes(String(ack.status))) {
    await createOutboxItem({
      actorUserId: params.actorUserId,
      message: ack,
      sourceMessageId: params.sourceMessage.id,
      status: "queued",
      queueOnlyIfInserted: true,
      payload: {
        createdBy: "inbound_backend_automation",
        ackFamily: params.ackFamily,
        outcome: params.outcome ?? null,
        sourceMessageId: params.sourceMessage.id,
        messageFamily: params.sourceMessage.message_family,
        messageCode: params.sourceMessage.message_code,
      },
    }).catch(async (error) => {
      // Vid svar på en kopia loggar det tekniska steget felet och lämnar kopian kvar för omförsök.
      if (params.answerOnly) throw error;
      await createAckBlockedEvent({ error,
        checkTime: params.checkTime,
        actorUserId: params.actorUserId,
        sourceMessage: params.sourceMessage,
        ackFamily: params.ackFamily,
        reason: `outbox queue misslyckades: ${formatErrorMessage(error, "okänt fel")}`,
        details: { ackMessageId: ack.id },
      });
    });
  }

  params.onCreated?.(ack.id);
  return ack;
}

async function acknowledgeCommittedReceivedErr(actorUserId:string,message:EdielMessageRow){
  // The actual retained response owner decides replay versus a fresh prescribed
  // reply. Retained originals perform reads only; current-authority failures
  // propagate as holds without new blocked-event or outbox writes.
  await createReceivedErrApplicationAcks({actorUserId,message,createAck:scope=>createAckIfMissing({
    actorUserId,sourceMessage:scope.sourceMessage,ackFamily:'APERAK',outcome:'positive',
    relatedTransactionReference:scope.relatedTransactionReference}),repairRetainedAck:async()=>undefined});
}

function isActorTestingInboundCandidate(message: EdielMessageRow): boolean {
  const parsed = message.parsed_payload ?? {};
  const report = message.validation_report ?? {};
  const fileEngine = parsed.fileEngine as { mode?: unknown } | undefined;
  const systemTest = parsed.systemTest as { suite?: unknown } | undefined;

  return (
    message.direction === "inbound" &&
    message.environment === "test" &&
    (fileEngine?.mode === "agt" ||
      report.fileEngineMode === "agt" ||
      String(systemTest?.suite ?? "").toUpperCase() === "AGT")
  );
}

function prodatInternalReview(message: EdielMessageRow): boolean {
  const disposition = message.validation_report?.prodatProcessingDisposition as {kind?: unknown} | undefined;
  return message.message_family === "PRODAT" && disposition?.kind === "internal_review";
}

async function applyCanonicalRuntimeDecision(params: {
  actorUserId: string;
  message: EdielMessageRow;
  originalMessage: EdielMessageRow;
  resolvedCompanyId: string;
}): Promise<{ message: EdielMessageRow; decision: CanonicalRuntimeDecision; sourceOwnerSession: SourceOwnerSession | null; lifeEventSourceReadFailure:string|null; authorizedPartialOwner:boolean; domainObjectCount:number }> {
  const syntax=params.message.message_standard==='edifact'
    ? validateEdifactSyntax({...params.message,status:'received',syntax_check_status:'not_checked',validation_report:{},failure_reason:null}) : null;
  let deathStatusContext:Awaited<ReturnType<typeof loadCustomerLifeEventValidationContext>>;
  let lifeEventSourceReadFailure:string|null=null;
  if(syntax?.ok){
    try{deathStatusContext=await loadCustomerLifeEventValidationContext(params.message,params.actorUserId)}
    catch(error){lifeEventSourceReadFailure=formatErrorMessage(error,'Kundhändelsens skyddade källa kunde inte läsas.')}
  }
  // These series are evaluated once, on the row reloaded after technical validation.
  // Keep the original policy and both authorities. A pre-update runtime belongs to a different row.
  const deferInitialUtiltsRuntime = params.message.message_family === "UTILTS" && ["S02", "S03", "E31"].includes(params.message.message_code)
    && ![params.message, params.originalMessage].some(row => isActorTestingInboundCandidate(row) || inboundBusinessEffectsSuppressed(row));
  const decision = await resolveCanonicalRuntimeDecisionWithRegistry(params.message,{deathStatusContext,actorUserId:params.actorUserId},{commitZ04DReference:true,deferInitialUtiltsRuntime});
  // Registrets PRODAT-regler i läget logg sparas per bolag. Kastar aldrig och ändrar varken beslut eller kvittens.
  await recordCanonicalProdatRuleLog({...params.message,company_id:params.resolvedCompanyId},decision);
  // Only the opaque result of this exact rule invocation may keep independent
  // good own scopes moving past a sibling's internal hold. Public JSON cannot.
  const authorizedPartialOwner=hasReceivedCanonicalProdatPartialOwner(decision,params.message);
  // This exact invocation's complete own APP is only a continuation signal.
  // The native domain owner still checks global FUNCTION and actual business
  // originals/relations for every own object before any effect or receipt.
  const ownApplication=readReceivedCanonicalProdatApplicationObjects(decision,params.message);
  const domainObjectCount=params.message.message_family==='PRODAT'&&['Z04','Z05','Z14','Z15'].includes(params.message.message_code)
    &&decision.syntaxDecision==='accepted'&&decision.functionalDecision==='accepted'
    &&ownApplication?.headerDecision==='accepted'
    &&ownApplication.objects.some(object=>object.applicationDecision==='accepted'&&object.reasonCodes.length===0)
      ?ownApplication.objects.length:0;
  const sourceValidationEvidence = await recordReceivedSourceValidation({
    original: params.originalMessage, validated: params.message, resolvedCompanyId: params.resolvedCompanyId, decision,
  });
  const registryIncidentReview = decision.prodatProcessingDisposition?.kind==='internal_review' &&
    receivedOriginalRulePackWitness(decision.validationReport.rulePackEvidence)===null;
  const protectedPhysicalRejection=hasReceivedZ04RequiredStartRejection(decision,params.message,params.actorUserId)
    ||hasReceivedZ04HRegisterRejection(decision,params.message,params.actorUserId)
    ||hasReceivedZ04HRequiredFieldRejection(decision,params.message,params.actorUserId)
    ||hasReceivedZ04HStructuralFieldRejection(decision,params.message,params.actorUserId)
    ||hasReceivedZ05RejectedIdentityRejection(decision,params.message,params.actorUserId);
  if(params.message.message_family==='PRODAT' && decision.syntaxDecision==='accepted' && (decision.policy||protectedPhysicalRejection) && !registryIncidentReview) {
    if(sourceValidationEvidence.status!=='recorded')throw new Error('prodat_canonical_source_validation_unconfirmed');
    await captureFreshEdielSourceRulePackEvidence(params.resolvedCompanyId,params.message.id);
  }
  const sourceOwnerSession = protectedPhysicalRejection||hasReceivedProdatHeaderRejection(decision,params.message,params.actorUserId)
    ?null:createReceivedSourceOwnerSession(sourceValidationEvidence);
  const now = new Date().toISOString();
  const parsedPayloadBeforeRuntime = params.message.parsed_payload ?? {};
  const validationReportBeforeRuntime = params.message.validation_report ?? {};
  const persistedTenantResolution =
    parsedPayloadBeforeRuntime.tenantResolution ??
    validationReportBeforeRuntime.tenantResolution ??
    null;
  const mergedParsedPayload = {
    ...parsedPayloadBeforeRuntime,
    canonical: decision.parsedPayload,
    ...(persistedTenantResolution ? { tenantResolution: persistedTenantResolution } : {}),
  };
  const mergedValidationReport = {
    ...validationReportBeforeRuntime,
    ...(persistedTenantResolution ? { tenantResolution: persistedTenantResolution } : {}),
    canonicalRuntime: decision.validationReport,
    ...(sourceValidationEvidence.status !== "not_requested" ? { receivedSourceValidationEvidence: sourceValidationEvidence } : {}),
    canonicalRuntimeVersion: "2.5B",
    syntaxDecision: decision.syntaxDecision,
    applicationDecision: decision.applicationDecision,
    functionalDecision: decision.functionalDecision,
    responsePlan: decision.responsePlan,
    prodatProcessingDisposition: decision.prodatProcessingDisposition,
    decisionTrace: decision.decisionTrace,
    sourceRules: decision.sourceRules,
    runtimeTenantResolutionSource: persistedTenantResolution ? "persisted" : "not_available",
    ...(lifeEventSourceReadFailure?{customerLifeEventSourceIncident:{kind:'source_read_unavailable',reason:lifeEventSourceReadFailure,authorizesBusinessEffects:false}}:{}),
  };

  const nextStatus =
    decision.syntaxDecision === "rejected" ? "failed" : "validated";
  const failureReason =
    decision.syntaxDecision === "rejected"
      ? decision.issues
          .filter(
            (item) => item.layer === "syntax" && item.severity === "error",
          )
          .map((item) => item.description)
          .join(" | ") || "EDIFACT syntaxfel."
      : undefined;

  const updated = await updateEdielMessageStatus({
    actorUserId: params.actorUserId,
    edielMessageId: params.message.id,
    status: nextStatus,
    parsedPayload: mergedParsedPayload,
    validationReport: mergedValidationReport,
    parsedAt: params.message.parsed_at ?? now,
    validatedAt: now,
    failedAt: nextStatus === "failed" ? now : undefined,
    failureReason,
  });

  await createEdielMessageEvent({
    actorUserId: params.actorUserId,
    edielMessageId: params.message.id,
    eventType: "validated",
    eventStatus:
      decision.syntaxDecision === "rejected" ||
      decision.applicationDecision === "rejected" ||
      decision.functionalDecision === "rejected" ||
      decision.prodatProcessingDisposition?.kind === "internal_review"
        ? "warning"
        : "success",
    message: "Canonical Ediel Runtime Engine kördes för inbound-meddelandet.",
    payload: {
      batch: "2.5B",
      family: decision.canonical.family,
      messageCode: decision.canonical.messageCode,
      processGroup: decision.canonical.processGroup,
      syntaxDecision: decision.syntaxDecision,
      applicationDecision: decision.applicationDecision,
      functionalDecision: decision.functionalDecision,
      responsePlan: decision.responsePlan,
      issueCount: decision.issues.length,
      prodatProcessingDisposition: decision.prodatProcessingDisposition,
      sourceRules: decision.sourceRules,
      decisionTrace: decision.decisionTrace,
      tenantResolution: persistedTenantResolution,
      runtimeTenantResolutionSource: persistedTenantResolution ? "persisted" : "not_available",
    },
  });

  return { message: updated, decision, sourceOwnerSession,lifeEventSourceReadFailure,authorizedPartialOwner,domainObjectCount };
}


async function recordBackendAutomationPipelineTrace(params: {
  actorUserId: string;
  message: EdielMessageRow;
}) {
  try {
    await analyzeEdielProcessingPipeline({
      actorUserId: params.actorUserId,
      message: params.message,
      createSlaTimers: true,
    });
  } catch (error) {
    await createEdielMessageEvent({
      actorUserId: params.actorUserId,
      edielMessageId: params.message.id,
      eventType: "manual_note",
      eventStatus: "warning",
      message:
        "Backend automation pipeline trace kunde inte sparas. Inboundflödet fortsätter med befintlig runtime-logik.",
      payload: {
        automationPipeline: "trace_failed_non_blocking",
        error: formatErrorMessage(error, "Automation pipeline trace misslyckades."),
      },
    }).catch(() => null);
  }
}

async function createAutomaticPositiveAcks(params: {
  actorUserId: string;
  sourceMessage: EdielMessageRow;
  deferProdatPositive?:boolean;
  heldReply?:HeldProdatReply;
}) {
  const createdIds: string[] = [];
  // A bilateral capability that is no longer current, or a source missing
  // the physical process reference, leaves no qualified policy. Retain the
  // source for review without manufacturing a guide, ACK or domain effect.
  let policy: Awaited<ReturnType<typeof getAutomaticAckPolicy>>;
  try{policy = await getAutomaticAckPolicy(params.sourceMessage);}
  catch(error){
    const code=error instanceof Error?error.message:'';
    const wire=params.sourceMessage.message_family==='PRODAT'&&params.sourceMessage.direction==='inbound'&&params.sourceMessage.raw_payload
      ?tokenizeEdifact(params.sourceMessage.raw_payload):null;
    const missingSubtype=code==='prodat_subtype_unknown:missing'&&wire!==null&&prodatCharacteristicValues('223',wire.segments,wire.una).length===0;
    if(!missingSubtype&&!/^(?:prodat_bilateral_capability_required:|canonical_ediel_application_reference_required:PRODAT:)/.test(code))throw error;
    await createAckBlockedEvent({actorUserId:params.actorUserId,sourceMessage:params.sourceMessage,ackFamily:"APERAK",
      reason:formatErrorMessage(error,"Källbunden kvittenspolicy saknas.")});
    return createdIds;
  }

  if (
    (policy.shouldSendContrl || policy.shouldSendPositiveAperak) &&
    !hasInboundAckParties(params.sourceMessage)
  ) {
    await createAckBlockedEvent({
      actorUserId: params.actorUserId,
      sourceMessage: params.sourceMessage,
      ackFamily: policy.shouldSendContrl ? "CONTRL" : "APERAK",
      reason:
        "inbound sender/receiver saknas. Meddelandet kvitteras inte automatiskt.",
      details: {
        shouldSendContrl: policy.shouldSendContrl,
        shouldSendPositiveAperak: policy.shouldSendPositiveAperak,
      },
    });
    return createdIds;
  }

  const contrlPlan = responsePlanItemFor(params.sourceMessage, "CONTRL");
  if (policy.shouldSendContrl || contrlPlan) {
    try {
      await createAckIfMissing({
        onCreated: id => createdIds.push(id),
        actorUserId: params.actorUserId,
        sourceMessage: params.sourceMessage,
        ackFamily: "CONTRL",
        outcome: contrlPlan?.outcome === "negative" ? "negative" : "positive",
        messageText: contrlPlan?.reason ?? "Automatiskt CONTRL.",
      });
    } catch (error) {
      await createAckBlockedEvent({ error,
        actorUserId: params.actorUserId,
        sourceMessage: params.sourceMessage,
        ackFamily: "CONTRL",
        reason:
          error instanceof Error
            ? error.message
            : "Okänt fel vid CONTRL-skapande.",
      });
    }
  }

  const utiltsErrPlan = responsePlanItemFor(params.sourceMessage, "UTILTS_ERR");
  if (utiltsErrPlan) {
    try {
      await createAckIfMissing({
        onCreated: id => createdIds.push(id),
        actorUserId: params.actorUserId,
        sourceMessage: params.sourceMessage,
        ackFamily: "UTILTS_ERR",
        outcome: "negative",
        messageText: utiltsErrPlan.reason,
      });
    } catch (error) {
      await createAckBlockedEvent({ error,
        actorUserId: params.actorUserId,
        sourceMessage: params.sourceMessage,
        ackFamily: "UTILTS_ERR",
        reason:
          error instanceof Error
            ? error.message
            : "Okänt fel vid UTILTS_ERR-skapande.",
      });
    }

    return createdIds;
  }

  const aperakPlan = responsePlanItemFor(params.sourceMessage, "APERAK");
  const shouldSendAperakFromPlan = Boolean(
    aperakPlan?.outcome &&
      (aperakPlan.outcome === "negative" ||
        params.sourceMessage.requires_aperak ||
        params.sourceMessage.message_family === "PRODAT" ||
        params.sourceMessage.message_family === "UTILTS"),
  );
  const internalReview = prodatInternalReview(params.sourceMessage);
  const deferPositive=params.deferProdatPositive===true||params.sourceMessage.message_family==='PRODAT'
    &&['Z04','Z05','Z14','Z15'].includes(params.sourceMessage.message_code);
  const applicationErrors = internalReview||deferPositive
    ? aperakPlan?.applicationErrors?.filter(isQualifiedProdatApplicationError)
    : aperakPlan?.applicationErrors;
  if ((policy.shouldSendPositiveAperak || shouldSendAperakFromPlan) &&
      (!(internalReview||deferPositive) || aperakPlan?.outcome === "negative" && Boolean(applicationErrors?.length))) {
    try {
      await createAckIfMissing({
        onCreated: id => createdIds.push(id),
        actorUserId: params.actorUserId,
        sourceMessage: params.sourceMessage,
        ackFamily: "APERAK",
        outcome: aperakPlan?.outcome === "negative" ? "negative" : "positive",
        messageText: aperakPlan?.reason ?? "Automatiskt APERAK.",
        applicationErrors: applicationErrors ?? null,
        heldReply: params.heldReply,
        utiltsHeaderRejected: aperakPlan?.utiltsHeaderRejected,
      });
    } catch (error) {
      await createAckBlockedEvent({ error,
        actorUserId: params.actorUserId,
        sourceMessage: params.sourceMessage,
        ackFamily: "APERAK",
        reason: formatErrorMessage(error, "Okänt fel vid APERAK-skapande."),
      });
    }
  }

  return createdIds;
}

/** A final positive response is projected only from the real committed own
 * domain receipt. A held response cannot reinterpret a completed business TX. */
async function createCommittedDomainAcks(actorUserId:string,message:EdielMessageRow,heldReply?:HeldProdatReply):Promise<string[]>{
  if(!message.company_id)return[];
  try{return await createReceivedProdatCommittedEffectAcks({actorUserId,companyId:message.company_id,sourceMessageId:message.id,
    heldReply,ownNegativeErrors:canonicalResponsePlanFromMessage(message).find(plan=>plan.family==='APERAK'&&plan.outcome==='negative')?.applicationErrors?.filter(isQualifiedProdatApplicationError)})}
  catch(error){
    await createAckBlockedEvent({error,actorUserId,sourceMessage:message,ackFamily:'APERAK',
      reason:formatErrorMessage(error,'Egna positiva svar inväntar beständiga skrivkvitton.')});
    return[];
  }
}

/** NY.19, NY.35, NY.60, SV.08: a received Z04A or Z04D always leaves a task for a
 * person the same day. Null for every other source. `answerable` is true when its
 * reception receipt also qualifies a positive APERAK. The receipt executes nothing;
 * the supply still needs its own ground. A failure is thrown: the source must never
 * look handled without its task. Until the answer is known the task says it is
 * missing; without `refresh` an existing task is left as it is. */
async function receiveSupplyNotice(message:EdielMessageRow,state:SupplyReceptionState,answer:SupplyAnswer='missing',refresh=false):Promise<{answerable:boolean}|null>{
  if(message.message_family!=='PRODAT'||message.message_code!=='Z04'||message.direction!=='inbound'||!message.company_id||!message.raw_payload)return null;
  return recordSupplyReception({companyId:message.company_id,messageId:message.id,rawPayload:message.raw_payload,
    receivedAt:message.message_received_at??message.created_at,state,answer,refresh});
}

/** The APERAK that actually exists for the source. It counts as answered when it is
 * sent or in a status that the outbox sends by itself, 'prepared' included. An uncertain
 * delivery may already have arrived. 'rejected' is a complete negative answer. */
async function readSupplyAnswer(companyId:string,messageId:string):Promise<SupplyAnswer|'rejected'>{
  // The stored rows themselves: the source may have failed before it got the
  // confirmed rule basis that the ordinary status read requires.
  const stored=await tenantSelect(companyId,'ediel_messages','id,ack_outcome,raw_payload')
    .eq('related_message_id',messageId).eq('direction','outbound').eq('message_family','APERAK');
  if(stored.error)throw stored.error;
  const answers=(stored.data??[]) as unknown as Pick<EdielMessageRow,'id'|'ack_outcome'|'raw_payload'>[];
  if(!answers.length)return 'missing';
  const accepts=(answer:{raw_payload:string|null})=>{const {segments,una}=tokenizeEdifact(answer.raw_payload??'');
    return segments.some(token=>token.tag==='ERC'&&segmentComposite(token,1,una)[0]==='100')};
  if(!answers.some(accepts))return 'rejected';
  const {data,error}=await tenantSelect(companyId,'ediel_outbox','ediel_message_id,status').in('ediel_message_id',answers.map(answer=>answer.id));
  if(error)throw error;
  const outbox=(data??[]) as unknown as {ediel_message_id:string;status:string}[];
  if(outbox.some(row=>row.status==='delivery_uncertain'))return 'uncertain';
  const underway=new Set(outbox.filter(row=>['prepared','queued','sending','sent'].includes(row.status)).map(row=>row.ediel_message_id));
  if(answers.some(answer=>!underway.has(answer.id)))return 'unsent';
  return answers.every(answer=>answer.ack_outcome==='positive')?'positive':'partial';
}

/** Brings the task in line with the stored answer. A path that did not execute the
 * supply knows only the answer, so an already settled task keeps its text there. */
async function settleSupplyNotice(message:EdielMessageRow,state?:SupplyReceptionState,noAnswer:'missing'|'unrouted'|'held'='missing'):Promise<void>{
  if(message.message_family!=='PRODAT'||message.message_code!=='Z04'||message.direction!=='inbound'||!message.company_id||!message.raw_payload
    ||inboundBusinessEffectsSuppressed(message))return;
  const notice=readSupplyReceptionNotice(message.raw_payload);
  if(!notice)return;
  try{
    const stored=await readSupplyAnswer(message.company_id,message.id),answer=stored==='missing'?noAnswer:stored;
    if(answer!=='rejected')await receiveSupplyNotice(message,state??'ground_missing',answer,state!==undefined||(answer!=='positive'&&answer!=='partial'));
  }finally{
    // PM.13: an unknown or missing field 319 has its own task, also when everything
    // was refused. It reads the saved decision only, never the answer. A failure is
    // thrown and the next run tries again.
    if(notice.subtype!=='A')await ensureZ04DReferenceTask(message);
  }
}

/** KQ7, NY.44: a permission notice held for review is still answered in time when
 * its own held-answer receipt says so. The receipt carries the reply only. */
async function hasHeldPermissionAnswer(message:EdielMessageRow,permission:PermissionMarketTransitionResult|null,hasOwnNegative:boolean):Promise<boolean>{
  if(!message.company_id||!message.raw_payload||!permission?.manifest?.some(entry=>entry.status==='held'))return false;
  try{return await readReceivedProdatFinalResponsePlan({companyId:message.company_id,sourceMessageId:message.id,rawPayload:message.raw_payload})!==null}
  // Own negatives never wait for this read. Otherwise the committed path
  // reports the same failure as a blocked reply.
  catch{return !hasOwnNegative}
}

async function linkInboundProdatMessageCanonically(params: {
  actorUserId: string;
  message: EdielMessageRow;
}) {
  const meteringPointId = await matchMeteringPointForEdielMessage(
    params.message,
  );
  const siteAndCustomer = await matchSiteAndCustomerForMeteringPoint({
    meteringPointId,
    companyId: params.message.company_id ?? null,
  });
  const matchedSwitch = await findMatchingSupplierSwitchRequest(params.message);

  await linkEdielMessage({
    actorUserId: params.actorUserId,
    edielMessageId: params.message.id,
    switchRequestId: matchedSwitch?.id ?? null,
    customerId: siteAndCustomer?.customerId ?? null,
    siteId: siteAndCustomer?.siteId ?? null,
    meteringPointId,
    gridOwnerId: siteAndCustomer?.gridOwnerId ?? null,
    relatedMessageId: null,
  });

  return {
    meteringPointId,
    siteAndCustomer,
    matchedSwitch,
  };
}

async function processInboundProdatMessage(params: {
  technicalAckIds: readonly string[];
  actorUserId: string;
  message: EdielMessageRow;
  onSourceSwitchCommitted?: SourceSwitchCommitObserver;
  committedSupplyResult?: Awaited<ReturnType<typeof applySupplyMarketSource>>;
}) {
  const canonicalLinks = await linkInboundProdatMessageCanonically({
    actorUserId: params.actorUserId,
    message: params.message,
  });

  await updateEdielMessageStatus({
    actorUserId: params.actorUserId,
    edielMessageId: params.message.id,
    status: "parsed",
    parsedPayload: params.message.parsed_payload ?? {},
  });

  const inboundCase = await createOrUpdateInboundProdatCase({
    actorUserId: params.actorUserId,
    message: params.message,
  });

  const customerInfoLink = await applyInboundProdatZ02ToCustomerInfoRequest({
    actorUserId: params.actorUserId,
    message: params.message,
  });

  const meteringPermissionLink =
    await applyInboundProdatZ14ToMeteringPermission({
      actorUserId: params.actorUserId,
      message: params.message,
    });

  if (!canonicalLinks.matchedSwitch) {
    const businessState = await applyInboundBusinessStateMachine({
      actorUserId: params.actorUserId,
      message: params.message,
      customerInfoRequestId:
        (customerInfoLink as { customerInfoRequestId?: string | null } | null)?.customerInfoRequestId ??
        (customerInfoLink as { requestId?: string | null } | null)?.requestId ??
        null,
      permissionSourceResult: meteringPermissionLink,
      source: "prodat_without_strong_switch_match",
      committedSupplyResult: params.committedSupplyResult,
      onSourceSwitchCommitted: params.onSourceSwitchCommitted,
    });

    const safeApplyProposalChanges = ["Z06", "Z10"].includes(
      String(params.message.message_code),
    )
      ? await buildSafeMasterdataProposal(params.message)
      : [];

    if (safeApplyProposalChanges.length > 0) {
      await createEdielMessageEvent({
        actorUserId: params.actorUserId,
        edielMessageId: params.message.id,
        eventType: "manual_note",
        eventStatus: "warning",
        message:
          "Safe apply-förslag skapades för Z06/Z10 utan stark switch-koppling. Masterdata skrevs inte över automatiskt.",
        payload: {
          batch: "6B",
          safeApply: true,
          appliedAutomatically: false,
          proposedChanges: safeApplyProposalChanges,
          reviewRequired: true,
          inboundCaseId: inboundCase?.id ?? null,
          customerInfoRequestLink: customerInfoLink,
          meteringPermissionLink,
        },
      });
    }

    const ackIds = await createAutomaticPositiveAcks({
      actorUserId: params.actorUserId,
      sourceMessage: params.message,
    });
    const ackSnapshot = await readCanonicalAckSnapshot(params.message, params.actorUserId);

    await createEdielMessageEvent({
      actorUserId: params.actorUserId,
      edielMessageId: params.message.id,
      eventType: "validated",
      eventStatus: "warning",
      message:
        "Inbound PRODAT kvitterades automatiskt och lades i admin-godkännande eftersom stark switch-koppling saknas.",
      payload: {
        createdAckMessageIds: [...new Set([...params.technicalAckIds, ...ackIds])],
        canonicalAckState: ackSnapshot.canonicalAckState,
        ackMessages: ackSnapshot.ackMessages,
        safeApplyProposalChanges,
        inboundCaseId: inboundCase?.id ?? null,
        customerInfoRequestLink: customerInfoLink,
        meteringPermissionLink,
        businessState,
      },
    });

    return;
  }

  // Switch status transitions for inbound PRODAT have exactly ONE writer:
  // applyInboundBusinessStateMachine below. The previous inline Z04/Z05
  // updates here duplicated the write and wrongly completed switches on Z05.
  const businessState = await applyInboundBusinessStateMachine({
    actorUserId: params.actorUserId,
    message: params.message,
    matchedSwitchRequestId: canonicalLinks.matchedSwitch.id,
    customerInfoRequestId:
      (customerInfoLink as { customerInfoRequestId?: string | null } | null)?.customerInfoRequestId ??
      (customerInfoLink as { requestId?: string | null } | null)?.requestId ??
      null,
    permissionSourceResult: meteringPermissionLink,
    source: "prodat_with_strong_switch_match",
    committedSupplyResult: params.committedSupplyResult,
      onSourceSwitchCommitted: params.onSourceSwitchCommitted,
  });

  const safeApplyProposalChanges = ["Z06", "Z10"].includes(
    String(params.message.message_code),
  )
    ? await buildSafeMasterdataProposal(params.message)
    : [];

  if (safeApplyProposalChanges.length > 0) {
    await createEdielMessageEvent({
      actorUserId: params.actorUserId,
      edielMessageId: params.message.id,
      eventType: "manual_note",
      eventStatus: "warning",
      message:
        "Safe apply-förslag skapades för Z06/Z10. Masterdata skrevs inte över automatiskt.",
      payload: {
        batch: "6B",
        safeApply: true,
        appliedAutomatically: false,
        proposedChanges: safeApplyProposalChanges,
        reviewRequired: true,
        inboundCaseId: inboundCase?.id ?? null,
        customerInfoRequestLink: customerInfoLink,
        meteringPermissionLink,
        businessState,
      },
    });
  }

  const ackIds = await createAutomaticPositiveAcks({
    actorUserId: params.actorUserId,
    sourceMessage: params.message,
  });
  const ackSnapshot = await readCanonicalAckSnapshot(params.message, params.actorUserId);

  await createSupplierSwitchEvent(supabaseService, {
    switchRequestId: canonicalLinks.matchedSwitch.id,
    eventType: "ediel_inbound_processed",
    eventStatus: "success",
    message:
      "Inbound PRODAT behandlad via canonical inbound flow och staging-case skapades för eventuell admin-granskning.",
    payload: {
      edielMessageId: params.message.id,
      createdAckMessageIds: [...new Set([...params.technicalAckIds, ...ackIds])],
      canonicalAckState: ackSnapshot.canonicalAckState,
      ackMessages: ackSnapshot.ackMessages,
      safeApplyProposalChanges,
      inboundCaseId: inboundCase?.id ?? null,
      customerInfoRequestLink: customerInfoLink,
      meteringPermissionLink,
      businessState,
    },
  });

  await createEdielMessageEvent({
    actorUserId: params.actorUserId,
    edielMessageId: params.message.id,
    eventType: "validated",
    eventStatus: "success",
    message:
      "Inbound PRODAT processad via canonical inbound flow och staging-case skapat.",
    payload: {
      matchedSwitchRequestId: canonicalLinks.matchedSwitch.id,
      createdAckMessageIds: [...new Set([...params.technicalAckIds, ...ackIds])],
      canonicalAckState: ackSnapshot.canonicalAckState,
      ackMessages: ackSnapshot.ackMessages,
      safeApplyProposalChanges,
      inboundCaseId: inboundCase?.id ?? null,
      businessState,
    },
  });
}

/** A fixed whole positive protocol response permits a read-only replay. It
 * does not assert private core completion or cancel any existing worker. */
async function hasRetainedPositiveZ02Protocol(actorUserId:string,source:EdielMessageRow):Promise<boolean>{
  if(source.direction!=='inbound'||source.message_standard!=='edifact'||source.message_family!=='PRODAT'
    ||source.message_code!=='Z02'||!source.company_id||!source.raw_payload||!['test','production'].includes(source.environment))return false;
  const companyId=source.company_id,raw=source.raw_payload;
  // A bounded company-wide presence hint avoids requiring a source-rule basis
  // before first processing. Neither these public rows nor their relations,
  // status/outcome fields or parsed payload can authorize a replay return.
  const hint=await supabaseService.from('ediel_messages').select('id').eq('company_id',companyId)
    .eq('environment',source.environment).eq('direction','outbound').eq('message_family','APERAK').limit(1);
  if(hint.error!==null||!Array.isArray(hint.data))throw new Error('ediel_z02_terminal_availability_unavailable',{cause:hint.error});
  if(!hint.data.length)return false;
  await assertEdielTenantActor({companyId,actorUserId,permission:'communication.write'});
  // This legacy service read supplies availability only. The v2 actor/source
  // owner below is required even if every returned legacy flag says qualified.
  const {data,error}=await supabaseService.rpc('gridex_read_outbound_acks_for_source_v1',{
    p_source_message_id:source.id,p_ack_family:'APERAK'});
  const legacy=data as {version?:unknown;sourceMessageId?:unknown;sourcePayloadHash?:unknown;companyId?:unknown;environment?:unknown;originals?:unknown}|null;
  const sourceHash=createHash('sha256').update(raw,'utf8').digest('hex');
  if(error!==null||!legacy||legacy.version!==1||legacy.sourceMessageId!==source.id||legacy.sourcePayloadHash!==sourceHash
    ||legacy.companyId!==companyId||legacy.environment!==source.environment||!Array.isArray(legacy.originals))
    throw new Error('ediel_z02_terminal_availability_invalid',{cause:error});
  const positiveAvailable=legacy.originals.some(candidate=>{
    const item=candidate as {message?:EdielMessageRow};
    if(!item.message?.raw_payload)throw new Error('ediel_z02_terminal_availability_invalid');
    const wire=tokenizeEdifact(item.message.raw_payload);
    return wire.segments.some(row=>row.tag==='ERC'&&segmentComposite(row,1,wire.una)[0]==='100');
  });
  if(!positiveAvailable)return false;
  if((source as EdielMessageRow&{immutable_payload_hash?:unknown}).immutable_payload_hash!==sourceHash)
    throw new Error('ediel_z02_terminal_original_hash_mismatch');
  const wire=tokenizeEdifact(raw);
  const unh=wire.segments.filter(row=>row.tag==='UNH'),bgm=wire.segments.filter(row=>row.tag==='BGM');
  if(unh.length!==1||bgm.length!==1||segmentComposite(unh[0],2,wire.una)[0]!=='PRODAT'
    ||segmentComposite(bgm[0],1,wire.una)[0]!=='Z02')throw new Error('ediel_z02_terminal_original_scope_mismatch');
  const groups=prodatRegisterGroups(wire.segments,wire.una).groups.filter(group=>group.registerPosition===1);
  if(!groups.length)return false;
  const expected=groups.map(group=>{
    const references=group.segments.filter(row=>row.tag==='RFF'&&segmentComposite(row,1,wire.una)[0]==='LI')
      .map(row=>segmentComposite(row,1,wire.una)[1]);
    return {objectId:group.itemId,identityAgency:group.identityAgency,firstLineIndex:group.segments[0].index,
      lineItemReference:references.length===1?references[0]:null};
  });
  // Protected v2 pins actual raw/hash/environment, private source rules, born
  // ACK owner/physical scope and current actor/legal namespace after its waits.
  const originals=await readOutboundAckOriginals(source.id,'APERAK',source,undefined,{actorUserId,phase:'prepare'});
  if(originals.some(original=>original.status!=='qualified'))throw new Error('ediel_z02_terminal_original_unavailable');
  const outcomes=originals.flatMap(original=>original.correlation.prodatObjectOutcomes??[]);
  if(outcomes.some(own=>own.outcome==='negative')||!expected.every(own=>own.objectId&&own.lineItemReference
    &&outcomes.some(result=>result.outcome==='positive'&&result.objectId===own.objectId&&result.identityAgency===own.identityAgency
      &&result.firstLineIndex===own.firstLineIndex&&result.lineItemReference===own.lineItemReference)))return false;
  // Preserve current command authority even though this branch writes nothing.
  // These checks are invocation-local and occur after the protected read wait.
  await assertEdielTenantActor({companyId,actorUserId,permission:'communication.write'});
  await assertEdielTenantActor({companyId,actorUserId,permission:'metering.write'});
  return true;
}

export async function processInboundEdielMessage(input: InboundProcessing) {
  return withAnswerReview(input, async (params) => {
    const result = await processInboundMessage(params); return result;
  });
}

async function processInboundMessage(params: InboundProcessing & { message: EdielMessageRow | null }) {
  const { actorUserId, message } = params;
  if (!message) throw new Error("Ediel-meddelandet hittades inte");

  // The private born disposition is permanent and precedes any legal patch.
  // Its read failure cannot be treated as an ordinary source or an ACK basis.
  const protectedIntake = message.direction==='inbound' && message.company_id===null
    && message.message_standard==='edifact' && (['PRODAT','UTILTS'].includes(message.message_family) || isInterchangeFile(message.raw_payload))
    ? await readUnattributedTechnicalIntake({actorUserId,sourceMessageId:message.id,
      sourcePayloadHash:createHash('sha256').update(message.raw_payload ?? '', 'utf8').digest('hex'),environment:message.environment})
    : null;

  // NY.54: en fils original bär bara filens CONTRL. Kvittenserna i filen behandlas på sina egna delar.
  if(!params.answerOnly && !protectedIntake && message.direction==='inbound' && ['CONTRL','APERAK','UTILTS_ERR'].includes(message.message_family)){
    // A protected old own receipt is read before current route/guide/runtime
    // loaders and public projection writes. Legacy summaries stay unknown.
    const committed=await readCommittedInboundAck({actorUserId,message});
    if(committed){
      if(message.message_family==='UTILTS_ERR')await acknowledgeCommittedReceivedErr(actorUserId,message);
      return message;
    }
  }

  if (message.direction === 'inbound' && (message.message_standard === 'ai_list' || message.message_family === 'AI_LIST')) {
    if (inboundBusinessEffectsSuppressed(message)) {
      await recordTestEnvironmentGate({ actorUserId, message, createdAckMessageIds: [] });
      return message;
    }
    await processAiBiInboundReconciliation({ actorUserId, message });
    return message;
  }

  if (!shouldProcessInboundMessage(message)) {
    await createEdielMessageEvent({
      actorUserId,
      edielMessageId: message.id,
      eventType: "manual_note",
      eventStatus: "warning",
      message:
        "Batch 6 hoppade över meddelandet eftersom det inte är inbound EDIFACT i aktivt flöde.",
      payload: {
        direction: message.direction,
        standard: message.message_standard,
      },
    });
    return message;
  }

  if (message.company_id && await repliedOutsideEdiel(message)) {
    await assertEdielTenantActor({ companyId: message.company_id, actorUserId, permissionAnyOf: message.environment === 'test' ? ['communication.write', 'ediel_testing.write'] : ['communication.write'] });
    return message;
  }

  // An unknown physical directory is held before any technical receipt or
  // tenant/runtime attribution, including when no technical endpoint exists.
  // Steg 8: active ombud-level service checks make the technical receipt negative (logg mode: unchanged).
  // A-UNB-DUBBLETT (aktiv): a reused UNB/0020 from the same sender in the same
  // environment is answered with a negative CONTRL and gets no business effect.
  const checkTime = params.answerOnly ? params.checkTime : undefined;
  const interchangeReuse=await findInboundInterchangeReuseForMessage(message, checkTime);
  checkTime?.();
  const selectedSyntax=withActiveInboundServiceRejections(validateEdifactSyntax({...message,status:'received',syntax_check_status:'not_checked',validation_report:{},failure_reason:null}),message.raw_payload,await inboundServiceModesForSource(message),interchangeReuse);
  checkTime?.();
  if(selectedSyntax.grammarQualification==='unavailable') {
    await createEdielMessageEvent({checkTime,actorUserId,edielMessageId:message.id,eventType:'manual_note',eventStatus:'warning',
      message:'Selected UNSM-directory saknar kvalificerad full källgrammatik; inbound hålls före kvittens och affärseffekter.',
      payload:{reason:'ediel_unsm_directory_source_unavailable',issues:selectedSyntax.issues}});
    return message;
  }

  if(selectedSyntax.ok){
    try{if(await hasRetainedPositiveZ02Protocol(actorUserId,message))return message;}
    catch(error){throw technicalActorRefusal(error)??error;}
  }

  // Syntax belongs to the actual wire and transport endpoint. It precedes
  // legal tenant routing and grants no business attribution or guide approval.
  let acceptedTechnicalAcknowledgementCompanyId: string | null = null;
  let retainedAcceptedTechnicalAcknowledgement = false;
  let createdTechnicalAckId: string | null = null;
  // A grammar-qualified physical A210 refusal must precede even diagnostic
  // tenant writes. NULL technical endpoints remain lawful for other sources;
  // this current actor READ grants no response or business capability.
  if(selectedSyntax.ok&&message.message_family==='PRODAT'&&message.message_code==='Z04'&&message.company_id&&message.raw_payload){
    const wire=tokenizeEdifact(message.raw_payload);
    if(observeReceivedZ04RequiredStart({rawSegments:wire.segments.map(row=>row.raw),una:wire.una}).length
      &&!await assertReceivedZ04RequiredStartActor(message,actorUserId))return message;
  }
  if(message.message_family!=='CONTRL') {
    checkTime?.();
    try {
      const endpoint=await readEdielTechnicalSourceEndpoint(message.id,{actorUserId,phase:'prepare'});
      if(endpoint) {
        if(endpoint.environment!==message.environment || endpoint.sourceHash!==createHash('sha256').update(message.raw_payload ?? '', 'utf8').digest('hex'))throw new Error('technical_source_wire_scope_mismatch');
        checkTime?.();
        try {
          await assertEdielTenantActor({companyId:endpoint.companyId,actorUserId,permission:'communication.write'});
        } catch(error) {
          if(error instanceof EdielExecutionFailure && error.disposition.kind==='security_quarantine')throw error;
          // A direct PostgREST permission error is trusted only at this actual
          // actor-check stage; keep every other actor/read error unchanged.
          if(error&&typeof error==='object'&&Object.getOwnPropertyDescriptor(error,'code')?.value==='42501')throw inboundActorRefusal(error);
          throw error;
        }
        checkTime?.();
        const syntax=selectedSyntax;
        await recordEdielTechnicalSyntaxDecision({companyId:endpoint.companyId,sourceMessageId:message.id,sourceHash:endpoint.sourceHash,
          syntaxDecision:syntax.ok?'accepted':'rejected',reasonCodes:syntax.issues.filter(issue=>issue.severity==='error').map(issue=>issue.code),execution:{actorUserId,phase:'prepare'}});
        checkTime?.();
        const capturedSyntax=await captureEdielTechnicalSyntaxAckEvidence(endpoint.companyId,message.id,{actorUserId,phase:'prepare'});
        let protectedExistingTechnicalAck=false;
        checkTime?.();
        const technicalAck=await createAckIfMissing({answerOnly:params.answerOnly,checkTime,actorUserId,sourceMessage:message,ackFamily:'CONTRL',outcome:syntax.ok?'positive':'negative',
          onCreated:id=>{createdTechnicalAckId=id;},
          onProtectedExisting:()=>{protectedExistingTechnicalAck=true;}});
        const qualifiedSyntax=technicalSyntaxAckQualification({evidence:capturedSyntax,companyId:endpoint.companyId,
          environment:endpoint.environment,sourceMessageId:message.id});
        // Automatic test communication needs both the protected syntax owner
        // and the actual freshly persisted or protected retained CONTRL. This
        // local result never authorizes the separate business-source owner.
        if(technicalAck && syntax.ok && qualifiedSyntax?.syntaxDecision==='accepted' && qualifiedSyntax.sourceHash===endpoint.sourceHash
          && technicalAck.company_id===endpoint.companyId && technicalAck.environment===endpoint.environment
          && technicalAck.direction==='outbound' && technicalAck.message_family==='CONTRL'
          && technicalAck.related_message_id===message.id && typeof technicalAck.raw_payload==='string' && technicalAck.raw_payload.length>0) {
          acceptedTechnicalAcknowledgementCompanyId=endpoint.companyId;
          retainedAcceptedTechnicalAcknowledgement=protectedExistingTechnicalAck;
        }
      }
    } catch(error) {
      if(error === SAME_MAIL_DEADLINE) throw error;
      const securityRefusal=technicalActorRefusal(error);
      if(securityRefusal)throw securityRefusal;
      await createAckBlockedEvent({error,checkTime,actorUserId,sourceMessage:message,ackFamily:'CONTRL',
        reason:formatErrorMessage(error,'Teknisk kvittens kunde inte kvalificeras.')});
      // En äldre CONTRL kan redan ligga i utkorgen. Kopian måste få försöka igen även när felet inte är ett lås eller tidsavbrott.
      if(params.answerOnly) {
        if(isInterruption(error))return message; // watchAnswers rapporterar avbrottet.
        throw error;
      }
    }
  }
  // Beslutet om fel mottagare läser självt det skyddade kvittot. Det skiljer äldre original utan kvitto från ett tomt svar här.
  const unassignedCopy = params.answerOnly && message.company_id === null && message.message_family === 'PRODAT' && selectedSyntax.ok;
  if(params.answerOnly&&!protectedIntake&&!unassignedCopy)return message;
  // Köningen av CONTRL kan ha tagit den sista tiden.
  checkTime?.();

  if(interchangeReuse.length&&!selectedSyntax.ok){
    await createEdielMessageEvent({checkTime,actorUserId,edielMessageId:message.id,eventType:'validated',eventStatus:'warning',
      message:'UNB/0020 har redan tagits emot från samma avsändare i samma miljö. Negativ CONTRL; inga affärseffekter.',
      payload:{defectId:'A-UNB-DUBBLETT',reason:'interchange_reference_reused',authorizesBusinessEffects:false}});
    return message;
  }

  // Only this invocation's protected existing CONTRL read selects replay. A
  // freshly created first reply keeps the ordinary tenant/validation path.
  // Actor/source refusals propagate outside the technical diagnostic catch.
  if(retainedAcceptedTechnicalAcknowledgement
    &&await readRetainedProdatDocumentHold({actorUserId,sourceMessage:message,syntax:selectedSyntax}).catch(async(error:unknown)=>{
      await noteReferenceHold(actorUserId,message,error);throw error;
    })){
    // The first run may have stopped before its task about field 319 was saved.
    checkTime?.();
    if(isReceivedProduction(message)&&!inboundBusinessEffectsSuppressed(message))await ensureZ04DReferenceTask(message);
    return message;
  }

  if(protectedIntake||unassignedCopy) {
    checkTime?.();
    const file = isInterchangeFile(message.raw_payload);
    if(protectedIntake)await createEdielMessageEvent({checkTime,actorUserId,edielMessageId:message.id,eventType:'manual_note',eventStatus:'warning',
      message:file?'Filens original behålls utan bolag. Det bär bara filens CONTRL; meddelandena behandlas var för sig.'
        :'Tekniskt original behålls i skyddad staging utan juridisk tenant eller affärseffekt.',
      payload:{disposition:protectedIntake.disposition,authorizesBusinessEffect:false}});
    // SV.11: rätt adress men fel juridisk mottagare besvaras med ett negativt APERAK.
    if(message.message_family==='PRODAT'&&!file) {
      checkTime?.();
      if(acceptedTechnicalAcknowledgementCompanyId) {
        await answerWrongRecipient({checkTime,actorUserId,sourceMessage:message,companyId:acceptedTechnicalAcknowledgementCompanyId});
      } else if(params.answerOnly&&selectedSyntax.ok) {
        // Ett senare uppslag av adressens ägare i utkorgskontrollen kan inte ersätta ett uteblivet svar här.
        throw new Error('same_mail_technical_ack_unavailable');
      }
    }
    return message;
  }

  if (!isActiveEdielMessageFamily(message.message_family)) {
    await createEdielMessageEvent({
      actorUserId,
      edielMessageId: message.id,
      eventType: "manual_note",
      eventStatus: "warning",
      message:
        "Batch 6 hoppade över meddelandet eftersom familjen ligger utanför aktiv release.",
      payload: {
        messageFamily: message.message_family,
        activeFamilies: ACTIVE_EDIEL_MESSAGE_FAMILIES,
      },
    });
    return message;
  }

  const tenantResolution = await resolveInboundTenantForMessage({
    actorUserId,
    message,
  });
  const tenantResolvedMessage = tenantResolution.message;

  if (tenantResolution.status !== "tenant_resolved") {
    await createEdielMessageEvent({
      actorUserId,
      edielMessageId: tenantResolvedMessage.id,
      eventType: "manual_note",
      eventStatus: "warning",
      message:
        "Inbound Ediel processing stopped before runtime/business matching because tenant routing is unresolved. No negative CONTRL is created for this routing issue.",
      payload: {
        tenantResolutionStatus: tenantResolution.status,
        evidence: tenantResolution.evidence,
        ackDecision: "no_negative_contrl_for_routing_unresolved",
      },
    });
    // A Z04A/Z04D in the company's own inbox without a confirmed supplier role
    // gets no answer, but a person must know about it.
    await settleSupplyNotice(tenantResolvedMessage,undefined,'unrouted');
    return tenantResolvedMessage;
  }

  // S-läge (R44.3 D43.2–D43.5): S-svar hålls för en person före affärsbedömning, svar och
  // verkställande. Personens beslut är beviset; ingenting tillämpas automatiskt.
  // Testsystemets svar blir aldrig ett ärende som en person kan verkställa.
  const sModeHold = tenantResolvedMessage.environment === "production" && inboundBusinessEffectsSuppressed(tenantResolvedMessage)
    ? { held: false as const, results: [] } : await holdInboundSModeTransactions(async (fn, args) => {
    const { data, error } = await supabaseService.rpc(fn, args);
    return { data, error: error ? { message: error.message } : null };
  }, { actorUserId, message: tenantResolvedMessage });
  if (sModeHold.held) {
    await createEdielMessageEvent({
      actorUserId,
      edielMessageId: tenantResolvedMessage.id,
      eventType: "manual_note",
      eventStatus: "warning",
      message: "S-läge: svaret har sparats som ett ärende för en person. Inget tillämpas och inget affärssvar skapas utan personens beslut.",
      payload: { energySharingSMode: "held_for_person", transactions: sModeHold.results },
    });
    return tenantResolvedMessage;
  }

  // 13.2b. Ett fel i 311 på Z04A kräver ett eget beslut, även vid känt områdesbesked.
  const applicationHeld = Boolean(selectedSyntax.ok && tenantResolvedMessage.message_family === 'PRODAT' && tenantResolvedMessage.message_code === 'Z04'
    && tenantResolvedMessage.direction === 'inbound' && tenantResolvedMessage.raw_payload
    && applicationReview(tenantResolvedMessage.raw_payload));
  if (applicationHeld) await settleSupplyNotice(tenantResolvedMessage);
  // A missing physical country blocks either APERAK outcome. The interchange CONTRL is independent.
  // Both defects may occur in one file, and each keeps its own task.
  if (selectedSyntax.ok && await holdMissingPartyCountry(tenantResolvedMessage, actorUserId, tenantResolution.companyId))
    return tenantResolvedMessage;
  if (applicationHeld) return tenantResolvedMessage;

  const canonicalRuntime = await applyCanonicalRuntimeDecision({
    actorUserId,
    message: tenantResolvedMessage,
    originalMessage: message,
    resolvedCompanyId: tenantResolution.companyId,
  }).catch(async (error: unknown) => {
    await noteReferenceHold(actorUserId,tenantResolvedMessage,error);
    // A Z04A/Z04D that could not be examined at all still gets its task. A
    // security refusal writes nothing. The failure itself is unchanged. A
    // task that cannot be created is reported on the message.
    if (!(error instanceof EdielExecutionFailure) && !inboundBusinessEffectsSuppressed(tenantResolvedMessage))
      await settleSupplyNotice(tenantResolvedMessage).catch((taskError: unknown) => createEdielMessageEvent({
        actorUserId, edielMessageId: tenantResolvedMessage.id, eventType: 'manual_note', eventStatus: 'error',
        message: `Uppgiften till handläggare kunde inte skapas: ${formatErrorMessage(taskError, 'okänt fel')}`,
        payload: { supplyReceptionTask: 'failed' },
      }));
    throw error;
  });
  const runtimeMessage = canonicalRuntime.message;
  const undecidedSender = canonicalRuntime.decision.issues.some(issue => issue.code === SENDER_TRANSPORT_UNDECIDED);
  await reviewMissingSenderTransport(runtimeMessage, canonicalRuntime.decision.issues);
  // Only include the technical draft produced here, and only for the same
  // resolved company. A later policy read may already see it as retained.
  const technicalAckIds: string[] = createdTechnicalAckId && acceptedTechnicalAcknowledgementCompanyId !== null &&
    acceptedTechnicalAcknowledgementCompanyId === runtimeMessage.company_id ? [createdTechnicalAckId] : [];

  // Only this same-invocation negative owner may precede the unavailable
  // bilateral automatic policy. Real canonical capture above and the normal
  // protected negative ACK gateway remain mandatory; no business path follows.
  if(!undecidedSender&&(hasReceivedProdatHeaderRejection(canonicalRuntime.decision,tenantResolvedMessage,actorUserId)
    ||hasReceivedZ04RequiredStartRejection(canonicalRuntime.decision,tenantResolvedMessage,actorUserId)
    ||hasReceivedZ04HRegisterRejection(canonicalRuntime.decision,tenantResolvedMessage,actorUserId)
    ||hasReceivedZ04HRequiredFieldRejection(canonicalRuntime.decision,tenantResolvedMessage,actorUserId)
    ||hasReceivedZ04HStructuralFieldRejection(canonicalRuntime.decision,tenantResolvedMessage,actorUserId)
    ||hasReceivedZ05RejectedIdentityRejection(canonicalRuntime.decision,tenantResolvedMessage,actorUserId))){
    const plan=canonicalRuntime.decision.responsePlan.find(plan=>plan.family==='APERAK'&&plan.outcome==='negative');
    if(!plan?.applicationErrors?.length)throw new Error('prodat_required_start_negative_owner_unavailable');
    await createAckIfMissing({actorUserId,sourceMessage:runtimeMessage,ackFamily:'APERAK',outcome:'negative',
      messageText:plan.reason,applicationErrors:plan.applicationErrors});
    return runtimeMessage;
  }

  await recordBackendAutomationPipelineTrace({
    actorUserId,
    message: runtimeMessage,
  });

  // The transport is acknowledged. The answer waits for a person, who gets the task and the ordinary reply time.
  if(undecidedSender){
    await canonicalRuntime.sourceOwnerSession?.finish();
    // An agent that is not registered often has no reply route. The case stays open, and a new run sends the receipt.
    try{await createAckIfMissing({actorUserId,sourceMessage:runtimeMessage,ackFamily:'CONTRL',outcome:'positive'});}
    catch(error){await createAckBlockedEvent({error,actorUserId,sourceMessage:runtimeMessage,ackFamily:'CONTRL',
      reason:formatErrorMessage(error,'Teknisk kvittens kunde inte kvalificeras.')});}
    await createAckBlockedEvent({actorUserId,sourceMessage:runtimeMessage,ackFamily:'APERAK',
      reason:'Ombudet är inte godkänt i aktörsregistret. Inget svar har valts.'});
    await settleSupplyNotice(runtimeMessage,undefined,'held');
    return runtimeMessage;
  }

  const storedWithSubtypeProblem=isStoredWithSubtypeProblem(tenantResolvedMessage);
  if (canonicalRuntime.decision.syntaxDecision === "rejected") {
    await canonicalRuntime.sourceOwnerSession?.finish();
    if(storedWithSubtypeProblem)return runtimeMessage; // The negative CONTRL is the whole answer: there is no rule profile.
    await createAutomaticPositiveAcks({
      actorUserId,
      sourceMessage: runtimeMessage,
    });
    return runtimeMessage;
  }

  // A genuinely missing subtype has no business policy or source-rule basis.
  // Stop before legacy projections and business ACK readers; the independently
  // qualified technical CONTRL above remains a response to the actual syntax.
  const missing223=runtimeMessage.message_family==='PRODAT' && runtimeMessage.direction==='inbound'
    && runtimeMessage.raw_payload && canonicalRuntime.decision.policy===null
    && canonicalRuntime.decision.syntaxDecision==='accepted'
    && canonicalRuntime.decision.applicationDecision==='rejected'
    && canonicalRuntime.decision.functionalDecision==='not_applicable'
    && !canonicalRuntime.authorizedPartialOwner && canonicalRuntime.domainObjectCount===0
    && canonicalRuntime.decision.issues.some(issue=>issue.code==='CANONICAL_POLICY_RESOLUTION_FAILED')
    && canonicalRuntime.decision.issues.some(issue=>issue.code==='PRODAT_TRANSACTION_REASON_INVALID'
      && issue.prodatDiagnostic?.kind==='field' && issue.prodatDiagnostic.fieldNumber==='223'
      && issue.prodatDiagnostic.errorKind==='missing');
  // No rule profile: the subtypes (223) are missing, unknown or differ. Unanswered lines get a task; no customer is written to.
  if(storedWithSubtypeProblem){
    await createAckBlockedEvent({actorUserId,sourceMessage:runtimeMessage,ackFamily:'APERAK',
      reason:'prodat_subtype_unresolved; undertyperna saknas, är okända eller skiljer sig. Inget svar har skapats automatiskt för alla anläggningar.'}).finally(()=>canonicalRuntime.sourceOwnerSession?.finish());
    await settleSupplyNotice(runtimeMessage);
    return runtimeMessage;
  }
  if(missing223){
    const wire=tokenizeEdifact(runtimeMessage.raw_payload!);
    if(prodatCharacteristicValues('223',wire.segments,wire.una).length===0){
      try{
        await createAckBlockedEvent({actorUserId,sourceMessage:runtimeMessage,ackFamily:'APERAK',
          reason:'prodat_subtype_unknown:missing; fysisk undertyp saknas och ingen källbunden applikationspolicy kan väljas.'});
      }finally{await canonicalRuntime.sourceOwnerSession?.finish();}
      return runtimeMessage;
    }
  }

  // Missing/unlisted BGM/C002/1001 is checked against the physical header
  // before code-specific policy exists. A typed field 202 finding can qualify
  // the draft; the canonical ACK gateway still requires the persisted code
  // to own the physical source before either response is written.
  const unresolved202Wire=runtimeMessage.message_family === "PRODAT" && runtimeMessage.raw_payload &&
    canonicalRuntime.decision.applicationDecision === "rejected" && !canonicalRuntime.decision.policy
      ? tokenizeEdifact(runtimeMessage.raw_payload) : null;
  const unresolved202=unresolved202Wire
    ? prodatHeaderFieldRejection({field:'202',sourceWire:unresolved202Wire,errors:[]}) : null;
  if (runtimeMessage.message_family === "PRODAT" && unresolved202?.defect &&
      canonicalRuntime.decision.applicationDecision === "rejected" &&
      !canonicalRuntime.decision.policy) {
    const plan=canonicalRuntime.decision.responsePlan.find(item=>item.family==="APERAK"&&item.outcome==="negative");
    const field202=prodatHeaderFieldRejection({field:'202',sourceWire:unresolved202Wire,errors:plan?.applicationErrors});
    try {
      try {
        await createAckIfMissing({actorUserId, sourceMessage:runtimeMessage, ackFamily:"CONTRL", outcome:"positive"});
      } catch (error) {
        await createAckBlockedEvent({error,actorUserId,sourceMessage:runtimeMessage,ackFamily:"CONTRL",
          reason:formatErrorMessage(error,"Teknisk kvittens kunde inte kvalificeras.")});
      }
      if (field202.qualified && plan?.applicationErrors?.length) {
        try {
          await createAckIfMissing({actorUserId,sourceMessage:runtimeMessage,ackFamily:"APERAK",outcome:"negative",
            messageText:plan.reason,applicationErrors:plan.applicationErrors});
        } catch (error) {
          await createAckBlockedEvent({error,actorUserId,sourceMessage:runtimeMessage,ackFamily:"APERAK",
            reason:formatErrorMessage(error,"Källbunden APERAK kunde inte kvalificeras.")});
        }
      } else {
        await createAckBlockedEvent({actorUserId,sourceMessage:runtimeMessage,ackFamily:"APERAK",
          reason:"PRODAT-policy och källbunden applikationsdiagnos saknas; negativ APERAK kräver kvalificerad orsak."});
      }
    } finally {
      await canonicalRuntime.sourceOwnerSession?.finish();
    }
    return runtimeMessage;
  }

  // NY.48: an undecided area holds the one reply for the whole original. Nothing is
  // guessed, not even when the reply time has passed. A rejected header still answers.
  const areaPlan = canonicalRuntime.decision.responsePlan.find(plan=>plan.family==='APERAK'&&plan.outcome==='negative');
  if (canonicalRuntime.decision.prodatProcessingDisposition?.reasons.some(reason=>reason.code===AREA_DECISION_PENDING)
      && !inboundBusinessEffectsSuppressed(message) && !inboundBusinessEffectsSuppressed(runtimeMessage)
      && !areaPlan?.applicationErrors?.some(error=>error.prodatOccurrence?.scope==='header')) {
    await canonicalRuntime.sourceOwnerSession?.finish();
    await createAckIfMissing({actorUserId,sourceMessage:runtimeMessage,ackFamily:'CONTRL',outcome:'positive'});
    await recordHeldAreaReplies({actorUserId,message:runtimeMessage,rejectionWaits:Boolean(areaPlan?.applicationErrors?.length)});
    await settleSupplyNotice(runtimeMessage,undefined,'held');
    return runtimeMessage;
  }

  if (prodatInternalReview(runtimeMessage) && !canonicalRuntime.authorizedPartialOwner && !canonicalRuntime.domainObjectCount) {
    await canonicalRuntime.sourceOwnerSession?.finish();
    await createAutomaticPositiveAcks({actorUserId, sourceMessage: runtimeMessage});
    await settleSupplyNotice(runtimeMessage);
    return runtimeMessage;
  }

  // Source-owned header defects reject the whole message. Own object failures
  // remain separate and reach the protected structural review path below.
  const headerPlan = canonicalRuntime.decision.responsePlan.find(item=>item.family==="APERAK" && item.outcome==="negative");
  const headerWire = runtimeMessage.message_family === "PRODAT" && runtimeMessage.raw_payload &&
    canonicalRuntime.decision.applicationDecision === "rejected"
      ? tokenizeEdifact(runtimeMessage.raw_payload) : null;
  const header202 = headerWire ? prodatHeaderFieldRejection({field:'202',sourceWire:headerWire,
    errors:headerPlan?.applicationErrors}) : null;
  const header313 = headerWire ? prodatHeaderFieldRejection({field:'313',sourceWire:headerWire,
    errors:headerPlan?.applicationErrors}) : null;
  const header205 = headerWire ? prodatHeaderFieldRejection({field:'205',sourceWire:headerWire,
    errors:headerPlan?.applicationErrors}) : null;
  const header206 = headerWire ? prodatHeaderFieldRejection({field:'206',sourceWire:headerWire,
    errors:headerPlan?.applicationErrors}) : null;
  // R5.22: a wrong LIN sequence (314) also rejects the whole message.
  const sequence = headerWire ? prodatSequenceRejection({sourceWire:headerWire,messageCode:runtimeMessage.message_code,
    errors:headerPlan?.applicationErrors}) : null;
  if (runtimeMessage.message_family === "PRODAT" &&
      (header202?.defect || header313?.defect || header205?.defect || header206?.defect || sequence?.defect ||
        prodatWholeMessageRejection({sourceWire:headerWire,errors:headerPlan?.applicationErrors}))) {
    try {
      const negative = canonicalRuntime.decision.responsePlan.some(item =>
        item.family === "APERAK" && item.outcome === "negative" && Boolean(item.applicationErrors?.length));
      if (negative) {
        await createAutomaticPositiveAcks({actorUserId, sourceMessage: runtimeMessage});
      } else {
        await createAckIfMissing({actorUserId, sourceMessage: runtimeMessage, ackFamily: "CONTRL", outcome: "positive"});
      }
    } finally {
      await canonicalRuntime.sourceOwnerSession?.finish();
    }
    await settleSupplyNotice(runtimeMessage);
    return runtimeMessage;
  }

  // The independent technical CONTRL above cannot authorize a test run.
  // Never reinterpret an unlinked AGT source as ordinary market traffic.
  if ((runtimeMessage.message_family === "PRODAT" || runtimeMessage.message_family === "UTILTS") &&
      (isActorTestingInboundCandidate(message) || isActorTestingInboundCandidate(runtimeMessage))) {
    try {
      const handled = acceptedTechnicalAcknowledgementCompanyId !== null &&
        acceptedTechnicalAcknowledgementCompanyId === runtimeMessage.company_id &&
        isActorTestingInboundCandidate(runtimeMessage) && await syncActorTestingGlobally({
          actorUserId, message: runtimeMessage, phase: "pre_business_processing",
          autoRespond: true, autoSend: true,
        });
      const createdAckMessageIds = [...technicalAckIds];
      if (!handled) {
        await createEdielMessageEvent({
          actorUserId, edielMessageId: runtimeMessage.id, eventType: "manual_note", eventStatus: "warning",
          message: "AGT-kopplingen kunde inte bekräftas. Originalet inväntar granskning.",
          payload: { actorTestingGlobalHook: true, phase: "pre_business_processing",
            reviewRequired: true, authorizesBusinessEffects: false },
        });
        // Preserve only an independently qualified negative PRODAT response.
        if (runtimeMessage.message_family === "PRODAT" && canonicalRuntime.decision.responsePlan.some(
          plan => plan.family === "APERAK" && plan.outcome === "negative" && plan.applicationErrors?.length
        )) {
          createdAckMessageIds.push(...await createAutomaticPositiveAcks({
            actorUserId, sourceMessage: runtimeMessage, deferProdatPositive: true,
          }));
        }
      }
      if (inboundBusinessEffectsSuppressed(message) || inboundBusinessEffectsSuppressed(runtimeMessage)) {
        await recordTestEnvironmentGate({ actorUserId, message: runtimeMessage,
          createdAckMessageIds: [...new Set(createdAckMessageIds)] });
      }
    } finally {
      await canonicalRuntime.sourceOwnerSession?.finish();
    }
    return runtimeMessage;
  }

  // Miljöspärren (steg 8): ett original som S1 lagrade med testmiljöns spärr
  // kvitteras men når aldrig kvittenstillämpning eller affärsflöden.
  if (inboundBusinessEffectsSuppressed(message) || inboundBusinessEffectsSuppressed(runtimeMessage)) {
    await canonicalRuntime.sourceOwnerSession?.finish();
    const ackFamily = ["CONTRL", "APERAK", "UTILTS_ERR"].includes(runtimeMessage.message_family);
    const createdAckMessageIds = ackFamily ? [] : await createAutomaticPositiveAcks({ actorUserId, sourceMessage: runtimeMessage });
    if (runtimeMessage.message_family === "UTILTS_ERR") await acknowledgeCommittedReceivedErr(actorUserId, runtimeMessage);
    await recordTestEnvironmentGate({ actorUserId, message: runtimeMessage,
      createdAckMessageIds: [...new Set([...technicalAckIds, ...createdAckMessageIds])] });
    return runtimeMessage;
  }

  if (
    runtimeMessage.message_family === "CONTRL" ||
    runtimeMessage.message_family === "APERAK" ||
    runtimeMessage.message_family === "UTILTS_ERR"
  ) {
    await processInboundAckMessage({ actorUserId, message: runtimeMessage });
    if(runtimeMessage.message_family==='UTILTS_ERR')await acknowledgeCommittedReceivedErr(actorUserId,runtimeMessage);
    if (isActorTestingInboundCandidate(runtimeMessage)) await syncActorTestingGlobally({
      actorUserId,
      message: runtimeMessage,
      phase: "post_ack_processing",
      autoRespond: false,
      autoSend: false,
    });
    return runtimeMessage;
  }

  if (runtimeMessage.message_family === "PRODAT") {
    try {
      // A source-independent negative must survive an unavailable customer
      // effect port. Positive own responses still require its committed receipt.
      const ownNegativePlan=canonicalRuntime.decision.responsePlan.find(plan=>plan.family==='APERAK'&&plan.outcome==='negative'&&Boolean(plan.applicationErrors?.length));
      const hasOwnNegative=Boolean(ownNegativePlan);
      // The native domain partition must settle accepted own scopes before a
      // final national reply. Technical syntax ACKs remain independent.
      const earlyAckIds=hasOwnNegative && !canonicalRuntime.domainObjectCount
        ?await createAutomaticPositiveAcks({actorUserId,sourceMessage:runtimeMessage,deferProdatPositive:true}):[];
      if(runtimeMessage.message_code==='Z06'&&!canonicalRuntime.lifeEventSourceReadFailure){
        try{await applyInboundCustomerLifeEvent({message:runtimeMessage,actorUserId,
          onCustomerLifeEventCommitted:canonicalRuntime.sourceOwnerSession?.onCustomerLifeEventCommitted})}
        catch(error){noteFailedAnswer(error);await createEdielMessageEvent({actorUserId,edielMessageId:runtimeMessage.id,eventType:'manual_note',eventStatus:'warning',
          message:'Egna kundhändelser inväntar bekräftat källunderlag och skrivkvitto.',
          payload:{customerLifeEventEffect:'held',reason:formatErrorMessage(error,'Kundhändelsens native-verkställighet kunde inte bekräftas.'),authorizesBusinessEffects:false}})}
      }
      if(['Z06','Z10'].includes(runtimeMessage.message_code)){
        // The complete committed physical partition reaches the same manual
        // native owner. No first parsed graph/point is written in this branch.
        await canonicalRuntime.sourceOwnerSession?.finish();
        const inboundCase=await createOrUpdateInboundProdatCase({actorUserId,message:runtimeMessage}).catch(noCaseWhenAllAreRejected(hasOwnNegative));
        const ackIds = [...technicalAckIds, ...earlyAckIds];
        if (!hasOwnNegative) await createAckIfMissing({actorUserId,sourceMessage:runtimeMessage,
          ackFamily:'CONTRL',outcome:'positive',onCreated:id=>ackIds.push(id)});
        await createEdielMessageEvent({actorUserId,edielMessageId:runtimeMessage.id,eventType:'validated',eventStatus:'warning',
          message:'PRODAT-objekten har lagts i källbunden granskning. Egna slutliga svar följer deras beständiga skrivkvitton.',
          payload:{inboundCaseId:inboundCase?.id??null,createdAckMessageIds:[...new Set(ackIds)],reviewRequired:true,
            objectScopes:canonicalRuntime.decision.prodatApplicationValidation?.objects.map(object=>({objectId:object.objectId,
              identityAgency:object.identityAgency,lineIndex:object.registers[0]?.segmentIndex,applicationDecision:object.applicationDecision}))??[]}});
        return runtimeMessage;
      }
      if(canonicalRuntime.domainObjectCount>0){
        // One complete source enters the native object partition. Neither a
        // first parsed point nor a rendered subset may select its effects.
        const initialAckIds = technicalAckIds;
        // The native apply is one transaction: a database failure (e.g. its
        // final audit write) is rolled back server-side and leaves nothing
        // committed. Hold such a source for review; no positive reply follows.
        // Client-side invariant errors still reject the reception, but a valid
        // Z04A/Z04D is answered and given its task first.
        const supply=['Z04','Z05'].includes(runtimeMessage.message_code)
          ?await applySupplyMarketSource({actorUserId,message:runtimeMessage}).catch(async(error:unknown)=>{
            if(error instanceof Error||!error||typeof error!=='object'||typeof (error as {code?:unknown}).code!=='string'){
              if((await receiveSupplyNotice(runtimeMessage,'ground_missing'))?.answerable){
                await canonicalRuntime.sourceOwnerSession?.finish();
                await createCommittedDomainAcks(actorUserId,runtimeMessage);
              }
              await settleSupplyNotice(runtimeMessage,'ground_missing');
              throw error;
            }
            noteFailedAnswer(error);await createEdielMessageEvent({actorUserId,edielMessageId:runtimeMessage.id,eventType:'manual_note',eventStatus:'warning',
              message:'Leveranskällan kunde inte verkställas och har rullats tillbaka; den hålls för granskning.',
              payload:{supplySourceApply:'rolled_back',reason:formatErrorMessage(error,'Leveranskällans transaktion misslyckades.')}})
            return {applied:false,reason:'supply_source_apply_rolled_back',idempotent:false,periods:[],commits:[],partition:null,effectReceiptIds:[],fullyApplied:false,reviewRequired:true}
          }):null;
        const permission=supply===null?await applyPermissionMarketSource({actorUserId,message:runtimeMessage}):null;
        if(supply){
          for(const scope of supply.commits)await publishSourceSwitchCommit(canonicalRuntime.sourceOwnerSession?.onSwitchCommitted,{
            message:{...runtimeMessage,customer_id:scope.customerId,metering_point_id:scope.meteringPointId,site_id:scope.siteId},
            switchRequestId:scope.switchRequestId,supplyPeriodId:scope.supplyPeriodId});
          for(const effectReceiptId of supply.effectReceiptIds){
            try{await projectSupplyEndFollowup({actorUserId,companyId:runtimeMessage.company_id!,effectReceiptId})}
            catch(error){await createEdielMessageEvent({actorUserId,edielMessageId:runtimeMessage.id,eventType:'manual_note',eventStatus:'warning',
              message:'Slutmätvärdesuppgiften inväntar sin beständiga effektkoppling. Leveransutfallet är redan fastställt.',
              payload:{effectReceiptId,supplyEndFollowup:'held',reason:formatErrorMessage(error,'Operativ uppgift kunde inte projiceras.')}})}
          }
        }
        // The reception is recorded before the answer: with or without a supply
        // effect, a valid Z04A/Z04D is answered and gets its task. No answer is
        // chosen here. A rejection belongs in the canonical decision, next to the
        // required start rejection, so that an error never becomes a reception.
        let receptionFailure:{error:unknown}|null=null;
        const supplyState=supply?.fullyApplied?'supply_started':'ground_missing';
        const received=await receiveSupplyNotice(runtimeMessage,supplyState)
          .catch((error:unknown)=>{receptionFailure={error};return null});
        await canonicalRuntime.sourceOwnerSession?.finish();
        // An unanswered Z05 reaches the handler with its reply deadline. The
        // recorder reports its own failures and never stops the replies.
        if(supply)await recordHeldSupplyReplies({actorUserId,message:runtimeMessage,partition:supply.partition,rejectionWaits:hasOwnNegative,
          rolledBackApplication:supply.reason==='supply_source_apply_rolled_back'&&!supply.applied
            ?canonicalRuntime.decision.prodatApplicationValidation:undefined});
        const applied=supply?.applied??permission?.applied??false;
        const fullyApplied=supply?.fullyApplied??permission?.fullyApplied??false;
        const reviewRequired=supply?.reviewRequired??permission?.reviewRequired??!fullyApplied;
        // Complete the immutable own partition before projecting the final
        // negative/positive national reply; a failed effect port returns held.
        const effectAnswers=Boolean(received?.answerable||applied),heldAnswer=!effectAnswers&&await hasHeldPermissionAnswer(runtimeMessage,permission,hasOwnNegative);
        const heldReply=hasOwnNegative?await heldProdatReply(runtimeMessage,canonicalRuntime.decision,permission,supply?.partition??null):undefined;
        // An unverified held partition cannot grant an independent partial reply.
        const unverifiedHeld=hasOwnNegative&&!heldReply&&requiresHeldPartition(runtimeMessage,permission,supply?.partition??null);
        if(unverifiedHeld)await createAckBlockedEvent({actorUserId,sourceMessage:runtimeMessage,ackFamily:'APERAK',reason:'APERAK_PRODAT_OBJECT_OUTCOME_MISSING'});
        const committedAckIds=!unverifiedHeld&&(effectAnswers||heldAnswer)?await createCommittedDomainAcks(actorUserId,runtimeMessage,heldReply):[];
        // A rejected installation is answered also when no committed effect can be answered beside it.
        const ownAckIds=!unverifiedHeld&&!committedAckIds.length&&hasOwnNegative&&!heldAnswer?await createAutomaticPositiveAcks({actorUserId,sourceMessage:runtimeMessage,deferProdatPositive:true,heldReply}):committedAckIds;
        // A failed effect port keeps the qualified answers above and is then reported.
        if(receptionFailure)throw (receptionFailure as {error:unknown}).error;
        if(received)await settleSupplyNotice(runtimeMessage,supplyState);
        if(supply&&!supply.fullyApplied&&isReceivedProduction(runtimeMessage))await noteWaitingProduction(runtimeMessage,supply);
        // Preserve the established single-supply projections through an exact
        // native replay only after every scope is committed. Multipart and
        // permission responses never select a first parsed target here.
        if(supply?.fullyApplied&&supplyMarketHasBusinessEffects(supply)&&canonicalRuntime.domainObjectCount===1){
          try{await processInboundProdatMessage({actorUserId,message:runtimeMessage,technicalAckIds,committedSupplyResult:supply})}
          catch(error){await createEdielMessageEvent({actorUserId,edielMessageId:runtimeMessage.id,eventType:'manual_note',eventStatus:'warning',
            message:'Leveransutfallet och dess kvitto är fastställda; övriga projektioner inväntar granskning.',
            payload:{supplyAncillaryProjection:'held',reason:formatErrorMessage(error,'Operativ projektion kunde inte slutföras.')}})}
        }
        // A physical register structure the canonical decision already answered
        // negatively has no reviewable own case; it must not fail the reception.
        const inboundCase=await createOrUpdateInboundProdatCase({actorUserId,message:runtimeMessage}).catch((error:unknown)=>{
          if(error instanceof Error&&error.message.startsWith('PRODAT_REGISTER_STRUCTURE_INVALID:')&&canonicalRuntime.decision.applicationDecision==='rejected')return null;
          throw error;
        });
        await createEdielMessageEvent({actorUserId,edielMessageId:runtimeMessage.id,eventType:'validated',eventStatus:reviewRequired?'warning':'success',
          message:reviewRequired?'Egna objekt har behandlats där källunderlaget räcker; övriga objekt inväntar granskning.':'Egna objekt och deras slutliga svar följer beständiga skrivkvitton.',
          payload:{inboundCaseId:inboundCase?.id??null,createdAckMessageIds:[...new Set([...initialAckIds,...ownAckIds])],reviewRequired,fullyApplied,
            sourceObjectPartition:supply?.partition??permission?.manifest??null,committedEffectReceiptIds:supply?.effectReceiptIds??[],
            permissionResults:permission?.permissionResults??null,applied,idempotent:supply?.idempotent??permission?.idempotent??false}});
        return runtimeMessage;
      }
      // Other object failures still receive their prescribed negative response
      // before legacy single-target processing; they grant no graph writes.
      if(canonicalRuntime.decision.prodatApplicationValidation?.objects.some(object=>object.applicationDecision!=='accepted')){
        await createAutomaticPositiveAcks({actorUserId,sourceMessage:runtimeMessage});
        await settleSupplyNotice(runtimeMessage);
        return runtimeMessage;
      }
      await settleSupplyNotice(runtimeMessage);
      await processInboundProdatMessage({ actorUserId, message: runtimeMessage, technicalAckIds,
        onSourceSwitchCommitted: canonicalRuntime.sourceOwnerSession?.onSwitchCommitted });
    } finally {
      await canonicalRuntime.sourceOwnerSession?.finish();
    }
    return runtimeMessage;
  }

  if (runtimeMessage.message_family === "UTILTS") {
    if (await holdE66WithSeveralSeries(runtimeMessage, actorUserId)) return runtimeMessage;
    const utiltsResult = await processInboundUtiltsMessage({
      actorUserId,
      edielMessageId: runtimeMessage.id,
      polledE66RequestScope: params.polledE66RequestScope,
      canonicalPolicy: canonicalRuntime.decision.policy,
      canonicalDecision: canonicalRuntime.decision,
    });
    await applyInboundBusinessStateMachine({
      actorUserId,
      message: runtimeMessage,
      source: "utilts_processing",
      utiltsInternalReviewRequired: utiltsResult.internalReviewRequired === true,
      utiltsManualReviewReason: utiltsResult.manualReviewReason,
      separatePeakReview: utiltsResult.separatePeakReview,
    });
    return runtimeMessage;
  }

  const ackIds = await createAutomaticPositiveAcks({
    actorUserId,
    sourceMessage: runtimeMessage,
  });
  const ackSnapshot = await readCanonicalAckSnapshot(runtimeMessage, actorUserId);

  await createEdielMessageEvent({
    actorUserId,
    edielMessageId: runtimeMessage.id,
    eventType: "validated",
    eventStatus: "warning",
    message:
      "Inbound meddelande kvitterades automatiskt men saknar ännu stark processkoppling.",
    payload: {
      createdAckMessageIds: [...new Set([...technicalAckIds, ...ackIds])],
      canonicalAckState: ackSnapshot.canonicalAckState,
      ackMessages: ackSnapshot.ackMessages,
    },
  });

  return runtimeMessage;
}

export async function pollAndIngestEdielMailbox(params: {
  actorUserId: string;
  mailbox?: string | null;
  mailboxId?: string | null;
  communicationRouteId?: string | null;
  companyId?: string | null;
  environment?: "test" | "production" | null;
  force?: boolean;
  limit?: number;
  markSeen?: boolean;
  includeSeenRecent?: boolean;
  continueUnreadRun?: boolean;
  unreadProgressScope?: string;
  recentDays?: number;
  sharedOnly?: boolean;
  createDiagnosticMessagesForUnresolved?: boolean;
}) {
  const actorUserId = ensureActorUserId(params.actorUserId);
  // A route id never selects the tenant; the caller supplies the company.
  const companyId = params.companyId?.trim() || null;
  if (params.communicationRouteId && !companyId) {
    throw new Error("ediel_mailbox_route_company_required");
  }
  const routeProfile = params.communicationRouteId && companyId
    ? await getEdielRouteProfileByCommunicationRouteId(
        params.communicationRouteId,
        { companyId },
      )
    : null;
  const legacyMailboxAsId =
    /^[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(
      params.mailbox ?? "",
    )
      ? params.mailbox
      : null;
  const resolvedMailboxId =
    params.mailboxId ?? routeProfile?.mailbox_id ?? legacyMailboxAsId;
  const useSharedMailbox = params.sharedOnly ?? !resolvedMailboxId;

  if (params.companyId != null && !companyId) throw new Error("ediel_mailbox_route_company_required");
  if (companyId) {
    const environment = params.environment ?? routeProfile?.environment ?? "test";
    if (params.communicationRouteId && (
      !routeProfile || routeProfile.company_id !== companyId ||
      routeProfile.communication_route_id !== params.communicationRouteId ||
      !routeProfile.is_enabled || routeProfile.is_active === false ||
      (routeProfile.environment && routeProfile.environment !== environment) ||
      (routeProfile.mailbox_id && routeProfile.mailbox_id !== resolvedMailboxId)
    )) throw new Error("Brevlådans kommunikationsväg är inte aktiv för valt bolag och miljö.");

    return syncCompanyEdielMailbox({
      actorUserId, companyId, environment, mailboxId: resolvedMailboxId,
      sharedOnly: useSharedMailbox, force: params.force ?? true,
      includeSeenRecent: params.includeSeenRecent, continueUnreadRun: params.continueUnreadRun,
      unreadProgressScope: params.unreadProgressScope, recentDays: params.recentDays,
      limit: params.limit ?? 10,
    });
  }

  const result = await runInboundEdielMailEngine({
    actorUserId,
    companyId: useSharedMailbox ? null : companyId,
    environment: params.environment ?? routeProfile?.environment ?? "test",
    mailboxId: resolvedMailboxId,
    sharedOnly: useSharedMailbox,
    force: params.force ?? true,
    markSeen: params.markSeen,
    includeSeenRecent: params.includeSeenRecent,
    continueUnreadRun: params.continueUnreadRun,
    unreadProgressScope: params.unreadProgressScope,
    recentDays: params.recentDays,
    messageLimitPerMailbox: params.limit ?? 10,
    createDiagnosticMessagesForUnresolved:
      params.createDiagnosticMessagesForUnresolved ?? false,
  });
  const incoming = await listEdielMessagesByIds(result.edielMessageIds, {
    companyId,
  });

  // A failed lookup holds only its own original. Keep the batch failure visible
  // to the caller, and preserve immediate stops for all other errors.
  let lookupFailure: InterchangeLookupError | undefined;
  for (const message of incoming) {
    try {
      await processInboundEdielMessage({
        actorUserId,
        edielMessageId: message.id,
      });
    } catch (error) {
      if (isInterruption(error)) await processInboundEdielMessage({ actorUserId, edielMessageId: message.id });
      else if (!(error instanceof InterchangeLookupError)) throw error;
      else lookupFailure ??= error;
    }
  }
  if (lookupFailure) throw lookupFailure;

  return Object.assign(incoming, { pollResult: result });
}

export async function createNegativeUtiltsResponse(params: {
  actorUserId: string;
  edielMessageId: string;
  messageText: string;
}) {
  const actorUserId = ensureActorUserId(params.actorUserId);
  const source = await getEdielMessageById(params.edielMessageId);
  if (!source) throw new Error("Källmeddelande hittades inte");
  if (source.message_family !== "UTILTS") {
    throw new Error(`Meddelande ${source.id} är inte UTILTS.`);
  }

  const utiltsErr = await createAckIfMissing({
    actorUserId,
    sourceMessage: source,
    ackFamily: "UTILTS_ERR",
    messageText: params.messageText,
  });

  const ackSnapshot = await readCanonicalAckSnapshot(source, actorUserId);

  await createEdielMessageEvent({
    actorUserId,
    edielMessageId: source.id,
    eventType: "utilts_err_sent",
    eventStatus: "warning",
    message: "UTILTS-ERR-utkast skapat via canonical kernel.",
    payload: {
      utiltsErrMessageId: utiltsErr.id,
      canonicalAckState: ackSnapshot.canonicalAckState,
      ackMessages: ackSnapshot.ackMessages,
    },
  });

  return utiltsErr;
}
