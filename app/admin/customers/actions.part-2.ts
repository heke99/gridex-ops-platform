// Extracted from actions.ts; keep public imports on the facade module.


import { randomUUID } from "node:crypto"
import { resolveIntakeOptionalFeeLines } from "@/lib/customers/intakeOptionalFees"
import { supplyStartFieldsFromEntry } from "@/lib/operations/supplyStartType"
import type { CustomerIntakeDecision } from "@/lib/customer-operations/customerIntakeOrchestrator"
import { offerNoticeDays } from "@/lib/contracts/offerNotice";
import { protectedCustomerAccess, protectedCustomerIds } from "@/lib/customers/protectedIdentity";
import { catalogPricesOverridden, validateContractPricing } from "@/lib/customer-contracts/pricingValidation"
import { createSupabaseServerClient } from "@/lib/supabase/server"

import { supabaseService } from "@/lib/supabase/service"
import { ensureAuthorizationScopeFromPowerOfAttorney, powerOfAttorneyCoverageFromScopes } from "@/lib/operations/powerOfAttorneyWorkflow"
import { ensurePoaPdfArchive } from "@/lib/customers/poaDocuments"
import { poaStoredScope } from "@/lib/customers/poaPurposes"
import { autoSendSigningLinkAfterCreate, type AutoSendSigningLinkResult } from "@/lib/customer-contracts/autoSendSigningLink"




import { normalizeGridOwnerIdToOps } from "@/lib/grid-owners/platformGridOwnerResolver"
import { poaDocumentReuseProblem } from "@/lib/customers/poaDocumentReuse"
import { matchCustomerIdentity, type CustomerMatchSignal } from "@/lib/customers/matchingService"

import type { IntakeActionState, IntakeField, IntakeFieldErrors, IntakeFormValues } from "./actionState"
import { getContractOfferById } from "@/lib/customer-contracts/db"
import { catalogueOfferSaleBlock } from "@/lib/pricing/offerSaleBlock"
import { SWEDISH_STANDARD_VAT_RATE } from "@/lib/pricing/vat"

import { saveCustomerAuthorizationDocument } from "@/lib/operations/db"
import { registerSignedAgreementDocument } from "@/lib/customer-contracts/signedAgreementDocument"
import { salesChannelFormFrom, type SalesChannelRegistration } from "@/lib/customer-contracts/salesChannel"
import { agreementPoaFormFrom, parseAgreementPoaForm } from "@/lib/customer-contracts/agreementPowerOfAttorneyForm"
import { signedAgreementDocumentTiming, todayInStockholm } from "@/lib/customer-contracts/signingMethod"


import { processManualCustomerIntake, processPdfCustomerIntake } from "@/lib/customer-operations/customerIntakeOrchestrator"
import { intakeErrorText } from "@/lib/customers/intakeErrorText"
import { canonicalIdempotencyKey, onboardCustomerGraph, signedAuthorizationScopes, type CanonicalOnboardingSuccess } from "@/lib/customers/canonicalOnboarding"
import { createTenantContext } from "@/lib/tenant/context"
import type { CreateCustomerGraphParams, IntakeDocumentUploadResult } from './actions.part-1'
import { IntakeValidationError, SIGNED_AGREEMENT_REQUIRES_CONTRACT_MESSAGE, buildBillingAddressSnapshot, buildCustomerDocumentPath, checksumFile, createValidationErrorFromFieldErrors, insertAuditLog, normalizeCountryCode, normalizeOptionalString, resolveIntakeSigningChoice, validateCreateCustomerParams } from './actions.part-1'
import { buildAdminIntakeIdempotencyKey } from './actions.part-3'
import { buildIntakePriceSnapshot } from '@/lib/customers/intakePriceSnapshot'
import { missingIntakeFrozenFees } from '@/lib/customers/intakeFrozenPrices'
import { FrozenFeesMissingError } from '@/lib/pricing/frozenFeeCompleteness'
import { confirmStaffDynamicPriceConsentForImport, STAFF_DYNAMIC_PRICE_CONSENT_REQUIRED_MESSAGE } from '@/lib/customer-legal/dynamicPriceConsent'
import { requiresQuarterHourPriceConsent } from '@/lib/pricing/quarterHourPriceConsent'
import { readFacilityHolderStatus } from '@/lib/customers/facilityHolder'
import { breakFeeProblem } from '@/lib/pricing/breakFeePolicy'
import { contractDocumentMixShares } from '@/lib/customer-contracts/documentProduct'

