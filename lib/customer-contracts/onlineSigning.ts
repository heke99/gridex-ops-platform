import { requireReceiptPayment } from './receiptPayment';
import { confirmCurrentCompanySigner } from './companySigner';
import { queueProof, serverPolicy } from './signingOrigin';
import { calculateEarliestSwitchStartDate } from '@/lib/operations/switchStartDate';
import { requireSignatureContact } from './signatureContact';
import { INCOMPLETE_DRAFT_SIGNING_MESSAGE, isOrganizationCustomer } from './organizationSigning';
import { receiptSwitchStart } from "@/lib/customer-contracts/receiptSwitchStart";
import { confirmOrder, orderTerms, type OrderTerms } from "./productionReceiptTerms";
import { getEarlyStartOffer, hasWithdrawalInformation, recordEarlyStartRequest } from "@/lib/customer-legal/earlyStartRequest";
import { getNewBusinessWait } from "./waitingNewBusiness";
import { consentContractType, ensureDynamicPriceConsentForSigning } from "@/lib/customer-legal/dynamicPriceConsent";
import { dynamicPriceContractType } from "@/lib/customer-legal/obligations";
import { contractStartDateForEmail } from "@/lib/email/contractStartDate";
import { bindAssociationDraft, completeOwnDraftBasis, draftCanBeRepaired } from '@/lib/customer-contracts/ownDraftBasis';
import { signingRefusalMessage } from '@/lib/customer-contracts/signingRefusal';
import { tenantSelect, tenantUpdate } from '@/lib/supabase/tenantQuery';
import { tenantDb } from '@/lib/supabase/tenantDb';
import "server-only";
import { requireContractRecordsAvailable } from '@/lib/ediel/retention/customerRecordClasses';

import { closeStaffTask, openStaffTaskOnce } from '@/lib/operations/staffTask';
import { attemptContractConfirmationDelivery, listDueContractConfirmations, listFailedConfirmationsWithoutDocument, recordContractConfirmationFailure } from "./confirmationDelivery";
import { createHash, createHmac, randomBytes } from "node:crypto";
import { getBaseAppUrl } from "@/lib/auth/urls";
import { buildAgreementPdfAttachment, confirmationFilename } from "@/lib/customer-contracts/agreementPdf";
import { archiveSignedCustomerContractPdf, downloadAndVerifyCustomerContractDocument, CUSTOMER_CONTRACT_DOCUMENT_BUCKET, type CustomerContractDocumentRow } from "@/lib/customer-contracts/documents";
import { sendCompanyEmail } from "@/lib/email/sendCompanyEmail";
import { getEffectiveSender } from "@/lib/email/companyEmailSettings";
import { getCompanyEmailTemplate } from "@/lib/email/emailTemplates";
import { renderEmailTemplate } from "@/lib/email/templateRenderer";
import { sendContractSignatureEmailNow } from "@/lib/email/emailOutbox";
import { getSupabaseServiceEnv } from "@/lib/env/supabaseServer";
import { supabaseService } from "@/lib/supabase/service";
import { INVOICE_FEE_REFUSAL_CODE, INVOICE_FEE_REFUSED_MESSAGE, isInvoiceFeeRefusal } from "@/lib/customer-contracts/invoiceFeeRule";
import { isProductionOffersClosed, PRODUCTION_OFFERS_CLOSED, PRODUCTION_OFFERS_CLOSED_MESSAGE } from "@/lib/production/offerGate";
import { withdrawalLastDayForDisplay } from "@/lib/time/withdrawalDeadline";
import { acceptedMeteringMethodLabel, signedMeteringMethod } from "./contractMeteringMethod";
import { frozenPriceLines, frozenPriceSummary, pricingFacts } from "./frozenPriceDisplay";
import { companyEmailContext } from "@/lib/website/customerApplicationCommunication";
import { ensurePoaPdfArchive } from '@/lib/customers/poaDocuments';
import { poaMailEvidenceFingerprint, poaMailEvidenceIssues } from '@/lib/email/poaMailEvidence';

const SIGNATURE_TEMPLATE_KEY = "contract.signature_requested";
const SIGNATURE_EVENT_KEY = "contract.signature_requested";
const SIGNATURE_TOKEN_PATTERN = /^[0-9a-f]{64}$/;
export const ONLINE_POA_TERMS_VERSION = 'ops_online_poa_v1';
export const ONLINE_POA_SCOPES = ['supplier_switch', 'facility_information_lookup'];

export type OnlineSignatureChannel =
  | "internal"
  | "website"
  | "partner_api"
  | "customer_portal";

export type OnlineSignatureReceipt = {
  switchStart?: NonNullable<ReturnType<typeof receiptSwitchStart>>;
  order_terms?: OrderTerms;
  request_id: string;
  company_id: string;
  customer_id: string;
  contract_id: string;
  contract_number: string | null;
  contract_name: string;
  contract_type: string;
  status: string;
  signed_at: string | null;
  used_at: string | null;
  expires_at: string;
  channel: OnlineSignatureChannel;
  customer_name: string;
  customer_email: string | null;
  customer_number: string | null;
  company_name: string;
  offer_reference: string;
  starts_at: string | null;
  ends_at: string | null;
  price_area: string | null;
  pricing_snapshot: Record<string, unknown>;
  pricing_snapshot_sha256: string;
  /** Avtalstypen som samtycket till timpris prövas mot. */
  consent_contract_type?: string | null;
  legal_versions: Array<Record<string, unknown>>;
  legal_bundle_version_id: string;
  contract_publication_version_id: string;
  price_plan_version_id: string;
  signature_snapshot_sha256: string | null;
  withdrawal_deadline_at?: string | null;
  already_signed?: boolean;
  /** false när bolaget är pausat eller avtalets version inte längre får tecknas. */
  can_be_signed?: false;
};

type SignatureRequestRpcResult = {
  ok: boolean;
  request_id: string;
  company_id: string;
  customer_id: string;
  contract_id: string;
  contract_number: string | null;
  contract_name: string;
  status: string;
  recipient_email: string;
  expires_at: string;
  channel: OnlineSignatureChannel;
  offer_reference: string;
  contract_publication_version_id: string;
  price_plan_version_id: string;
  legal_bundle_version_id: string;
  contract_price_snapshot_id: string;
};

function asObject(value: unknown): Record<string, unknown> {
  return value && typeof value === "object" && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : {};
}

function requiredString(value: unknown, code: string): string {
  const normalized = typeof value === "string" ? value.trim() : "";
  if (!normalized) throw new Error(code);
  return normalized;
}

function optionalString(value: unknown): string | null {
  return typeof value === "string" && value.trim() ? value.trim() : null;
}

export { frozenPriceSummary } from "./frozenPriceDisplay";

/** Signeringen sparar en egen fullmakt bara när kunden lämnade den. Äldre underlag säger inget om valet. */
function powerOfAttorneyDeclined(signature: Record<string, unknown>) {
  return signature.schema === 'gridex_online_contract_signature_v2' &&
    !optionalString(asObject(signature.power_of_attorney_snapshot).power_of_attorney_id);
}

function legalVersionsForPdf(receipt: OnlineSignatureReceipt, poaDeclined: boolean) {
  return receipt.legal_versions.filter(raw => !poaDeclined || (raw.module_key ?? raw.type) !== 'power_of_attorney').map((raw, index) => {
    const row = asObject(raw);
    return {
      id: requiredString(
        row.id ?? row.legal_bundle_version_document_id,
        `online_signature_legal_version_${index}_id_missing`,
      ),
      type: requiredString(
        row.module_key ?? row.type,
        `online_signature_legal_version_${index}_type_missing`,
      ),
      title: requiredString(
        row.title ?? row.module_key,
        `online_signature_legal_version_${index}_title_missing`,
      ),
      version:
        optionalString(row.version ?? row.legal_document_version) ??
        requiredString(
          row.document_sha256 ?? row.body_sha256,
          `online_signature_legal_version_${index}_version_missing`,
        ).slice(0, 12),
      body: optionalString(row.body ?? row.rendered_body),
    };
  });
}

