import "server-only";

import { createHash } from "node:crypto";
import { supabaseService } from "@/lib/supabase/service";
import { tenantSelect } from "@/lib/supabase/tenantQuery";
import { requireContractRecordsAvailable, requireCustomerRecordAvailable } from '@/lib/ediel/retention/customerRecordClasses';
import {
  isCompanyPrefixedStorageObject,
  legacyCustomerRootSegment,
  normalizedStorageObjectName,
} from "@/lib/tenant/storageObjectScope";

export const CUSTOMER_CONTRACT_DOCUMENT_BUCKET = "customer-contract-documents";
/** Bucket of admin-imported signed agreements (customer_authorization_documents). */
const IMPORTED_AGREEMENT_BUCKET = "customer-documents";

export type CustomerContractDocumentRow = {
  id: string;
  company_id: string;
  customer_contract_id: string;
  document_type: string;
  storage_bucket: string | null;
  storage_path: string | null;
  mime_type: string;
  document_sha256: string;
  generated_at: string;
  generation_snapshot: Record<string, unknown>;
  archived_at: string | null;
  verified_at: string | null;
  created_at: string;
};

export function signedContractPath(input: {
  companyId: string;
  customerContractId: string;
  documentSha256: string;
}): string {
  return [
    input.companyId,
    input.customerContractId,
    `signed-contract-${input.documentSha256}.pdf`,
  ].join("/");
}

function isAlreadyExistsError(error: { message?: string; statusCode?: string | number } | null): boolean {
  if (!error) return false;
  return (
    String(error.statusCode ?? "") === "409" ||
    /already exists|duplicate/i.test(error.message ?? "")
  );
}

async function readVerifiedDocumentBytes(bucket: string, objectName: string, documentSha256: string): Promise<Buffer> {
  const { data, error } = await supabaseService.storage.from(bucket).download(objectName);
  if (error || !data) {
    throw error ?? new Error("customer_contract_document_download_failed");
  }
  const buffer = Buffer.from(await data.arrayBuffer());
  if (createHash("sha256").update(buffer).digest("hex") !== documentSha256) {
    throw new Error("customer_contract_document_hash_mismatch");
  }
  return buffer;
}

type ArchiveIdentity = { companyId: string; contractId: string; documentSha256: string };

async function readArchiveMetadata(input: ArchiveIdentity): Promise<CustomerContractDocumentRow | null> {
  const { data, error } = await supabaseService.from("customer_contract_documents").select("*")
    .eq("company_id", input.companyId).eq("customer_contract_id", input.contractId)
    .eq("document_type", "signed_contract_pdf").eq("document_sha256", input.documentSha256).maybeSingle();
  if (error) throw error;
  return data as CustomerContractDocumentRow | null;
}

function matchesArchive(document: CustomerContractDocumentRow, input: ArchiveIdentity, storagePath: string): boolean {
  return document.company_id === input.companyId && document.customer_contract_id === input.contractId
    && document.document_type === "signed_contract_pdf" && document.document_sha256 === input.documentSha256
    && document.storage_bucket === CUSTOMER_CONTRACT_DOCUMENT_BUCKET && document.storage_path === storagePath;
}

function isArchiveMetadataConflict(error: { code?: string; message?: string }): boolean {
  return error.code === "23505" && [
    "customer_contract_documents_customer_contract_id_document_t_key",
    "customer_contract_documents_storage_uidx",
  ].some(constraint => (error.message ?? "").includes(`"${constraint}"`));
}

function requireArchiveDocumentAvailable(document: CustomerContractDocumentRow): Promise<void> {
  return requireCustomerRecordAvailable({ companyId: document.company_id, retentionClass: 'contract_signed_pdf_bytes', targetId: document.id });
}

