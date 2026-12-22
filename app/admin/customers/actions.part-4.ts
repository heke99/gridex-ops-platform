// Extracted from actions.ts; keep public imports on the facade module.
import { parseSupplyStartType } from '@/lib/operations/supplyStartType'
import { randomUUID } from "node:crypto"
import { revalidatePath } from "next/cache"


import { requireAdminCustomerIntakeContext } from "@/lib/customers/adminIntakeScope"
import { supabaseService } from "@/lib/supabase/service"
import { readImportNotice } from "@/lib/customers/importNotice"
import { parseCustomerImportFormData } from "@/lib/customers/importParser"
import {
  CUSTOMER_IMPORT_AUDIT_ACTION,
  CUSTOMER_IMPORT_AUDIT_ENTITY,
  isMissingCustomerImportRelation,
  shortCustomerImportReceipt,
  type CustomerImportReviewStore,
} from "@/lib/customers/importHistory"


import { matchCustomerIdentity } from "@/lib/customers/matchingService"
import { completeCustomerApplicationIntake, failCustomerApplicationIntake, getOrCreateCustomerApplicationIntake } from "@/lib/intakes/customerApplicationIntakes"
import type { CustomerImportActionState, CustomerImportPreviewRow, CustomerImportPreviewRowStatus } from "./actionState"








import { facilityIdInputIssue } from "@/lib/identity/gsrn"
import { getNullableString, insertAuditLog, isEmail, isSwedishIdentityNumber, isSwedishOrgNumber, isSwedishPhone, isSwedishPostalCode, normalizeCustomerType, validateCreateCustomerParams } from './actions.part-1'
import { protectedCustomerIds } from "@/lib/customers/protectedIdentity";
import { createCustomerGraph, databaseObjectMissing, findIntakeDuplicates, INTAKE_FOR_AUTHORISED_HANDLER, mapUnknownErrorToIntakeState } from './actions.part-2'
import { buildAdminIntakeIdempotencyKey, buildCustomerParamsFromImportRow, insertImportRow, recordDocumentAiExtractionForImport, resolveContractOfferIdForImport } from './actions.part-3'

