import "server-only";

import { archiveUploadedSignedAgreement, CONTRACT_ARCHIVE_BUCKET } from './importedAgreementArchive'
import { createHash } from "node:crypto";

import { signedAgreementDocumentTiming } from "@/lib/customer-contracts/signingMethod";
import type { SalesChannelRegistration } from "@/lib/customer-contracts/salesChannel";
import { requireFrozenFeesForSigning } from "@/lib/customer-contracts/frozenFeeGate";
import { saveCustomerAuthorizationDocument } from "@/lib/operations/db";
import { confirmStaffDynamicPriceConsentForImport } from "@/lib/customer-legal/dynamicPriceConsent";
import { sendSignedContractCopy } from "@/lib/customer-contracts/signedContractCopy";
import { createSupabaseServerClient } from "@/lib/supabase/server";
import { supabaseService } from "@/lib/supabase/service";

/**
 * Uploads an already-signed agreement PDF for an existing (draft or
 * pending_signature) contract and records it as a `complete_agreement`
 * authorization document. The insert fires the canonical DB import command
 * (gridex_finalize_admin_imported_signed_agreement_v1), which verifies the PDF
 * evidence, records the signature snapshot and moves the contract to `signed`
 * with signed_at = the staff-declared signing date (metadata.declaredSignedDate;
 * import time when absent). uploaded_at is the real upload time. Same bucket,
 * table and metadata contract as the admin customer intake upload.
 *
 * Plan §11 (phase 1): the same import also serves an existing unsigned
 * contract of a manually registered customer, uploaded from the customer card
 * (channel customer_card_signed_upload). That channel stores the PDF under the
 * company-bound key companies/<company>/customers/<customer>/<scope>/
 * complete_agreement/<file>, the layout gridex_private.customer_document_path_allows
 * checks; the contract-create channel keeps its earlier key.
 */

const BUCKET = "customer-documents";

function sanitizeFileName(value: string): string {
  return (
    value
      .normalize("NFKD")
      .replace(/[^a-zA-Z0-9._-]/g, "_")
      .replace(/_+/g, "_")
      .replace(/^_+|_+$/g, "") || "document.pdf"
  );
}

export type SignedAgreementImportChannel = "admin_contract_create" | "customer_card_signed_upload";

const CHANNEL_TEXT: Record<SignedAgreementImportChannel, { title: string; notes: string }> = {
  admin_contract_create: {
    title: "Signerat avtal uppladdat på kundkortet",
    notes: "Signerat avtal uppladdat när avtalet skapades.",
  },
  customer_card_signed_upload: {
    title: "Signerat avtal uppladdat på kundkortet",
    notes: "Signerat avtal uppladdat på kundkortet för ett befintligt osignerat avtal.",
  },
};

const UUID_PATTERN = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const MAX_OBJECT_FILE_NAME = 200;

/**
 * Object key of the uploaded original. The customer-card channel uses the
 * company-bound layout (seven segments, file name starting with a letter or
 * digit, at most 255 characters); ids that are not UUIDs are refused rather
 * than written to another prefix.
 */
export function signedAgreementObjectPath(input: {
  channel: SignedAgreementImportChannel;
  companyId: string;
  customerId: string;
  siteId: string | null;
  fileName: string;
  stamp: string;
}): string {
  const scope = input.siteId ? `site-${input.siteId}` : "customer";
  const name = sanitizeFileName(input.fileName || "avtal.pdf");
  if (input.channel === "admin_contract_create") {
    return `${input.customerId}/${scope}/complete_agreement/${input.stamp}_${name}`;
  }
  // The tail keeps the extension; the stamp keeps the leading digit.
  const file = `${input.stamp}_${name.length > MAX_OBJECT_FILE_NAME ? name.slice(-MAX_OBJECT_FILE_NAME) : name}`;
  for (const id of [input.companyId, input.customerId, ...(input.siteId ? [input.siteId] : [])]) {
    if (!UUID_PATTERN.test(id)) throw new Error("signed_agreement_object_scope_invalid");
  }
  return `companies/${input.companyId.toLowerCase()}/customers/${input.customerId.toLowerCase()}/${scope.toLowerCase()}/complete_agreement/${file}`;
}