function legalVersionsSummary(receipt: OnlineSignatureReceipt, poaDeclined: boolean): string {
  return legalVersionsForPdf(receipt, poaDeclined)
    .map((version) => `${version.title} v${version.version}`)
    .join(", ");
}

export function hashOnlineSignatureToken(token: string): string {
  const normalized = token.trim().toLowerCase();
  if (!SIGNATURE_TOKEN_PATTERN.test(normalized)) {
    throw new Error("online_signature_token_invalid");
  }
  return createHash("sha256").update(normalized, "utf8").digest("hex");
}

/** HMAC of the client IP for evidence (the raw IP is never stored). Shared by signing and approvals. */
export function evidenceIpHash(ipAddress: string | null | undefined): string | null {
  const ip = ipAddress?.trim();
  if (!ip) return null;
  const secret =
    process.env.SIGNATURE_EVIDENCE_SECRET?.trim() ||
    getSupabaseServiceEnv().serviceRoleKey;
  return createHmac("sha256", secret).update(ip, "utf8").digest("hex");
}

function signingUrl(token: string): string {
  return `${getBaseAppUrl('signing')}/sign/contract/${token}`;
}

/** Safe diagnostics: never log raw database details, tokens or client values. */
export function onlineSignatureFailureCode(error: unknown): string {
  const message = error instanceof Error ? error.message : asObject(error).message;
  if (message === 'starts_at is required when status is signed, active, or terminated') return 'delivery_start_date_required';
  const known = ['signature_switch_date_unconfirmed', 'signature_link_expired', 'signature_link_revoked', 'signature_exact_locked_chain_invalid', PRODUCTION_OFFERS_CLOSED, INVOICE_FEE_REFUSAL_CODE];
  return typeof message === 'string' && known.includes(message) ? message : 'signature_finalization_failed';
}

async function ensureSignatureRequestTemplate(companyId: string) {
  const existing = await supabaseService
    .from("company_email_templates")
    .select("id")
    .eq("company_id", companyId)
    .eq("template_key", SIGNATURE_TEMPLATE_KEY)
    .eq("language", "sv")
    .maybeSingle();
  if (existing.error) throw existing.error;
  if (existing.data) return;

  const { error } = await supabaseService.from("company_email_templates").insert({
    company_id: companyId,
    template_key: SIGNATURE_TEMPLATE_KEY,
    name: "Online-signering av elavtal",
    subject: "Signera ditt avtal hos {{company_name}}",
    body_html:
      "<p>Hej {{customer_name}},</p><p>Ditt avtal {{contract_name}} är redo att signeras hos {{company_name}}.</p><p>Avtalsnummer: {{contract_number}}.</p><p><a href=\"{{portal_url}}\">Öppna avtalet och signera online</a></p><p>På sidan ser du den frysta pris- och villkorsversionen. Läs villkoren, gör dina val och bekräfta beställningen på sidan.</p><p>Har du frågor når du oss på {{support_email}}.</p>",
    body_text:
      "Hej {{customer_name}}, ditt avtal {{contract_name}} hos {{company_name}} är redo att signeras. Avtalsnummer: {{contract_number}}. Öppna {{portal_url}} och läs villkoren innan du bekräftar beställningen. Frågor: {{support_email}}.",
    language: "sv",
    is_active: true,
    updated_at: new Date().toISOString(),
  });
  if (error && error.code !== "23505") throw error;
}

function parseSignatureRequestResult(data: unknown): SignatureRequestRpcResult {
  const row = asObject(data);
  return {
    ok: row.ok === true,
    request_id: requiredString(row.request_id, "signature_request_id_missing"),
    company_id: requiredString(row.company_id, "signature_company_id_missing"),
    customer_id: requiredString(row.customer_id, "signature_customer_id_missing"),
    contract_id: requiredString(row.contract_id, "signature_contract_id_missing"),
    contract_number: optionalString(row.contract_number),
    contract_name: requiredString(row.contract_name, "signature_contract_name_missing"),
    status: requiredString(row.status, "signature_contract_status_missing"),
    recipient_email: requiredString(row.recipient_email, "signature_recipient_missing"),
    expires_at: requiredString(row.expires_at, "signature_expiry_missing"),
    channel: requiredString(row.channel, "signature_channel_missing") as OnlineSignatureChannel,
    offer_reference: requiredString(row.offer_reference, "signature_offer_reference_missing"),
    contract_publication_version_id: requiredString(
      row.contract_publication_version_id,
      "signature_publication_version_missing",
    ),
    price_plan_version_id: requiredString(
      row.price_plan_version_id,
      "signature_price_version_missing",
    ),
    legal_bundle_version_id: requiredString(
      row.legal_bundle_version_id,
      "signature_legal_version_missing",
    ),
    contract_price_snapshot_id: requiredString(
      row.contract_price_snapshot_id,
      "signature_price_snapshot_missing",
    ),
  };
}

function parseReceipt(data: unknown): OnlineSignatureReceipt {
  const row = asObject(data);
  const legalVersions = Array.isArray(row.legal_versions)
    ? row.legal_versions.map((value) => asObject(value))
    : [];
  const switchStart = receiptSwitchStart(row);
  return {
    ...(switchStart ? { switchStart } : {}),
    ...(row.order_terms != null ? { order_terms: orderTerms.parse(row.order_terms) } : {}),
    request_id: requiredString(row.request_id, "signature_receipt_request_id_missing"),
    company_id: requiredString(row.company_id, "signature_receipt_company_id_missing"),
    customer_id: requiredString(row.customer_id, "signature_receipt_customer_id_missing"),
    contract_id: requiredString(row.contract_id, "signature_receipt_contract_id_missing"),
    contract_number: optionalString(row.contract_number),
    contract_name: requiredString(row.contract_name, "signature_receipt_contract_name_missing"),
    contract_type: requiredString(row.contract_type, "signature_receipt_contract_type_missing"),
    status: requiredString(row.status, "signature_receipt_status_missing"),
    signed_at: optionalString(row.signed_at),
    used_at: optionalString(row.used_at),
    expires_at: requiredString(row.expires_at, "signature_receipt_expiry_missing"),
    channel: requiredString(row.channel, "signature_receipt_channel_missing") as OnlineSignatureChannel,
    customer_name: requiredString(row.customer_name, "signature_receipt_customer_name_missing"),
    customer_email: optionalString(row.customer_email),
    customer_number: optionalString(row.customer_number),
    company_name: requiredString(row.company_name, "signature_receipt_company_name_missing"),
    offer_reference: requiredString(row.offer_reference, "signature_receipt_offer_reference_missing"),
    starts_at: optionalString(row.starts_at),
    ends_at: optionalString(row.ends_at),
    price_area: optionalString(row.price_area),
    pricing_snapshot: asObject(row.pricing_snapshot),
    pricing_snapshot_sha256: requiredString(
      row.pricing_snapshot_sha256,
      "signature_receipt_pricing_hash_missing",
    ),
    legal_versions: legalVersions,
    legal_bundle_version_id: requiredString(
      row.legal_bundle_version_id,
      "signature_receipt_legal_bundle_missing",
    ),
    contract_publication_version_id: requiredString(
      row.contract_publication_version_id,
      "signature_receipt_publication_version_missing",
    ),
    price_plan_version_id: requiredString(
      row.price_plan_version_id,
      "signature_receipt_price_plan_version_missing",
    ),
    signature_snapshot_sha256: optionalString(row.signature_snapshot_sha256),
    withdrawal_deadline_at: optionalString(row.withdrawal_deadline_at),
    already_signed: row.already_signed === true,
    ...(row.can_be_signed === false ? { can_be_signed: false as const } : {}),
  };
}

