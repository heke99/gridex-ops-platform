import {isQualifiedCustomerEventTestOriginal,type SourceQualifiedCustomerEventTestOriginal} from '@/lib/ediel/production/lifeEventCertificationSource'
import {assertDeathStatusContextMatches,isQualifiedDeathStatusContext,type DeathStatusValidationContext} from '@/lib/ediel/prodat/prodatDeathStatusAuthority'
import {validateProdatGasApplicability} from '@/lib/ediel/rulebook/prodatGasApplicabilityPolicy'
import {validateProdatDeathStatus} from '@/lib/ediel/rulebook/prodatDeathStatusPolicy'
import {validateProdatMeterChange} from '@/lib/ediel/rulebook/prodatMeterChangePolicy'
import { edifactInterchangeIsoDate, prodatFieldRuleDate, selectRulebookVersion } from '@/lib/ediel/rulebook/versionSelector'
import {getCanonicalProdatProfile} from '@/lib/ediel/rulebook/prodatRulebook'
import {assertTgtReportingDraft} from './tgtReportingPermissionDraft'
import {validateProdatReportingPermission} from '@/lib/ediel/rulebook/prodatReportingPermissionPolicy'
import type {ExpectedContext} from '@/lib/ediel/prodat/prodatReportingPermissionContext'
import {assertTgtDateEventDraft} from './tgtDateEventSource'
import {validateProdatDateEvents} from '@/lib/ediel/rulebook/prodatDateEventPolicy'
import {validateProdatInvoicee} from '@/lib/ediel/rulebook/prodatInvoiceePolicy'
import {validateProdatEndUserAddress} from '@/lib/ediel/rulebook/prodatEndUserAddressPolicy'
import {assertTgtAddressFactSource} from './tgtRegisterFacts'
import { createProdatRegisterEvidence } from '@/lib/ediel/prodat/prodatRegisterEvidence'
import { validateProdatRegisterPayload } from '@/lib/ediel/rulebook/prodatRegisterPolicy'
import { parsedProdatObjects, parseProdatMessage } from '@/lib/ediel/prodat/parser'
import type { ProdatDependentConditionFacts } from '@/lib/ediel/prodat/prodatDependentConditionEngine'
import {getEdielTgtTestDataForCase,type EdielTgtCaseTestData} from './tgtTestData'
import { groupTgtProdatSourceObjects, readTgtProdatSourceColumns } from './tgtProdatSource'
import { validateProdatDateFields } from '@/lib/ediel/prodat/prodatDateValidation'
import { misplacedProdatEnergyProducts } from "@/lib/ediel/prodat/prodatCharacteristicFields"
import { tokenizeEdifact, segmentComposite } from "@/lib/ediel/core/edifactTokenizer"
// Extracted from tgtEdifact.ts; keep public imports on the facade module.
import type { EdielMessageFamily } from "@/lib/ediel/types"
import { EDIEL_TGT_PRODAT_APPLICATION_REFERENCE, resolveEdielTgtProdatApplicationReference } from "@/lib/ediel/fileEngine"
import { getEdielTgtTestCaseByCode, type EdielTgtExpectedStep } from "@/lib/ediel/testing/tgtRegistry"


import type { ParsedEdifactSegments, EdielTgtDraftBuildParams, EdielTgtDraftBuildResult, EdielTgtDraftValidationIssue, TgtPortalCustomerData } from './tgtEdifact.part-1'
import { nowRefs, testActorId, testPortalEmail, testPortalId, testReceiverSubaddress, testSenderSubaddress } from './tgtEdifact.part-1'
import { buildInterchange,buildTgtProdatTransactionType } from './tgtEdifact.part-2'
import { currentTgtProdatVersion, buildAckDraft, buildPortalProdatSegments, buildUtiltsDraft, parseEdifactSegments, pushIssue, validatePortalDataCoverage } from './tgtEdifact.part-3'

/** Qualified reporting references may contain released characters, including apparent tags. */
function parseReportingEnvelope(rawPayload: string): ParsedEdifactSegments {
  const wire = tokenizeEdifact(rawPayload), names = wire.segments.map(s => s.tag);
  const unhIndex = names.indexOf('UNH'), untIndex = names.indexOf('UNT');
  const find = (tag: string) => wire.segments.find(s => s.tag === tag);
  const value = (tag: string, index: number) => segmentComposite(find(tag), index, wire.una)[0] || null;
  return {
    segments: wire.segments.map(s => s.raw), segmentNames: names,
    unhRef: value('UNH', 1), untRef: value('UNT', 2), untCount: Number(value('UNT', 1)) || null,
    countedMessageSegments: unhIndex >= 0 && untIndex >= unhIndex ? untIndex - unhIndex + 1 : null,
    unbRef: value('UNB', 5), unzRef: value('UNZ', 2), unzCount: Number(value('UNZ', 1)) || null,
  };
}