async function completeArchiveMetadata(document: CustomerContractDocumentRow, storagePath: string): Promise<CustomerContractDocumentRow> {
  const attachStorage = document.storage_path === null;
  const checkedAt = new Date().toISOString();
  let update = supabaseService.from("customer_contract_documents")
    .update({
      ...(attachStorage ? { storage_bucket: CUSTOMER_CONTRACT_DOCUMENT_BUCKET, storage_path: storagePath } : {}),
      ...(document.archived_at === null ? { archived_at: checkedAt } : {}),
      ...(document.verified_at === null ? { verified_at: checkedAt } : {}),
    })
    .eq("id", document.id).eq("company_id", document.company_id)
    .eq("customer_contract_id", document.customer_contract_id).eq("document_type", "signed_contract_pdf")
    .eq("document_sha256", document.document_sha256).eq("mime_type", document.mime_type);
  update = attachStorage ? update.is("storage_path", null) : update.eq("storage_path", storagePath);
  update = document.storage_bucket === null ? update.is("storage_bucket", null) : update.eq("storage_bucket", document.storage_bucket);
  update = document.archived_at === null ? update.is("archived_at", null) : update.eq("archived_at", document.archived_at);
  update = document.verified_at === null ? update.is("verified_at", null) : update.eq("verified_at", document.verified_at);

  const { data, error } = await update.select("*").maybeSingle();
  if (error) throw error;
  if (data) {
    const updated = data as CustomerContractDocumentRow;
    await requireArchiveDocumentAvailable(updated);
    return updated;
  }

  const identity = { companyId: document.company_id, contractId: document.customer_contract_id, documentSha256: document.document_sha256 };
  const winner = await readArchiveMetadata(identity);
  if (!winner || !matchesArchive(winner, identity, storagePath) || winner.id !== document.id
    || winner.mime_type !== document.mime_type || !winner.archived_at || !winner.verified_at) {
    throw new Error("customer_contract_document_verification_changed");
  }
  if (attachStorage) return verifyExistingArchive(winner, storagePath);
  await requireArchiveDocumentAvailable(winner);
  return winner;
}

async function verifyExistingArchive(document: CustomerContractDocumentRow, storagePath: string): Promise<CustomerContractDocumentRow> {
  const complete = Boolean(document.archived_at && document.verified_at);
  if (complete) await requireArchiveDocumentAvailable(document);
  await readVerifiedDocumentBytes(CUSTOMER_CONTRACT_DOCUMENT_BUCKET, storagePath, document.document_sha256);
  if (complete) {
    await requireArchiveDocumentAvailable(document);
    return document;
  }

  // The document-level retention check requires both marks; incomplete rows use the enclosing contract gate.
  await requireContractRecordsAvailable({ companyId: document.company_id, contractId: document.customer_contract_id });
  return completeArchiveMetadata(document, storagePath);
}

