import { formatSwedishTime } from "@/lib/time/swedishTime"
import { DiagnosticDetails, operatorNotice } from '@/components/admin/ediel/OperatorFeedback'
import type { PostgrestError } from "@supabase/supabase-js";
import Link from "next/link";
import AdminHeader from "@/components/admin/AdminHeader";
import { getAdminPageRequirement, hasPermissionRequirement } from "@/lib/admin/accessModel";
import { requireAdminPageAccess, isPlatformAdminContext, type GuardResult } from "@/lib/admin/guards";
import {
  CUSTOMER_IMPORT_AUDIT_ACTION,
  CUSTOMER_IMPORT_AUDIT_ENTITY,
  isMissingCustomerImportRelation,
  shortCustomerImportReceipt,
  toCustomerImportAuditSummary,
} from "@/lib/customers/importHistory";
import { createSupabaseServerClient } from "@/lib/supabase/server";
import { tenantSelect } from "@/lib/supabase/tenantQuery";
import { resolveAdminSelectedCompanyReadScope } from "@/lib/tenant/adminScope";
import {
  createCustomerFromImportRowAction,
  linkCustomerImportRowToExistingCustomerAction,
  rejectCustomerImportRowAction,
} from "@/app/admin/customers/actions";

export const dynamic = "force-dynamic";

type ImportBatchRow = {
  id: string;
  company_id: string | null;
  source_kind: string | null;
  source_type?: string | null;
  file_name: string | null;
  status: string | null;
  total_rows?: number | null;
  rows_total?: number | null;
  created_rows?: number | null;
  rows_created?: number | null;
  failed_rows?: number | null;
  rows_failed?: number | null;
  warnings?: unknown;
  created_at: string;
  imported_at?: string | null;
};

type CustomerPickRow = {
  id: string;
  customer_number: string | null;
  full_name: string | null;
  first_name: string | null;
  last_name: string | null;
  company_name: string | null;
  email: string | null;
  personal_number: string | null;
  org_number: string | null;
};

type ImportRow = {
  id: string;
  import_batch_id: string;
  row_number: number | null;
  status: string;
  customer_id: string | null;
  error_message?: string | null;
  warnings?: unknown;
  issues?: unknown;
  parser_confidence?: number | null;
  normalized_payload?: unknown;
  created_at: string;
};

function isLegacyImportRow(value: unknown): value is ImportRow {
  if (!value || typeof value !== "object") return false;
  const row = value as Record<string, unknown>;
  return typeof row.id === "string" && typeof row.import_batch_id === "string" &&
    (row.row_number === null || (typeof row.row_number === "number" && Number.isSafeInteger(row.row_number))) && typeof row.status === "string" &&
    (row.customer_id === null || typeof row.customer_id === "string") &&
    (row.error_message == null || typeof row.error_message === "string") &&
    (row.parser_confidence == null || (typeof row.parser_confidence === "number" && Number.isSafeInteger(row.parser_confidence))) &&
    typeof row.created_at === "string" && Number.isFinite(Date.parse(row.created_at));
}

function formatDateTime(value: string | null | undefined): string {
  if (!value) return "—";
  return formatSwedishTime(value, { dateStyle: "medium", timeStyle: "short" });
}

function importMessages(value: unknown): string[] {
  return Array.isArray(value) ? value.filter((item) => typeof item === "string" && item.length > 0) : [];
}

function fieldLabel(value: string) {
  const fields: Record<string, string> = {
    customer_number: 'Kundnummer', email: 'E-postadress', phone: 'Telefonnummer', first_name: 'Förnamn',
    last_name: 'Efternamn', full_name: 'Namn', personal_number: 'Personnummer', org_number: 'Organisationsnummer',
    facility_id: 'Anläggnings-ID', metering_point_id: 'Mätpunkts-ID', company_name: 'Företagsnamn',
    address: 'Adress', postal_code: 'Postnummer', city: 'Ort',
  }
  return Object.hasOwn(fields, value) ? fields[value] : operatorNotice(value, 'Kontrollera fälten i importfilen')
}