export async function bulkCreateCustomersAction(formData: FormData) {
  const { actor, companyId } = await requireAdminCustomerIntakeContext();
  const actorUserId = actor.userId;

  const parsedImport = await parseCustomerImportFormData(formData);
  const rows = parsedImport.rows;
  if (rows.length === 0) {
    throw new Error(
      parsedImport.warnings[0] ?? "Importunderlaget innehöll inga kundrader.",
    );
  }

  const fallbackContractOfferId = getNullableString(
    formData,
    "fallbackContractOfferId",
  );
  const forceFallbackContract =
    formData.get("applyFallbackContractToAll") === "on";
  const file = formData.get("bulkFile");
  const fileName =
    file && typeof file === "object" && "name" in file
      ? String((file as File).name)
      : null;
  const { error: importRowsError } = await supabaseService
    .from("customer_import_rows")
    .select("id")
    .eq("company_id", companyId)
    .limit(0);
  if (importRowsError && !isMissingCustomerImportRelation(importRowsError, "customer_import_rows")) {
    throw importRowsError;
  }

  const importBatchResult = importRowsError ? null : await supabaseService
    .from("customer_import_batches")
    .insert({
      company_id: companyId,
      source_kind: parsedImport.sourceKind,
      source_type: parsedImport.sourceKind,
      file_name: fileName,
      status: "previewed",
      total_rows: rows.length,
      rows_total: rows.length,
      created_rows: 0,
      rows_created: 0,
      failed_rows: 0,
      rows_failed: 0,
      warnings: parsedImport.warnings,
      issues: parsedImport.warnings.map((warning) => ({ warning })),
      metadata: {
        fallbackContractOfferId,
        forceFallbackContract,
      },
      created_by: actorUserId,
    })
    .select("id")
    .maybeSingle();

  if (importBatchResult?.error && !isMissingCustomerImportRelation(importBatchResult.error, "customer_import_batches")) {
    throw importBatchResult.error;
  }

  const importBatch = importBatchResult?.data;
  let reviewStore: CustomerImportReviewStore = importBatch?.id ? "available"
    : importRowsError || importBatchResult?.error ? "unavailable" : "incomplete";

  await recordDocumentAiExtractionForImport({
    companyId,
    actorUserId,
    fileName,
    importBatchId: importBatch?.id ?? null,
    parsedImport,
  });

  let created = 0;
  let review = 0;
  let queuedReviewRows = 0;
  let skippedRows = 0;
  let failed = 0;
  const errors: string[] = [];

  async function saveLegacyRow(row: Omit<Parameters<typeof insertImportRow>[0], "importBatchId" | "companyId">) {
    if (!importBatch?.id) return false;
    const saved = await insertImportRow({ ...row, importBatchId: importBatch.id, companyId }).catch(() => false);
    if (!saved) reviewStore = "incomplete";
    return saved;
  }

  for (const [index, originalRow] of rows.entries()) {
    const rowNumber = index + 2;
    const row: Record<string, string> = {
      ...originalRow,
      country: originalRow.country || "SE",
    };

    try {
      row.contract_offer_id =
        (await resolveContractOfferIdForImport({
          companyId,
          row,
          fallbackContractOfferId,
          forceFallback: forceFallbackContract,
        })) ?? "";

      const params = await buildCustomerParamsFromImportRow({
        actorUserId,
        companyId,
        row,
        fallbackContractOfferId,
        forceFallbackContract,
      });

      const validationErrors = validateCreateCustomerParams(params);
      const duplicateErrors = await findIntakeDuplicates(params);
      const missingFields = importRowMissingFields(row);
      const uncertainFields = importRowUncertainFields(row);
      const duplicateWarnings = Object.values(duplicateErrors).filter(
        (value): value is string => Boolean(value),
      );
      const warnings = [...importRowWarnings(row), ...duplicateWarnings];
      const confidence = calculateImportConfidence(
        row,
        missingFields,
        uncertainFields,
        duplicateWarnings,
      );
      const status =
        Object.keys(validationErrors).length > 0
          ? "missing_fields"
          : classifyImportRow({
              readFromDocument: importRowReadFromDocument(row),
              missingFields,
              uncertainFields,
              duplicateWarnings,
              confidence,
            });

      if (status !== "ready_to_create") {
        review += 1;
        const saved = await saveLegacyRow({
          rowNumber,
          status,
          row,
          warnings,
          missingFields: [
            ...missingFields,
            ...Object.values(validationErrors).filter(
              (value): value is string => Boolean(value),
            ),
          ],
          uncertainFields,
          duplicateWarnings,
          confidence,
        });
        if (saved) queuedReviewRows += 1;
        continue;
      }

      // Per-row intake idempotency: re-running the same import (double
      // submission, retry after partial failure) must never create the same
      // customer twice. Same ledger as the single-intake form.
      const idempotencyKey = buildAdminIntakeIdempotencyKey(params);
      const { intake: rowIntake } = await getOrCreateCustomerApplicationIntake({
        companyId,
        apiClientId: null,
        route: "admin/customers/import",
        method: "create",
        idempotencyKey,
        payload: { idempotencyKey, importBatchId: importBatch?.id ?? null, rowNumber },
      });

      if (rowIntake && rowIntake.status === "completed") {
        const storedResult =
          rowIntake.result && typeof rowIntake.result === "object"
            ? (rowIntake.result as Record<string, unknown>)
            : {};
        const existingCustomerId =
          (typeof rowIntake.customer_id === "string" ? rowIntake.customer_id : null) ??
          (typeof storedResult.customer_id === "string" ? (storedResult.customer_id as string) : null);
        review += 1;
        skippedRows += 1;
        await saveLegacyRow({
          rowNumber,
          status: "skipped",
          row,
          customerId: existingCustomerId,
          warnings: [...warnings, "Raden är redan importerad (idempotent återuppspelning)."],
          missingFields,
          uncertainFields,
          duplicateWarnings,
          confidence,
        });
        continue;
      }

      let customer: Awaited<ReturnType<typeof createCustomerGraph>>;
      try {
        customer = await createCustomerGraph(params);
      } catch (graphError) {
        if (rowIntake) {
          await failCustomerApplicationIntake({
            intakeId: rowIntake.id,
            companyId,
            errorMessage: graphError instanceof Error ? graphError.message : "Okänt fel",
          }).catch(() => undefined);
        }
        throw graphError;
      }
      created += 1;

      if (rowIntake) {
        await completeCustomerApplicationIntake({
          intakeId: rowIntake.id,
          companyId,
          customerId: customer.id,
          result: { customer_id: customer.id, import_batch_id: importBatch?.id ?? null, row_number: rowNumber },
        }).catch(() => undefined);
      }

      // Per-customer audit entry: the batch summary alone cannot answer who
      // created a specific customer from which import row.
      await insertAuditLog({
        actorUserId,
        companyId,
        entityType: "customer",
        entityId: customer.id,
        action: "customer_created_from_import",
        metadata: {
          importBatchId: importBatch?.id ?? null,
          rowNumber,
          source: "customer_bulk_import",
        },
      }).catch(() => undefined);

      await saveLegacyRow({
        rowNumber,
        status: "created",
        row,
        customerId: customer.id,
        warnings,
        missingFields,
        uncertainFields,
        duplicateWarnings,
        confidence,
      });
    } catch (error) {
      failed += 1;
      const intakeError = mapUnknownErrorToIntakeState(error);
      const message = `Rad ${rowNumber}: ${intakeError.message ?? "Okänt fel"}`;
      errors.push(message);

      await saveLegacyRow({
        rowNumber,
        status: "failed",
        row,
        errorMessage: intakeError.message ?? "Okänt fel",
        warnings: [],
        missingFields: [],
        uncertainFields: [],
        duplicateWarnings: [],
        confidence: 0,
      });
    }
  }

  if (importBatch?.id) {
    const finalStatus =
      failed > 0 || review > 0 ? "partially_imported" : "completed";
    const finalized = await supabaseService
      .from("customer_import_batches")
      .update({
        status: finalStatus,
        created_rows: created,
        rows_created: created,
        failed_rows: failed + review,
        rows_failed: failed + review,
        imported_at: new Date().toISOString(),
        metadata: {
          fallbackContractOfferId,
          forceFallbackContract,
          reviewRows: review,
          failedRows: failed,
        },
      })
      .eq("id", importBatch.id)
      .eq("company_id", companyId)
      .select("id")
      .maybeSingle();
    if (finalized.error || !finalized.data?.id) reviewStore = "incomplete";
  }

  const auditReceipt = await insertAuditLog({
    actorUserId,
    entityType: CUSTOMER_IMPORT_AUDIT_ENTITY,
    entityId: importBatch?.id ?? randomUUID(),
    action: CUSTOMER_IMPORT_AUDIT_ACTION,
    newValues: {
      created,
      review,
      failed,
    },
    companyId,
    metadata: {
      totalRows: rows.length,
      sourceKind: parsedImport.sourceKind,
    },
  }).catch(() => {
    console.error("[customer-import] Kvitto för genomförd import kunde inte sparas.");
    return null;
  });

  revalidatePath("/admin/customers");
  revalidatePath("/admin/customers/intake");
  revalidatePath("/admin/customers/imports");

  return {
    totalRows: rows.length,
    createdRows: created,
    reviewRows: review,
    queuedReviewRows,
    skippedRows,
    reviewStore,
    auditReceiptId: auditReceipt?.id ?? null,
    failedRows: failed,
    warnings: parsedImport.warnings,
    firstError: errors[0] ?? null,
  };
}