export async function archiveSignedCustomerContractPdf(input: {
  companyId: string;
  customerContractId: string;
  pdfBuffer: Buffer;
  mimeType?: string | null;
  documentSha256?: string;
  generatedAt?: string;
  generationSnapshot: Record<string, unknown>;
}): Promise<CustomerContractDocumentRow> {
  const contractScope = { companyId: input.companyId, contractId: input.customerContractId };
  await requireContractRecordsAvailable(contractScope);
  const mimeType = input.mimeType ?? "application/pdf";
  const generatedAt = input.generatedAt ?? new Date().toISOString();
  const documentSha256 = createHash("sha256").update(input.pdfBuffer).digest("hex");
  if (input.documentSha256 != null && input.documentSha256 !== documentSha256) {
    throw new Error("customer_contract_document_hash_mismatch");
  }
  const storagePath = signedContractPath({
    companyId: input.companyId,
    customerContractId: input.customerContractId,
    documentSha256,
  });

  const identity = { ...contractScope, documentSha256 };
  const existing = await readArchiveMetadata(identity);
  if (existing && existing.mime_type !== "application/pdf") {
    throw new Error("customer_contract_document_binding_conflict");
  }
  if (existing && matchesArchive(existing, identity, storagePath)) {
    return verifyExistingArchive(existing, storagePath);
  }
  if (existing && existing.storage_path !== null) {
    throw new Error("customer_contract_document_binding_conflict");
  }

  const upload = await supabaseService.storage
    .from(CUSTOMER_CONTRACT_DOCUMENT_BUCKET)
    .upload(storagePath, input.pdfBuffer, {
      contentType: existing?.mime_type ?? mimeType,
      cacheControl: "31536000",
      upsert: false,
    });
  if (upload.error && !isAlreadyExistsError(upload.error)) throw upload.error;
  let verifiedAt = generatedAt;
  if (upload.error || existing) {
    await readVerifiedDocumentBytes(CUSTOMER_CONTRACT_DOCUMENT_BUCKET, storagePath, documentSha256);
    await requireContractRecordsAvailable(contractScope);
    verifiedAt = new Date().toISOString();
  }
  if (existing) return completeArchiveMetadata(existing, storagePath);

  const payload = {
    company_id: input.companyId,
    customer_contract_id: input.customerContractId,
    document_type: "signed_contract_pdf",
    storage_bucket: CUSTOMER_CONTRACT_DOCUMENT_BUCKET,
    storage_path: storagePath,
    mime_type: mimeType,
    document_sha256: documentSha256,
    generated_at: generatedAt,
    generation_snapshot: input.generationSnapshot,
    archived_at: generatedAt,
    verified_at: verifiedAt,
  };

  const response = await supabaseService.from("customer_contract_documents").insert(payload).select("*").single();
  if (response.error) {
    if (isArchiveMetadataConflict(response.error)) {
      const winner = await readArchiveMetadata(identity);
      if (winner?.archived_at && winner.verified_at && matchesArchive(winner, identity, storagePath)) {
        return verifyExistingArchive(winner, storagePath);
      }
    }
    throw response.error;
  }

  return response.data as CustomerContractDocumentRow;
}

type CustomerContractDocumentListRow = Pick<
  CustomerContractDocumentRow,
  "id" | "customer_contract_id" | "document_type" | "document_sha256" |
  "storage_bucket" | "storage_path" | "archived_at" | "verified_at" | "generated_at"
>;

export async function listCustomerContractDocuments(
  customerContractIds: string[],
  options: { companyId?: string | null } = {},
): Promise<CustomerContractDocumentListRow[]> {
  if (customerContractIds.length === 0) return [];

  const pageSize = 500;
  const documents: CustomerContractDocumentListRow[] = [];
  let cursor: CustomerContractDocumentListRow | undefined;
  // query-loop-budget: paginated-scan page=500
  while (true) {
    let query = supabaseService
      .from("customer_contract_documents")
      .select("id,customer_contract_id,document_type,document_sha256,storage_bucket,storage_path,archived_at,verified_at,generated_at")
      .in("customer_contract_id", customerContractIds)
      .order("generated_at", { ascending: false })
      .order("id", { ascending: false })
      .limit(pageSize);
    if (options.companyId) query = query.eq("company_id", options.companyId);
    if (cursor) {
      query = query.or(
        `generated_at.lt.${cursor.generated_at},and(generated_at.eq.${cursor.generated_at},id.lt.${cursor.id})`,
      );
    }

    const { data, error } = await query;
    if (error) throw error;
    const page = (data ?? []) as CustomerContractDocumentListRow[];
    documents.push(...page);
    if (page.length < pageSize) return documents;
    cursor = page.at(-1);
  }
}