export function validateEdielTgtDraft(
  rawPayload: string,
  step: EdielTgtExpectedStep,
  portalData: TgtPortalCustomerData | null = null,
  expected?: {
    actorEdielId?: string | null;
    testPortalEdielId?: string | null;
    receiverSubaddress?: string | null;
    applicationReference?: string | null;
    sourceTestData?: EdielTgtCaseTestData | null;
    portalRows?: TgtPortalCustomerData[];
    registerFacts?: ProdatDependentConditionFacts;
    reportingContext?:ExpectedContext;
    deathStatusContext?:DeathStatusValidationContext;
  },
): EdielTgtDraftValidationIssue[] {
  if(expected?.deathStatusContext&&(!isQualifiedDeathStatusContext(expected.deathStatusContext)||expected.deathStatusContext.direction!=='outbound'||expected.deathStatusContext.rawPayload!==rawPayload||expected.deathStatusContext.code!==step.code))throw new Error('customer_life_event_source_context_mismatch');
  const issues: EdielTgtDraftValidationIssue[] = [];
  const normalized = rawPayload.toUpperCase();
  const expectedActorEdielId =
    expected?.actorEdielId?.trim().toUpperCase() ?? null;
  const expectedPortalEdielId =
    expected?.testPortalEdielId?.trim().toUpperCase() ?? null;
  const expectedApplicationReference =
    expected?.applicationReference?.trim().toUpperCase() ??
    EDIEL_TGT_PRODAT_APPLICATION_REFERENCE;
  const expectedReceiverSubaddress =
    expected?.receiverSubaddress?.trim().toUpperCase() ?? null;
  const parsed = step.family === 'PRODAT' && (step.code === 'Z10' || step.code === 'Z13' && expected?.reportingContext)
    ? parseReportingEnvelope(rawPayload) : parseEdifactSegments(rawPayload);
  if (step.family === 'PRODAT') {
    const wire = tokenizeEdifact(rawPayload);
    for(const failure of validateProdatGasApplicability({code:step.code,rawSegments:wire.segments.map(s=>s.raw),una:wire.una,facts:expected?.registerFacts,direction:step.actor==='portal'?'inbound':'outbound'}))pushIssue(issues,failure.severity,failure.code,failure.title,failure.description);
    for(const failure of validateProdatDeathStatus({code:step.code,rawSegments:wire.segments.map(s=>s.raw),una:wire.una,facts:expected?.deathStatusContext?{...expected.registerFacts,deathStatus:expected.deathStatusContext.selection}:expected?.registerFacts,direction:step.actor==='portal'?'inbound':'outbound'}))pushIssue(issues,failure.severity,failure.code,failure.title,failure.description);
    for(const failure of validateProdatMeterChange({code:step.code,rawSegments:wire.segments.map(s=>s.raw),una:wire.una,facts:expected?.registerFacts,direction:step.actor==='portal'?'inbound':'outbound'}))pushIssue(issues,failure.severity,failure.code,failure.title,failure.description);
    for(const failure of validateProdatReportingPermission({code:step.code,rawSegments:wire.segments.map(s=>s.raw),una:wire.una,facts:expected?.registerFacts,reportingContext:expected?.reportingContext}))pushIssue(issues,'error',failure.code,failure.title,failure.description);
    for(const failure of validateProdatDateEvents({code:step.code,rawSegments:wire.segments.map(s=>s.raw),una:wire.una,facts:expected?.registerFacts}))pushIssue(issues,'error',failure.code,failure.title,failure.description);
    for(const failure of validateProdatInvoicee({code:step.code,rawSegments:wire.segments.map(s=>s.raw),una:wire.una,facts:expected?.registerFacts}))pushIssue(issues,'error',failure.code,failure.title,failure.description);
    for(const failure of validateProdatEndUserAddress({code:step.code,rawSegments:wire.segments.map(s=>s.raw),una:wire.una,facts:expected?.registerFacts}))pushIssue(issues,'error',failure.code,failure.title,failure.description);
    for (const failure of validateProdatRegisterPayload({code:step.code,
      rawSegments:wire.segments.map(segment=>segment.raw),una:wire.una,
      facts:expected?.registerFacts,requireConditions:true})) {
      pushIssue(issues,'error',failure.code,failure.title,failure.description);
    }
    // The expected inventory comes from the unfiltered source, not from the
    // payload being validated. This cannot establish meter-reading facts.
    if (expected?.sourceTestData && ['Z04','Z06','Z10'].includes(step.code)) {
      const columns=readTgtProdatSourceColumns(expected.sourceTestData,step.code);
      const sourceObjects=groupTgtProdatSourceObjects(columns);
      if (!sourceObjects.length) pushIssue(issues,'error','PRODAT_REGISTER_EXPECTED_OBJECT_MISSING','Objektunderlag saknas','Källan innehåller inget objekt för meddelandefunktionen.');
      const objects=parsedProdatObjects(parseProdatMessage(rawPayload));
      for (const source of sourceObjects) {
        const id=source[0].fields['209'] ?? source[0].fields['233'];
        const agency=source[0].identityAgency ?? '9';
        const matches=objects.filter(object=>object.meteringPointId===id && object.identityAgency===agency);
        if (matches.length !== 1) pushIssue(issues,'error','PRODAT_REGISTER_EXPECTED_OBJECT_MISSING','Förväntat objekt saknas','Källobjektet saknas eller kan inte identifieras entydigt i meddelandet.');
        else if (matches[0].registers.length!==source.length) pushIssue(issues,'error','PRODAT_REGISTER_COUNT_MISMATCH','Fel registerantal','Antalet register avviker från det ursprungliga objektunderlaget.');
      }
    }

    for (const failure of validateProdatDateFields(step.code, wire.segments, wire.una)) {
      pushIssue(issues, 'error', 'prodat_date_invalid', 'PRODAT-datum är ogiltigt', failure.description);
    }
  }

  const requiredSegments = ["UNB", "UNH", "BGM", "UNT", "UNZ"];
  for (const segment of requiredSegments) {
    if (!parsed.segmentNames.includes(segment)) {
      pushIssue(
        issues,
        "error",
        `missing_${segment.toLowerCase()}`,
        `Saknar ${segment}`,
        `Utkastet saknar EDIFACT-segmentet ${segment}.`,
      );
    }
  }

  if (
    parsed.untCount !== null &&
    parsed.countedMessageSegments !== null &&
    parsed.untCount !== parsed.countedMessageSegments
  ) {
    pushIssue(
      issues,
      "error",
      "unt_count_mismatch",
      "Fel UNT-räkning",
      `UNT anger ${parsed.untCount} segment men meddelandet innehåller ${parsed.countedMessageSegments} segment från UNH till UNT.`,
    );
  }

  if (parsed.unbRef && parsed.unzRef && parsed.unbRef !== parsed.unzRef) {
    pushIssue(
      issues,
      "error",
      "unz_reference_mismatch",
      "UNZ matchar inte UNB",
      "UNZ-referensen måste vara samma som UNB interchange reference.",
    );
  }

  if (parsed.unbRef && parsed.unbRef.length > 14) {
    pushIssue(
      issues,
      "error",
      "interchange_reference_too_long",
      "Utväxlingsreferens är för lång",
      `UNB/0020 är ${parsed.unbRef.length} tecken. TGT-utkast ska hålla UNB/0020 kort, max 14 tecken.`,
    );
  }

  if (parsed.unzRef && parsed.unzRef.length > 14) {
    pushIssue(
      issues,
      "error",
      "unz_reference_too_long",
      "UNZ-referens är för lång",
      `UNZ/0020 är ${parsed.unzRef.length} tecken. UNZ ska använda samma korta referens som UNB.`,
    );
  }

  if (parsed.unzCount !== null && parsed.unzCount !== 1) {
    pushIssue(
      issues,
      "warning",
      "unz_count_not_one",
      "UNZ antal är inte 1",
      "Filmotorn skapar ett meddelande per interchange. UNZ bör därför vara 1.",
    );
  }

  if (!expectedActorEdielId || !normalized.includes(expectedActorEdielId)) {
    pushIssue(
      issues,
      "error",
      "missing_sender",
      "Saknar bolagets DB-konfigurerade Ediel-ID",
      expectedActorEdielId
        ? `Utkastet ska innehålla bolagets test-Ediel-ID ${expectedActorEdielId} från ediel_actor_settings.`
        : "Bolagets test-Ediel-ID saknas i systemtestkontexten.",
    );
  }
  if (!expectedPortalEdielId || !normalized.includes(expectedPortalEdielId)) {
    pushIssue(
      issues,
      "error",
      "missing_receiver",
      "Saknar DB-konfigurerad systemtestportal",
      expectedPortalEdielId
        ? `Utkastet ska innehålla systemtestportalens Ediel-ID ${expectedPortalEdielId} från ediel_system_test_settings.`
        : "Systemtestportalens Ediel-ID saknas i systemtestkontexten.",
    );
  }
  if (
    step.family === "PRODAT" &&
    !normalized.includes(expectedApplicationReference)
  ) {
    pushIssue(
      issues,
      "error",
      "missing_application_reference",
      "Saknar Application Reference",
      `PRODAT TGT ska använda ${expectedApplicationReference}.`,
    );
  }

  if (step.family === "PRODAT") {
    const tokens = tokenizeEdifact(rawPayload);
    misplacedProdatEnergyProducts(step.code, tokens.segments, tokens.una).forEach(() => {
      pushIssue(
        issues,
        "error",
        "energy_product_cav_component_mismatch",
        "Energiprodukt ligger i fel CAV-komponent",
        "PRODAT fält 506 Energiprodukt i CCI++Z14 ska skickas som CAV+::::<produkt-id>. CAV+:::<värde> placeras som produktkod/fält 242 och valideras fel av Edielportalen.",
      );
    });
  }

  if (step.family === "PRODAT" && step.code === "Z18") {
    if (!normalized.includes("NAD+UD+")) {
      pushIssue(
        issues,
        "error",
        "z18_missing_end_user_ud",
        "Z18 saknar slutkund",
        "PRODAT Z18 ska innehålla SG17 NAD+UD. NAD+IT är inte rätt segmentgrupp för Z18.",
      );
    }

    if (normalized.includes("NAD+IT+")) {
      pushIssue(
        issues,
        "error",
        "z18_installation_party_not_allowed",
        "Z18 får inte skicka NAD+IT",
        "Edielportalen kräver SG17[UD] för Z18 och markerar SG17[IT] som används inte.",
      );
    }
  }

  if (
    step.family === "PRODAT" &&
    step.code === "Z13" &&
    normalized.includes("CAV+S18")
  ) {
    if (!normalized.includes("DTM+90:")) {
      pushIssue(
        issues,
        "error",
        "z13vh_missing_report_start",
        "Z13VH saknar rapportstartdatum",
        "PRODAT Z13VH ska använda fält 302 som DTM+90, inte avtalets DTM+92.",
      );
    }
    if (!normalized.includes("DTM+91:")) {
      pushIssue(
        issues,
        "error",
        "z13vh_missing_report_end",
        "Z13VH saknar rapportslutdatum",
        "PRODAT Z13VH ska använda fält 321 som DTM+91 för historiska mätvärden.",
      );
    }
    if (normalized.includes("DTM+92:")) {
      pushIssue(
        issues,
        "error",
        "z13vh_contract_start_not_allowed",
        "Z13VH får inte byggas som avtalstart",
        "Historisk mätvärdesbegäran ska använda DTM+90/DTM+91. DTM+92 hör till avtalsstart och får inte ersätta rapportperioden.",
      );
    }
    if (!normalized.includes("NAD+UD+")) {
      pushIssue(
        issues,
        "error",
        "z13vh_missing_end_user_ud",
        "Z13VH saknar slutkund",
        "PRODAT Z13 ska innehålla SG17 NAD+UD med elanvändaren/slutkunden.",
      );
    }
  }

  if (
    step.family === "PRODAT" &&
    (normalized.includes("UNKNOWN") ||
      normalized.includes("999999999999999999"))
  ) {
    const dummySegments = parsed.segments
      .filter(
        (segment) =>
          segment.toUpperCase().includes("UNKNOWN") ||
          segment.includes("999999999999999999"),
      )
      .slice(0, 5)
      .join(" | ");

    pushIssue(
      issues,
      "error",
      "dummy_test_data_detected",
      "Dummydata i PRODAT-utkast",
      `PRODAT till Edielportalen får inte innehålla UNKNOWN eller 999999999999999999. Utkastet måste byggas från portalens testdataregister.${dummySegments ? ` Segment: ${dummySegments}` : ""}`,
    );
  }

  if (
    expectedReceiverSubaddress &&
    (step.family === "PRODAT" || step.family === "APERAK") &&
    !normalized.includes(expectedReceiverSubaddress)
  ) {
    pushIssue(
      issues,
      "warning",
      "missing_prodat_subaddress",
      "Kontrollera PRODAT-subadress",
      `PRODAT TGT ska adresseras mot DB-konfigurerad subadress ${expectedReceiverSubaddress}.`,
    );
  }

  if (
    step.family === "APERAK" &&
    step.outcome === "positive" &&
    !normalized.includes("ERC+100")
  ) {
    pushIssue(
      issues,
      "warning",
      "aperak_positive_code",
      "Kontrollera positiv APERAK",
      "Positiv APERAK i TGT brukar använda ERC 100 och OK-text.",
    );
  }

  if (
    (step.family === "APERAK" || step.family === "UTILTS_ERR") &&
    step.outcome === "negative" &&
    normalized.includes("ERC+100")
  ) {
    pushIssue(
      issues,
      "error",
      "aperak_negative_conflict",
      "Negativ kvittens ser positiv ut",
      "Negativ APERAK/UTILTS-ERR ska inte använda ERC 100 som positiv kvittens.",
    );
  }

  if (
    step.family === "CONTRL" &&
    step.outcome === "positive" &&
    !normalized.includes("+1")
  ) {
    pushIssue(
      issues,
      "warning",
      "contrl_positive_check",
      "Kontrollera positiv CONTRL",
      "Positiv CONTRL ska markera godkänd syntax med UCI/0083 = 1.",
    );
  }

  if (
    step.family === "CONTRL" &&
    step.outcome === "negative" &&
    !normalized.includes("+4")
  ) {
    pushIssue(
      issues,
      "warning",
      "contrl_negative_check",
      "Kontrollera negativ CONTRL",
      "Negativ CONTRL ska markera avvisad syntax med UCI/0083 = 4.",
    );
  }

  const coverageRows=expected?.portalRows ?? (portalData ? [portalData] : []);
  if (step.family==='PRODAT' && coverageRows.length>1) {
    const wire=tokenizeEdifact(rawPayload);
    const objects=parsedProdatObjects(parseProdatMessage(rawPayload));
    for (const row of coverageRows) {
      const object=objects.find(item=>item.meteringPointId===row.meteringPointId && item.identityAgency===(row.identityAgency ?? '9'));
      // Keep legacy non-register coverage checks object-local. Another object's
      // name/reference/date cannot satisfy this object's expected source values.
      const body=object?.registers.flatMap(register=>register.rawSegments).join(wire.una.segmentTerminator) ?? '';
      validatePortalDataCoverage(issues,body,step,row);
    }
  } else validatePortalDataCoverage(issues,rawPayload,step,portalData);

  if (issues.length === 0) {
    pushIssue(
      issues,
      "info",
      "draft_ready",
      "Utkastet är internt godkänt",
      "Intern kontroll hittade inga blockerande fel. Edielportalen är fortfarande facit.",
    );
  }

  return issues;
}