export type SignedAgreementImportInput = {
  companyId: string;
  customerId: string;
  contractId: string;
  siteId: string | null;
  meteringPointId: string | null;
  file: File;
  /** Staff-declared signing date (YYYY-MM-DD); null = import time. */
  declaredSignedDate: string | null;
  /** Staff confirmation that the signed agreement contains the dynamic-price consent. */
  dynamicPriceConsentConfirmed: boolean;
  actorUserId: string;
  /** How the agreement was sold; the import registers it in its own transaction. */
  salesChannel: SalesChannelRegistration;
  /** Where the upload was made; default admin_contract_create (earlier behaviour). */
  channel?: SignedAgreementImportChannel;
};

export type SignedAgreementImportReceipt = {
  documentId: string;
  /** sha256 of the uploaded bytes, the hash the import trigger records. */
  documentSha256: string;
  storagePath: string;
};

export type SignedAgreementCopyOutcome =
  | { status: "queued" | "duplicate"; recipient: string }
  | { status: "held" | "not_sent"; code: string; message: string }
  | { status: "failed" };

/**
 * QB23 (avtalsmallar-plan avsnitt 7): once the import is confirmed, the
 * customer gets one copy of the archived signed PDF (contract.copy_sent, keyed
 * on contract + document hash, so the same signing is never mailed twice; a
 * failed send is retried by the outbox worker). The copy never undoes or fails
 * the confirmed import: a refusal or error is logged for staff to resend.
 */
export async function importSignedAgreementForContract(input: SignedAgreementImportInput): Promise<{ documentId: string }> {
  const result = await importSignedAgreementForContractWithCopy(input);
  return { documentId: result.documentId };
}

/** The same import and copy, with the receipt and copy outcome for the caller to show. */
export async function importSignedAgreementForContractWithCopy(
  input: SignedAgreementImportInput,
): Promise<SignedAgreementImportReceipt & { copy: SignedAgreementCopyOutcome }> {
  const receipt = await importAndConfirmSignedAgreement(input);
  let copy: SignedAgreementCopyOutcome;
  try {
    const sent = await sendSignedContractCopy({
      companyId: input.companyId, contractId: input.contractId, customerId: input.customerId,
      source: "signed_upload", actorUserId: input.actorUserId,
    });
    if (sent.ok) {
      copy = { status: sent.status, recipient: sent.recipient };
    } else {
      console.error("[contracts] signed agreement copy to customer not sent", { companyId: input.companyId, contractId: input.contractId, code: sent.code });
      copy = { status: sent.code === "sender_unverified" ? "held" : "not_sent", code: sent.code, message: sent.message };
    }
  } catch (error) {
    console.error("[contracts] signed agreement copy to customer failed", {
      companyId: input.companyId, contractId: input.contractId, error: error instanceof Error ? error.message : String(error),
    });
    copy = { status: "failed" };
  }
  return { ...receipt, copy };
}