export async function getCustomerContractDocumentById(
  documentId: string,
): Promise<CustomerContractDocumentRow | null> {
  const { data, error } = await supabaseService
    .from("customer_contract_documents")
    .select("*")
    .eq("id", documentId)
    .maybeSingle();
  if (error) throw error;
  const document = data as CustomerContractDocumentRow | null;
  if (document?.storage_bucket === IMPORTED_AGREEMENT_BUCKET && document.storage_path
    && document.document_type === "signed_contract_pdf" && document.archived_at && document.verified_at
    && document.generation_snapshot?.schema === "gridex_imported_signed_contract_document_v1") {
    // The retention check during download independently requires the matching
    // proof. The original, immutable customer document keeps its own address.
    return {
      ...document,
      storage_bucket: CUSTOMER_CONTRACT_DOCUMENT_BUCKET,
      storage_path: signedContractPath({
        companyId: document.company_id,
        customerContractId: document.customer_contract_id,
        documentSha256: document.document_sha256,
      }),
    };
  }
  return document ?? null;
}

/**
 * storage_bucket/storage_path may originate from the tenant-writable
 * customer_authorization_documents row (admin signed-agreement import), so the
 * locator is steering input for the service-role Storage client. Only the
 * row company's own objects are downloaded: its archive prefix in the contract
 * bucket, or its canonical prefix / an own customer's legacy root in the
 * imported-agreement bucket.
 */
async function companyOwnedContractObject(
  document: Pick<CustomerContractDocumentRow, "company_id" | "storage_bucket">,
  storagePath: string,
): Promise<{ bucket: string; objectName: string }> {
  const bucket = document.storage_bucket ?? CUSTOMER_CONTRACT_DOCUMENT_BUCKET;
  const objectName = normalizedStorageObjectName(storagePath);
  const company = String(document.company_id ?? "").toLowerCase();
  const refuse = () => new Error("customer_contract_document_storage_scope_invalid");
  if (!objectName || !company) throw refuse();
  if (bucket === CUSTOMER_CONTRACT_DOCUMENT_BUCKET) {
    if (objectName.startsWith(`${company}/`) || isCompanyPrefixedStorageObject(objectName, company)) {
      return { bucket, objectName };
    }
    throw refuse();
  }
  if (bucket !== IMPORTED_AGREEMENT_BUCKET) throw refuse();
  if (isCompanyPrefixedStorageObject(objectName, company)) return { bucket, objectName };
  const legacyCustomerId = legacyCustomerRootSegment(objectName);
  if (!legacyCustomerId) throw refuse();
  const owner = await supabaseService
    .from("customers")
    .select("id")
    .eq("id", legacyCustomerId)
    .eq("company_id", document.company_id)
    .limit(1)
    .maybeSingle();
  if (owner.error) throw owner.error;
  if (!owner.data) throw refuse();
  return { bucket, objectName };
}

export async function downloadAndVerifyCustomerContractDocument(
  document: CustomerContractDocumentRow,
): Promise<Buffer> {
  await requireCustomerRecordAvailable({ companyId: document.company_id, retentionClass: 'contract_signed_pdf_bytes', targetId: document.id });
  if (!document.storage_path) {
    throw new Error("customer_contract_document_storage_path_missing");
  }
  const { bucket, objectName } = await companyOwnedContractObject(document, document.storage_path);
  const buffer = await readVerifiedDocumentBytes(bucket, objectName, document.document_sha256);

  if (!document.verified_at) {
    await supabaseService
      .from("customer_contract_documents")
      .update({ verified_at: new Date().toISOString() })
      .eq("id", document.id)
      .eq("document_sha256", document.document_sha256);
  }

  await requireCustomerRecordAvailable({ companyId: document.company_id, retentionClass: 'contract_signed_pdf_bytes', targetId: document.id });
  return buffer;
}

export type BoundedDocumentObservation = {
  startedAt: string;
  completedAt: string;
  byteCount: number;
} & (
  | { status: 'verified_at_observation'; sha256: string }
  | { status: 'unavailable'; reason: 'ineligible_document' | 'oversize' | 'timeout' | 'hash_mismatch' | 'storage_error' }
);