export async function loadOnlineSignatureReceipt(
  token: string,
): Promise<OnlineSignatureReceipt> {
  const { data, error } = await supabaseService.rpc(
    "gridex_get_customer_contract_signature_receipt_v1",
    { p_token_hash: hashOnlineSignatureToken(token) },
  );
  if (error) throw error;
  const receipt = parseReceipt(data);
  await requireContractRecordsAvailable({ companyId: receipt.company_id, contractId: receipt.contract_id });
  await requireReceiptPayment(receipt, asObject(data));
  if (receipt.contract_type === 'mixed' && !receipt.signed_at) {
    receipt.consent_contract_type = await consentContractType({ companyId: receipt.company_id, customerId: receipt.customer_id, contractId: receipt.contract_id });
  }
  return receipt;
}

async function requireOnlineSigningPossible(input: { companyId: string; customerId: string; contractId: string }) {
  const customer = await tenantSelect(input.companyId, 'customers', 'customer_type').eq('id', input.customerId).maybeSingle();
  if (customer.error) throw customer.error;
  if (!isOrganizationCustomer((customer.data as { customer_type?: string | null } | null)?.customer_type)) return;
  const contract = await tenantSelect(input.companyId, 'customer_contracts', 'contract_product_version_id')
    .eq('id', input.contractId).eq('customer_id', input.customerId).maybeSingle();
  if (contract.error) throw contract.error;
  if (!contract.data) throw new Error('Avtalet hittades inte för kunden. Läs om sidan och försök igen.');
  const versionId = (contract.data as { contract_product_version_id?: string | null } | null)?.contract_product_version_id;
  // Ett äldre utkast saknar uppgiften om vilka villkor som gäller. Det säger inget om fullmakt.
  if (!versionId) throw new Error(INCOMPLETE_DRAFT_SIGNING_MESSAGE);
}

export async function sendOnlineContractSignatureRequest(input: {
  companyId: string;
  customerId: string;
  contractId: string;
  recipientEmail: string;
  actorUserId: string;
  channel?: OnlineSignatureChannel;
  expiresInHours?: number;
  command?: { id: string; expectedRequestId: string | null };
}) {
  await requireContractRecordsAvailable({ companyId: input.companyId, contractId: input.contractId });
  const contact = await requireSignatureContact(input);
  // Ett avtal med handskrivet pris får sin villkorsversion först när databasen gör det klart, i samma steg som utskicket köas.
  const versionComesLater = await completeOwnDraftBasis(input);
  if (versionComesLater) await bindAssociationDraft(input);
  else await requireOnlineSigningPossible(input);
  const rpc = supabaseService.rpc.bind(supabaseService) as unknown as (
    name: 'gridex_queue_customer_contract_signature_command_v1',
    args: Record<string, unknown>,
  ) => PromiseLike<{ data: unknown; error: { message?: string; details?: string | null; hint?: string | null } | null }>;
  const args = {
    p_company_id: input.companyId,
    p_customer_id: input.customerId,
    p_contract_id: input.contractId,
    p_actor_user_id: input.actorUserId,
    p_recipient_email: contact,
    p_channel: input.channel ?? 'internal',
    p_expires_in_hours: Math.min(Math.max(input.expiresInHours ?? 72, 1), 336),
    p_command_id: input.command?.id ?? null,
    p_expected_request_id: input.command?.expectedRequestId ?? null,
  };
  async function command(mail: Record<string, unknown> | null) {
    const { data, error } = await rpc('gridex_queue_customer_contract_signature_command_v1', { ...args, p_mail: mail });
    if (error?.message === 'signature_command_stale' || error?.message === 'signature_command_scope_conflict') {
      throw new Error('Signeringsläget har ändrats. Ladda om sidan innan du skapar en ny länk.');
    }
    if (isProductionOffersClosed(error)) throw new Error(PRODUCTION_OFFERS_CLOSED_MESSAGE);
    if (isInvoiceFeeRefusal(error)) throw new Error(INVOICE_FEE_REFUSED_MESSAGE);
    if (signingRefusalMessage(error)) throw new Error(signingRefusalMessage(error, await draftCanBeRepaired(input))!);
    if (error) throw new Error('Signeringslänkens läge kunde inte bekräftas. Kontrollera befintliga länkar och utskick innan du skapar en ny länk.');
    return data;
  }

  let data = await command(null);
  if (data === null) {
    const url = signingUrl(randomBytes(32).toString('hex'));
    const [company, customerResult, contractResult, sender] = await Promise.all([
      companyEmailContext(input.companyId, input.contractId),
      supabaseService.from('customers').select('full_name,company_name,first_name,last_name,customer_number')
        .eq('id', input.customerId).eq('company_id', input.companyId).single(),
      supabaseService.from('customer_contracts').select('contract_name,contract_number')
        .eq('id', input.contractId).eq('company_id', input.companyId).eq('customer_id', input.customerId).single(),
      getEffectiveSender(input.companyId, { legalOrCritical: true, requireSendReady: true }),
    ]);
    if (customerResult.error) throw customerResult.error;
    if (contractResult.error) throw contractResult.error;
    await ensureSignatureRequestTemplate(input.companyId);
    const template = await getCompanyEmailTemplate(input.companyId, SIGNATURE_TEMPLATE_KEY);
    if (!template) throw new Error('signature_request_email_template_missing');

    const customer = customerResult.data;
    const contract = contractResult.data;
    const customerName = customer.full_name ?? customer.company_name ?? [customer.first_name, customer.last_name].filter(Boolean).join(' ');
    const rendered = renderEmailTemplate(template, {
      customer_name: customerName || args.p_recipient_email,
      customer_number: customer.customer_number ?? '',
      company_name: company.name,
      contract_name: contract.contract_name,
      contract_number: contract.contract_number ?? input.contractId,
      portal_url: url,
      support_email: company.supportEmail ?? company.replyTo ?? '',
    }, { eventKey: SIGNATURE_EVENT_KEY });
    const version = template.updated_at || template.created_at;
    if (template.company_id !== input.companyId || template.is_active !== true || !version?.trim()) {
      throw new Error('signature_origin_unconfirmed');
    }
    const snapshot = { template_id: template.id, template_key: template.template_key, template_name: template.name,
      subject: template.subject, body_html: template.body_html, body_text: template.body_text,
      language: template.language, updated_at: template.updated_at };
    // These are the exact bytes stored by the existing queue command.
    const message = { subject: rendered.subject, html: rendered.html, text: rendered.text?.trim() || '' };
    if (message.subject !== message.subject.trim() || message.html !== message.html.trim()) {
      throw new Error('signature_origin_unconfirmed');
    }
    const originProof = queueProof(input, serverPolicy(input.companyId, snapshot, version), message, url);
    const branding = {
      sender_mode: sender.mode,
      sender_email: sender.senderEmail,
      from_name: sender.fromName ?? null,
      domain_verified_at: sender.domainVerifiedAt ?? null,
    };
    data = await command({
      signing_url: url,
      from: sender.from,
      reply_to: sender.replyTo ?? null,
      sender_email: sender.senderEmail,
      sender_mode: sender.mode,
      from_name: sender.fromName ?? null,
      domain_verified_at: sender.domainVerifiedAt ?? null,
      subject: rendered.subject,
      html: rendered.html,
      text: rendered.text?.trim() || null,
      template_id: template.id,
      template_updated_at: template.updated_at ?? null,
      template_version: version,
      contract_name: contract.contract_name,
      contract_number: contract.contract_number,
      customer_number: customer.customer_number,
      branding_snapshot: branding,
      sender_snapshot: { from: sender.from, sender_email: sender.senderEmail, reply_to: sender.replyTo ?? null,
        mode: sender.mode, domain_verified_at: sender.domainVerifiedAt ?? null },
      template_snapshot: { ...snapshot, signing_origin: originProof },
    });
  }

  const receipt = asObject(data);
  const request = parseSignatureRequestResult(receipt.request);
  const communicationLogId = requiredString(receipt.communication_log_id, 'signature_command_log_missing');
  if (!request.ok || request.company_id !== input.companyId || request.customer_id !== input.customerId ||
    request.contract_id !== input.contractId || request.recipient_email !== args.p_recipient_email ||
    request.channel !== args.p_channel || typeof receipt.replayed !== 'boolean') {
    throw new Error('signature_command_receipt_invalid');
  }
  // Databasen nekar hela steget om versionen saknas. Samma kontroll som för andra avtal görs ändå före den direkta sändningen.
  if (versionComesLater) await requireOnlineSigningPossible(input);
  let deliveryStatus = requiredString(receipt.delivery_status, 'signature_command_delivery_missing');
  if (!receipt.replayed && deliveryStatus === 'queued') {
    try {
      const delivery = await sendContractSignatureEmailNow({
        companyId: input.companyId, customerId: input.customerId, contractId: input.contractId,
        signatureRequestId: request.request_id, communicationLogId,
      });
      deliveryStatus = delivery.status;
    } catch {
      deliveryStatus = 'unknown';
    }
  }
  return {
    request, deliveryStatus,
    emailResult: { ok: true, log: { id: communicationLogId }, senderMode: optionalString(receipt.sender_mode) ?? 'unknown' },
  };
}