const retainedDraftValidation=new WeakMap<EdielTgtDraftBuildResult,(context:DeathStatusValidationContext)=>EdielTgtDraftValidationIssue[]>();
/** Second source phase re-runs the complete original validator, with no
 * diagnostic removal and no new render/reference allocation. */
export function revalidateEdielTgtCustomerLifeEventDraft(draft:EdielTgtDraftBuildResult,context:DeathStatusValidationContext):void{
 const validate=retainedDraftValidation.get(draft);if(!validate)throw new Error('tgt_original_draft_validation_required');
 const m=draft.messageInput;assertDeathStatusContextMatches({company_id:m.companyId,environment:m.environment,direction:m.direction,message_family:m.messageFamily,message_code:m.messageCode,raw_payload:m.rawPayload,intent_id:m.intentId??null,communication_route_id:m.communicationRouteId},context);
 if(m.rawPayload!==draft.rawPayload||context.certification?.authorizesBusinessEffect!==false)throw new Error('tgt_customer_event_source_only_required');
 const issues=validate(context),hasErrors=issues.some(i=>i.severity==='error');draft.validationIssues=issues;
 m.status=hasErrors?'draft':'prepared';m.parsedPayload={...m.parsedPayload,readyForDownload:!hasErrors,validationIssues:issues};m.validationReport={...m.validationReport,readyForEdielPortal:!hasErrors,issues};
}