export async function uploadCustomerIntakeDocuments(params: {
  companyId: string;
  actorUserId: string;
  customerId: string;
  siteId: string | null;
  meteringPointId: string | null;
  contractId: string | null;
  existingPowerOfAttorneyId: string | null;
  existingAuthorizationDocumentId: string | null;
  signedScopes: string[];
  signedAgreementFile: File | null;
  signedAgreementDeclaredDate?: string | null;
  /** How the signed agreement was sold; the import registers it in its own transaction. */
  signedAgreementSalesChannel?: SalesChannelRegistration | null;
  /** Staff confirmation that the signed agreement contains the dynamic-price consent. */
  dynamicPriceConsentConfirmed?: boolean;
  signedPowerOfAttorneyFile: File | null;
  signedPowerOfAttorneySignerName?: string | null;
  gridInvoiceFile: File | null;
  authorizationValidFrom: string | null;
  authorizationValidTo: string | null;
}): Promise<IntakeDocumentUploadResult> {
  const result: IntakeDocumentUploadResult = {
    uploadedDocumentIds: [],
    powerOfAttorneyId: null,
    uploadedLabels: [],
  };

  if (!params.signedAgreementFile && !params.signedPowerOfAttorneyFile && !params.gridInvoiceFile) {
    return result;
  }

  const supabase = await createSupabaseServerClient();
  const bucket = "customer-documents";

  async function uploadFile(
    file: File,
    documentType: "power_of_attorney" | "complete_agreement" | "grid_invoice_suggested",
  ) {
    const filePath = buildCustomerDocumentPath({
      customerId: params.customerId,
      siteId: params.siteId,
      documentType,
      fileName: file.name || "document.pdf",
    });

    const uploadResult = await supabaseService.storage
      .from(bucket)
      .upload(filePath, file, {
        contentType: file.type || "application/octet-stream",
        upsert: false,
      });

    if (uploadResult.error) throw uploadResult.error;

    return {
      filePath,
      checksum: await checksumFile(file),
    };
  }

  if (params.signedPowerOfAttorneyFile) {
    if (
      !params.existingPowerOfAttorneyId ||
      !params.existingAuthorizationDocumentId ||
      params.signedScopes.length === 0
    ) {
      throw new Error("Den kanoniska kundtransaktionen saknar signerad fullmaktskedja.");
    }

    const uploaded = await uploadFile(
      params.signedPowerOfAttorneyFile,
      "power_of_attorney",
    );

    const { error: poaUpdateError } = await supabaseService
      .from("powers_of_attorney")
      .update({
        document_path: uploaded.filePath,
        document_hash: uploaded.checksum,
        signed_scope_snapshot: params.signedScopes,
        scope_summary: {
          scopes: params.signedScopes,
          source: "canonical_admin_intake",
        },
        // The same evidence as a fullmakt uploaded on the customer card.
        method: "pdf_upload",
        accepted_source: "admin_manual",
        signer_name: normalizeOptionalString(params.signedPowerOfAttorneySignerName),
        updated_by: params.actorUserId,
        updated_at: new Date().toISOString(),
      })
      .eq("company_id", params.companyId)
      .eq("customer_id", params.customerId)
      .eq("id", params.existingPowerOfAttorneyId);
    if (poaUpdateError) throw poaUpdateError;

    const archived = await ensurePoaPdfArchive({ companyId: params.companyId, customerId: params.customerId,
      powerOfAttorneyId: params.existingPowerOfAttorneyId });

    const { data: updatedDocument, error: documentUpdateError } = await supabaseService
      .from("customer_authorization_documents")
      .update({
        site_id: params.siteId,
        metering_point_id: params.meteringPointId,
        customer_contract_id: params.contractId,
        power_of_attorney_id: params.existingPowerOfAttorneyId,
        status: "active",
        file_name: params.signedPowerOfAttorneyFile.name || null,
        mime_type: params.signedPowerOfAttorneyFile.type || null,
        file_size_bytes: params.signedPowerOfAttorneyFile.size || null,
        storage_bucket: bucket,
        file_path: archived.path,
        file_checksum: uploaded.checksum,
        notes: "Uppladdad efter kanonisk kundtransaktion.",
        metadata: {
          source: "canonical_admin_intake",
          documentRole: "signed_power_of_attorney",
          signedScopes: params.signedScopes,
          uploadStatus: "completed",
        },
        updated_by: params.actorUserId,
        updated_at: new Date().toISOString(),
      })
      .eq("company_id", params.companyId)
      .eq("customer_id", params.customerId)
      .eq("id", params.existingAuthorizationDocumentId)
      .select("*")
      .single();
    if (documentUpdateError) throw documentUpdateError;

    // N2/N3: the reader that lets the grid owner be asked goes through the
    // document's authorization scope. Without it an uploaded fullmakt was stored
    // but could never be used, unlike one registered on the customer card.
    await ensureAuthorizationScopeFromPowerOfAttorney({
      companyId: params.companyId,
      actorUserId: params.actorUserId,
      customerId: params.customerId,
      powerOfAttorneyId: params.existingPowerOfAttorneyId,
      authorizationDocumentId: params.existingAuthorizationDocumentId,
      coverage: powerOfAttorneyCoverageFromScopes(params.signedScopes),
      signedScopes: params.signedScopes,
      validFrom: normalizeOptionalString(params.authorizationValidFrom),
      validTo: normalizeOptionalString(params.authorizationValidTo),
      evidenceNote: "Signerad fullmakt uppladdad vid kundregistrering.",
    });

    result.powerOfAttorneyId = params.existingPowerOfAttorneyId;
    result.uploadedDocumentIds.push(params.existingAuthorizationDocumentId);
    result.uploadedLabels.push("signerad fullmakt");

    await insertAuditLog({
      actorUserId: params.actorUserId,
      companyId: params.companyId,
      entityType: "customer_authorization_document",
      entityId: params.existingAuthorizationDocumentId,
      action: "customer_intake_document_upload_completed",
      newValues: updatedDocument as unknown as Record<string, unknown>,
      metadata: {
        customerId: params.customerId,
        siteId: params.siteId,
        meteringPointId: params.meteringPointId,
        contractId: params.contractId,
        linkedPowerOfAttorneyId: params.existingPowerOfAttorneyId,
        signedScopes: params.signedScopes,
      },
    });
  }

  if (params.signedAgreementFile) {
    if (!params.contractId) throw new Error(SIGNED_AGREEMENT_REQUIRES_CONTRACT_MESSAGE);
    // G2-DYNPRIS-SAMTYCKE: the staff-confirmed consent is recorded before the
    // import insert fires the signing trigger; unconfirmed dynamic contracts fail.
    if (params.contractId) {
      await confirmStaffDynamicPriceConsentForImport({
        companyId: params.companyId, customerId: params.customerId, contractId: params.contractId,
        confirmed: params.dynamicPriceConsentConfirmed === true, actorUserId: params.actorUserId,
        today: new Intl.DateTimeFormat("sv-SE", { timeZone: "Europe/Stockholm" }).format(new Date()),
      });
    }
    const uploaded = await uploadFile(
      params.signedAgreementFile,
      "complete_agreement",
    );
    if (params.contractId) {
      const { archiveUploadedSignedAgreement } = await import("@/lib/customer-contracts/importedAgreementArchive");
      await archiveUploadedSignedAgreement({
        companyId: params.companyId, contractId: params.contractId, sha256: uploaded.checksum,
        bytes: Buffer.from(await params.signedAgreementFile.arrayBuffer()),
      });
    }
    const signedAgreementTiming = signedAgreementDocumentTiming({
      declaredSignedDate: params.signedAgreementDeclaredDate,
    });

    const document = await registerSignedAgreementDocument({
      companyId: params.companyId,
      actorUserId: params.actorUserId,
      customer_id: params.customerId,
      site_id: params.siteId,
      metering_point_id: params.meteringPointId,
      customer_contract_id: params.contractId,
      title: "Signerat avtal från kundintag",
      file_name: params.signedAgreementFile.name || null,
      mime_type: params.signedAgreementFile.type || null,
      file_size_bytes: params.signedAgreementFile.size || null,
      storage_bucket: bucket,
      file_path: uploaded.filePath,
      file_checksum: uploaded.checksum,
      reference: params.contractId
        ? `CONTRACT-${params.contractId.slice(0, 8)}`
        : null,
      notes: "Uppladdat vid kundskapande.",
      // Real upload time; the canonical import uses metadata.declaredSignedDate
      // as the signing date and records the import time separately.
      uploaded_at: signedAgreementTiming.uploaded_at,
      metadata: {
        source: "customer_intake",
        documentRole: "signed_agreement",
        ...(params.signedAgreementSalesChannel ? { salesChannelRegistration: params.signedAgreementSalesChannel } : {}),
        ...signedAgreementTiming.metadata,
      },
    });

    result.uploadedDocumentIds.push(document.id);
    result.uploadedLabels.push("signerat avtal");
    result.signedAgreement = { storagePath: uploaded.filePath, sha256: uploaded.checksum, authorizationDocumentId: document.id,
      fileName: params.signedAgreementFile.name || "avtal.pdf", sizeBytes: params.signedAgreementFile.size };

    await insertAuditLog({
      actorUserId: params.actorUserId,
      companyId: params.companyId,
      entityType: "customer_authorization_document",
      entityId: document.id,
      action: "customer_intake_document_uploaded",
      newValues: document as unknown as Record<string, unknown>,
      metadata: {
        customerId: params.customerId,
        siteId: params.siteId,
        meteringPointId: params.meteringPointId,
        contractId: params.contractId,
        documentType: "complete_agreement",
      },
    });

    // QB23: the customer gets one copy of exactly the archived signed bytes. The
    // key is contract + document hash, so the contract-create upload and a
    // retried intake never send twice. A refused or failed copy is logged and
    // can be resent from the customer card; it never fails the intake. Loaded
    // lazily so the action facade keeps no server-only import at module load.
    if (params.contractId) {
      try {
        const { sendSignedContractCopy } = await import("@/lib/customer-contracts/signedContractCopy");
        const copy = await sendSignedContractCopy({
          companyId: params.companyId,
          contractId: params.contractId,
          customerId: params.customerId,
          source: "signed_upload",
          actorUserId: params.actorUserId,
        });
        if (!copy.ok) console.error("[customer-intake] signed contract copy not sent", { contractId: params.contractId, code: copy.code });
      } catch (error) {
        console.error("[customer-intake] signed contract copy failed", { contractId: params.contractId, error: error instanceof Error ? error.message : String(error) });
      }
    }
  }

  if (params.gridInvoiceFile) {
    const uploaded = await uploadFile(
      params.gridInvoiceFile,
      "grid_invoice_suggested",
    );

    const document = await saveCustomerAuthorizationDocument(supabase, {
      companyId: params.companyId,
      customer_id: params.customerId,
      site_id: params.siteId,
      metering_point_id: params.meteringPointId,
      customer_contract_id: params.contractId,
      document_type: "grid_invoice_suggested",
      status: "suggested",
      title: "Elnätsfaktura från kundintag",
      file_name: params.gridInvoiceFile.name || null,
      mime_type: params.gridInvoiceFile.type || null,
      file_size_bytes: params.gridInvoiceFile.size || null,
      storage_bucket: bucket,
      file_path: uploaded.filePath,
      file_checksum: uploaded.checksum,
      reference: params.siteId ? `SITE-${params.siteId.slice(0, 8)}` : null,
      notes: "Uppladdad som föreslagen anläggningsdata. Uppgifterna får inte behandlas som verifierad sanning innan Ediel/nätägare/adminbekräftelse.",
      metadata: {
        source: "customer_intake",
        documentRole: "grid_invoice_suggested",
        verificationLevel: "suggested",
      },
    });

    result.uploadedDocumentIds.push(document.id);
    result.uploadedLabels.push("elnätsfaktura som suggested data");

    await supabaseService.from("facility_data_quality_issues").insert({
      company_id: params.companyId,
      customer_id: params.customerId,
      customer_site_id: params.siteId,
      metering_point_id: params.meteringPointId,
      issue_type: "grid_invoice_uploaded_suggested_data",
      severity: "info",
      status: "open",
      source: "customer_intake",
      source_actor_id: params.actorUserId,
      source_error_text: "Elnätsfaktura är uppladdad och ska granskas. Den kan föreslå anläggnings-ID, områdes-ID, nätägare och adress men verifierar inte leverantörsbyte.",
      recommended_action: "Granska fakturan, fyll i saknade uppgifter och kör ny readiness-check innan leverantörsbyte.",
      metadata: {
        documentId: document.id,
        fileName: params.gridInvoiceFile.name || null,
        verificationLevel: "suggested",
      },
    }).then((result) => { if (result.error && !databaseObjectMissing(result.error)) throw result.error; });

    await insertAuditLog({
      actorUserId: params.actorUserId,
      companyId: params.companyId,
      entityType: "customer_authorization_document",
      entityId: document.id,
      action: "customer_intake_grid_invoice_uploaded_as_suggested_data",
      newValues: document as unknown as Record<string, unknown>,
      metadata: {
        customerId: params.customerId,
        siteId: params.siteId,
        meteringPointId: params.meteringPointId,
        documentType: "grid_invoice_suggested",
        verificationLevel: "suggested",
      },
    });
  }

  return result;
}