/** E035 observation only. Never copies bytes or updates the archive metadata. */
export async function downloadAndVerifyCustomerContractDocumentBounded(
  document: CustomerContractDocumentRow,
): Promise<BoundedDocumentObservation> {
  const startedAt = new Date().toISOString();
  const deadlineAt = performance.now() + 10_000;
  let byteCount = 0;
  const unavailable = (reason: Extract<BoundedDocumentObservation, {status:'unavailable'}>['reason']): BoundedDocumentObservation =>
    ({status:'unavailable', reason, startedAt, completedAt:new Date().toISOString(), byteCount});
  if (document.document_type !== 'signed_contract_pdf' || document.storage_bucket !== CUSTOMER_CONTRACT_DOCUMENT_BUCKET
    || !document.storage_path || document.mime_type !== 'application/pdf' || !/^[a-f0-9]{64}$/.test(document.document_sha256))
    return unavailable('ineligible_document');
  const controller = new AbortController();
  let reader: ReadableStreamDefaultReader<Uint8Array> | undefined;
  const cancel = () => {
    controller.abort();
    // Cancellation can itself stall in an adapter. It cannot extend our budget.
    if (reader) void reader.cancel().catch(() => {});
  };
  let timer: ReturnType<typeof setTimeout> | undefined;
  const deadline = new Promise<BoundedDocumentObservation>(resolve => {
    timer = setTimeout(() => { cancel(); resolve(unavailable('timeout')); }, 10_000);
  });
  const operation = async (): Promise<BoundedDocumentObservation> => {
    try {
      await requireCustomerRecordAvailable({ companyId: document.company_id, retentionClass: 'contract_signed_pdf_bytes', targetId: document.id });
      const {data,error} = await supabaseService.storage.from(CUSTOMER_CONTRACT_DOCUMENT_BUCKET)
        .download(document.storage_path!, {}, {signal:controller.signal, cache:'no-store'}).asStream();
      if (controller.signal.aborted || performance.now() >= deadlineAt) { cancel(); if(data) void data.cancel().catch(()=>{}); return unavailable('timeout'); }
      if (error || !data) { cancel(); return unavailable('storage_error'); }
      reader = data.getReader();
      const digest = createHash('sha256');
      while (true) {
        const chunk = await reader.read();
        if (controller.signal.aborted || performance.now() >= deadlineAt) { cancel(); return unavailable('timeout'); }
        if (chunk.done) break;
        byteCount += chunk.value.byteLength;
        if (byteCount > 2_097_152) { cancel(); return unavailable('oversize'); }
        digest.update(chunk.value);
      }
      const sha256 = digest.digest('hex');
      if (controller.signal.aborted || performance.now() >= deadlineAt) { cancel(); return unavailable('timeout'); }
      if (sha256 !== document.document_sha256) { cancel(); return unavailable('hash_mismatch'); }
      await requireCustomerRecordAvailable({ companyId: document.company_id, retentionClass: 'contract_signed_pdf_bytes', targetId: document.id });
      if (controller.signal.aborted || performance.now() >= deadlineAt) { cancel(); return unavailable('timeout'); }
      return {status:'verified_at_observation', startedAt, completedAt:new Date().toISOString(), byteCount, sha256};
    } catch { cancel(); return unavailable(controller.signal.aborted && Date.now()-Date.parse(startedAt)>=10_000 ? 'timeout' : 'storage_error'); }
  };
  try { return await Promise.race([operation(), deadline]); }
  finally { clearTimeout(timer); }
}

/** Den arkiverade avtals-PDF som avtalet självt pekar på. Null innan den är sparad och kontrollerad. */
export async function readArchivedSignedContractPdf(input: { companyId: string; contractId: string }): Promise<Buffer | null> {
  const contract = await tenantSelect(input.companyId, "customer_contracts", "document_sha256")
    .eq("id", input.contractId).maybeSingle<{ document_sha256: string | null }>();
  if (contract.error) throw contract.error;
  const documentSha256 = contract.data?.document_sha256;
  if (!documentSha256) return null;
  const document = await readArchiveMetadata({ ...input, documentSha256 });
  return document?.storage_path && document.archived_at && document.verified_at ? downloadAndVerifyCustomerContractDocument(document) : null;
}