async function signedContractState(receipt: OnlineSignatureReceipt) {
  const { data, error } = await tenantSelect(receipt.company_id, "customer_contracts", "withdrawal_deadline_at,document_sha256,tenant_communication_snapshot_sha256,signature_snapshot")
    .eq("id", receipt.contract_id)
    .eq("company_id", receipt.company_id)
    .single();
  if (error) throw error;
  return data as {
    withdrawal_deadline_at: string | null;
    document_sha256: string | null;
    tenant_communication_snapshot_sha256: string | null;
    signature_snapshot: Record<string, unknown>;
  };
}

class PoaNoLongerValidError extends Error {
  constructor() { super('poa_no_longer_valid'); }
}

type OnlinePoaReceipt = Pick<OnlineSignatureReceipt, 'company_id' | 'customer_id' | 'contract_id' | 'request_id' | 'signed_at' | 'signature_snapshot_sha256'>;

/** Recover only original, hash-bound signing evidence. A retry has no IP input
 * and cannot create a POA or manufacture missing historical consent. */
export async function archiveOnlineSignaturePoa(receipt: OnlinePoaReceipt, persistedSignature?: Record<string, unknown>) {
  await requireContractRecordsAvailable({ companyId: receipt.company_id, contractId: receipt.contract_id });
  // Receipt delivery has already loaded this exact contract's frozen signature.
  // Legacy and optional contract-only receipts need no new POA lookup/backfill.
  if (persistedSignature && !optionalString(asObject(persistedSignature.power_of_attorney_snapshot).power_of_attorney_id)) return null;
  const contract = await tenantSelect(receipt.company_id, 'customer_contracts', 'signature_snapshot,signature_snapshot_sha256,signed_at')
    .eq('company_id', receipt.company_id).eq('customer_id', receipt.customer_id).eq('id', receipt.contract_id).maybeSingle();
  if (contract.error) throw contract.error;
  const contractRow = contract.data as { signature_snapshot: unknown; signature_snapshot_sha256: string | null; signed_at: string | null } | null;
  if (!contractRow) throw new Error('poa_contract_scope_invalid');
  const signature = asObject(contractRow.signature_snapshot);
  const poaId = optionalString(asObject(signature.power_of_attorney_snapshot).power_of_attorney_id);
  if (!poaId) return null; // Optional contract-only or legacy signature; never backfill.
  if (signature.signature_request_id !== receipt.request_id
    || contractRow.signature_snapshot_sha256 !== receipt.signature_snapshot_sha256
    || !receipt.signed_at || Date.parse(String(contractRow.signed_at)) !== Date.parse(receipt.signed_at)) {
    throw new Error('poa_signature_original_binding_invalid');
  }
  const found = await tenantSelect(receipt.company_id, 'powers_of_attorney', '*')
    .eq('company_id', receipt.company_id).eq('customer_id', receipt.customer_id)
    .eq('customer_contract_id', receipt.contract_id).eq('id', poaId).eq('source', 'ops_online_signature').maybeSingle();
  if (found.error) throw found.error;
  const poa = found.data as Record<string, unknown> | null;
  const evidence = asObject(poa?.evidence_payload);
  if (poa && evidence.signature_request_id === receipt.request_id
    && evidence.signature_snapshot_sha256 === receipt.signature_snapshot_sha256
    && (poa.revoked_at || ['revoked', 'expired', 'replaced', 'superseded'].includes(String(poa.status))
      || (typeof poa.expires_at === 'string' && Date.parse(poa.expires_at) <= Date.now()))) throw new PoaNoLongerValidError();
  // Bolaget kontrollerar undertecknaren först. Avtalet är signerat och bekräftas, men fullmakten får inte användas ännu.
  // Gäller bara företagets undertecknare. En annan fullmakt som väntar på kontroll är ett fel här, som förut.
  if (poa?.status === 'pending_verification' && asObject(asObject(poa.metadata).poa_verification).rule === 'company_signer_v1' && evidence.signature_request_id === receipt.request_id
    && evidence.signature_snapshot_sha256 === receipt.signature_snapshot_sha256) return null;
  if (!poa || poa.status !== 'signed' || poa.revoked_at
    || evidence.signature_request_id !== receipt.request_id
    || evidence.signature_snapshot_sha256 !== receipt.signature_snapshot_sha256
    || evidence.capture_source !== 'actual_signing_request'
    || !poa.signer_name || !poa.signer_identity_number
    || Date.parse(String(poa.accepted_at)) !== Date.parse(receipt.signed_at)
    || poaMailEvidenceIssues(poa).some(issue => issue.code !== 'poa_private_archive_pending')) {
    throw new Error('poa_capture_original_binding_invalid');
  }
  const archived = await ensurePoaPdfArchive({ companyId: receipt.company_id, customerId: receipt.customer_id, powerOfAttorneyId: poaId });
  const sha = createHash('sha256').update(archived.pdf).digest('hex');
  const completed = await supabaseService.rpc('gridex_complete_online_signature_poa_archive_v1', {
    p_company_id: receipt.company_id, p_customer_id: receipt.customer_id, p_contract_id: receipt.contract_id,
    p_request_id: receipt.request_id, p_poa_id: poaId, p_path: archived.path, p_sha256: sha,
    p_evidence_sha256: poaMailEvidenceFingerprint(poa), p_size_bytes: archived.pdf.byteLength,
  });
  if (completed.error) throw completed.error;
  if (asObject(completed.data).power_of_attorney_id !== poaId) throw new Error('poa_archive_completion_receipt_invalid');
  return { filename: `fullmakt-${optionalString(poa.reference) ?? poaId}.pdf`, content: archived.pdf.toString('base64'), contentType: 'application/pdf' };
}