export function databaseObjectMissing(error: unknown): boolean {
  const maybe = error as { code?: string; message?: string } | null;
  return Boolean(
    maybe &&
    (maybe.code === "42P01" ||
      maybe.code === "42703" ||
      maybe.code === "PGRST205" ||
      /does not exist|schema cache|relation .* does not exist/i.test(
        maybe.message ?? "",
      )),
  );
}

export type IntakeDuplicateSeverity = "info" | "warning" | "critical";

export type IntakeDuplicateMatch = {
  field: IntakeField | "customer" | "site" | "meteringPoint";
  severity: IntakeDuplicateSeverity;
  customerId: string | null;
  siteId?: string | null;
  meteringPointId?: string | null;
  matchType: string;
  message: string;
};

export async function findMatchingCustomersByColumn(params: {
  companyId: string;
  column: string;
  value: string | null;
  severity: IntakeDuplicateSeverity;
  field: IntakeDuplicateMatch["field"];
  label: string;
  fuzzy?: boolean;
}): Promise<IntakeDuplicateMatch[]> {
  const normalized = normalizeOptionalString(params.value);
  if (!normalized) return [];

  try {
    let query = supabaseService
      .from("customers")
      .select("id, customer_number")
      .eq("company_id", params.companyId)
      .limit(5);

    query = params.fuzzy
      ? query.ilike(params.column, `%${normalized}%`)
      : params.column === "email"
        ? query.ilike(params.column, normalized)
        : query.eq(params.column, normalized);

    const { data, error } = await query;
    if (error) {
      if (databaseObjectMissing(error) || error.code === "42703") return [];
      throw error;
    }

    return ((data ?? []) as Array<Record<string, unknown>>).map((row) => ({
      field: params.field,
      severity: params.severity,
      customerId: typeof row.id === "string" ? row.id : null,
      matchType: params.column,
      message: `${params.label} matchar kund ${String(row.customer_number ?? row.id)} i detta bolag.`,
    }));
  } catch (error) {
    if (databaseObjectMissing(error)) return [];
    throw error;
  }
}

export async function findMatchingSites(params: {
  companyId: string;
  facilityId: string | null;
}): Promise<IntakeDuplicateMatch[]> {
  const facilityId = normalizeOptionalString(params.facilityId);
  if (!facilityId) return [];

  try {
    const { data, error } = await supabaseService
      .from("customer_sites")
      .select("id, customer_id, facility_id, site_name")
      .eq("company_id", params.companyId)
      .eq("facility_id", facilityId)
      .limit(5);

    if (error) {
      if (databaseObjectMissing(error) || error.code === "42703") return [];
      throw error;
    }

    if ((data ?? []).length > 0 && await readFacilityHolderStatus({ companyId: params.companyId, facilityId }) === "free") return [];
    return ((data ?? []) as Array<Record<string, unknown>>).map((row) => ({
      field: "facilityId",
      severity: "critical",
      customerId: typeof row.customer_id === "string" ? row.customer_id : null,
      siteId: typeof row.id === "string" ? row.id : null,
      matchType: "facility_id",
      message: `Anläggnings-ID ${facilityId} finns redan på en kund i bolaget. Flyttar den nya kunden in eller tar över väntar bytet tills den andra leveransens slutdatum är bekräftat.`,
    }));
  } catch (error) {
    if (databaseObjectMissing(error)) return [];
    throw error;
  }
}

export async function findMatchingMeteringPoints(params: {
  companyId: string;
  meterPointId: string | null;
}): Promise<IntakeDuplicateMatch[]> {
  const meterPointId = normalizeOptionalString(params.meterPointId);
  if (!meterPointId) return [];

  try {
    const { data, error } = await supabaseService
      .from("metering_points")
      .select("id, site_id, meter_point_id")
      .eq("company_id", params.companyId)
      .eq("meter_point_id", meterPointId)
      .limit(5);

    if (error) {
      if (databaseObjectMissing(error) || error.code === "42703") return [];
      throw error;
    }

    if ((data ?? []).length > 0 && await readFacilityHolderStatus({ companyId: params.companyId, facilityId: meterPointId }) === "free") return [];
    const siteIds = ((data ?? []) as Array<Record<string, unknown>>)
      .map((row) => (typeof row.site_id === "string" ? row.site_id : null))
      .filter((value): value is string => Boolean(value));
    const customerBySiteId = new Map<string, string | null>();

    if (siteIds.length > 0) {
      const { data: sites } = await supabaseService
        .from("customer_sites")
        .select("id, customer_id")
        .eq("company_id", params.companyId)
        .in("id", siteIds);
      for (const site of (sites ?? []) as Array<Record<string, unknown>>) {
        if (typeof site.id === "string") {
          customerBySiteId.set(
            site.id,
            typeof site.customer_id === "string" ? site.customer_id : null,
          );
        }
      }
    }

    return ((data ?? []) as Array<Record<string, unknown>>).map((row) => ({
      field: "meterPointId",
      severity: "critical",
      customerId:
        typeof row.site_id === "string"
          ? (customerBySiteId.get(row.site_id) ?? null)
          : null,
      siteId: typeof row.site_id === "string" ? row.site_id : null,
      meteringPointId: typeof row.id === "string" ? row.id : null,
      matchType: "meter_point_id",
      message: `Mätpunkts-ID ${meterPointId} finns redan på en kund i bolaget. Flyttar den nya kunden in eller tar över väntar bytet tills den andra leveransens slutdatum är bekräftat.`,
    }));
  } catch (error) {
    if (databaseObjectMissing(error)) return [];
    throw error;
  }
}

export const INTAKE_IDENTITY_MATCH_PRESENTATION: Record<
  CustomerMatchSignal,
  {
    field: IntakeDuplicateMatch["field"];
    severity: IntakeDuplicateSeverity;
    label: string;
    matchType: string;
  }