async function importAndConfirmSignedAgreement(input: SignedAgreementImportInput): Promise<SignedAgreementImportReceipt> {
  const channel = input.channel ?? "admin_contract_create";
  // The object key is settled (and its scope checked) before anything is recorded.
  const stamp = new Date().toISOString().replace(/[:.]/g, "-");
  const filePath = signedAgreementObjectPath({
    channel, companyId: input.companyId, customerId: input.customerId, siteId: input.siteId,
    fileName: input.file.name || "avtal.pdf", stamp,
  });
  await requireFrozenFeesForSigning(input, "import");
  // G2-DYNPRIS-SAMTYCKE: recorded with the staff actor before the import insert
  // fires the signing trigger; unconfirmed hourly/quarter contracts are refused.
  await confirmStaffDynamicPriceConsentForImport({
    companyId: input.companyId, customerId: input.customerId, contractId: input.contractId,
    confirmed: input.dynamicPriceConsentConfirmed, actorUserId: input.actorUserId,
    today: new Intl.DateTimeFormat("sv-SE", { timeZone: "Europe/Stockholm" }).format(new Date()),
  });
  const buffer = Buffer.from(await input.file.arrayBuffer());
  const checksum = createHash("sha256").update(buffer).digest("hex");

  const upload = await supabaseService.storage.from(BUCKET).upload(filePath, buffer, {
    contentType: "application/pdf",
    upsert: false,
  });
  if (upload.error) throw upload.error;
  const archivePath = await archiveUploadedSignedAgreement({ companyId: input.companyId, contractId: input.contractId, bytes: buffer, sha256: checksum });

  let supabase: Awaited<ReturnType<typeof createSupabaseServerClient>> | null = null;
  try {
    supabase = await createSupabaseServerClient();
    const timing = signedAgreementDocumentTiming({ declaredSignedDate: input.declaredSignedDate });
    const document = await saveCustomerAuthorizationDocument(supabase, {
      companyId: input.companyId,
      customer_id: input.customerId,
      site_id: input.siteId,
      metering_point_id: input.meteringPointId,
      customer_contract_id: input.contractId,
      document_type: "complete_agreement",
      status: "active",
      title: CHANNEL_TEXT[channel].title,
      file_name: input.file.name || null,
      mime_type: "application/pdf",
      file_size_bytes: input.file.size || null,
      storage_bucket: BUCKET,
      file_path: filePath,
      file_checksum: checksum,
      reference: `CONTRACT-${input.contractId.slice(0, 8)}`,
      notes: CHANNEL_TEXT[channel].notes,
      uploaded_at: timing.uploaded_at,
      metadata: {
        // Required by the canonical import trigger.
        source: "customer_intake",
        documentRole: "signed_agreement",
        channel,
        salesChannelRegistration: input.salesChannel,
        ...timing.metadata,
      },
    });
    return { documentId: document.id, documentSha256: checksum, storagePath: filePath };
  } catch (error) {
    // A lost response does not establish rollback. Never delete a potentially
    // authoritative original or replay the write. Read back on the real staff
    // client; RLS/transport/partial evidence failures remain unconfirmed.
    if (supabase) {
      try {
        const document = await supabase.from("customer_authorization_documents")
          .select("id,company_id,customer_id,customer_contract_id,site_id,metering_point_id,document_type,status,storage_bucket,file_path,file_checksum,mime_type,metadata")
          .eq("company_id", input.companyId).eq("customer_id", input.customerId)
          .eq("customer_contract_id", input.contractId).eq("storage_bucket", BUCKET)
          .eq("file_path", filePath).eq("file_checksum", checksum).maybeSingle();
        const d = document.data;
        const metadata = d?.metadata && typeof d.metadata === "object" && !Array.isArray(d.metadata)
          ? d.metadata as Record<string, unknown> : {};
        if (document.error || !d || d.company_id !== input.companyId || d.customer_id !== input.customerId
          || d.customer_contract_id !== input.contractId || (d.site_id ?? null) !== input.siteId
          || (d.metering_point_id ?? null) !== input.meteringPointId || d.document_type !== "complete_agreement"
          || d.status !== "active" || d.storage_bucket !== BUCKET || d.file_path !== filePath
          || d.file_checksum !== checksum || d.mime_type !== "application/pdf"
          || metadata.source !== "customer_intake" || metadata.documentRole !== "signed_agreement") throw error;
        const contract = await supabase.from("customer_contracts")
          .select("id,company_id,customer_id,status,signed_at,document_sha256,signature_snapshot,signature_snapshot_sha256,contract_price_snapshot_id,contract_product_version_id,contract_publication_version_id,price_plan_version_id,legal_bundle_version_id")
          .eq("id", input.contractId).eq("company_id", input.companyId).eq("customer_id", input.customerId).maybeSingle();
        const c = contract.data;
        const signature = c?.signature_snapshot && typeof c.signature_snapshot === "object" && !Array.isArray(c.signature_snapshot)
          ? c.signature_snapshot as Record<string, unknown> : {};
        if (contract.error || !c || c.id !== input.contractId || c.company_id !== input.companyId
          || c.customer_id !== input.customerId || !["signed", "active", "terminated", "cancelled", "expired"].includes(c.status ?? "")
          || !c.signed_at || c.document_sha256 !== checksum || !/^[0-9a-f]{64}$/.test(c.signature_snapshot_sha256 ?? "")
          || !c.contract_price_snapshot_id || signature.source_authorization_document_id !== d.id
          || signature.signed_document_sha256 !== checksum || signature.contract_price_snapshot_id !== c.contract_price_snapshot_id
          || signature.signing_method !== "imported_signed_document" || signature.schema !== "gridex_imported_signed_contract_v1"
          || signature.company_id !== input.companyId || signature.customer_id !== input.customerId || signature.contract_id !== input.contractId
          || !c.contract_product_version_id || signature.contract_product_version_id !== c.contract_product_version_id
          || !c.contract_publication_version_id || signature.contract_publication_version_id !== c.contract_publication_version_id
          || !c.price_plan_version_id || signature.price_plan_version_id !== c.price_plan_version_id
          || !c.legal_bundle_version_id || signature.legal_bundle_version_id !== c.legal_bundle_version_id
          || typeof signature.signed_contract_document_id !== "string") throw error;
        const pricing = await supabase.from("contract_price_snapshots")
          .select("id,company_id,customer_id,contract_id,price_plan_version_id,snapshot_hash,snapshot_quality")
          .eq("id", c.contract_price_snapshot_id).eq("company_id", input.companyId).eq("customer_id", input.customerId)
          .eq("contract_id", input.contractId).eq("price_plan_version_id", c.price_plan_version_id).maybeSingle();
        const price = pricing.data;
        if (pricing.error || !price || price.id !== c.contract_price_snapshot_id || price.company_id !== input.companyId
          || price.customer_id !== input.customerId || price.contract_id !== input.contractId || price.price_plan_version_id !== c.price_plan_version_id
          || price.snapshot_quality !== "canonical" || !/^[0-9a-f]{64}$/.test(price.snapshot_hash ?? "")
          || signature.pricing_snapshot_sha256 !== price.snapshot_hash) throw error;
        const original = await supabase.from("customer_contract_documents")
          .select("id,company_id,customer_contract_id,document_type,storage_bucket,storage_path,document_sha256,verified_at")
          .eq("id", signature.signed_contract_document_id).eq("company_id", input.companyId)
          .eq("customer_contract_id", input.contractId).eq("document_type", "signed_contract_pdf")
          .eq("storage_bucket", CONTRACT_ARCHIVE_BUCKET).eq("storage_path", archivePath).eq("document_sha256", checksum).maybeSingle();
        const pdf = original.data;
        if (original.error || !pdf || pdf.id !== signature.signed_contract_document_id || pdf.company_id !== input.companyId
          || pdf.customer_contract_id !== input.contractId || pdf.document_type !== "signed_contract_pdf"
          || pdf.storage_bucket !== CONTRACT_ARCHIVE_BUCKET || pdf.storage_path !== archivePath || pdf.document_sha256 !== checksum || !pdf.verified_at) throw error;
        return { documentId: d.id, documentSha256: checksum, storagePath: filePath };
      } catch {
        // Preserve the original failure and uploaded private PDF for review.
      }
    }
    throw error;
  }
}