const POA_RETRY_BASE_MS = 10 * 60_000;
const POA_RETRY_MAX_MS = 24 * 60 * 60_000;

async function wakeSignedSwitch(receipt: OnlinePoaReceipt) {
  try {
    await (await import('@/lib/customer-operations/signedSwitchDispatch')).dispatchSignedSwitch(receipt);
  } catch {
    // The existing durable contract-signed job owns retry. Never undo acceptance.
  }
}

export async function recoverPendingOnlineSignaturePoas(limit = 20) {
  // Platform cron intentionally discovers pending originals across tenants; every
  // subsequent read/write is bound to that original's company and customer.
  const pending = await supabaseService.from('powers_of_attorney').select('*').eq('source', 'ops_online_signature')
    .eq('metadata->>online_signature_archive_pending', 'true').neq('status', 'pending_verification')
    // A missing original waits for its next attempt, so it cannot keep later documents out of the batch.
    .or(`metadata->>online_signature_archive_next_attempt_at.is.null,metadata->>online_signature_archive_next_attempt_at.lte.${new Date().toISOString()}`)
    .order('updated_at', { ascending: true })
    .limit(Math.min(50, Math.max(1, limit)));
  if (pending.error) throw pending.error;
  const results: Array<{ powerOfAttorneyId: string; state: 'archived' | 'pending'; rotationFailed?: true }> = [];
  for (const value of pending.data ?? []) {
    const poa = value as Record<string, unknown>;
    const evidence = asObject(poa.evidence_payload);
    try {
      const receipt = { company_id: String(poa.company_id), customer_id: String(poa.customer_id),
        contract_id: String(poa.customer_contract_id), request_id: requiredString(evidence.signature_request_id, 'poa_request_missing'),
        signed_at: requiredString(poa.accepted_at, 'poa_original_time_missing'),
        signature_snapshot_sha256: requiredString(evidence.signature_snapshot_sha256, 'poa_original_hash_missing') };
      const attachment = await archiveOnlineSignaturePoa(receipt);
      if (!attachment) throw new Error('poa_original_snapshot_missing');
      await wakeSignedSwitch(receipt);
      results.push({ powerOfAttorneyId: String(poa.id), state: 'archived' });
    } catch {
      // Preserve the immutable consent and original IP. The exact operation
      // remains visibly blocked. Rotate failed rows behind other pending rows.
      const previous = Number(asObject(poa.metadata).online_signature_archive_attempts);
      const attempts = Number.isSafeInteger(previous) && previous > 0 ? previous + 1 : 1;
      const waitMs = Math.min(POA_RETRY_MAX_MS, POA_RETRY_BASE_MS * 2 ** Math.min(attempts - 1, 10));
      const rotated = await tenantUpdate(String(poa.company_id), 'powers_of_attorney', {
        metadata: { ...asObject(poa.metadata), online_signature_archive_last_error: 'poa_archive_retry_pending',
          online_signature_archive_attempts: attempts,
          online_signature_archive_next_attempt_at: new Date(Date.now() + waitMs).toISOString() },
        updated_at: new Date().toISOString(),
      }).eq('company_id', String(poa.company_id)).eq('customer_id', String(poa.customer_id))
        .eq('id', String(poa.id)).eq('updated_at', String(poa.updated_at));
      const noted = await tenantUpdate(String(poa.company_id), 'customer_operation_jobs', {
        last_error: 'Fullmaktens privata PDF kunde inte verifieras. Automatiken är spärrad; granska originalunderlaget. Arkiveringen återförsöks med samma godkännande.',
        updated_at: new Date().toISOString(),
      }).eq('company_id', String(poa.company_id)).eq('customer_id', String(poa.customer_id))
        .eq('idempotency_key', `contract-signed:${poa.customer_contract_id}`).eq('job_type', 'start_supplier_switch')
        .eq('status', 'blocked').eq('review_reason_code', 'poa_archive_pending')
        .eq('payload->>online_poa_id', String(poa.id)).eq('payload->>signature_request_id', String(evidence.signature_request_id));
      // Utan sparad rotation ligger samma rad först nästa gång. Det ska synas i driftloggen och i jobbets svar.
      const rotationFailed = Boolean(rotated.error || noted.error);
      if (rotationFailed) console.error('[online signature] poa archive rotation failed', { powerOfAttorneyId: String(poa.id) });
      results.push({ powerOfAttorneyId: String(poa.id), state: 'pending', ...(rotationFailed ? { rotationFailed } : {}) });
    }
  }
  return { processed: results.length, results };
}

export async function loadOnlineSignaturePoaTerms(receipt: Pick<OnlineSignatureReceipt,
  'company_id' | 'customer_id' | 'contract_id' | 'contract_publication_version_id' | 'legal_versions'>) {
  const contract = await tenantSelect(receipt.company_id, 'customer_contracts', 'contract_product_version_id,customer_site_id,site_id')
    .eq('company_id', receipt.company_id).eq('customer_id', receipt.customer_id).eq('id', receipt.contract_id)
    .eq('contract_publication_version_id', receipt.contract_publication_version_id).maybeSingle();
  if (contract.error) throw contract.error;
  const contractRow = contract.data as { contract_product_version_id: string; customer_site_id: string | null; site_id: string | null } | null;
  if (!contractRow) throw new Error('poa_product_scope_invalid');
  // This global immutable version is reached only through the tenant-bound contract.
  const product = await tenantDb(receipt.company_id).unscoped().from('contract_product_versions').select('power_of_attorney_required')
    .eq('id', contractRow.contract_product_version_id).maybeSingle();
  if (product.error) throw product.error;
  if (!product.data) throw new Error('poa_product_version_missing');
  if (contractRow.customer_site_id && contractRow.site_id && contractRow.customer_site_id !== contractRow.site_id) {
    throw new Error('poa_site_scope_ambiguous');
  }
  const siteId = contractRow.customer_site_id ?? contractRow.site_id;
  const site = siteId ? await tenantSelect(receipt.company_id, 'customer_sites', 'street,postal_code,city,facility_id')
    .eq('company_id', receipt.company_id).eq('customer_id', receipt.customer_id).eq('id', siteId).maybeSingle() : null;
  if (site?.error) throw site.error;
  const siteRow = site?.data as { street: string | null; postal_code: string | null; city: string | null; facility_id: string | null } | null | undefined;
  const customer = await tenantSelect(receipt.company_id, 'customers', 'customer_type').eq('id', receipt.customer_id).maybeSingle();
  if (customer.error) throw customer.error;
  return { required: product.data.power_of_attorney_required !== false,
    // Den som skriver under för ett företag eller en förening anger namn och roll och intygar sin rätt.
    organization: isOrganizationCustomer((customer.data as { customer_type?: string | null } | null)?.customer_type),
    available: Boolean(siteRow) && receipt.legal_versions.some(row => row.module_key === 'power_of_attorney'),
    siteAddress: siteRow ? [siteRow.street, siteRow.postal_code, siteRow.city].filter(Boolean).join(', ') : '',
    facilityId: optionalString(siteRow?.facility_id) };
}