function issueText(row: ImportRow, technical = false): string {
  const issues = row.issues && typeof row.issues === "object"
    ? row.issues as Record<string, unknown>
    : {};
  const missingFields = importMessages(issues.missingFields);
  const uncertainFields = importMessages(issues.uncertainFields);
  const duplicateWarnings = importMessages(issues.duplicateWarnings);
  const warnings = importMessages(row.warnings);
  const parts: string[] = [];
  if (missingFields.length) parts.push(`Saknas: ${missingFields.map(value => technical ? value : fieldLabel(value)).join(", ")}`);
  if (uncertainFields.length) parts.push(`Osäkert: ${uncertainFields.map(value => technical ? value : fieldLabel(value)).join(", ")}`);
  if (duplicateWarnings.length) parts.push(`Dubblett: ${duplicateWarnings.map(value => technical ? value : operatorNotice(value, 'Jämför med befintliga kunder')).join(", ")}`);
  if (warnings.length) parts.push(warnings.slice(0, 3).map(value => technical ? value : operatorNotice(value, 'Kontrollera raden i importfilen.')).join(" · "));
  if (row.error_message) parts.push(technical || row.status === "rejected" ? row.error_message : operatorNotice(row.error_message, "Raden har ett fel. Kontrollera importfilen innan du går vidare."));
  return parts.join(" · ") || "—";
}

function isMissingLegacyRowDetails(error: { code: string; message: string } | null): boolean {
  return error?.code === "42703" &&
    /^column (?:public\.)?customer_import_rows\.(?:issues|parser_confidence) does not exist$/.test(error.message);
}

function statusTone(status: string | null | undefined): string {
  if (status === "created" || status === "completed")
    return "border-emerald-200 bg-emerald-50 text-emerald-800 ";
  if (
    [
      "duplicate_warning",
      "missing_fields",
      "requires_review",
      "partially_imported",
      "previewed",
    ].includes(status ?? "")
  )
    return "border-amber-200 bg-amber-50 text-amber-900 ";
  if (status === "failed" || status === "rejected")
    return "border-red-200 bg-red-50 text-red-800 ";
  return "border-slate-200 bg-slate-50 text-slate-700 ";
}

function rowStatusLabel(status: string | null | undefined): string {
  switch (status) {
    case "ready_to_create":
      return "Redo att skapa";
    case "requires_review":
      return "Kräver granskning";
    case "duplicate_warning":
      return "Dubblettmisstanke";
    case "missing_fields":
      return "Saknar fält";
    case "created":
      return "Skapad";
    case "failed":
      return "Fel";
    case "partially_imported":
      return "Delvis importerad";
    case "completed":
      return "Slutförd";
    case "previewed":
      return "Förhandsgranskad";
    case "rejected":
      return "Avvisad";
    default:
      return "Okänd importstatus";
  }
}

async function loadLegacyImportQueue(companyId: string, canReview: boolean, canSeeParserDetails: boolean) {
  const supabase = await createSupabaseServerClient();
  // The file name can hold a person's name, so the row itself is read only by those who may import.
  const { data: batches, error: batchError } = canReview
    ? await supabase
      .from("customer_import_batches")
      .select("*")
      .eq("company_id", companyId)
      .order("created_at", { ascending: false })
      .limit(25)
    : await (supabase.rpc.bind(supabase) as unknown as (name: string, args: object) => PromiseLike<{ data: unknown[] | null; error: PostgrestError | null }>)(
      "gridex_customer_import_batches_v1", { p_company_id: companyId });
  if (isMissingCustomerImportRelation(batchError, "customer_import_batches")) return null;
  if (batchError) throw batchError;

  const batchRows = (batches ?? []) as ImportBatchRow[];
  const batchIds = batchRows.map((row) => row.id);
  const baseRowColumns = "id, import_batch_id, row_number, status, customer_id, error_message, warnings, created_at";
  const rowColumns = canSeeParserDetails ? `${baseRowColumns}, normalized_payload` : baseRowColumns;
  const queryRows = (columns: string) => {
    const query = supabase.from("customer_import_rows").select(columns).eq("company_id", companyId);
    return batchIds.length
      ? query.in("import_batch_id", batchIds).order("created_at", { ascending: false }).limit(250)
      : query.limit(0);
  };
  const details = canSeeParserDetails ? "issues, parser_confidence" : "issues";
  const detailedRows = await queryRows(`${rowColumns}, ${details}`);
  const { data: rows, error: rowsError } = isMissingLegacyRowDetails(detailedRows.error)
    ? await queryRows(rowColumns)
    : detailedRows;
  if (isMissingCustomerImportRelation(rowsError, "customer_import_rows")) return null;
  if (rowsError) throw rowsError;

  const returnedRows: readonly unknown[] = rows ?? [];
  const importRows = returnedRows.filter(isLegacyImportRow);
  let customerOptions: CustomerPickRow[] = [];
  if (canReview && importRows.some((row) => !row.customer_id && !["created", "rejected"].includes(row.status))) {
    const { data: customerPickRows, error: customerPickError } = await supabase
      .from("customers")
      .select("id, customer_number, full_name, first_name, last_name, company_name, email, personal_number, org_number")
      .eq("company_id", companyId)
      .order("created_at", { ascending: false })
      .limit(250);
    if (customerPickError) throw customerPickError;
    customerOptions = (customerPickRows ?? []) as CustomerPickRow[];
  }

  return { batchRows, importRows, customerOptions };
}