> = {
  personal_number: {
    field: "personalNumber",
    severity: "critical",
    label: "Personnummer",
    matchType: "personal_number",
  },
  org_number: {
    field: "orgNumber",
    severity: "critical",
    label: "Organisationsnummer",
    matchType: "org_number",
  },
  email: {
    field: "email",
    severity: "warning",
    label: "E-post",
    matchType: "email",
  },
  phone: {
    field: "phone",
    severity: "warning",
    label: "Telefonnummer",
    matchType: "phone",
  },
};

export async function findIntakeIdentityDuplicateMatches(
  params: CreateCustomerGraphParams,
): Promise<IntakeDuplicateMatch[]> {
  try {
    const decision = await matchCustomerIdentity({
      companyId: params.companyId,
      personalNumber: params.personalNumber,
      orgNumber: params.orgNumber,
      email: params.email,
      phone: params.phone,
      select: "id, customer_number",
    });

    return decision.candidates.map((candidate) => {
      const presentation = INTAKE_IDENTITY_MATCH_PRESENTATION[candidate.matchedBy];
      const row = candidate.customer;
      return {
        field: presentation.field,
        severity: presentation.severity,
        customerId: typeof row.id === "string" ? row.id : null,
        matchType: presentation.matchType,
        message: `${presentation.label} matchar kund ${String(row.customer_number ?? row.id)} i detta bolag.`,
      } satisfies IntakeDuplicateMatch;
    });
  } catch (error) {
    if (databaseObjectMissing(error)) return [];
    throw error;
  }
}

/** Says nothing about why: neither that the person is a customer nor that the customer is protected. */
export const INTAKE_FOR_AUTHORISED_HANDLER = "Kundintaget kan inte slutföras här. Lämna ärendet till en behörig handläggare.";

/**
 * R19. A name, e-mail or phone number must not tell staff that a protected customer exists.
 * A number or facility that belongs to one stops the intake with a neutral text. The stop is
 * logged on the customer's register row, where the person with the permission takes it over.
 */
async function withoutProtectedCustomers(params: CreateCustomerGraphParams, matches: IntakeDuplicateMatch[]): Promise<IntakeDuplicateMatch[]> {
  if (!matches.some((match) => match.customerId)) return matches;
  const hidden = await protectedCustomerIds(params.companyId);
  const own = matches.filter((match) => match.customerId && hidden.has(match.customerId));
  if (own.length === 0) return matches;
  const stopping = own.find((match) => match.severity === "critical");
  if (!stopping?.customerId) return matches.filter((match) => !own.includes(match));
  const access = await protectedCustomerAccess({ companyId: params.companyId, actorUserId: params.actorUserId,
    customerId: stopping.customerId, subject: "intake" });
  if (access === "denied") throw new IntakeValidationError(INTAKE_FOR_AUTHORISED_HANDLER, {});
  return matches;
}

export async function findIntakeDuplicateMatches(
  params: CreateCustomerGraphParams,
): Promise<IntakeDuplicateMatch[]> {
  const personOrOrgMatches = await findIntakeIdentityDuplicateMatches(params);

  const nameMatches = await (async () => {
    const displayName =
      params.customerType === "private"
        ? `${params.firstName ?? ""} ${params.lastName ?? ""}`.trim()
        : normalizeOptionalString(params.companyName);
    if (!displayName || displayName.length < 4)
      return [] as IntakeDuplicateMatch[];
    return findMatchingCustomersByColumn({
      companyId: params.companyId,
      column: params.customerType === "private" ? "full_name" : "company_name",
      value: displayName,
      severity: "info",
      field: "customer",
      label: "Namn",
      fuzzy: true,
    });
  })();

  const siteMatches = await findMatchingSites({
    companyId: params.companyId,
    facilityId: params.facilityId,
  });
  const pointMatches = await findMatchingMeteringPoints({
    companyId: params.companyId,
    meterPointId: params.meterPointId,
  });

  const matches = await withoutProtectedCustomers(params, [
    ...personOrOrgMatches.flat(),
    ...nameMatches,
    ...siteMatches,
    ...pointMatches,
  ]);

  const unique = new Map<string, IntakeDuplicateMatch>();
  for (const match of matches) {
    const key = `${match.matchType}:${match.customerId ?? "none"}:${match.siteId ?? "none"}:${match.meteringPointId ?? "none"}`;
    if (!unique.has(key)) unique.set(key, match);
  }

  return Array.from(unique.values());
}

export async function findIntakeDuplicates(
  params: CreateCustomerGraphParams,
): Promise<IntakeFieldErrors> {
  const errors: IntakeFieldErrors = {};
  const matches = await findIntakeDuplicateMatches(params);

  for (const match of matches) {
    if (
      match.field === "email" ||
      match.field === "phone" ||
      match.field === "personalNumber" ||
      match.field === "orgNumber" ||
      match.field === "facilityId" ||
      match.field === "meterPointId"
    ) {
      errors[match.field] = match.message;
    }
  }

  return errors;
}

/**
 * Staff chose the customer: that this customer matches itself is no possible duplicate. Another
 * customer that matches, and a facility or metering point that is already registered, still is.
 */
export function matchesBesidesChosenCustomer(matches: IntakeDuplicateMatch[], chosenCustomerId: string | null): IntakeDuplicateMatch[] {
  const chosen = normalizeOptionalString(chosenCustomerId)?.toLowerCase();
  if (!chosen) return matches;
  return matches.filter((match) => match.siteId || match.meteringPointId || match.customerId?.toLowerCase() !== chosen);
}

export function duplicateWarningsFromMatches(
  matches: IntakeDuplicateMatch[],
): string[] {
  return Array.from(new Set(matches.map((match) => match.message)));
}

export function mapUnknownErrorToIntakeState(
  error: unknown,
  values: IntakeFormValues = {},
): IntakeActionState {
  if (error instanceof CustomerGraphCommittedReviewError) {
    return {status:'committed_review', message:error.message, fieldErrors:{}, values,
      createdCustomerId:error.receipt.customer_id, createdSiteId:error.receipt.site_id,
      createdMeteringPointId:error.receipt.metering_point_id, createdContractId:error.receipt.contract_id,
      correlationId:error.receipt.correlation_id}
  }
  if (error instanceof IntakeValidationError) {
    return {
      status: "error",
      errorTitle: "Kontrollera uppgifterna i formuläret",
      message: error.message,
      fieldErrors: error.fieldErrors,
      values,
      createdCustomerId: null,
    };
  }

  const maybeDatabaseError = error as {
    code?: string;
    message?: string;
    details?: string;
  };

  if (maybeDatabaseError?.code === "23502") {
    if (
      maybeDatabaseError.details?.includes("customer_sites") &&
      maybeDatabaseError.message?.includes("country")
    ) {
      return {
        status: "error",
        errorTitle: "Kontrollera uppgifterna i formuläret",
        message: "Land saknas för anläggningen.",
        fieldErrors: {
          country: "Land måste sparas som ISO-kod, till exempel SE.",
        },
        values,
        createdCustomerId: null,
      };
    }
  }

  const reference = randomUUID();
  const text = intakeErrorText(error, reference);
  if (text.technical) console.error("[customer-intake] registration failed", { reference, code: maybeDatabaseError?.code ?? null, error: maybeDatabaseError?.message ?? String(error) });
  return {
    status: "error",
    errorTitle: text.title,
    message: text.message,
    fieldErrors: text.field ? { [text.field]: text.message } : {},
    values,
    createdCustomerId: null,
  };
}

export type CustomerGraphRow = Record<string, unknown> & {
  id: string
  customer_number?: string | null
  customer_type?: string | null
  full_name?: string | null
  company_name?: string | null
  email?: string | null
  phone?: string | null
}