/** Kvittots underlag, efter kontroll att signaturen hör till samma kund, avtal och begäran. */
async function signedReceiptBasis(receipt: OnlineSignatureReceipt) {
  await requireContractRecordsAvailable({ companyId: receipt.company_id, contractId: receipt.contract_id });
  if (!receipt.signed_at || !receipt.signature_snapshot_sha256) {
    throw new Error("signed_contract_receipt_evidence_missing");
  }
  const [company, contractState] = await Promise.all([
    companyEmailContext(receipt.company_id, receipt.contract_id),
    signedContractState(receipt),
  ]);
  const signed = asObject(contractState.signature_snapshot);
  if (signed.schema === 'gridex_website_contract_signature_v2' ||
      (signed.schema === 'gridex_online_contract_signature_v2' && (
        signed.company_id !== receipt.company_id || signed.customer_id !== receipt.customer_id ||
        signed.contract_id !== receipt.contract_id || signed.signature_request_id !== receipt.request_id
      ))) throw new Error('signed_contract_receipt_binding_changed');
  const customerEmail = requiredString(signed.recipient_email, "signed_contract_recipient_evidence_missing");
  return {
    company, contractState, signed, customerEmail,
    customerName: optionalString(asObject(signed.customer_identity_snapshot).full_name) ?? receipt.customer_name,
    customerNumber: receipt.customer_number ?? receipt.customer_id,
    contractNumber: receipt.contract_number ?? receipt.contract_id,
    withdrawalDeadline: contractState.withdrawal_deadline_at ?? receipt.withdrawal_deadline_at,
    poaDeclined: powerOfAttorneyDeclined(signed),
  };
}

/** Skapar, arkiverar och binder avtalets PDF. Finns den redan läses och kontrolleras originalet. */
async function ensureSignedContractDocument(receipt: OnlineSignatureReceipt, basis: Awaited<ReturnType<typeof signedReceiptBasis>>) {
  if (!receipt.signed_at || !receipt.signature_snapshot_sha256) throw new Error("signed_contract_receipt_evidence_missing");
  const { company, contractState, customerEmail, customerName, customerNumber, contractNumber, withdrawalDeadline, poaDeclined } = basis;
  const price = pricingFacts(receipt.pricing_snapshot);
  const legalVersions = legalVersionsForPdf(receipt, poaDeclined);
  const attachment = contractState.document_sha256 ? {
    filename: confirmationFilename(contractNumber),
    content: "",
    contentType: "application/pdf",
  } : buildAgreementPdfAttachment({
    companyName: company.legalName,
    brandName: company.name,
    organizationNumber: company.organizationNumber,
    companyAddress: company.postalAddress,
    companySupportEmail: company.supportEmail,
    companyPhone: company.phone,
    companyWebsite: company.website,
    legalFooter: company.legalFooter,
    customerName,
    customerEmail,
    customerNumber,
    contractNumber,
    contractName: receipt.contract_name,
    contractType: receipt.contract_type,
    signedAt: receipt.signed_at,
    startsAt: receipt.starts_at,
    withdrawalDeadline,
    offerReference: receipt.offer_reference,
    contractPublicationVersionId: receipt.contract_publication_version_id,
    pricePlanVersionId: receipt.price_plan_version_id,
    legalBundleVersionId: receipt.legal_bundle_version_id,
    tenantSnapshotSha256:
      contractState.tenant_communication_snapshot_sha256 ?? company.snapshotSha256,
    evidenceId: `signature-request:${receipt.request_id}`,
    priceLines: frozenPriceLines(receipt.pricing_snapshot),
    meteringMethod: acceptedMeteringMethodLabel(basis.signed),
    monthlyFeeSek: price.monthlyFeeSek,
    invoiceFeeSek: price.invoiceFeeSek,
    spotMarkupOrePerKwh: price.spotMarkupOrePerKwh,
    fixedPriceOrePerKwh: price.fixedPriceOrePerKwh,
    variableFeeOrePerKwh: price.variableFeeOrePerKwh,
    bindingMonths: price.bindingMonths,
    noticeMonths: price.noticeMonths,
    noticeDays: price.noticeDays,
    legalVersions,
    powerOfAttorneyDeclined: poaDeclined && receipt.legal_versions.some(row => (row.module_key ?? row.type) === 'power_of_attorney'),
    signatureSnapshotSha256: receipt.signature_snapshot_sha256,
  });
  let pdfBuffer: Buffer;
  if (contractState.document_sha256) {
    const boundDocument = await supabaseService
      .from("customer_contract_documents")
      .select("*")
      .eq("company_id", receipt.company_id)
      .eq("customer_contract_id", receipt.contract_id)
      .eq("document_type", "signed_contract_pdf")
      .eq("document_sha256", contractState.document_sha256)
      .eq("storage_bucket", CUSTOMER_CONTRACT_DOCUMENT_BUCKET)
      .eq("mime_type", "application/pdf")
      .not("archived_at", "is", null)
      .not("verified_at", "is", null)
      .maybeSingle();
    if (boundDocument.error) throw boundDocument.error;
    if (!boundDocument.data) throw new Error("signed_contract_document_binding_missing");
    pdfBuffer = await downloadAndVerifyCustomerContractDocument(boundDocument.data as CustomerContractDocumentRow);
    attachment.content = pdfBuffer.toString("base64");
  } else {
    pdfBuffer = Buffer.from(attachment.content, "base64");
  }
  const documentSha256 = createHash("sha256").update(pdfBuffer).digest("hex");
  if (!contractState.document_sha256) await archiveSignedCustomerContractPdf({
    companyId: receipt.company_id,
    customerContractId: receipt.contract_id,
    pdfBuffer,
    mimeType: attachment.contentType,
    documentSha256,
    generationSnapshot: {
      schema: "gridex_signed_contract_document_v1",
      signature_request_id: receipt.request_id,
      contract_id: receipt.contract_id,
      contract_number: contractNumber,
      signed_at: receipt.signed_at,
      offer_reference: receipt.offer_reference,
      contract_publication_version_id: receipt.contract_publication_version_id,
      price_plan_version_id: receipt.price_plan_version_id,
      legal_bundle_version_id: receipt.legal_bundle_version_id,
      pricing_snapshot_sha256: receipt.pricing_snapshot_sha256,
      signature_snapshot_sha256: receipt.signature_snapshot_sha256,
      tenant_communication_snapshot_sha256:
        contractState.tenant_communication_snapshot_sha256 ?? company.snapshotSha256,
      legal_document_ids: legalVersions.map((version) => version.id),
    },
  });

  if (
    contractState.document_sha256 &&
    contractState.document_sha256 !== documentSha256
  ) {
    throw new Error("signed_contract_document_hash_conflict");
  }
  if (!contractState.document_sha256) {
    const bindDocument = await supabaseService
      .from("customer_contracts")
      .update({ document_sha256: documentSha256 })
      .eq("id", receipt.contract_id)
      .eq("company_id", receipt.company_id)
      .is("document_sha256", null)
      .select("document_sha256")
      .maybeSingle();
    if (bindDocument.error) throw bindDocument.error;
    if (bindDocument.data?.document_sha256 !== documentSha256) {
      throw new Error("signed_contract_document_binding_changed");
    }
  }
  return { attachment, documentSha256 };
}