async function loadImportAuditHistory(access: GuardResult, companyId: string) {
  if (access.companyId !== companyId) return null;
  if (!access.isPlatformAdmin && !hasPermissionRequirement(access.permissions, { allOf: ["audit.read"] })) return null;

  const { data, error } = await tenantSelect(companyId, "audit_logs", "id, created_at, source_kind:metadata->sourceKind, total_rows:metadata->totalRows, created_rows:new_values->created, review_rows:new_values->review, failed_rows:new_values->failed")
    .eq("action", CUSTOMER_IMPORT_AUDIT_ACTION)
    .eq("entity_type", CUSTOMER_IMPORT_AUDIT_ENTITY)
    .order("created_at", { ascending: false })
    .limit(25);
  if (error) throw error;

  return (data ?? []).map(toCustomerImportAuditSummary).filter((row) => row !== null);
}

export default async function CustomerImportQueuePage() {
  const access = await requireAdminPageAccess({
    anyOf: ["customers.write", "customers.read", "masterdata.read"],
  });
  const isPlatformAdmin = isPlatformAdminContext(access);
  const companyScope = await resolveAdminSelectedCompanyReadScope(access, { allowMissing: true });
  const companyId = companyScope.companyId === access.companyId ? companyScope.companyId : null;
  const canReview = isPlatformAdmin || hasPermissionRequirement(access.permissions, { allOf: ["customers.write"] });
  const legacy = companyId ? await loadLegacyImportQueue(companyId, canReview, isPlatformAdmin) : null;
  const receipts = companyId && !legacy ? await loadImportAuditHistory(access, companyId) : null;
  const { batchRows, importRows, customerOptions } = legacy ?? { batchRows: [], importRows: [], customerOptions: [] };

  const rowsByBatch = new Map<string, ImportRow[]>();
  for (const row of importRows) {
    const bucket = rowsByBatch.get(row.import_batch_id) ?? [];
    bucket.push(row);
    rowsByBatch.set(row.import_batch_id, bucket);
  }

  return (
    <div className="min-h-screen">
      <AdminHeader
        title="Importgranskning"
        subtitle="Granska osäkra bulk- och PDF-rader innan de skapar kunder, avtal och fullmakter."
        userEmail={access.email}
      />

      <div className="space-y-6 p-8">
        <div className="flex flex-wrap gap-3">
          {isPlatformAdmin || hasPermissionRequirement(access.permissions, getAdminPageRequirement("customers.intake")) ? (
            <Link
              href="/admin/customers/intake"
              className="rounded-2xl border border-slate-300 px-4 py-2.5 text-sm font-semibold text-slate-700 hover:bg-slate-50 "
            >
              Ny import
            </Link>
          ) : null}
          <Link
            href="/admin/customers"
            className="rounded-2xl bg-emerald-700 px-4 py-2.5 text-sm font-semibold text-white hover:bg-emerald-800 "
          >
            Kundregister
          </Link>
        </div>

        {!companyId ? (
          <p role="status">Välj bolag för att visa importgranskning.</p>
        ) : !legacy ? (
          <section className="rounded-3xl border border-slate-200 bg-white p-6 shadow-sm">
            <h2 className="text-lg font-semibold text-slate-950">Importhistorik</h2>
            <p className="mt-1 text-sm text-slate-700">Den manuella granskningskön är inte tillgänglig för valt bolag.</p>
            {receipts === null ? (
              <p className="mt-3 text-sm text-slate-700">Importkvitton kräver behörighet till revisionsloggen.</p>
            ) : receipts.length === 0 ? (
              <p className="mt-3 text-sm text-slate-700">Inga verifierbara importkvitton finns för valt bolag.</p>
            ) : (
              <ul className="mt-4 divide-y divide-slate-200">
                {receipts.map((receipt) => (
                  <li key={receipt.receiptId} className="py-3 text-sm text-slate-700">
                    <p className="font-semibold text-slate-950">Kvitto {shortCustomerImportReceipt(receipt.receiptId)}</p>
                    <p>{formatDateTime(receipt.createdAt)} · {receipt.sourceKind.toUpperCase()}</p>
                    <p>{receipt.totalRows} rader · {receipt.createdRows} skapade · {receipt.reviewRows} för granskning eller redan importerade · {receipt.failedRows} misslyckade</p>
                  </li>
                ))}
              </ul>
            )}
          </section>
        ) : (
          <>
        <section className="rounded-3xl border border-slate-200 bg-white p-6 shadow-sm ">
          <h2 className="text-lg font-semibold text-slate-950 ">
            Manuell granskningskö
          </h2>
          <p className="mt-1 text-sm text-slate-700 ">
            Rader med osäker tolkning, saknade fält eller
            dubblettmisstanke skapas inte automatiskt. De ligger kvar här som
            spårbar importkö.
          </p>
        </section>

        <div className="space-y-5">
          {batchRows.length === 0 ? (
            <section className="rounded-3xl border border-dashed border-slate-300 bg-white p-10 text-center text-sm text-slate-700 ">
              Inga importer finns ännu.
            </section>
          ) : (
            batchRows.map((batch) => {
              const bucket = rowsByBatch.get(batch.id) ?? [];
              const totalRows =
                batch.total_rows ?? batch.rows_total ?? bucket.length;
              const createdRows =
                batch.created_rows ??
                batch.rows_created ??
                bucket.filter((row) => row.status === "created").length;
              const failedRows =
                batch.failed_rows ??
                batch.rows_failed ??
                bucket.filter((row) => row.status === "failed").length;
              const reviewRows = bucket.filter((row) =>
                [
                  "requires_review",
                  "missing_fields",
                  "duplicate_warning",
                ].includes(row.status),
              ).length;

              return (
                <section
                  key={batch.id}
                  className="overflow-hidden rounded-3xl border border-slate-200 bg-white shadow-sm "
                >
                  <div className="border-b border-slate-200 bg-slate-50 px-6 py-5 ">
                    <div className="flex flex-wrap items-start justify-between gap-3">
                      <div>
                        <h3 className="text-base font-semibold text-slate-950 ">
                          {canReview ? batch.file_name ?? "Klistrat underlag" : `Import ${batch.id.slice(0, 8)}`}
                        </h3>
                        <p className="mt-1 text-sm text-slate-700 ">
                          {batch.source_kind ?? batch.source_type ?? "underlag"}{" "}
                          · {formatDateTime(batch.created_at)}
                        </p>
                      </div>
                      <span
                        className={`rounded-full border px-3 py-1 text-xs font-semibold ${statusTone(batch.status)}`}
                      >
                        {rowStatusLabel(batch.status)}
                      </span>
                    </div>
                    <div className="mt-4 grid gap-3 sm:grid-cols-4">
                      <div className="rounded-2xl bg-white px-4 py-3 text-sm">
                        <div className="text-slate-700">Rader</div>
                        <div className="font-semibold text-slate-950">
                          {totalRows}
                        </div>
                      </div>
                      <div className="rounded-2xl bg-white px-4 py-3 text-sm">
                        <div className="text-slate-700">Skapade</div>
                        <div className="font-semibold text-slate-950">
                          {createdRows}
                        </div>
                      </div>
                      <div className="rounded-2xl bg-white px-4 py-3 text-sm">
                        <div className="text-slate-700">Granskning</div>
                        <div className="font-semibold text-slate-950">
                          {reviewRows}
                        </div>
                      </div>
                      <div className="rounded-2xl bg-white px-4 py-3 text-sm">
                        <div className="text-slate-700">Fel</div>
                        <div className="font-semibold text-slate-950">
                          {failedRows}
                        </div>
                      </div>
                    </div>
                  </div>

                  <div className="divide-y divide-slate-200 ">
                    {bucket.length === 0 ? (
                      <div className="p-6 text-sm text-slate-700 ">
                        Inga radposter finns för importen.
                      </div>
                    ) : (
                      bucket.map((row) => (
                        <article
                          key={row.id}
                          className="grid gap-3 px-6 py-4 text-sm xl:grid-cols-[90px_180px_140px_minmax(0,1fr)_210px]"
                        >
                          <div className="font-medium text-slate-700">
                            Rad {row.row_number ?? "—"}
                          </div>
                          <div>
                            <span
                              className={`rounded-full border px-3 py-1 text-xs font-semibold ${statusTone(row.status)}`}
                            >
                              {rowStatusLabel(row.status)}
                            </span>
                          </div>
                          {isPlatformAdmin ? <div className="text-slate-700">
                            Tolkningssäkerhet: {row.parser_confidence ?? "—"}%
                          </div> : null}
                          <div className="space-y-2 text-slate-700">
                            <div>{issueText(row)}</div>
                            {isPlatformAdmin && issueText(row, true) !== issueText(row) ? (
                              <DiagnosticDetails allowed>{issueText(row, true)}</DiagnosticDetails>
                            ) : null}
                            {isPlatformAdmin && row.normalized_payload ? (
                              <details className="rounded-2xl border border-slate-200 bg-slate-50 px-3 py-2 text-xs">
                                <summary className="cursor-pointer font-semibold text-slate-700">
                                  Visa normaliserad rad
                                </summary>
                                <pre className="mt-2 max-h-64 overflow-auto whitespace-pre-wrap break-words font-mono text-[11px] text-slate-700">
                                  {JSON.stringify(
                                    row.normalized_payload,
                                    null,
                                    2,
                                  )}
                                </pre>
                              </details>
                            ) : null}
                          </div>
                          <div className="space-y-2">
                            {row.customer_id ? (
                              <Link
                                href={`/admin/customers/${row.customer_id}`}
                                className="inline-flex rounded-xl border border-emerald-300 bg-emerald-50 px-3 py-2 font-semibold text-emerald-800 hover:bg-emerald-100"
                              >
                                Öppna kund
                              </Link>
                            ) : !canReview || ["created", "rejected"].includes(row.status) ? (
                              <span className="text-slate-500">
                                Ingen åtgärd
                              </span>
                            ) : (
                              <>
                                <form
                                  action={createCustomerFromImportRowAction}
                                >
                                  <input
                                    type="hidden"
                                    name="importRowId"
                                    value={row.id}
                                  />
                                  <button className="w-full rounded-xl bg-emerald-700 px-3 py-2 text-xs font-semibold text-white hover:bg-emerald-800">
                                    Skapa kund från rad
                                  </button>
                                </form>
                                <form
                                  action={linkCustomerImportRowToExistingCustomerAction}
                                  className="space-y-2 rounded-xl border border-amber-200 bg-amber-50 p-2"
                                >
                                  <input
                                    type="hidden"
                                    name="importRowId"
                                    value={row.id}
                                  />
                                  <select aria-label="Befintlig kund"
                                    name="existingCustomerId"
                                    className="w-full rounded-xl border border-amber-300 px-3 py-2 text-xs"
                                    defaultValue=""
                                  >
                                    <option value="">Välj befintlig kund</option>
                                    {customerOptions.map((customer) => {
                                      const name = customer.full_name || [customer.first_name, customer.last_name].filter(Boolean).join(" ").trim() || customer.company_name || customer.email || customer.customer_number || customer.id;
                                      const identity = customer.personal_number || customer.org_number || customer.email || "saknar id";
                                      return (
                                        <option key={customer.id} value={customer.id}>
                                          {name} · {customer.customer_number ?? "kund"} · {identity}
                                        </option>
                                      );
                                    })}
                                  </select>
                                  <select aria-label="Åtgärd för dubblett"
                                    name="duplicateResolution"
                                    defaultValue="add_site_to_existing"
                                    className="w-full rounded-xl border border-amber-300 px-3 py-2 text-xs"
                                  >
                                    <option value="add_site_to_existing">Koppla: lägg till anläggning</option>
                                    <option value="add_contract_to_existing">Koppla: lägg till avtal</option>
                                    <option value="update_existing">Uppdatera befintlig kund</option>
                                  </select>
                                  <button className="w-full rounded-xl bg-amber-600 px-3 py-2 text-xs font-semibold text-white hover:bg-amber-700">
                                    Koppla till befintlig kund
                                  </button>
                                </form>
                                <form
                                  action={rejectCustomerImportRowAction}
                                  className="space-y-2"
                                >
                                  <input
                                    type="hidden"
                                    name="importRowId"
                                    value={row.id}
                                  />
                                  <input aria-label="Orsak vid avvisning"
                                    name="reason"
                                    placeholder="Orsak vid avvisning"
                                    className="w-full rounded-xl border border-slate-300 px-3 py-2 text-xs"
                                  />
                                  <button className="w-full rounded-xl border border-red-200 bg-red-50 px-3 py-2 text-xs font-semibold text-red-800 hover:bg-red-100">
                                    Avvisa rad
                                  </button>
                                </form>
                              </>
                            )}
                          </div>
                        </article>
                      ))
                    )}
                  </div>
                </section>
              );
            })
          )}
        </div>
          </>
        )}
      </div>
    </div>
  );
}