export function importPreviewLabel(row: Record<string, string>): string {
  const name = [row.first_name, row.last_name].filter(Boolean).join(" ").trim();
  return (
    row.company_name ||
    name ||
    row.email ||
    row.org_number ||
    row.personal_number ||
    "Kundrad"
  );
}

export function importUniqueKey(row: Record<string, string>): string {
  return (
    row.org_number ||
    row.personal_number ||
    row.email ||
    row.facility_id ||
    row.meter_point_id ||
    ""
  );
}

export function rowValue(row: Record<string, string>, ...keys: string[]): string {
  for (const key of keys) {
    const value = row[key];
    if (typeof value === "string" && value.trim()) return value.trim();
  }
  return "";
}

export function importRowMissingFields(row: Record<string, string>): string[] {
  const missing: string[] = [];
  const customerType = normalizeCustomerType(row.customer_type || "private");

  if (customerType === "private") {
    if (!rowValue(row, "first_name")) missing.push("förnamn");
    if (!rowValue(row, "last_name")) missing.push("efternamn");
    if (!rowValue(row, "personal_number")) missing.push("personnummer");
  } else {
    if (!rowValue(row, "company_name")) missing.push("företags-/föreningsnamn");
    if (!rowValue(row, "org_number")) missing.push("organisationsnummer");
  }

  if (!rowValue(row, "email") && !rowValue(row, "phone"))
    missing.push("e-post eller telefon");
  if (!rowValue(row, "facility_id")) missing.push("anläggnings-id");
  // The metering point follows from the anläggnings-ID, and grid owner, grid
  // area and price area are looked up from the address. Only the address is needed for that.
  const gridFactsMissing = !rowValue(row, "grid_owner_id", "grid_owner_name")
    || !rowValue(row, "grid_area_code", "grid_area_id");
  if (gridFactsMissing && (!rowValue(row, "street") || !rowValue(row, "postal_code") || !rowValue(row, "city")))
    missing.push("anläggningsadress (gata, postnummer och ort)");
  if (!parseSupplyStartType(rowValue(row, "intake_flow_type")) && rowValue(row, "move_in_date"))
    missing.push("typ av start (byte, inflyttning eller övertagande)");
  if (
    !rowValue(row, "contract_offer_id", "contract_offer_name", "campaign_name")
  )
    missing.push("avtal/kampanj");
  if (
    !rowValue(
      row,
      "contract_start_date",
      "expected_start_date",
      "move_in_date",
      "start_date",
    )
  )
    missing.push("förväntat startdatum");

  return missing;
}