export async function deliverSignedContractReceipt(receipt: OnlineSignatureReceipt) {
  const basis = await signedReceiptBasis(receipt);
  const { company, contractState, customerEmail, customerName, customerNumber, contractNumber, withdrawalDeadline, poaDeclined } = basis;
  // En fullmakt som inte längre gäller får inte hindra avtalet, kvittot eller informationen om ångerrätt.
  // Den bifogas inte och släpper inget byte.
  const poaAttachment = await archiveOnlineSignaturePoa(receipt, contractState.signature_snapshot).catch((error: unknown) => {
    if (error instanceof PoaNoLongerValidError) return null;
    throw error;
  });
  const cancellationDeadline = withdrawalLastDayForDisplay(withdrawalDeadline);
  const { attachment, documentSha256 } = await ensureSignedContractDocument(receipt, basis);

  if (poaAttachment) await wakeSignedSwitch(receipt);

  const variables = {
    customer_name: customerName,
    customer_email: customerEmail,
    customer_number: customerNumber,
    company_name: company.name,
    contract_name: receipt.contract_name,
    contract_number: contractNumber,
    contract_type: receipt.contract_type,
    signed_at: receipt.signed_at,
    offer_reference: receipt.offer_reference,
    price_summary: frozenPriceSummary(receipt.pricing_snapshot),
    legal_versions_summary: legalVersionsSummary(receipt, poaDeclined),
    agreement_pdf_note:
      "En PDF med den frysta avtals-, pris-, juridik- och bevisinformationen bifogas detta mejl.",
    start_date: contractStartDateForEmail(receipt.starts_at),
    support_email: company.supportEmail ?? company.replyTo ?? '',
    cancellation_deadline: cancellationDeadline,
    portal_url: company.portalUrl ?? getBaseAppUrl(),
  };

  const confirmation = await sendCompanyEmail({
    companyId: receipt.company_id,
    customerId: receipt.customer_id,
    eventKey: "contract.confirmation_sent",
    templateKey: "contract.confirmation_sent",
    to: customerEmail,
    legalOrCritical: true,
    idempotencyKey: `online_signature:${receipt.request_id}:confirmation`,
    variables,
    attachments: [attachment, ...(poaAttachment ? [poaAttachment] : [])],
    metadata: {
      contract_id: receipt.contract_id,
      customer_number: customerNumber,
      signature_request_id: receipt.request_id,
      pricing_snapshot_sha256: receipt.pricing_snapshot_sha256,
      signature_snapshot_sha256: receipt.signature_snapshot_sha256,
      document_sha256: documentSha256,
      contract_publication_version_id: receipt.contract_publication_version_id,
      price_plan_version_id: receipt.price_plan_version_id,
      legal_bundle_version_id: receipt.legal_bundle_version_id,
      source: "canonical_online_signature",
    },
  });
  // The withdrawal information is a legal notice of its own: it is queued even
  // when the confirmation could not be, and a retry repeats neither (stable
  // idempotency keys). The delivery's last_error names every email that failed.
  let coolingOffFailed = false;
  if (withdrawalDeadline) {
    const coolingOff = await sendCompanyEmail({
      companyId: receipt.company_id,
      customerId: receipt.customer_id,
      eventKey: "contract.cooling_off_sent",
      templateKey: "contract.cooling_off_sent",
      to: customerEmail,
      legalOrCritical: true,
      idempotencyKey: `online_signature:${receipt.request_id}:cooling_off`,
      variables,
      metadata: {
        contract_id: receipt.contract_id,
        customer_number: customerNumber,
        signature_request_id: receipt.request_id,
        signature_snapshot_sha256: receipt.signature_snapshot_sha256,
        source: "canonical_online_signature",
      },
    });
    coolingOffFailed = !coolingOff.ok;
  }
  if (!confirmation.ok) {
    throw new Error(coolingOffFailed
      ? "signed_contract_confirmation_and_cooling_off_queue_failed"
      : "signed_contract_confirmation_queue_failed");
  }
  if (coolingOffFailed) {
    throw new Error("signed_contract_cooling_off_queue_failed");
  }

  return { documentSha256, confirmationQueued: true };
}

// NY.12: the signing link determines the full scope. Recheck the version
// before signing while the contract is still eligible for an offer.
async function requestedEarlyStart(pending: OnlineSignatureReceipt, version?: number | null) {
  if (!version || !Number.isSafeInteger(version) || version < 1 ||
      !pending.legal_versions.some(row => hasWithdrawalInformation(row.module_key ?? row.type)) ||
      pending.signed_at || pending.used_at || pending.already_signed) return null;
  const scope = { companyId: pending.company_id, customerId: pending.customer_id, contractId: pending.contract_id };
  const wait = await getNewBusinessWait({ ...scope, action: "contract_sign" });
  if (wait.waiting?.requestKey === pending.request_id) return null;
  const offer = await getEarlyStartOffer(scope);
  if (!offer?.text.trim() || offer.version !== version) return null;
  return { ...scope, source: "signing" as const, reference: pending.request_id, version };
}

export async function finalizeOnlineContractSignature(input: {
  token: string;
  ipAddress?: string | null;
  userAgent?: string | null;
  powerOfAttorneyAccepted?: boolean;
  powerOfAttorneyTermsVersion?: string | null;
  dynamicPriceConsentAccepted?: boolean;
  dynamicPriceRiskVersion?: string | null;
  switchStartBasis?: string;
  earlyStartVersion?: number | null;
  orderConfirmation?: unknown;
  requestedMeteringMethod?: 'Z03' | 'Z04' | null;
  companySigner?: { name: string; role: string; confirmed: boolean } | null;
}) {
  // G2-DYNPRIS-SAMTYCKE: avtal med dynamiskt pris signeras bara efter särskilt
  // samtycke; samtycket sparas före signaturen.
  const pending = await loadOnlineSignatureReceipt(input.token);
  if (!pending?.signed_at && pending?.switchStart?.basis !== input.switchStartBasis) {
    throw new Error("signature_switch_date_unconfirmed");
  }
  if (pending.switchStart && calculateEarliestSwitchStartDate({
    requestType: 'switch', requestedStartDate: pending.switchStart.day,
  }).effectiveStartDate !== pending.switchStart.day) {
    throw new Error("signature_switch_date_unconfirmed");
  }
  const confirmed = pending?.order_terms ? confirmOrder(pending.order_terms, input.orderConfirmation) : null;
  if (pending?.order_terms && !confirmed) throw new Error("order_confirmation_invalid");
  if (pending && !pending.signed_at) {
    await ensureDynamicPriceConsentForSigning({
      companyId: pending.company_id, customerId: pending.customer_id, contractId: pending.contract_id,
      contractType: pending.consent_contract_type ?? dynamicPriceContractType(pending.contract_type, pending.pricing_snapshot), accepted: input.dynamicPriceConsentAccepted === true,
      riskInformationVersion: input.dynamicPriceRiskVersion ?? null,
      basis: { signatureRequestId: pending.request_id, pricingSnapshotSha256: pending.pricing_snapshot_sha256 },
      today: new Intl.DateTimeFormat("sv-SE", { timeZone: "Europe/Stockholm" }).format(new Date()),
    });
  }
  if (pending && !pending.signed_at && input.powerOfAttorneyAccepted === true) {
    // A previous attempt can have saved its statement without completing the signature.
    const customer = await tenantSelect(pending.company_id, 'customers', 'customer_type').eq('id', pending.customer_id).maybeSingle();
    if (customer.error) throw customer.error;
    if (!customer.data) throw new Error('poa_product_scope_invalid');
    await confirmCurrentCompanySigner(hashOnlineSignatureToken(input.token),
      isOrganizationCustomer((customer.data as { customer_type: string | null }).customer_type), input.companySigner);
  }
  const earlyStart = await requestedEarlyStart(pending, input.earlyStartVersion).catch(() => null);
  const args = {
      p_token_hash: hashOnlineSignatureToken(input.token),
      p_signed_ip_hash: evidenceIpHash(input.ipAddress),
      p_signed_user_agent: input.userAgent?.slice(0, 1000) ?? null,
      p_signer_ip: input.ipAddress ?? null,
      p_poa_accepted: input.powerOfAttorneyAccepted === true,
      p_poa_scopes: input.powerOfAttorneyAccepted === true ? ONLINE_POA_SCOPES : [],
      p_poa_terms_version: input.powerOfAttorneyTermsVersion ?? null,
  };
  const method = pending && !pending.signed_at ? signedMeteringMethod(pending, input.requestedMeteringMethod) : input.requestedMeteringMethod;
  // An internal offer always takes v4. The server contributes the exact reviewed
  // source only after the submitted display digest matched this receipt.
  const order = pending.switchStart ? {
    ...confirmed, switch_review: { review: pending.switchStart.review, early_version: earlyStart?.version ?? null },
  } : confirmed;
  const { data, error } = order
    ? await supabaseService.rpc("gridex_finalize_customer_contract_signature_v4", {
        ...args, p_requested_method: method ?? null, p_order_confirmation: order,
      })
    : method === 'Z03' || method === 'Z04'
    ? await supabaseService.rpc("gridex_finalize_customer_contract_signature_v3", { ...args, p_requested_method: method })
    : await supabaseService.rpc("gridex_finalize_customer_contract_signature_v2", args);
  if (error) throw error;
  // NY.68: the approval is saved, but the agreement waits for the company's actor test.
  const result = asObject(data);
  const waiting = result.waiting === true;
  const receipt = waiting ? null : parseReceipt(data);
  if (receipt) await requireContractRecordsAvailable({ companyId: receipt.company_id, contractId: receipt.contract_id });
  // A replay of a signed contract is explicit. Concurrent approvals that
  // both observed no wait can share a waiting_id. Database uniqueness per
  // contract keeps only the first saved request in that case.
  const accepted = waiting
    ? result.action === "contract_sign" && typeof result.waiting_id === "string" && result.waiting_id.length > 0 &&
      typeof result.requested_at === "string" && Number.isFinite(Date.parse(result.requested_at))
    : result.already_signed === false && receipt?.signed_at && receipt.used_at === receipt.signed_at;
  if (earlyStart && accepted && result.request_id === pending.request_id &&
      result.company_id === pending.company_id && result.customer_id === pending.customer_id &&
      result.contract_id === pending.contract_id) {
    await recordEarlyStartRequest(earlyStart).catch(() => false);
  }
  if (!receipt) return { waiting: true as const };

  // The signing transaction already created a pending delivery continuation
  // (F27). Attempt it now; a failure stays pending for the retry worker and
  // never undoes or repeats the signature.
  const delivery = await attemptContractConfirmationDelivery(receipt, deliverSignedContractReceipt);
  if (delivery.error) {
    console.error("[online signature] post-sign receipt delivery failed", {
      contractId: receipt.contract_id,
      requestId: receipt.request_id,
      error: delivery.error,
    });
  }

  return { waiting: false as const, receipt, deliveryError: delivery.error, confirmationState: delivery.state };
}