export type CustomerGraphResult = CustomerGraphRow & {
  __duplicateWarnings: string[]
  __duplicateReviewRequired: boolean
  __createdNewCustomer: boolean
  __reusedExistingSite: boolean
  __createdSiteId: string | null
  __createdContractId?: string | null
  __createdMeteringPointId: string | null
  __createdGridOwnerId: string | null
  __createdPowerOfAttorneyId: string | null
  __createdCurrentSupplierName: string | null
  __uploadedDocumentLabels?: string[]
  /** Outcome of the automatic signing-link send; null when not requested or no contract. */
  __signingLink?: AutoSendSigningLinkResult | null
  /** The fullmakt in the uploaded agreement; null without an uploaded agreement. */
  __agreementPoa?: { message: string | null; problem: string | null } | null
  /** What the shared intake decided: the next step or what stops it. */
  __intakeDecision?: Pick<CustomerIntakeDecision, 'state' | 'adminMessage' | 'blockers'> | null
}

/** Core commit is known; postcommit processing must be inspected on this customer. */
export class CustomerGraphCommittedReviewError extends Error {
  constructor(public readonly receipt: CanonicalOnboardingSuccess, cause?: unknown) {
    super('Kunden är registrerad men efterföljande dokument- eller signeringssteg kunde inte bekräftas. Öppna den befintliga kunden för granskning; skapa inte kunden igen.', {cause})
    this.name = 'CustomerGraphCommittedReviewError'
  }
}

export type CreateCustomerGraphOptions = {
  /** Persist core IDs before any storage, orchestration or send side effect. */
  onCoreCommitted?: (receipt: CanonicalOnboardingSuccess) => Promise<void>
  /**
   * Send the online signing link after commit when the graph created a
   * pending_signature contract. Opt-in so bulk imports and test tooling do
   * not email customers.
   */
  autoSendSigningLink?: { actorCanWriteContracts: boolean }
}