export function importRowUncertainFields(row: Record<string, string>): string[] {
  const uncertain: string[] = [];

  if (row.personal_number && !isSwedishIdentityNumber(row.personal_number))
    uncertain.push("personnummer");
  if (row.org_number && !isSwedishOrgNumber(row.org_number))
    uncertain.push("organisationsnummer");
  if (facilityIdInputIssue(row.facility_id)) uncertain.push("anläggnings-ID");
  if (facilityIdInputIssue(row.meter_point_id, "Mätpunkts-ID"))
    uncertain.push("mätpunkts-ID");
  if (row.email && !isEmail(row.email)) uncertain.push("e-post");
  if (row.phone && !isSwedishPhone(row.phone)) uncertain.push("telefon");
  if (row.postal_code && !isSwedishPostalCode(row.postal_code))
    uncertain.push("postnummer");
  if (
    row.price_area_code &&
    !["SE1", "SE2", "SE3", "SE4"].includes(row.price_area_code.toUpperCase())
  )
    uncertain.push("elområde");
  if (readImportNotice(row).problem) uncertain.push("uppsägningstid");

  return uncertain;
}

export function calculateImportConfidence(
  row: Record<string, string>,
  missingFields: string[],
  uncertainFields: string[],
  duplicateWarnings: string[],
): number {
  let score = 100;
  score -= missingFields.length * 10;
  score -= uncertainFields.length * 8;
  score -= duplicateWarnings.length * 20;

  if (importRowReadFromDocument(row)) score -= 8;
  if (
    !rowValue(row, "contract_offer_id", "contract_offer_name", "campaign_name")
  )
    score -= 8;

  return Math.max(0, Math.min(100, score));
}

/** The importer read the values out of a document, so nobody has typed or checked them yet. */
export function importRowReadFromDocument(row: Record<string, string>): boolean {
  return row.source_kind === "pdf" || row.parser_source === "pdf";
}

export function classifyImportRow(params: {
  readFromDocument: boolean;
  missingFields: string[];
  uncertainFields: string[];
  duplicateWarnings: string[];
  confidence: number;
}): CustomerImportPreviewRowStatus {
  if (params.duplicateWarnings.length > 0) return "duplicate_warning";
  if (params.missingFields.length > 0) return "missing_fields";
  // L6: values read from a document are only a proposal. A person approves the row in the import queue.
  if (params.readFromDocument || params.uncertainFields.length > 0 || params.confidence < 85)
    return "requires_review";
  return "ready_to_create";
}