async function loadSignedReceipt(item: { companyId: string; signatureRequestId: string }) {
  const request = await supabaseService
    .from("customer_contract_signature_requests")
    .select("token_hash,used_at")
    .eq("id", item.signatureRequestId)
    .eq("company_id", item.companyId)
    .maybeSingle();
  if (request.error) throw request.error;
  if (!request.data?.used_at) throw new Error("signature_request_not_signed");
  const receiptResult = await supabaseService.rpc(
    "gridex_get_customer_contract_signature_receipt_v1",
    { p_token_hash: request.data.token_hash },
  );
  if (receiptResult.error) throw receiptResult.error;
  const receipt = parseReceipt(receiptResult.data);
  if (receipt.company_id !== item.companyId || receipt.request_id !== item.signatureRequestId) {
    throw new Error("signature_receipt_owner_mismatch");
  }
  return receipt;
}

const MISSING_CONTRACT_PDF = 'Avtalet är signerat, men avtalets PDF kunde inte skapas. Leverantörsbytet väntar tills den finns. Öppna avtalet på kundkortet och kontrollera underlaget. Systemet försöker igen automatiskt.';

/**
 * PROD-183: ett kvitto som slutat försöka får inte lämna avtalet utan PDF, för bytet väntar på den.
 * Går det ändå inte får personalen en uppgift på kunden.
 */
export async function recoverMissingSignedContractDocuments(limit = 20) {
  const missing = await listFailedConfirmationsWithoutDocument();
  // Raderna turas om, så att ett underlag som aldrig går att läsa inte hindrar de andra.
  const start = missing.length > limit ? (Math.floor(Date.now() / 60_000) * limit) % missing.length : 0;
  const batch = [...missing.slice(start), ...missing.slice(0, start)].slice(0, limit);
  const results: Array<{ contractId: string; state: 'archived' | 'task_opened' | 'task_failed' }> = [];
  for (const item of batch) {
    try {
      const receipt = await loadSignedReceipt(item);
      if (receipt.contract_id !== item.contractId) throw new Error('signature_receipt_owner_mismatch');
      await ensureSignedContractDocument(receipt, await signedReceiptBasis(receipt));
      // Databasen släpper det väntande bytet när PDF:en binds till avtalet.
      await closeStaffTask({ companyId: item.companyId, taskType: 'signed_contract_pdf_missing', eventKey: item.contractId })
        .catch(() => console.error('[contract-signing] contract_pdf_task_not_closed', { contractId: item.contractId }));
      await wakeSignedSwitch(receipt);
      results.push({ contractId: item.contractId, state: 'archived' });
    } catch {
      const opened = await openStaffTaskOnce({
        companyId: item.companyId, customerId: item.customerId, taskType: 'signed_contract_pdf_missing', eventKey: item.contractId,
        title: 'Avtalets PDF saknas', description: MISSING_CONTRACT_PDF, metadata: { contractId: item.contractId },
      }).then(() => true, () => false);
      results.push({ contractId: item.contractId, state: opened ? 'task_opened' : 'task_failed' });
    }
  }
  return { processed: results.length, results };
}

/**
 * Retries pending signed-contract confirmations without signing again (F27).
 * Every row is isolated: a broken row records its own failure and never
 * stops the remaining rows or the rest of the cron.
 */
export async function processPendingContractConfirmations(limit = 20) {
  // Separate durable POA scan also recovers rows whose confirmation has already
  // exhausted its retries; no later request supplies replacement consent/IP.
  const poaRecovery = await recoverPendingOnlineSignaturePoas(limit).catch(() => {
    // An unavailable archive scan must not stop unrelated contract-only
    // confirmations. New POA receipts still enforce their archive gate below.
    console.error('[contract-signing] poa_archive_recovery_unavailable');
    return { processed: 0, results: [], error: 'poa_archive_recovery_unavailable' };
  });
  const due = await listDueContractConfirmations(limit);
  const results: Array<{ signatureRequestId: string; state: string; error: string | null }> = [];
  const documentRecovery = await recoverMissingSignedContractDocuments(limit).catch(() => {
    console.error('[contract-signing] contract_document_recovery_unavailable');
    return { processed: 0, results: [], error: 'contract_document_recovery_unavailable' };
  });
  for (const item of due) {
    const ref = { company_id: item.companyId, request_id: item.signatureRequestId };
    try {
      const receipt = await loadSignedReceipt(item);
      const delivery = await attemptContractConfirmationDelivery(receipt, deliverSignedContractReceipt);
      results.push({ signatureRequestId: item.signatureRequestId, state: delivery.state, error: delivery.error });
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error);
      await recordContractConfirmationFailure(ref, item.attempts, message);
      results.push({ signatureRequestId: item.signatureRequestId, state: "error", error: message });
    }
  }
  return { processed: results.length, results, poaRecovery, documentRecovery };
}