/** Exact registered protocol bytes are kept intact. The existing versioned
 * case/subtype owner must independently contain an E step; known F/G/D cases
 * are never relabelled by a source payload or classification. */
export function buildEdielTgtRegisteredCustomerEventDraft(params:EdielTgtDraftBuildParams,original:SourceQualifiedCustomerEventTestOriginal):EdielTgtDraftBuildResult{
 const definition=getEdielTgtTestCaseByCode(params.testSuite,params.roleCode,params.testCaseCode),step=definition?.expectedSteps.find(s=>s.stepNo===params.stepNo),b=original.basis,q=b.registeredCase;
 if(!isQualifiedCustomerEventTestOriginal(original)||!definition||!step||step.actor!=='gridex'||step.direction!=='outbound'||step.family!=='PRODAT'||step.code!=='Z09'||params.roleCode!=='supplier'||b.companyId!==params.systemTestContext.companyId||b.runId!==params.testRunId||!q||q.roleCode!==params.roleCode||q.caseCode!==params.testCaseCode||q.suite!==params.testSuite||q.stepNo!==params.stepNo||q.revision!==definition.approvalVersion||buildTgtProdatTransactionType(params,step)!=='Z09E')throw Error('tgt_versioned_customer_event_case_source_required');
 const rawPayload=original.rawPayload,wire=tokenizeEdifact(rawPayload),one=(tag:string)=>{const found=wire.segments.filter(s=>s.tag===tag);if(found.length!==1)throw Error('tgt_registered_customer_event_envelope_required');return found[0]},unb=one('UNB'),unh=one('UNH'),bgm=one('BGM');one('UNZ');one('UNT');
 const interchange=segmentComposite(unb,5,wire.una)[0],external=segmentComposite(bgm,2,wire.una)[0],sender=segmentComposite(unb,2,wire.una),receiver=segmentComposite(unb,3,wire.una),applicationReference=segmentComposite(unb,7,wire.una)[0],unhType=segmentComposite(unh,2,wire.una);
 if(!interchange||!external||unhType[0]!=='PRODAT'||segmentComposite(bgm,1,wire.una)[0]!=='Z09'||rawPayload!==b.rawPayload)throw Error('tgt_registered_customer_event_envelope_required');
 // Z09E är redan registrerat. Läs originalets UNH och datum så att ett senare versionsbyte inte märker om det.
 const referenceDate = prodatFieldRuleDate(unhType[4], edifactInterchangeIsoDate(segmentComposite(unb,4,wire.una)[0]))
 const version = referenceDate ? selectRulebookVersion({ family: 'PRODAT', referenceDate }) : null
 const messageVersion = version?.messageTypeToken === unhType.join(':') ? version.selectedVersion : null
 const expected={actorEdielId:testActorId(params),testPortalEdielId:testPortalId(params),receiverSubaddress:testReceiverSubaddress(params),applicationReference:resolveEdielTgtProdatApplicationReference({roleCode:params.roleCode,testCaseCode:params.testCaseCode,messageCode:'Z09'}),sourceTestData:params.importedTestData,registerFacts:{...params.registerFacts,deathStatus:b.selection}};
 const validationIssues=validateEdielTgtDraft(rawPayload,step,null,expected),hasErrors=validationIssues.some(i=>i.severity==='error'),fileName=`gridex_tgt_registered_${params.testCaseCode.replace(/\./g,'_')}_s${params.stepNo}.edi`;
 const result:EdielTgtDraftBuildResult={step,fileName,rawPayload,validationIssues,messageInput:{actorUserId:params.actorUserId,companyId:b.companyId,direction:'outbound',messageStandard:'edifact',messageFamily:'PRODAT',messageCode:'Z09',messageVersion,processType:'tgt_prodat_portal_test',environment:'test',testFlag:1,status:hasErrors?'draft':'prepared',transportType:'manual_upload',communicationRouteId:null,mailbox:'tgt-file-engine',mailboxMessageId:interchange,senderEdielId:sender[0],senderSubAddress:sender[2]||null,receiverEdielId:receiver[0],receiverSubAddress:receiver[2]||null,receiverEmail:testPortalEmail(params),subject:`Gridex TGT ${params.testCaseCode} steg ${params.stepNo} PRODAT/Z09`,fileName,mimeType:'application/EDIFACT',interchangeReference:interchange,externalReference:external,transactionReference:null,applicationReference:applicationReference||null,rawPayload,parsedPayload:{testRunId:params.testRunId??null,testSuite:params.testSuite,roleCode:params.roleCode,testCaseCode:params.testCaseCode,stepNo:params.stepNo,source:'registered_customer_event_test_original',readyForDownload:!hasErrors,validationIssues},validationReport:{source:'registered_customer_event_test_original',readyForEdielPortal:!hasErrors,issues:validationIssues},requiresContrl:true,requiresAperak:true,contrlStatus:'pending',aperakStatus:'pending',utiltsErrStatus:'not_required',ackOutcome:null}};
 retainedDraftValidation.set(result,context=>validateEdielTgtDraft(rawPayload,step,null,{...expected,deathStatusContext:context}));return result;
}