export function importRowWarnings(row: Record<string, string>): string[] {
  const warnings: string[] = [];
  // First: the review list shows only the first warnings.
  const noticeProblem = readImportNotice(row).problem;
  if (noticeProblem) warnings.push(noticeProblem);
  const customerType = normalizeCustomerType(row.customer_type || "private");
  if (customerType === "private" && (!row.first_name || !row.last_name)) {
    warnings.push("Privatkund bör ha för- och efternamn.");
  }
  if (customerType === "private" && !row.personal_number) {
    warnings.push("Privatkund saknar personnummer.");
  }
  if (customerType !== "private" && (!row.company_name || !row.org_number)) {
    warnings.push("Företagskund bör ha bolagsnamn och organisationsnummer.");
  }
  if (!row.email && !row.personal_number && !row.org_number) {
    warnings.push("Saknar tydlig unik kundnyckel för dubblettkontroll.");
  }
  if (row.personal_number && !isSwedishIdentityNumber(row.personal_number)) {
    warnings.push("Personnummer har ovanligt format.");
  }
  if (row.org_number && !isSwedishOrgNumber(row.org_number)) {
    warnings.push("Organisationsnummer har ovanligt format.");
  }
  if (row.phone && !isSwedishPhone(row.phone)) {
    warnings.push("Telefonnummer har ovanligt format.");
  }
  if (row.postal_code && !isSwedishPostalCode(row.postal_code)) {
    warnings.push("Postnummer har ovanligt format.");
  }
  for (const issue of [
    facilityIdInputIssue(row.facility_id),
    facilityIdInputIssue(row.meter_point_id, "Mätpunkts-ID"),
  ]) {
    if (issue) warnings.push(issue);
  }
  if (!row.facility_id && !row.meter_point_id) {
    warnings.push("Anläggnings-id eller mätpunkts-id saknas.");
  }
  if (!row.grid_area_code && !row.grid_area_id) {
    warnings.push("Nätområde/områdes-id saknas.");
  }
  return warnings;
}