export async function createCustomerGraph(
  params: CreateCustomerGraphParams,
  options: CreateCustomerGraphOptions = {},
): Promise<CustomerGraphResult> {
  const fieldErrors = validateCreateCustomerParams(params);
  if (Object.keys(fieldErrors).length > 0) {
    throw createValidationErrorFromFieldErrors(fieldErrors);
  }

  if (params.existingCustomerId && params.signedPowerOfAttorneyFile) {
    const problem = await poaDocumentReuseProblem({ companyId: params.companyId, customerId: params.existingCustomerId, sha256: await checksumFile(params.signedPowerOfAttorneyFile) });
    if (problem) throw createValidationErrorFromFieldErrors({ signedPowerOfAttorneyCoverage: problem });
  }

  const duplicateMatches = await findIntakeDuplicateMatches(params);
  const duplicateWarnings = duplicateWarningsFromMatches(matchesBesidesChosenCustomer(duplicateMatches, params.existingCustomerId));
  const normalizedFirstName = normalizeOptionalString(params.firstName);
  const normalizedLastName = normalizeOptionalString(params.lastName);
  const normalizedCompanyName = normalizeOptionalString(params.companyName);
  const normalizedEmail = normalizeOptionalString(params.email);
  const normalizedPhone = normalizeOptionalString(params.phone);
  const normalizedPersonalNumber = params.customerType === "private"
    ? normalizeOptionalString(params.personalNumber)
    : null;
  const normalizedOrgNumber = params.customerType === "private"
    ? null
    : normalizeOptionalString(params.orgNumber);
  const normalizedFacilityId = normalizeOptionalString(params.facilityId);
  const normalizedMeterPointId = normalizeOptionalString(params.meterPointId);
  const normalizedCountry = normalizeCountryCode(params.country);
  const normalizedStreet = normalizeOptionalString(params.street);
  const normalizedPostalCode = normalizeOptionalString(params.postalCode);
  const normalizedCity = normalizeOptionalString(params.city);
  const normalizedCareOf = normalizeOptionalString(params.careOf);
  const displayName = params.customerType === "private"
    ? `${normalizedFirstName ?? ""} ${normalizedLastName ?? ""}`.trim()
    : (normalizedCompanyName ?? "");

  const gridOwnerNormalization = await normalizeGridOwnerIdToOps({
    gridOwnerId: normalizeOptionalString(params.gridOwnerId),
    companyId: params.companyId,
  });
  const normalizedGridOwnerId = gridOwnerNormalization.opsGridOwnerId;
  const billingSnapshot = buildBillingAddressSnapshot(params);
  const offer = params.contractOfferId
    ? await getContractOfferById(params.contractOfferId, params.companyId)
    : null;
  // A chosen offer that does not exist for this company must not silently
  // fall back to a default contract.
  if (params.contractOfferId && !offer) {
    throw new Error("Det valda avtalet finns inte för bolaget. Välj avtal igen.");
  }
  // The same stop as every other sale: an older markup rule or a mix without a contract template.
  const saleBlock = offer ? catalogueOfferSaleBlock(offer) : null;
  if (saleBlock) throw createValidationErrorFromFieldErrors({ contractOfferId: saleBlock.message });
  const offerDays = offerNoticeDays(offer);
  if (offerDays !== null && (params.noticeMonths ?? 0) > 0) {
    throw new Error(
      `Det valda avtalet har ${offerDays} dagars uppsägningstid. Lämna uppsägningstid i månader tom.`,
    );
  }
  if (params.contractOfferId || params.contractTypeOverride) {
    const pricingErrors = validateContractPricing({
      contractType: params.contractTypeOverride ?? offer?.contract_type ?? "variable_hourly",
      // Without a catalog offer every price is entered manually.
      customPricing: !offer,
      catalogOverridden: catalogPricesOverridden(offer, {
        fixedPriceOrePerKwh: params.fixedPriceOrePerKwh,
        spotMarkupOrePerKwh: params.spotMarkupOrePerKwh,
        variableFeeOrePerKwh: params.variableFeeOrePerKwh,
        monthlyFeeSek: params.monthlyFeeSek,
        invoiceFeeSek: params.invoiceFeeSek,
        startFeeSek: params.startFeeSek,
        adminFeeSek: params.adminFeeSek,
        breakFeeSek: params.breakFeeSek,
        greenFeeMode: params.greenFeeMode,
        greenFeeValue: params.greenFeeValue,
        optionalFeeLines: params.optionalFeeLines,
        bindingMonths: params.bindingMonths,
        noticeMonths: params.noticeMonths,
        noticeDays: params.noticeDays,
      }) || Boolean(offer && params.optionalFeeLines?.length === 0 && offer.optional_fee_lines?.length),
      fixedPriceOrePerKwh: params.fixedPriceOrePerKwh,
      spotMarkupOrePerKwh: params.spotMarkupOrePerKwh,
      overrideReason: params.overrideReason,
    });
    const intakeFieldErrors: IntakeFieldErrors = {};
    if (offer && params.contractTypeOverride && params.contractTypeOverride !== offer.contract_type) {
      // The frozen energy price comes from the offer and cannot follow another type.
      intakeFieldErrors.contractTypeOverride = "Avtalstypen måste vara samma som i det valda avtalet. Välj ett annat avtal, eller ta bort avtalet och fyll i priserna själv.";
    }
    if (pricingErrors.fixedPriceOrePerKwh) intakeFieldErrors.fixedPriceOrePerKwh = pricingErrors.fixedPriceOrePerKwh;
    if (pricingErrors.spotMarkupOrePerKwh) intakeFieldErrors.spotMarkupOrePerKwh = pricingErrors.spotMarkupOrePerKwh;
    if (pricingErrors.overrideReason) intakeFieldErrors.overrideReason = pricingErrors.overrideReason;
    if (Object.keys(intakeFieldErrors).length > 0) {
      throw createValidationErrorFromFieldErrors(intakeFieldErrors);
    }
  }
  // 9 kap. 12 § ellagen: an amount entered on the form or in an import row needs a time-limited contract with
  // a fixed price share. The offer decides what the row does not state; the offer's own amount has its own check.
  if (params.breakFeeSek != null && params.breakFeeSek !== (offer?.break_fee_sek ?? null)) {
    const breakFeeError = breakFeeProblem({
      breakFeeSek: params.breakFeeSek,
      contractType: params.contractTypeOverride ?? offer?.contract_type ?? null,
      fixedPercent: contractDocumentMixShares(offer?.version_snapshot?.pricing_snapshot as Record<string, unknown> | null | undefined).fixedPercent ?? contractDocumentMixShares(offer?.commercial_snapshot).fixedPercent,
      bindingMonths: params.bindingMonths ?? offer?.default_binding_months,
    });
    if (breakFeeError) throw createValidationErrorFromFieldErrors({ breakFeeSek: breakFeeError });
  }
  const hasContract = Boolean(params.contractOfferId || params.contractTypeOverride);
  const hasSignedAgreement = Boolean(params.signedAgreementFile);
  // Staff signing choice (form intake). Already validated above.
  const signingChoice = resolveIntakeSigningChoice(params);
  const resolvedChoice = signingChoice?.ok ? signingChoice : null;
  // A file selection is not imported signature evidence. The core row is
  // always unsigned; only the canonical PDF import may finalize its signature.
  const requestedStatus = resolvedChoice
    ? resolvedChoice.createStatus
    : params.contractStatus === "draft" ? "draft" : "pending_signature";
  const contractStatus = requestedStatus;
  const contractType = params.contractTypeOverride ?? offer?.contract_type ?? "variable_hourly";
  // G2-DYNPRIS-SAMTYCKE (owner decision 2026-12-20): an uploaded signed agreement
  // priced or settled per quarter-hour (or hour), whatever its type, needs the
  // staff confirmation before anything is created.
  const quarterHourPriceConsentRequired = requiresQuarterHourPriceConsent({
    contractType,
    pricingSnapshots: [offer?.commercial_snapshot ?? null, offer?.version_snapshot?.pricing_snapshot ?? null],
  });
  if (hasSignedAgreement && hasContract && quarterHourPriceConsentRequired && params.dynamicPriceConsentConfirmed !== true) {
    throw createValidationErrorFromFieldErrors({ dynamicPriceConsent: STAFF_DYNAMIC_PRICE_CONSENT_REQUIRED_MESSAGE });
  }
  // H44: only the stated coverage decides what the fullmakt covers, never whom the data is asked from.
  const signedScopes = params.signedPowerOfAttorneyFile
    ? [
        ...signedAuthorizationScopes({
          gridOwnerData: true,
          currentSupplierContract: true,
          meteringData: true,
        }),
        // N2: the same scopes as a fullmakt registered on the customer card, and
        // only when staff has stated that the document covers them.
        ...(params.signedPowerOfAttorneyCoverage === "supplier_switch"
          ? ["supplier_switch", "facility_information_lookup"]
          : []),
      ]
    : [];
  const supplyStart = supplyStartFieldsFromEntry({
    type: params.intakeFlowType,
    moveInDate: normalizeOptionalString(params.moveInDate),
    requestedStartDate: normalizeOptionalString(params.requestedStartDate),
  });
  const wishedStartDate = supplyStart.metadata.requested_start_date ?? supplyStart.move_in_date;

  const matchingPolicy = params.existingCustomerId
    ? "link_selected"
    : params.duplicateResolution === "create_separate_confirmed" ||
        params.duplicateResolution === "create_new_pending_review"
      ? "create_separate"
      : "link_unique";

  const idempotencyKey = canonicalIdempotencyKey({
    channel: "admin",
    companyId: params.companyId,
    sourceId: buildAdminIntakeIdempotencyKey(params),
  });

  const tenantContext = createTenantContext({
    companyId: params.companyId,
    actorType: "user",
    actorId: params.actorUserId,
    permissions: ["customers.write"],
    sourceChannel: "admin",
  });

  if (hasContract && contractStatus !== "draft" && offer?.energy_direction !== "production") {
    // AVT-009: the same stop as before a signing link, also for an uploaded signed agreement.
    const missing = missingIntakeFrozenFees({
      chosen: params, optionalFeeLines: params.optionalFeeLines, offer, contractType, discountValue: offer?.discount_value,
    });
    if (missing.length > 0) throw new FrozenFeesMissingError(missing, "signing");
  }
  const intakePriceSnapshot = hasContract ? buildIntakePriceSnapshot(params, offer, contractType) : null;
  // A simple manual PDF contract has no prior canonical customer selection.
  // Keep its exact prices, extra fees included, on the unsigned contract; the
  // real import creates its first immutable receipt. Catalog/complex selections are never inferred.
  const deferManualPdfReceipt = hasContract && hasSignedAgreement && !offer
    && ['fixed','variable_monthly','variable_hourly','variable_quarterly'].includes(contractType);

  const result = await onboardCustomerGraph({
    company_id: params.companyId,
    actor_user_id: params.actorUserId,
    channel: "admin",
    idempotency_key: idempotencyKey,
    matching_policy: matchingPolicy,
    existing_customer_id: params.existingCustomerId,
    update_existing: params.duplicateResolution === "update_existing",
    customer: {
      customer_type: params.customerType,
      status: params.intakeCreateMode === "create_blocked" ? "blocked" : "active",
      first_name: normalizedFirstName,
      last_name: normalizedLastName,
      full_name: displayName || normalizedEmail || "Ny kund",
      company_name: normalizedCompanyName,
      personal_number: normalizedPersonalNumber,
      org_number: normalizedOrgNumber,
      email: normalizedEmail,
      phone: normalizedPhone,
      apartment_number: normalizeOptionalString(params.apartmentNumber),
      source: "admin_customer_intake",
      metadata: {
        duplicateResolution: params.duplicateResolution,
        duplicateOverrideReason: normalizeOptionalString(params.duplicateOverrideReason),
        duplicateWarnings,
      },
      created_by: params.actorUserId,
      updated_by: params.actorUserId,
    },
    contact: normalizedEmail || normalizedPhone
      ? {
          type: "primary",
          name: displayName || null,
          email: normalizedEmail,
          phone: normalizedPhone,
          title: normalizeOptionalString(params.contactTitle),
          is_primary: true,
          created_by: params.actorUserId,
          updated_by: params.actorUserId,
        }
      : null,
    address: normalizedStreet || normalizedPostalCode || normalizedCity
      ? {
          type: "registered",
          street_1: normalizedStreet,
          street_2: normalizedCareOf,
          postal_code: normalizedPostalCode,
          city: normalizedCity,
          country: normalizedCountry,
          is_active: true,
          created_by: params.actorUserId,
          updated_by: params.actorUserId,
        }
      : null,
    site: normalizedFacilityId || normalizedStreet || params.existingCustomerId
      ? {
          site_name: normalizeOptionalString(params.siteName) || displayName || "Ny anläggning",
          facility_id: normalizedFacilityId,
          site_type: params.siteType ?? "consumption",
          status: "draft",
          grid_owner_id: normalizedGridOwnerId,
          price_area_code: params.priceAreaCode,
          grid_area_code: normalizeOptionalString(params.gridAreaCode),
          move_in_date: supplyStart.move_in_date,
          annual_consumption_kwh: params.annualConsumptionKwh,
          current_supplier_id: normalizeOptionalString(params.currentSupplierId),
          current_supplier_name: params.currentSupplierUnknown
            ? "Okänd nuvarande leverantör"
            : normalizeOptionalString(params.currentSupplierName),
          current_supplier_org_number: params.currentSupplierUnknown
            ? null
            : normalizeOptionalString(params.currentSupplierOrgNumber),
          current_supplier_unknown: params.currentSupplierUnknown,
          street: normalizedStreet,
          care_of: normalizedCareOf,
          postal_code: normalizedPostalCode,
          city: normalizedCity,
          country: normalizedCountry,
          moved_from_street: normalizeOptionalString(params.movedFromStreet),
          moved_from_postal_code: normalizeOptionalString(params.movedFromPostalCode),
          moved_from_city: normalizeOptionalString(params.movedFromCity),
          moved_from_supplier_name: normalizeOptionalString(params.movedFromSupplierName),
          metadata: {
            billing: billingSnapshot,
            addressSource: "admin_customer_intake",
            // Staff's choice counts as verified by staff; recorded with who and when at the first site preparation.
            ...(normalizedGridOwnerId ? { gridOwnerSource: "staff_choice" } : {}),
            ...supplyStart.metadata,
          },
          created_by: params.actorUserId,
          updated_by: params.actorUserId,
        }
      : null,
    metering_point: normalizedMeterPointId
      ? {
          meter_point_id: normalizedMeterPointId,
          metering_point_id: normalizedMeterPointId,
          site_facility_id: normalizedFacilityId,
          status: "draft",
          measurement_type: params.siteType === "production" ? "production" : "consumption",
          reading_frequency: "hourly",
          grid_owner_id: normalizedGridOwnerId,
          price_area_code: params.priceAreaCode,
          grid_area_code: normalizeOptionalString(params.gridAreaCode),
          start_date: wishedStartDate,
          is_settlement_relevant: true,
          created_by: params.actorUserId,
          updated_by: params.actorUserId,
        }
      : null,
    contract: hasContract
      ? {
          contract_offer_id: offer?.id ?? null,
          source_type: params.contractOfferId && !params.overrideReason ? "catalog" : "manual_override",
          price_snapshot: deferManualPdfReceipt ? intakePriceSnapshot?.snapshot_json : undefined,
          status: contractStatus,
          contract_name: offer?.name ?? "Kundspecifikt avtal",
          contract_type: contractType,
          campaign_name: offer?.campaign_name ?? null,
          campaign_code: offer?.campaign_code ?? null,
          campaign_version: offer?.campaign_version ?? "v1",
          price_version: offer?.price_version ?? "v1",
          terms_version: offer?.terms_version ?? "v1",
          fixed_price_ore_per_kwh: params.fixedPriceOrePerKwh ?? offer?.fixed_price_ore_per_kwh ?? null,
          spot_markup_ore_per_kwh: params.spotMarkupOrePerKwh ?? offer?.spot_markup_ore_per_kwh ?? null,
          variable_fee_ore_per_kwh: params.variableFeeOrePerKwh ?? offer?.variable_fee_ore_per_kwh ?? null,
          monthly_fee_sek: params.monthlyFeeSek ?? offer?.monthly_fee_sek ?? null,
          invoice_fee_sek: params.invoiceFeeSek ?? offer?.invoice_fee_sek ?? null,
          start_fee_sek: params.startFeeSek ?? offer?.start_fee_sek ?? null,
          admin_fee_sek: params.adminFeeSek ?? offer?.admin_fee_sek ?? null,
          break_fee_sek: params.breakFeeSek ?? offer?.break_fee_sek ?? null,
          discount_value: offer?.discount_value ?? null,
          discount_unit: offer?.discount_unit ?? null,
          vat_rate: offer?.vat_rate ?? SWEDISH_STANDARD_VAT_RATE,
          green_fee_mode: params.greenFeeMode ?? offer?.green_fee_mode ?? "none",
          green_fee_value: params.greenFeeValue ?? offer?.green_fee_value ?? null,
          binding_months: params.bindingMonths ?? offer?.default_binding_months ?? null,
          // One unit per contract: a period stated in days replaces the offer's months.
          ...(params.noticeDays != null
            ? { notice_days: params.noticeDays, notice_months: null }
            : { notice_months: params.noticeMonths ?? offer?.default_notice_months ?? null }),
          optional_fee_lines: resolveIntakeOptionalFeeLines(params.optionalFeeLines, offer?.optional_fee_lines),
          // Without these the contract was stored as a fixed term and got the binding end as its last day.
          ...(offer?.automatic_renewal === true
            ? { auto_renew_enabled: true, auto_renew_term_months: offer.automatic_renewal_term_months ?? offer.default_binding_months ?? null }
            : {}),
          ...(wishedStartDate ? { requested_start_date: wishedStartDate, requested_start_mode: "specific_date" } : {}),
          starts_at: normalizeOptionalString(params.contractStartDate) ?? normalizeOptionalString(params.confirmedStartDate) ?? normalizeOptionalString(params.expectedStartDate),
          expected_start_at: normalizeOptionalString(params.expectedStartDate),
          confirmed_start_at: normalizeOptionalString(params.confirmedStartDate),
          actual_start_at: normalizeOptionalString(params.actualStartDate),
          start_date_source: normalizeOptionalString(params.startDateSource),
          signed_at: null,
          override_reason: normalizeOptionalString(params.overrideReason),
          invoice_recipient: billingSnapshot.recipient,
          invoice_email: billingSnapshot.email,
          invoice_reference: billingSnapshot.reference,
          billing_street: billingSnapshot.street,
          billing_postal_code: billingSnapshot.postalCode,
          billing_city: billingSnapshot.city,
          billing_country: billingSnapshot.country,
          billing_address_same_as_site: billingSnapshot.sameAsSite,
          billing_level: billingSnapshot.billingLevel,
          consolidated_invoice: billingSnapshot.consolidatedInvoice,
          created_by: params.actorUserId,
          updated_by: params.actorUserId,
        }
      : null,
    price_snapshot: deferManualPdfReceipt ? null : intakePriceSnapshot,
    legal: hasSignedAgreement || signedScopes.length > 0
      ? {
          terms_version: offer?.terms_version ?? "v1",
          accepted_at: new Date().toISOString(),
          signed_scopes: signedScopes,
          acceptance_snapshot: {
            signedAgreementUploaded: hasSignedAgreement,
            signedPowerOfAttorneyUploaded: Boolean(params.signedPowerOfAttorneyFile),
            source: "admin_customer_intake",
          },
        }
      : null,
    power_of_attorney: signedScopes.length > 0
      ? {
          // What the document covers, never more: a fullmakt for information only is not a switch fullmakt.
          scope: poaStoredScope(signedScopes),
          status: "signed",
          signed_at: normalizeOptionalString(params.signedPowerOfAttorneySignedDate) ?? new Date().toISOString(),
          valid_from: normalizeOptionalString(params.authorizationValidFrom),
          valid_to: normalizeOptionalString(params.authorizationValidTo),
          reference: `INTAKE-POA-${idempotencyKey.slice(-12)}`,
          notes: "Signerad fullmakt registrerad genom kundintag.",
          signed_scopes: signedScopes,
          created_by: params.actorUserId,
          updated_by: params.actorUserId,
        }
      : null,
    authorization_document: signedScopes.length > 0
      ? {
          document_type: "power_of_attorney",
          status: "active",
          title: "Signerad fullmakt från kundintag",
          file_name: params.signedPowerOfAttorneyFile?.name ?? null,
          mime_type: params.signedPowerOfAttorneyFile?.type ?? null,
          file_size_bytes: params.signedPowerOfAttorneyFile?.size ?? null,
          storage_bucket: "customer-documents",
          file_path: `pending-upload/${idempotencyKey}`,
          metadata: { source: "admin_customer_intake", signedScopes, uploadStatus: "pending" },
          created_by: params.actorUserId,
          updated_by: params.actorUserId,
        }
      : null,
    // The separate data request action owns authorization and request creation.
    application: {
      source_record_type: "admin_customer_intake",
      source_record_id: idempotencyKey,
      status: params.duplicateResolution === "create_new_pending_review" ? "pending_review" : "committed",
      payload_snapshot: {
        intakeFlowType: params.intakeFlowType,
        postCreateAction: params.postCreateAction,
        postCreateRequestTarget: params.postCreateRequestTarget,
      },
    },
    task: duplicateWarnings.length > 0 || params.intakeCreateMode === "create_blocked"
      ? {
          task_type: duplicateWarnings.length > 0 ? "duplicate_review" : "customer_data_review",
          status: "open",
          priority: duplicateWarnings.length > 0 ? "high" : "normal",
          title: duplicateWarnings.length > 0 ? "Granska möjlig dubblett" : "Komplettera kundintag",
          description: duplicateWarnings.join("; ") || "Kundintaget skapades blockerat och behöver granskas.",
          created_by: params.actorUserId,
          updated_by: params.actorUserId,
        }
      : null,
  }, tenantContext);

  if (!result.ok) {
    throw new IntakeValidationError(
      `Kundmatchningen är tvetydig och kräver manuell granskning. Referens: ${result.correlation_id}.`,
      { existingCustomerId: "Flera möjliga kunder hittades. Välj kund uttryckligen eller skapa separat efter granskning." },
    );
  }

  try {
    // An uncertain receipt write stops all later side effects. The caller keeps
    // the known core IDs and must never classify this as a fresh failed intake.
    await options.onCoreCommitted?.(result)
  // Validated before the core commit; null when staff stated no fullmakt in the agreement.
  const agreementPoa = resolvedChoice?.importSignedAgreement
    ? parseAgreementPoaForm(agreementPoaFormFrom(params.agreementPoaValues), { signedOn: resolvedChoice.signedDate ?? todayInStockholm() })
    : null;
  // N37: an uploaded agreement's import registers this in its own transaction; a link needs it stored
  // first. An unsent link is reported by the automatic send, an upload goes to the committed review.
  let signedAgreementSalesChannel: SalesChannelRegistration | null = null;
  if (result.contract_id && resolvedChoice && resolvedChoice.method !== "draft") {
    const { FACILITY_ID_OR_POA_REQUIRED_MESSAGE, facilityIdKnownOrPoaCovers, readUploadedAgreementSalesChannel, registerSalesChannelFromForm } = await import("@/lib/customer-contracts/salesChannelStore");
    // An existing customer's stored facility id or fullmakt counts; a new customer's form was checked before.
    if (resolvedChoice.importSignedAgreement && !params.facilityId && !params.meterPointId && !params.signedPowerOfAttorneyFile
      && !agreementPoa?.scopes.includes("facility_information_lookup")
      && !await facilityIdKnownOrPoaCovers({ companyId: params.companyId, customerId: result.customer_id, siteId: result.site_id })) {
      throw new Error(FACILITY_ID_OR_POA_REQUIRED_MESSAGE);
    }
    const salesForm = salesChannelFormFrom(params.salesChannelValues);
    if (resolvedChoice.importSignedAgreement) {
      signedAgreementSalesChannel = await readUploadedAgreementSalesChannel(salesForm, {
        companyId: params.companyId, customerId: result.customer_id, signedOn: resolvedChoice.signedDate,
      });
    } else await registerSalesChannelFromForm(salesForm, {
      companyId: params.companyId, customerId: result.customer_id, contractId: result.contract_id, actorUserId: params.actorUserId,
      method: "signing_link", signedOn: resolvedChoice.signedDate,
    }).catch((error) => {
      console.error("[customer-intake] sales channel registration failed", { contractId: result.contract_id, error: error instanceof Error ? error.message : String(error) });
    });
  }
  const documentUpload = await uploadCustomerIntakeDocuments({
    companyId: params.companyId,
    actorUserId: params.actorUserId,
    customerId: result.customer_id,
    siteId: result.site_id,
    meteringPointId: result.metering_point_id,
    contractId: result.contract_id,
    existingPowerOfAttorneyId: result.power_of_attorney_id,
    existingAuthorizationDocumentId: result.authorization_document_id,
    signedScopes,
    signedAgreementFile: params.signedAgreementFile,
    signedAgreementDeclaredDate: resolvedChoice?.signedDate ?? null,
    signedAgreementSalesChannel,
    dynamicPriceConsentConfirmed: params.dynamicPriceConsentConfirmed === true,
    signedPowerOfAttorneyFile: params.signedPowerOfAttorneyFile,
    signedPowerOfAttorneySignerName: params.signedPowerOfAttorneySignerName,
    gridInvoiceFile: params.gridInvoiceFile,
    authorizationValidFrom: params.authorizationValidFrom,
    authorizationValidTo: params.authorizationValidTo,
  });

  // The agreement is signed; a fullmakt that could not be registered is told, never undone. Before
  // the shared intake, which asks the grid owner with the fullmakt.
  let agreementPoaOutcome: { message: string | null; problem: string | null } | null = null;
  if (documentUpload.signedAgreement && result.contract_id) {
    const { completeAgreementPowerOfAttorney } = await import("@/lib/customer-contracts/agreementPowerOfAttorney");
    agreementPoaOutcome = await completeAgreementPowerOfAttorney(await createSupabaseServerClient(), {
      companyId: params.companyId, customerId: result.customer_id, contractId: result.contract_id, siteId: result.site_id,
      actorUserId: params.actorUserId, choice: agreementPoa, document: documentUpload.signedAgreement,
    });
  }

  const runSharedIntake = documentUpload.uploadedLabels.length > 0
    ? processPdfCustomerIntake
    : processManualCustomerIntake;
  // H49: a customer saved as blocked waits for staff. Nothing is asked for or sent.
  const createdBlocked = params.intakeCreateMode === "create_blocked";
  const intakeDecision = createdBlocked ? null : await runSharedIntake({
    companyId: params.companyId,
    customerId: result.customer_id,
    siteId: result.site_id,
    contractId: result.contract_id,
    actorUserId: params.actorUserId,
  });

  const { data: customer, error: customerError } = await supabaseService
    .from("customers")
    .select("*")
    .eq("company_id", params.companyId)
    .eq("id", result.customer_id)
    .single();
  if (customerError || !customer) {
    throw customerError ?? new Error(`Kundposten kunde inte verifieras efter commit. Referens: ${result.correlation_id}.`);
  }
  if (!String(customer.customer_number ?? "").trim()) {
    throw new Error(`Kundnummer saknas efter commit. Referens: ${result.correlation_id}.`);
  }

  // After commit: a send failure is reported, never thrown (no rollback).
  // Only the "send for signing" choice sends a link; uploaded/draft never do.
  const signingLink = !createdBlocked && options.autoSendSigningLink && result.contract_id &&
    (resolvedChoice ? resolvedChoice.sendSigningLink : true)
    ? await autoSendSigningLinkAfterCreate({
        companyId: params.companyId,
        customerId: result.customer_id,
        contractId: result.contract_id,
        actorUserId: params.actorUserId,
        actorCanWriteContracts: options.autoSendSigningLink.actorCanWriteContracts,
        poaValidity: params.poaValidity,
      })
    : null;

  return {
    ...(customer as CustomerGraphRow),
    __signingLink: signingLink,
    __agreementPoa: agreementPoaOutcome,
    __intakeDecision: intakeDecision ?? (createdBlocked
      ? { state: "needs_admin_review", adminMessage: "Kunden är sparad som blockerad. Inget har skickats. Ändra status på kundkortet när uppgifterna är granskade.", blockers: [] }
      : null),
    __duplicateWarnings: duplicateWarnings,
    __duplicateReviewRequired: params.duplicateResolution === "create_new_pending_review",
    __createdNewCustomer: result.created_new_customer,
    __reusedExistingSite: !result.created_new_customer && Boolean(result.site_id),
    __uploadedDocumentLabels: documentUpload.uploadedLabels,
    __createdSiteId: result.site_id,
    __createdContractId: result.contract_id ?? null,
    __createdMeteringPointId: result.metering_point_id ?? intakeDecision?.references?.meteringPointId ?? null,
    __createdGridOwnerId: normalizedGridOwnerId,
    __createdPowerOfAttorneyId: result.power_of_attorney_id,
    __createdCurrentSupplierName: params.currentSupplierUnknown
      ? "Okänd nuvarande leverantör"
      : normalizeOptionalString(params.currentSupplierName),
  };
  } catch (error) {
    if (options.onCoreCommitted) throw new CustomerGraphCommittedReviewError(result, error)
    // Legacy bulk callers retain their existing error contract; recovery for
    // those flows must be qualified with their per-row result handling.
    throw error
  }
}

export const ADMIN_INTAKE_ROUTE = "admin/customers/intake";

export const ADMIN_INTAKE_IN_PROGRESS_STALE_MS = 10 * 60 * 1000;