export function buildEdielTgtDraft(
  params: EdielTgtDraftBuildParams,
): EdielTgtDraftBuildResult {
  const definition = getEdielTgtTestCaseByCode(
    params.testSuite,
    params.roleCode,
    params.testCaseCode,
  );
  if (!definition)
    throw new Error(
      `Okänt TGT-testfall: ${params.testSuite}/${params.roleCode}/${params.testCaseCode}`,
    );

  const step = definition.expectedSteps.find(
    (candidate) => candidate.stepNo === params.stepNo,
  );
  if (!step)
    throw new Error(
      `Steg ${params.stepNo} finns inte på testfallet ${params.testCaseCode}`,
    );
  if (step.actor !== "gridex")
    throw new Error(
      "Detta steg ska komma från Edielportalen och kan inte genereras som Gridex-utkast.",
    );

  const refs = nowRefs(params.testCaseCode, params.stepNo, step.family === "PRODAT");
  const prodatVersion = step.family === "PRODAT" ? currentTgtProdatVersion() : null;
  const portalBuild =
    step.family === "PRODAT"
      ? buildPortalProdatSegments(params, step, refs)
      : null;
  const prodatApplicationReference = resolveEdielTgtProdatApplicationReference({
    roleCode: params.roleCode,
    testCaseCode: params.testCaseCode,
    messageCode: step.code,
  });
  const rawPayload =
    prodatVersion
      ? buildInterchange({
          refs,
          senderEdielId: testActorId(params),
          senderSubAddress: testSenderSubaddress(params),
          receiverEdielId: testPortalId(params),
          receiverSubAddress: testReceiverSubaddress(params),
          applicationReference: prodatApplicationReference,
          family: "PRODAT",
          version: prodatVersion.association,
          bodySegments: portalBuild?.bodySegments ?? [],
        })
      : step.family === "UTILTS"
        ? buildUtiltsDraft(params, step, refs)
        : buildAckDraft(step, refs, params);

  const validationIssues = validateEdielTgtDraft(
    rawPayload,
    step,
    portalBuild?.portalData ?? null,
    {
      actorEdielId: testActorId(params),
      testPortalEdielId: testPortalId(params),
      receiverSubaddress: testReceiverSubaddress(params),
      applicationReference: prodatApplicationReference,
      sourceTestData:params.importedTestData,
      portalRows:portalBuild?.portalRows,
      registerFacts:params.registerFacts,reportingContext:params.reportingContext,
    },
  );
  assertTgtAddressFactSource({companyId:params.systemTestContext.companyId,runId:params.testRunId,stepNo:params.stepNo,code:step.code,roleCode:params.roleCode,caseCode:params.testCaseCode,suite:params.testSuite,testData:params.importedTestData ?? getEdielTgtTestDataForCase(params.testSuite,params.roleCode,params.testCaseCode),facts:params.registerFacts});
  const hasErrors = validationIssues.some(
    (issue) => issue.severity === "error",
  );
  const messageFamily = step.family as EdielMessageFamily;
  const messageVersion =
    prodatVersion
      ? prodatVersion.selectedVersion
      : step.family === "UTILTS" || step.family === "UTILTS_ERR"
        ? "E5SE5A"
        : step.family === "APERAK"
          ? "E2SE3B"
          : "D96A";
  const fileName = `gridex_tgt_${params.testSuite.toLowerCase()}_${params.testCaseCode.replace(/\./g, "_")}_s${params.stepNo}_${messageFamily.toLowerCase()}_${step.code.toLowerCase()}.edi`;

  const result:EdielTgtDraftBuildResult = {
    step,
    fileName,
    rawPayload,
    validationIssues,
    messageInput: {
      actorUserId: params.actorUserId,
      companyId: params.systemTestContext.companyId,
      direction: step.direction,
      messageStandard: "edifact",
      messageFamily,
      messageCode: step.code,
      messageVersion,
      processType:
        step.family === "PRODAT" ? getCanonicalProdatProfile(step.code)!.processGroup : "tgt_ack_test",
      environment: "test",
      testFlag: 1,
      status: hasErrors ? "draft" : "prepared",
      transportType: "manual_upload",
      communicationRouteId:(params.reportingContext??params.dateEventContext)?.source.route.communicationRouteId??null,
      routeProfileId:(params.reportingContext??params.dateEventContext)?.source.route.routeProfileId??null,
      mailbox: (params.reportingContext??params.dateEventContext)?.source.route.mailbox??"tgt-file-engine",
      mailboxMessageId: refs.interchangeRef,
      senderEdielId: testActorId(params),
      senderSubAddress:
        step.family === "PRODAT" ||
        step.family === "APERAK" ||
        step.family === "UTILTS_ERR"
          ? testSenderSubaddress(params)
          : null,
      receiverEdielId: testPortalId(params),
      receiverSubAddress:
        step.family === "PRODAT" ||
        step.family === "APERAK" ||
        step.family === "UTILTS_ERR"
          ? testReceiverSubaddress(params)
          : null,
      receiverEmail: testPortalEmail(params),
      subject: `Gridex TGT ${params.testCaseCode} steg ${params.stepNo} ${messageFamily}/${step.code}`,
      fileName,
      mimeType: "application/EDIFACT",
      interchangeReference: refs.interchangeRef,
      externalReference: refs.externalRef,
      transactionReference: refs.transactionRef,
      applicationReference:
        step.family === "PRODAT" ||
        step.family === "APERAK" ||
        step.family === "UTILTS_ERR"
          ? prodatApplicationReference
          : step.family === "UTILTS" && step.code === "E31"
            ? "23-DDQ-E31-S"
            : step.family === "UTILTS"
              ? "23-DDQ-UTILTS"
              : null,
      rawPayload,
      parsedPayload: {
        testRunId:params.testRunId ?? null,
        source: "tgt_draft_generator_portal_ready_v4",
        ...(step.family==='PRODAT' ? {
          portalRows:portalBuild?.portalRows ?? [],
          prodatEngine:{registerEvidence:createProdatRegisterEvidence({code:step.code,
            rawSegments:tokenizeEdifact(rawPayload).segments.map(segment=>segment.raw),
            una:tokenizeEdifact(rawPayload).una,facts:params.registerFacts})},
        } : {}),
        testSuite: params.testSuite,
        roleCode: params.roleCode,
        testCaseCode: params.testCaseCode,
        stepNo: params.stepNo,
        expectedTitle: step.title,
        readyForDownload: !hasErrors,
        validationIssues,
        references: refs,
        systemTestContext: {
          companyId: params.systemTestContext.companyId,
          actorEdielId: testActorId(params),
          testPortalEdielId: testPortalId(params),
          testBrpEdielId: params.systemTestContext.testBrpEdielId ?? null,
          source: "ediel_system_test_settings",
        },
        portalData: portalBuild?.portalData ?? null,
        productionNote:
          "Samma struktur ska i produktion fyllas från kund, anläggning, mätpunkt, fullmakt, avtal och routeprofil i stället för låst portaltestdata.",
      },
      validationReport: {
        source: "tgt_draft_generator_portal_ready_v4",
        readyForEdielPortal: !hasErrors,
        issues: validationIssues,
        portalDataCoverage: portalBuild?.portalData
          ? {
              testCustomerLabel: portalBuild.portalData.testCustomerLabel,
              meteringPointId: portalBuild.portalData.meteringPointId,
              customerId: portalBuild.portalData.customerId,
              customerName: portalBuild.portalData.customerName,
              customerIdCodeListQualifier:
                portalBuild.portalData.customerIdCodeListQualifier,
              reasonForTransaction: portalBuild.portalData.reasonForTransaction,
              prodatTransactionType:
                portalBuild.portalData.prodatTransactionType,
              validityDateTime: portalBuild.portalData.validityDateTime,
              agreementStartDateTime:
                portalBuild.portalData.agreementStartDateTime,
              agreementEndDateTime: portalBuild.portalData.agreementEndDateTime,
              registerCount: portalBuild.portalData.registers.length,
            }
          : null,
      },
      requiresContrl: step.family !== "CONTRL",
      requiresAperak: step.family === "PRODAT" || step.family === "UTILTS",
      contrlStatus: step.family === "CONTRL" ? "not_required" : "pending",
      aperakStatus:
        step.family === "PRODAT" || step.family === "UTILTS"
          ? "pending"
          : "not_required",
      utiltsErrStatus: step.family === "UTILTS" ? "pending" : "not_required",
      ackOutcome:
        step.family === "APERAK" ||
        step.family === "CONTRL" ||
        step.family === "UTILTS_ERR"
          ? (step.outcome ?? "positive")
          : null,
      syntaxCheckStatus:
        step.family === "CONTRL"
          ? step.outcome === "negative"
            ? "failed"
            : "ok"
          : null,
      functionalCheckStatus:
        step.family === "APERAK" || step.family === "UTILTS_ERR"
          ? step.outcome === "negative"
            ? "failed"
            : "ok"
          : null,
      messageCreatedAt: new Date().toISOString(),
    },
  };
  retainedDraftValidation.set(result,context=>validateEdielTgtDraft(rawPayload,step,portalBuild?.portalData??null,{actorEdielId:testActorId(params),testPortalEdielId:testPortalId(params),receiverSubaddress:testReceiverSubaddress(params),applicationReference:prodatApplicationReference,sourceTestData:params.importedTestData,portalRows:portalBuild?.portalRows,registerFacts:params.registerFacts,reportingContext:params.reportingContext,deathStatusContext:context}));
  assertTgtDateEventDraft(result.messageInput,params.dateEventContext);
  assertTgtReportingDraft(result.messageInput,params.reportingContext);
  return result;
}