export async function previewCustomerImportAction(
  _prevState: CustomerImportActionState,
  formData: FormData,
): Promise<CustomerImportActionState> {
  try {
    const { actor, companyId } = await requireAdminCustomerIntakeContext();
    const actorUserId = actor.userId;
    const parsedImport = await parseCustomerImportFormData(formData);
    const previewFile = formData.get("bulkFile");
    const previewFileName =
      previewFile && typeof previewFile === "object" && "name" in previewFile
        ? String((previewFile as File).name)
        : null;

    await recordDocumentAiExtractionForImport({
      companyId,
      actorUserId,
      fileName: previewFileName,
      parsedImport,
    });

    // Preview dedupe uses the SAME canonical matcher as the intake flow
    // (matchCustomerIdentity), so a row classified ready_to_create here can
    // never be flagged as a duplicate by the create path.
    const previewRows = parsedImport.rows.slice(0, 50);
    const duplicateWarningsByIndex = new Map<number, string[]>();
    const handlerRows = new Set<number>();
    let protectedIds: ReadonlySet<string> | null = null;
    for (let index = 0; index < previewRows.length; index += 1) {
      const row = previewRows[index];
      try {
        const decision = await matchCustomerIdentity({
          companyId,
          personalNumber: row.personal_number ?? null,
          orgNumber: row.org_number ?? null,
          email: row.email ?? null,
          phone: row.phone ?? null,
          select: "id, customer_number, full_name, company_name, email",
        });
        if (decision.candidates.length > 0) protectedIds ??= await protectedCustomerIds(companyId);
        const isProtected = (candidate: (typeof decision.candidates)[number]) => protectedIds?.has(String(candidate.customer.id)) === true;
        // R19. The import stops on these rows with the same neutral text (createCustomerGraph).
        if (decision.candidates.some((candidate) => candidate.strength === "strong" && isProtected(candidate))) handlerRows.add(index);
        else if (decision.candidates.some((candidate) => !isProtected(candidate))) {
          duplicateWarningsByIndex.set(index, [
            "Möjlig dubblett hittades i kundregistret.",
          ]);
        }
      } catch (matchError) {
        if (!databaseObjectMissing(matchError)) throw matchError;
      }
    }

    const rows: CustomerImportPreviewRow[] = previewRows
      .map((row, index) => {
        const uniqueKey = importUniqueKey(row);
        const duplicateWarnings = duplicateWarningsByIndex.get(index) ?? [];
        const missingFields = importRowMissingFields(row);
        const uncertainFields = importRowUncertainFields(row);
        const warnings = [...importRowWarnings(row), ...duplicateWarnings, ...(handlerRows.has(index) ? [INTAKE_FOR_AUTHORISED_HANDLER] : [])];
        const confidence = calculateImportConfidence(
          row,
          missingFields,
          uncertainFields,
          duplicateWarnings,
        );
        const status = handlerRows.has(index) ? "requires_review" : classifyImportRow({
          readFromDocument: importRowReadFromDocument(row),
          missingFields,
          uncertainFields,
          duplicateWarnings,
          confidence,
        });

        return {
          rowNumber: index + 2,
          label: importPreviewLabel(row),
          uniqueKey,
          status,
          confidence,
          warnings,
          missingFields,
          uncertainFields,
          duplicateWarnings,
          payload: row,
        };
      });

    return {
      status: "success",
      message: `Förhandsgranskning klar: ${parsedImport.rows.length} rader hittades. Kontrollera varningar innan import.`,
      totalRows: parsedImport.rows.length,
      createdRows: 0,
      failedRows: 0,
      reviewRows: rows.filter((row) => row.status !== "ready_to_create").length,
      warnings: parsedImport.warnings,
      rows,
    };
  } catch (error) {
    return {
      status: "error",
      message:
        error instanceof Error
          ? error.message
          : "Importunderlaget kunde inte förhandsgranskas.",
      totalRows: 0,
      createdRows: 0,
      failedRows: 0,
      reviewRows: 0,
      warnings: [],
      rows: [],
    };
  }
}

export async function commitCustomerImportAction(
  _prevState: CustomerImportActionState,
  formData: FormData,
): Promise<CustomerImportActionState> {
  try {
    const result = await bulkCreateCustomersAction(formData);
    const unsavedReviewRows = result.reviewRows - result.skippedRows - result.queuedReviewRows;
    const messages = [`Importen skapade ${result.createdRows} kunder.`];
    if (result.queuedReviewRows) messages.push(`${result.queuedReviewRows} rader sparades för granskning.`);
    if (unsavedReviewRows) messages.push(`${unsavedReviewRows} rader krävde granskning och sparades inte. Behåll originalunderlaget.`);
    if (result.skippedRows) messages.push(`${result.skippedRows} rader hade redan importerats.`);
    if (result.failedRows) messages.push(`${result.failedRows} rader misslyckades.`);
    if (result.reviewStore === "unavailable") messages.push("Den manuella granskningskön är inte tillgänglig.");
    if (result.reviewStore === "incomplete") messages.push("Importens granskningsspår kunde inte sparas fullständigt.");
    messages.push(result.auditReceiptId
      ? `Importkvitto ${shortCustomerImportReceipt(result.auditReceiptId)}.`
      : "Importkvittot kunde inte sparas.");
    return {
      status: result.failedRows > 0 || unsavedReviewRows > 0 || result.reviewStore === "incomplete" || !result.auditReceiptId ? "error" : "success",
      message: messages.join(" "),
      totalRows: result.totalRows,
      createdRows: result.createdRows,
      failedRows: result.failedRows,
      reviewRows: result.reviewRows,
      warnings: result.warnings,
      rows: [],
    };
  } catch (error) {
    return {
      status: "error",
      message:
        error instanceof Error
          ? error.message
          : "Importen kunde inte slutföras.",
      totalRows: 0,
      createdRows: 0,
      failedRows: 0,
      reviewRows: 0,
      warnings: [],
      rows: [],
    };
  }
}
