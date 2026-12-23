import { numberText } from '@/lib/customer-contracts/numberText';
import { passedSigningDate } from '@/lib/customer-contracts/signingDates';
import { requireFrozenFeesForSigning } from "@/lib/customer-contracts/frozenFeeGate";
import { contractQuarterHourPriceConsentRequirement, DYNAMIC_PRICE_RISK_VERSION, ensureDynamicPriceConsentForSigning, readQuarterHourPriceConsentEvidence } from "@/lib/customer-legal/dynamicPriceConsent";
import { contractStartDateForEmail } from "@/lib/email/contractStartDate";
import { tenantSelect, tenantUpdate } from '@/lib/supabase/tenantQuery';
import { tenantDb } from '@/lib/supabase/tenantDb';
import "server-only";
import { requireContractRecordsAvailable } from '@/lib/ediel/retention/customerRecordClasses';

import { attemptContractConfirmationDelivery, listDueContractConfirmations, recordContractConfirmationFailure } from "./confirmationDelivery";
import { createHash, createHmac, randomBytes } from "node:crypto";
import { getBaseAppUrl } from "@/lib/auth/urls";
import { agreementLegalSections, renderAgreementPdfAttachment, type AgreementPdfLegalVersion, type PowerOfAttorneyChoice } from "@/lib/customer-contracts/agreementPdf";
import { contractBillingEndText, contractConfirmationPdfNote, withdrawalRightText, type ContractWithdrawalRight, type QuarterHourPriceConsentDocument } from "@/lib/customer-contracts/contractDocumentTerms";
import { storedPoaScopes } from "@/lib/customers/poaPurposes";
import { archiveSignedCustomerContractPdf, downloadAndVerifyCustomerContractDocument, CUSTOMER_CONTRACT_DOCUMENT_BUCKET, type CustomerContractDocumentRow } from "@/lib/customer-contracts/documents";
import { sendCompanyEmail } from "@/lib/email/sendCompanyEmail";
import type { EmailAttachment } from "@/lib/email/providers/types";
import { getEffectiveSender } from "@/lib/email/companyEmailSettings";
import { getCompanyEmailTemplate, legalVersionsSummaryWithPriceConsent, SIGNED_CONTRACT_CONFIRMATION_DOCUMENT_NOTE, SIGNED_CONTRACT_DELIVERY_TEMPLATE_KEYS } from "@/lib/email/emailTemplates";
import { renderEmailTemplate } from "@/lib/email/templateRenderer";
import { sendContractSignatureEmailNow } from "@/lib/email/emailOutbox";
import { getSupabaseServiceEnv } from "@/lib/env/supabaseServer";
import { supabaseService } from "@/lib/supabase/service";
import { withdrawalLastDay, withdrawalLastDayForDisplay } from "@/lib/time/withdrawalDeadline";
import { databaseRefusal, DatabaseRefusalError } from '@/lib/errors/databaseRefusals';
import { salesChannelErrorFrom, withTelephoneSalesNotice, type SigningSalesChannel } from "./salesChannel";
import { telephoneOfferAttachments } from "./telephoneOffer";
import { ContractTermsError, signedContractTermsAttachment, termsAttachmentNote } from "./frozenContractTerms";
import { frozenPriceLines, frozenPriceSummary, priceCustomerKind, pricingFacts, type FrozenPriceTextOptions } from "./customerPriceText";
import { companyEmailContext } from "@/lib/website/customerApplicationCommunication";
import { customerFacingSupportEmail, customerSupportContactText } from '@/lib/tenant/customerFacingSupport';
import { ensurePoaPdfArchive } from '@/lib/customers/poaDocuments';
import { poaArchiveFailureIssue } from '@/lib/customer-operations/manualGridOwnerSendGuards';
import { withdrawalInformationMail } from '@/lib/customer-legal/withdrawalLinks';
import { customerWithdrawalRight, readEarlyStartChoice, recordSigningEarlyStartChoice } from '@/lib/customer-legal/portalWithdrawal';
import { poaMailEvidenceFingerprint, poaMailEvidenceIssues } from '@/lib/email/poaMailEvidence';
import { normalizePoaValidityChoice, poaValidityErrorMessage, storedPoaValidityChoice, type PoaValidityChoice, type PoaValidityInput } from '@/lib/customers/poaValidity';
import { renderContractDocumentPdf } from '@/lib/contract-documents/pdf';
import type { RenderedContractDocument } from '@/lib/contract-documents/render';
import { ContractTemplateSendBlockedError, loadOnlineSignatureContractDocument, loadSignatureRequestContractDocument, prepareContractTemplateDocument } from './contractTemplateSigning';
import type { ContractSendFacility, ContractSendFacilityValues } from './contractSendFacility';
import { signedTemplateCheckboxStates, templateContractPdfNote, templateSignatureEvidence, templateSigningChoices, TemplateSigningChoiceError, TEMPLATE_DOCUMENT_CHANGED_TEXT } from './templateSigningChoices';

export { ContractTemplateSendBlockedError };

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
  legal_versions: Array<Record<string, unknown>>;
  legal_bundle_version_id: string;
  contract_publication_version_id: string;
  price_plan_version_id: string;
  signature_snapshot_sha256: string | null;
  withdrawal_deadline_at?: string | null;
  already_signed?: boolean;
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

// Customer-facing text leaves out the removed invoice fee (owner 2026-12-19).
export { frozenPriceSummary } from "./customerPriceText";

function legalVersionsForPdf(receipt: OnlineSignatureReceipt) {
  return receipt.legal_versions.map((raw, index) => {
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

type SigningLegalChoices = {
  shown: AgreementPdfLegalVersion[];
  powerOfAttorney: PowerOfAttorneyChoice;
  powerOfAttorneyId: string | null;
};

/**
 * The customer's receipt is built from proven choices only. Every bundle
 * document was shown; the frozen signature snapshot names the fullmakt only
 * when the customer ticked it, and the archive step has already verified the
 * mandate the signing created (`poaVerified`). An unticked optional fullmakt
 * stays "not given" even though its text was shown.
 */
function signingLegalChoices(
  shown: AgreementPdfLegalVersion[],
  signatureSnapshot: Record<string, unknown>,
  poaVerified: boolean,
): SigningLegalChoices {
  const powerOfAttorneyId = optionalString(asObject(asObject(signatureSnapshot).power_of_attorney_snapshot).power_of_attorney_id);
  if (powerOfAttorneyId) {
    // Never describe a ticked fullmakt as declined, nor an unverified one as given.
    if (!poaVerified) throw new Error("signed_contract_poa_receipt_unverified");
    return { shown, powerOfAttorney: "given", powerOfAttorneyId };
  }
  const offered = shown.some((version) => version.type.trim().toLowerCase() === "power_of_attorney");
  return { shown, powerOfAttorney: offered ? "not_given" : "not_offered", powerOfAttorneyId: null };
}

function legalVersionsSummary(choices: SigningLegalChoices): string {
  const sections = agreementLegalSections(choices.shown, choices.powerOfAttorney);
  const list = (versions: AgreementPdfLegalVersion[]) =>
    versions.map((version) => `${version.title} v${version.version}`).join(", ");
  const poa = sections.powerOfAttorney;
  // No trailing period: the templates add their own after the variable.
  return [
    sections.accepted.length > 0 ? `Godkända villkor: ${list(sections.accepted)}` : null,
    sections.information.length > 0 ? `Information: ${list(sections.information)}` : null,
    poa?.choice === "given"
      ? (poa.document ? `Fullmakt lämnad: ${list([poa.document])}` : "Fullmakt lämnad")
      : poa ? "Ingen fullmakt lämnad" : null,
  ].filter(Boolean).join(". ");
}

function receiptLegalChoicesSnapshot(choices: SigningLegalChoices) {
  const sections = agreementLegalSections(choices.shown, choices.powerOfAttorney);
  return {
    schema: "gridex_signing_receipt_legal_choices_v1",
    shown_document_ids: choices.shown.map((version) => version.id),
    accepted_document_ids: sections.accepted.map((version) => version.id),
    information_document_ids: sections.information.map((version) => version.id),
    power_of_attorney: {
      choice: choices.powerOfAttorney,
      document_id: sections.powerOfAttorney?.document?.id ?? null,
      power_of_attorney_id: choices.powerOfAttorneyId,
    },
  };
}

/** A queueing call that throws has the same outcome as ok:false: not queued. */
async function legalEmailQueued(send: () => Promise<{ ok: boolean }>): Promise<boolean> {
  try {
    return (await send()).ok === true;
  } catch {
    return false;
  }
}

export function hashOnlineSignatureToken(token: string): string {
  const normalized = token.trim().toLowerCase();
  if (!SIGNATURE_TOKEN_PATTERN.test(normalized)) {
    throw new Error("online_signature_token_invalid");
  }
  return createHash("sha256").update(normalized, "utf8").digest("hex");
}

/**
 * The key of the signing-evidence HMAC (6B). Production requires its own
 * SIGNATURE_EVIDENCE_SECRET: falling back to the service-role key would make
 * every stored hash unverifiable after a key rotation. Other environments keep
 * the fallback so local and native test stacks run without extra setup.
 */
export function signatureEvidenceSecret(env: Record<string, string | undefined> = process.env): string {
  const secret = env.SIGNATURE_EVIDENCE_SECRET?.trim();
  if (isProductionEvidenceEnv(env)) {
    // Same rule as lib/security/signatureEvidence.ts: at least 32 characters.
    if (secret && secret.length >= MIN_EVIDENCE_SECRET_LENGTH) return secret;
    throw new Error('signature_evidence_secret_missing');
  }
  if (secret) return secret;
  return getSupabaseServiceEnv().serviceRoleKey;
}

const MIN_EVIDENCE_SECRET_LENGTH = 32;
function isProductionEvidenceEnv(env: Record<string, string | undefined>) {
  return env.VERCEL_ENV?.trim().toLowerCase() === 'production';
}

/**
 * 6B: production refuses signing without its own evidence secret, also when
 * the request carries no IP, and before any consent or choice is stored.
 */
export function assertSignatureEvidenceReady(env: Record<string, string | undefined> = process.env): void {
  if (isProductionEvidenceEnv(env)) signatureEvidenceSecret(env);
}

/**
 * HMAC of the client IP for evidence. Shared by signing and approvals. The
 * contract and the fullmakt also keep the raw IP as evidence (6B); this hash
 * is stored next to it.
 */
export function evidenceIpHash(ipAddress: string | null | undefined): string | null {
  const ip = ipAddress?.trim();
  if (!ip) return null;
  const secret = signatureEvidenceSecret();
  return createHmac("sha256", secret).update(ip, "utf8").digest("hex");
}

function signingUrl(token: string): string {
  return `${getBaseAppUrl('signing')}/sign/contract/${token}`;
}

/** Safe diagnostics: never log raw database details, tokens or client values. */
export function onlineSignatureFailureCode(error: unknown): string {
  const message = error instanceof Error ? error.message : asObject(error).message;
  if (message === 'starts_at is required when status is signed, active, or terminated') return 'delivery_start_date_required';
  const known = ['signature_link_expired', 'signature_link_revoked', 'signature_exact_locked_chain_invalid', 'signature_evidence_secret_missing', 'signature_contract_end_date_passed'];
  return typeof message === 'string' && known.includes(message) ? message : 'signature_finalization_failed';
}

/** The default signing invitation (AVT-095: names the binding button and the payment obligation). */
export const SIGNATURE_REQUEST_TEMPLATE_DEFAULT = {
  name: "Online-signering av elavtal",
  subject: "Signera ditt avtal hos {{company_name}}",
  body_html:
    "<p>Hej {{customer_name}},</p><p>Ditt avtal {{contract_name}} är redo att signeras hos {{company_name}}.</p><p>Avtalsnummer: {{contract_number}}.</p><p><a href=\"{{portal_url}}\">Öppna avtalet och signera online</a></p><p>På sidan ser du den frysta pris- och villkorsversionen. För att teckna avtalet trycker du på knappen <strong>Teckna elavtal med betalningsskyldighet</strong>. Då ingår du ett avtal som innebär att du betalar för elen enligt priset och villkoren på sidan.</p><p>Har du frågor når du oss på {{support_email}}.</p>",
  body_text:
    "Hej {{customer_name}}, ditt avtal {{contract_name}} hos {{company_name}} är redo att signeras. Avtalsnummer: {{contract_number}}. Öppna {{portal_url}} och tryck Teckna elavtal med betalningsskyldighet. Då ingår du ett avtal som innebär att du betalar för elen enligt priset och villkoren på sidan. Frågor: {{support_email}}.",
} as const;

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
    ...SIGNATURE_REQUEST_TEMPLATE_DEFAULT,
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
  return {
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
  return receipt;
}

export async function sendOnlineContractSignatureRequest(input: {
  companyId: string;
  customerId: string;
  contractId: string;
  recipientEmail: string;
  channel?: OnlineSignatureChannel;
  expiresInHours?: number;
  command?: { id: string; expectedRequestId: string | null };
  /** Staff choice of fullmakt validity; none = signing day and 12 months. Frozen on the request. */
  poaValidity?: PoaValidityInput | null;
  /**
   * Facility values staff entered or confirmed when sending (plan §11 seam). They are printed in
   * the frozen contract document; the result's `facility` lists what differs from the site.
   */
  facility?: ContractSendFacilityValues | null;
  /** N37: how the contract was sold; a company call puts the notice of lag 2005:59 2 kap. 3 a § in the mail. */
  salesChannel?: SigningSalesChannel | null;
} & (
  | { actorUserId: string; apiClientId?: undefined }
  /** A contract from the website or the partner API: no staff member sends the link (20261224990000). */
  | { apiClientId: string; actorUserId?: undefined }
)) {
  await requireContractRecordsAvailable({ companyId: input.companyId, contractId: input.contractId });
  // Throws a Swedish staff message for an invalid choice; the database checks it again.
  const poaValidity = normalizePoaValidityChoice(input.poaValidity);
  // v3 = v2 plus the filled contract template frozen on the inserted request (20261224770000);
  // v4 = v3 plus the whole offer as PDFs on the mail after a sales call by staff (20261224931000).
  const commandName = input.apiClientId
    ? 'gridex_queue_customer_contract_signature_command_api_v1' as const
    : 'gridex_queue_customer_contract_signature_command_v3' as const;
  const rpc = supabaseService.rpc.bind(supabaseService) as unknown as (
    name: typeof commandName | 'gridex_queue_customer_contract_signature_command_v4',
    args: Record<string, unknown>,
  ) => PromiseLike<{ data: unknown; error: { message?: string } | null }>;
  const args = {
    p_company_id: input.companyId,
    p_customer_id: input.customerId,
    p_contract_id: input.contractId,
    ...(input.apiClientId ? { p_api_client_id: input.apiClientId } : { p_actor_user_id: input.actorUserId }),
    p_recipient_email: input.recipientEmail.trim().toLowerCase(),
    p_channel: input.channel ?? 'internal',
    p_expires_in_hours: Math.min(Math.max(input.expiresInHours ?? 72, 1), 336),
    p_command_id: input.command?.id ?? null,
    p_expected_request_id: input.command?.expectedRequestId ?? null,
    p_poa_validity: poaValidity,
  };
  async function command(mail: Record<string, unknown> | null, frozen: FrozenContractDocument | null = null,
    offerAttachments: EmailAttachment[] | null = null) {
    const { data, error } = await rpc(offerAttachments ? 'gridex_queue_customer_contract_signature_command_v4' : commandName, {
      ...args, p_mail: mail,
      p_contract_document: frozen?.document ?? null,
      p_expected_contract_updated_at: frozen?.expectedContractUpdatedAt ?? null,
      ...(offerAttachments ? { p_offer_attachments: offerAttachments } : {}),
    });
    const salesError = error ? salesChannelErrorFrom(error) : null;
    if (salesError) throw salesError;
    const validityMessage = poaValidityErrorMessage(error?.message);
    if (validityMessage) throw new Error(validityMessage);
    const documentMessage = contractDocumentQueueErrorMessage(error?.message);
    if (documentMessage) throw new Error(documentMessage);
    if (error?.message === 'signature_command_stale' || error?.message === 'signature_command_scope_conflict') {
      throw new Error('Signeringsläget har ändrats. Ladda om sidan innan du skapar en ny länk.');
    }
    const refusal = databaseRefusal(error);
    if (refusal) throw new DatabaseRefusalError(refusal, error);
    if (error) throw new Error('Signeringslänkens läge kunde inte bekräftas. Kontrollera befintliga länkar och utskick innan du skapar en ny länk.');
    return data;
  }

  let data = await command(null);
  let frozen: FrozenContractDocument | null = null;
  let facility: ContractSendFacility | null = null;
  if (data === null) {
    await requireFrozenFeesForSigning(input);
    // A published template for the contract's product and customer kind is filled and frozen on
    // the new request; without one the existing flow is unchanged. Missing values block the send.
    const prepared = await prepareContractTemplateDocument({
      companyId: input.companyId, contractId: input.contractId, poaValidity, facility: input.facility ?? null,
    });
    if (prepared.status === 'missing_values') throw new ContractTemplateSendBlockedError(prepared.missing);
    frozen = prepared.status === 'ready'
      ? { document: prepared.document, expectedContractUpdatedAt: prepared.expectedContractUpdatedAt }
      : null;
    facility = prepared.status === 'ready' ? prepared.facility : null;
    const url = signingUrl(randomBytes(32).toString('hex'));
    const [company, customerResult, contractResult, sender] = await Promise.all([
      companyEmailContext(input.companyId, input.contractId),
      supabaseService.from('customers').select('full_name,company_name,first_name,last_name,customer_number')
        .eq('id', input.customerId).eq('company_id', input.companyId).single(),
      supabaseService.from('customer_contracts').select('contract_name,contract_number')
        .eq('id', input.contractId).eq('company_id', input.companyId).eq('customer_id', input.customerId).single(),
      getEffectiveSender(input.companyId, { legalOrCritical: true, requireSendReady: true }).catch((error: unknown) => {
        // Owner decision: customer mail only from the company's verified domain. Nothing is created.
        if (isVerifiedSenderHeld(error)) throw new Error(SIGNATURE_SENDER_HELD_MESSAGE);
        throw error;
      }),
    ]);
    if (customerResult.error) throw customerResult.error;
    if (contractResult.error) throw contractResult.error;
    await ensureSignatureRequestTemplate(input.companyId);
    const template = await getCompanyEmailTemplate(input.companyId, SIGNATURE_TEMPLATE_KEY);
    if (!template) throw new Error('signature_request_email_template_missing');

    const customer = customerResult.data;
    const contract = contractResult.data;
    const customerName = customer.full_name ?? customer.company_name ?? [customer.first_name, customer.last_name].filter(Boolean).join(' ');
    const rendered = withTelephoneSalesNotice(renderEmailTemplate(template, {
      customer_name: customerName || args.p_recipient_email,
      customer_number: customer.customer_number ?? '',
      company_name: company.name,
      contract_name: contract.contract_name,
      contract_number: numberText(contract.contract_number),
      portal_url: url,
      support_email: customerSupportContactText(customerFacingSupportEmail({
        companyContacts: [company.supportEmail, company.replyTo], recipientEmails: [args.p_recipient_email],
      }), company.name),
    }, { eventKey: SIGNATURE_EVENT_KEY }), input.salesChannel);
    // Lag 2005:59 2 kap. 3 a §: after a sales call the mail is the whole offer. No PDF, no offer.
    const offerAttachments = await telephoneOfferAttachments({
      companyId: input.companyId, customerId: input.customerId, contractId: input.contractId,
      companyName: company.legalName, customerName: customerName || args.p_recipient_email,
      contractName: contract.contract_name, contractNumber: numberText(contract.contract_number),
      contractDocument: frozen?.document ?? null, salesChannel: input.salesChannel,
    });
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
      template_version: String(template.updated_at ?? template.created_at ?? ''),
      contract_name: contract.contract_name,
      contract_number: contract.contract_number,
      customer_number: customer.customer_number,
      branding_snapshot: branding,
      sender_snapshot: { from: sender.from, sender_email: sender.senderEmail, reply_to: sender.replyTo ?? null,
        mode: sender.mode, domain_verified_at: sender.domainVerifiedAt ?? null },
      template_snapshot: { template_id: template.id, template_key: template.template_key, template_name: template.name,
        subject: template.subject, body_html: template.body_html, body_text: template.body_text,
        language: template.language, updated_at: template.updated_at },
    }, frozen, offerAttachments);
  }

  const receipt = asObject(data);
  const request = parseSignatureRequestResult(receipt.request);
  const communicationLogId = requiredString(receipt.communication_log_id, 'signature_command_log_missing');
  if (!request.ok || request.company_id !== input.companyId || request.customer_id !== input.customerId ||
    request.contract_id !== input.contractId || request.recipient_email !== args.p_recipient_email ||
    request.channel !== args.p_channel || typeof receipt.replayed !== 'boolean') {
    throw new Error('signature_command_receipt_invalid');
  }
  let deliveryStatus = requiredString(receipt.delivery_status, 'signature_command_delivery_missing');
  if (!receipt.replayed && deliveryStatus === 'queued') {
    try {
      const delivery = await sendContractSignatureEmailNow({
        companyId: input.companyId, customerId: input.customerId, contractId: input.contractId,
        signatureRequestId: request.request_id, communicationLogId,
      });
      deliveryStatus = isVerifiedSenderHeld(delivery) ? 'held' : delivery.status;
    } catch (error) {
      deliveryStatus = isVerifiedSenderHeld(error) ? 'held' : 'unknown';
    }
  }
  const documentSha256 = optionalString(receipt.contract_document_sha256);
  // A new request holds exactly the rendered document; a replay returns what was frozen first.
  if (frozen && !receipt.replayed && documentSha256 !== frozen.document.documentSha256) throw new Error('signature_command_receipt_invalid');
  return {
    request, deliveryStatus,
    /** The invitation is held (not sent) until the company's sender domain is verified. */
    held: deliveryStatus === 'held',
    /** The filled contract template frozen on the request; null for the existing flow. */
    contractDocument: documentSha256
      ? { documentSha256, templateVersionId: requiredString(receipt.contract_template_version_id, 'signature_command_receipt_invalid') }
      : null,
    /**
     * Plan §11 seam: the facility values the newly frozen document prints and what differs from
     * the site (`changes`), for the write-back to customer, site and metering point. Null for the
     * existing flow and for a replayed command (its document was frozen earlier).
     */
    facility: frozen && !receipt.replayed ? facility : null,
    emailResult: { ok: true, log: { id: communicationLogId }, senderMode: optionalString(receipt.sender_mode) ?? 'unknown' },
  };
}

type FrozenContractDocument = { document: RenderedContractDocument; expectedContractUpdatedAt: string };

/** Staff message when customer mail is held until the company's sender domain is verified. */
export const SIGNATURE_SENDER_HELD_MESSAGE = 'Signeringslänken skickades inte. Kunders mejl skickas bara från bolagets verifierade avsändardomän, och den är inte verifierad ännu. Verifiera domänen i bolagets e-postinställningar och skicka sedan länken igen.';

/** A send result or error that says the mail is held for an unverified sender (never sent). */
export function isVerifiedSenderHeld(value: unknown): boolean {
  const result = asObject(value instanceof Error ? { message: value.message, code: (value as { code?: unknown }).code } : value);
  return result.held === true || result.status === 'held'
    || [result.error, result.code, result.message].some((item) => typeof item === 'string' && item.includes('verified_sender_required'));
}

/** The staff message for a refusal of the frozen contract document; null for other errors. */
function contractDocumentQueueErrorMessage(message: string | undefined): string | null {
  if (!message?.startsWith('contract_document_')) return null;
  if (message === 'contract_document_stale') return 'Avtalet ändrades medan avtalsdokumentet skapades. Ingen ny länk har skapats. Ladda om sidan och skicka länken igen.';
  if (message === 'contract_document_template_not_published') return 'Avtalsmallen har ändrats eller publicerats på nytt. Ingen ny länk har skapats. Ladda om sidan och skicka länken igen.';
  return 'Avtalsdokumentet kunde inte frysas på signeringslänken. Ingen ny länk har skapats. Ladda om sidan och försök igen.';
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

type OnlinePoaReceipt = Pick<OnlineSignatureReceipt, 'company_id' | 'customer_id' | 'contract_id' | 'request_id' | 'signed_at' | 'signature_snapshot_sha256'>;

/** Recover only original, hash-bound signing evidence. A retry has no IP input
 * and cannot create a POA or manufacture missing historical consent. */
export async function archiveOnlineSignaturePoa(receipt: OnlinePoaReceipt, persistedSignature?: Record<string, unknown>) {
  return (await archiveOnlineSignaturePoaWithValidity(receipt, persistedSignature))?.attachment ?? null;
}

type ArchivedOnlinePoa = {
  attachment: { filename: string; content: string; contentType: string };
  /** The stored validity of the fullmakt this signing created (valid_from/valid_to). */
  validity: { validFrom: string | null; validTo: string | null };
  /** The fullmakt's signed scopes; the documents list their purposes. */
  scopes: string[];
};

async function archiveOnlineSignaturePoaWithValidity(receipt: OnlinePoaReceipt, persistedSignature?: Record<string, unknown>): Promise<ArchivedOnlinePoa | null> {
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
  return {
    attachment: { filename: `fullmakt-${optionalString(poa.reference) ?? poaId}.pdf`, content: archived.pdf.toString('base64'), contentType: 'application/pdf' },
    validity: { validFrom: optionalString(poa.valid_from), validTo: optionalString(poa.valid_to) },
    scopes: storedPoaScopes(poa),
  };
}

export async function recoverPendingOnlineSignaturePoas(limit = 20) {
  // Platform cron intentionally discovers pending originals across tenants; every
  // subsequent read/write is bound to that original's company and customer.
  const pending = await supabaseService.from('powers_of_attorney').select('*').eq('source', 'ops_online_signature')
    .eq('metadata->>online_signature_archive_pending', 'true').order('updated_at', { ascending: true })
    .limit(Math.min(50, Math.max(1, limit)));
  if (pending.error) throw pending.error;
  const results: Array<{ powerOfAttorneyId: string; state: 'archived' | 'pending'; issue?: string }> = [];
  for (const value of pending.data ?? []) {
    const poa = value as Record<string, unknown>;
    const evidence = asObject(poa.evidence_payload);
    try {
      const attachment = await archiveOnlineSignaturePoa({ company_id: String(poa.company_id), customer_id: String(poa.customer_id),
        contract_id: String(poa.customer_contract_id), request_id: requiredString(evidence.signature_request_id, 'poa_request_missing'),
        signed_at: requiredString(poa.accepted_at, 'poa_original_time_missing'),
        signature_snapshot_sha256: requiredString(evidence.signature_snapshot_sha256, 'poa_original_hash_missing') });
      if (!attachment) throw new Error('poa_original_snapshot_missing');
      results.push({ powerOfAttorneyId: String(poa.id), state: 'archived' });
    } catch (error) {
      // Preserve the immutable consent and original IP. The exact operation
      // remains visibly blocked. Rotate failed rows behind other pending rows.
      // A known cause (uncertain signer identity, characters no font can draw)
      // keeps its own status and message so staff see what to resolve.
      const issue = poaArchiveFailureIssue(error);
      await tenantUpdate(String(poa.company_id), 'powers_of_attorney', {
        metadata: {
          ...asObject(poa.metadata),
          online_signature_archive_last_error: issue?.code ?? 'poa_archive_retry_pending',
          ...(issue ? { online_signature_archive_last_error_detail: issue.detail ?? null } : {}),
        },
        updated_at: new Date().toISOString(),
      }).eq('company_id', String(poa.company_id)).eq('customer_id', String(poa.customer_id))
        .eq('id', String(poa.id)).eq('updated_at', String(poa.updated_at));
      await tenantUpdate(String(poa.company_id), 'customer_operation_jobs', {
        last_error: issue
          ? `${issue.code}: ${issue.message}`.slice(0, 1000)
          : 'Fullmaktens privata PDF kunde inte verifieras. Automatiken är spärrad; granska originalunderlaget. Arkiveringen återförsöks med samma godkännande.',
        updated_at: new Date().toISOString(),
      }).eq('company_id', String(poa.company_id)).eq('customer_id', String(poa.customer_id))
        .eq('idempotency_key', `contract-signed:${poa.customer_contract_id}`).eq('job_type', 'start_supplier_switch')
        .eq('status', 'blocked').eq('review_reason_code', 'poa_archive_pending')
        .eq('payload->>online_poa_id', String(poa.id)).eq('payload->>signature_request_id', String(evidence.signature_request_id));
      results.push({ powerOfAttorneyId: String(poa.id), state: 'pending', ...(issue ? { issue: issue.code } : {}) });
    }
  }
  return { processed: results.length, results };
}

/**
 * The fullmakt validity staff froze on the signing request behind this token
 * (null: signing day and 12 months). Read through the service-role function;
 * an unreadable stored value is an error, never a silent default.
 */
export async function loadOnlineSignaturePoaValidity(token: string): Promise<PoaValidityChoice | null> {
  const rpc = supabaseService.rpc.bind(supabaseService) as unknown as (
    name: 'gridex_signature_request_poa_validity_v1', args: { p_token_hash: string },
  ) => PromiseLike<{ data: unknown; error: { message?: string } | null }>;
  const { data, error } = await rpc('gridex_signature_request_poa_validity_v1', { p_token_hash: hashOnlineSignatureToken(token) });
  if (error) throw new Error('poa_validity_read_failed');
  if (data === null || data === undefined) return null;
  const choice = storedPoaValidityChoice(data);
  if (!choice) throw new Error('poa_validity_unreadable');
  return choice;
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
  return { required: product.data.power_of_attorney_required !== false,
    available: Boolean(siteRow) && receipt.legal_versions.some(row => row.module_key === 'power_of_attorney'),
    siteAddress: siteRow ? [siteRow.street, siteRow.postal_code, siteRow.city].filter(Boolean).join(', ') : '',
    facilityId: optionalString(siteRow?.facility_id) };
}

/**
 * Who holds the withdrawal right for this signing (owner decision 2026-12-19):
 * consumer, sole trader (enskild firma) or none (AB and other companies). null
 * when the customer cannot be read; documents then fall back to the stored
 * withdrawal deadline, never to "no right".
 */
export async function readSigningWithdrawalRight(receipt: Pick<OnlineSignatureReceipt, 'company_id' | 'customer_id'>): Promise<ContractWithdrawalRight | null> {
  try {
    const { data, error } = await tenantSelect(receipt.company_id, 'customers', 'customer_type,org_number')
      .eq('company_id', receipt.company_id).eq('id', receipt.customer_id).maybeSingle();
    if (error || !data) return null;
    const customer = data as { customer_type?: string | null; org_number?: string | null };
    const holder = customerWithdrawalRight(customer);
    if (holder) return holder;
    return customer.customer_type === 'business' ? 'none' : null;
  } catch {
    return null;
  }
}

/**
 * How the mails and the agreement PDF print the price: the same VAT and price area as the
 * summary on the signing page. An unread customer gets prices including VAT, labelled as such.
 */
async function readSigningPriceOptions(receipt: Pick<OnlineSignatureReceipt, 'company_id' | 'customer_id' | 'price_area'>): Promise<FrozenPriceTextOptions> {
  let customerType: unknown = null;
  try {
    const { data, error } = await tenantSelect(receipt.company_id, 'customers', 'customer_type')
      .eq('company_id', receipt.company_id).eq('id', receipt.customer_id).maybeSingle();
    if (!error) customerType = (data as { customer_type?: unknown } | null)?.customer_type;
  } catch { /* The labelled price including VAT is always true. */ }
  return { customerKind: priceCustomerKind(customerType), priceArea: receipt.price_area };
}

/**
 * The customer-facing last withdrawal day: the stored deadline, or for a
 * holder without one (a sole trader; the signing function stores a deadline
 * for consumers only) day 14 after signing moved to a weekday.
 */
/** The frozen renewal rule; null when the snapshot does not say. */
function snapshotAutomaticRenewal(snapshot: Record<string, unknown>): boolean | null {
  const value = snapshot.automatic_renewal ?? snapshot.automaticRenewal;
  return typeof value === "boolean" ? value : null;
}

/** AVT-015: the frozen notice period in days (lib/customer-contracts/db.ts freezes notice_days). */
function snapshotNoticeDays(snapshot: Record<string, unknown>): number | null {
  const value = snapshot.notice_days ?? snapshot.noticeDays;
  return typeof value === "number" && Number.isInteger(value) && value >= 0 ? value : null;
}

function signingWithdrawalLastDay(right: ContractWithdrawalRight | null, storedDeadline: string | null | undefined, signedAt: string | null): string | null {
  if (right === 'none') return null;
  const stored = withdrawalLastDayForDisplay(storedDeadline ?? null);
  if (stored) return stored;
  return right && signedAt ? withdrawalLastDay({ acceptedAt: signedAt }) : null;
}

/**
 * What the signing page prints about the contract period, billing end and
 * withdrawal right, from the frozen receipt (the same text as the agreement
 * PDF). Before signing the early-start choice is not yet made.
 */
export async function loadSigningContractTerms(receipt: OnlineSignatureReceipt) {
  const price = pricingFacts(receipt.pricing_snapshot);
  const right = await readSigningWithdrawalRight(receipt);
  // After signing: the proven last day and early-start choice of the signed attempt.
  const choices = receipt.signed_at ? await loadSignedReceiptChoices(receipt, right).catch(() => null) : null;
  const lastDay = choices?.withdrawalLastDay ?? null;
  const withdrawal = right === null && !lastDay ? null
    : withdrawalRightText({ right: right ?? 'consumer', lastDay, earlyStartRequested: choices ? choices.earlyStartRequested : null });
  return {
    bindingMonths: price.bindingMonths,
    noticeMonths: price.noticeMonths,
    noticeDays: snapshotNoticeDays(receipt.pricing_snapshot),
    contractPeriod: contractBillingEndText({ endsAt: receipt.ends_at, bindingMonths: price.bindingMonths, noticeMonths: price.noticeMonths, noticeDays: snapshotNoticeDays(receipt.pricing_snapshot), automaticRenewal: snapshotAutomaticRenewal(receipt.pricing_snapshot) }),
    withdrawal,
  };
}

/**
 * Whether the signing page offers the early-start choice: only a customer with
 * the withdrawal right (consumer or sole trader, owner decision 2026-12-19).
 */
export async function loadSigningEarlyStartOffer(receipt: Pick<OnlineSignatureReceipt, 'company_id' | 'customer_id'>) {
  const { data, error } = await tenantSelect(receipt.company_id, 'customers', 'customer_type,org_number')
    .eq('company_id', receipt.company_id).eq('id', receipt.customer_id).maybeSingle();
  if (error) throw error;
  return { offered: customerWithdrawalRight(data as { customer_type?: string | null; org_number?: string | null } | null) !== null };
}

/**
 * What the signed receipt page shows: the documents the customer accepted, the
 * information they received, their fullmakt choice from the frozen signature
 * snapshot, and their early-start choice for this attempt. A declined fullmakt
 * is never listed as an accepted term.
 */
export async function loadSignedReceiptChoices(receipt: OnlineSignatureReceipt, knownRight?: ContractWithdrawalRight | null) {
  if (!receipt.signed_at) throw new Error('signed_receipt_not_signed');
  const right = knownRight === undefined ? await readSigningWithdrawalRight(receipt) : knownRight;
  const { data, error } = await tenantSelect(receipt.company_id, 'customer_contracts', 'signature_snapshot,withdrawal_deadline_at')
    .eq('company_id', receipt.company_id).eq('customer_id', receipt.customer_id).eq('id', receipt.contract_id).maybeSingle();
  if (error) throw error;
  const row = data as { signature_snapshot: unknown; withdrawal_deadline_at: string | null } | null;
  if (!row) throw new Error('signed_receipt_contract_scope_invalid');
  const signature = asObject(row.signature_snapshot);
  if (optionalString(signature.signature_request_id) !== receipt.request_id) throw new Error('signed_receipt_attempt_mismatch');
  const shown = legalVersionsForPdf(receipt);
  const poaId = optionalString(asObject(signature.power_of_attorney_snapshot).power_of_attorney_id);
  const offered = shown.some((version) => version.type.trim().toLowerCase() === 'power_of_attorney');
  const sections = agreementLegalSections(shown, poaId ? 'given' : offered ? 'not_given' : 'not_offered');
  // A sole trader has the right without a stored deadline (owner decision 2026-12-19).
  const withdrawalLastDay = signingWithdrawalLastDay(right, row.withdrawal_deadline_at ?? receipt.withdrawal_deadline_at ?? null, receipt.signed_at);
  const earlyStart = withdrawalLastDay
    ? await readEarlyStartChoice({ companyId: receipt.company_id, contractId: receipt.contract_id, signatureRequestId: receipt.request_id, signedAt: receipt.signed_at })
    : null;
  return {
    sections,
    withdrawalRight: right,
    withdrawalLastDay,
    earlyStartRequested: withdrawalLastDay ? earlyStart?.requested === true : null,
  };
}

type SignedOnlineSignatureReceipt = OnlineSignatureReceipt & { signed_at: string; signature_snapshot_sha256: string };

function hasSigningEvidence(receipt: OnlineSignatureReceipt): receipt is SignedOnlineSignatureReceipt {
  return Boolean(receipt.signed_at && receipt.signature_snapshot_sha256);
}

type SignedReceiptContext = {
  company: Awaited<ReturnType<typeof companyEmailContext>>;
  contractState: Awaited<ReturnType<typeof signedContractState>>;
  customerEmail: string;
  customerName: string;
  customerNumber: string;
  contractNumber: string;
  withdrawalDeadline: string | null | undefined;
  withdrawalRight: ContractWithdrawalRight | null;
  /** Customer-facing last withdrawal day (YYYY-MM-DD); null without a withdrawal right. */
  withdrawalLastDay: string | null;
  /** The same VAT and price area as the signing page's summary. */
  priceOptions: FrozenPriceTextOptions;
  /** Variables shared by every email; the three deliveries add their own. */
  variables: Record<string, string>;
};

export async function deliverSignedContractReceipt(receipt: OnlineSignatureReceipt) {
  await requireContractRecordsAvailable({ companyId: receipt.company_id, contractId: receipt.contract_id });
  if (!hasSigningEvidence(receipt)) {
    throw new Error("signed_contract_receipt_evidence_missing");
  }
  const [company, contractState, withdrawalRight, priceOptions] = await Promise.all([
    companyEmailContext(receipt.company_id, receipt.contract_id),
    signedContractState(receipt),
    readSigningWithdrawalRight(receipt),
    readSigningPriceOptions(receipt),
  ]);
  const customerEmail = requiredString(
    asObject(contractState.signature_snapshot).recipient_email,
    "signed_contract_recipient_evidence_missing",
  );
  const customerName = optionalString(
    asObject(asObject(contractState.signature_snapshot).customer_identity_snapshot).full_name,
  ) ?? receipt.customer_name;
  const customerNumber =
    numberText(receipt.customer_number);
  const contractNumber = numberText(receipt.contract_number);
  const withdrawalDeadline = contractState.withdrawal_deadline_at ?? receipt.withdrawal_deadline_at;
  const withdrawalLastDayValue = signingWithdrawalLastDay(withdrawalRight, withdrawalDeadline, receipt.signed_at);
  const context: SignedReceiptContext = {
    company, contractState, customerEmail, customerName, customerNumber, contractNumber, withdrawalDeadline,
    withdrawalRight, withdrawalLastDay: withdrawalLastDayValue, priceOptions,
    variables: {
      customer_name: customerName,
      customer_email: customerEmail,
      customer_number: customerNumber,
      company_name: company.name,
      contract_name: receipt.contract_name,
      contract_number: contractNumber,
      contract_type: receipt.contract_type,
      signed_at: receipt.signed_at,
      offer_reference: receipt.offer_reference,
      price_summary: frozenPriceSummary(receipt.pricing_snapshot, priceOptions),
      start_date: contractStartDateForEmail(receipt.starts_at),
      support_email: customerSupportContactText(customerFacingSupportEmail({
        companyContacts: [company.supportEmail, company.replyTo], recipientEmails: [customerEmail],
      }), company.name),
      cancellation_deadline: withdrawalLastDayValue ?? "",
      portal_url: company.portalUrl ?? getBaseAppUrl(),
    },
  };

  // AVT-021: the summary, the full package and the confirmation are three
  // deliveries of their own, queued in that order once the signed documents
  // are archived. The withdrawal information is a legal notice of its own: it
  // is queued even when the documents or any of the three failed, whether a
  // call returned ok:false or threw (L8), and a retry repeats no email (stable
  // idempotency keys). The delivery's last_error names every email that failed.
  let documents: SignedContractDocuments | null = null;
  let documentsError: unknown = null;
  try {
    documents = await prepareSignedContractDocuments(receipt, context);
  } catch (error) {
    documentsError = error;
  }
  const failed: SignedContractDelivery[] = [];
  let termsError: string | null = null;
  if (documents) {
    for (const delivery of SIGNED_CONTRACT_DELIVERIES) {
      let files = documents;
      if (delivery === "package") {
        try {
          files = await withContractTerms(receipt, documents);
        } catch (error) {
          termsError = error instanceof ContractTermsError ? error.message : "contract_terms_unavailable";
          console.error("[contracts] signed contract terms not attached", {
            companyId: receipt.company_id, contractId: receipt.contract_id, error: error instanceof Error ? error.message : String(error),
          });
          failed.push(delivery);
          continue;
        }
      }
      if (!await legalEmailQueued(() => sendCompanyEmail(signedContractDeliveryEmail(delivery, receipt, context, files)))) failed.push(delivery);
    }
  }
  // Sent to every holder of the right, a sole trader included (no stored deadline).
  // Its link to the withdrawal function and the information with the form (PDF) are made for this contract.
  const coolingOffQueued = !withdrawalLastDayValue || await legalEmailQueued(async () => {
   const information = await withdrawalInformationMail({
    companyId: receipt.company_id, customerId: receipt.customer_id, contractId: receipt.contract_id, company, customerName,
    recipientEmail: customerEmail, contractName: receipt.contract_name, contractNumber, signedAt: receipt.signed_at, lastDay: withdrawalLastDayValue,
   });
   return sendCompanyEmail({
    companyId: receipt.company_id,
    customerId: receipt.customer_id,
    eventKey: "contract.cooling_off_sent",
    templateKey: "contract.cooling_off_sent",
    to: customerEmail,
    legalOrCritical: true,
    idempotencyKey: `online_signature:${receipt.request_id}:cooling_off`,
    variables: { ...context.variables, withdrawal_url: information.withdrawalUrl },
    attachments: information.attachments,
    metadata: {
      contract_id: receipt.contract_id,
      customer_number: receipt.customer_number,
      signature_request_id: receipt.request_id,
      signature_snapshot_sha256: receipt.signature_snapshot_sha256,
      source: "canonical_online_signature",
      ...assignmentMetadata(receipt, contractNumber, "withdrawal_information"),
    },
   });
  });
  if (!documents) {
    if (coolingOffQueued) throw documentsError;
    const message = documentsError instanceof Error ? documentsError.message : String(documentsError);
    throw new Error(`signed_contract_cooling_off_queue_failed: ${message}`);
  }
  if (!coolingOffQueued) failed.push("cooling_off");
  if (failed.length > 0) throw new Error(`signed_contract_${failed.join("_and_")}_queue_failed${termsError ? `: ${termsError}` : ""}`);

  return { documentSha256: documents.documentSha256, confirmationQueued: true };
}

type SignedContractDelivery = keyof typeof SIGNED_CONTRACT_DELIVERY_TEMPLATE_KEYS | "cooling_off";
/** AVT-021: sending order of the three deliveries. */
const SIGNED_CONTRACT_DELIVERIES = ["summary", "package", "confirmation"] as const;

type SignedContractDocuments = {
  documentSha256: string;
  attachments: EmailAttachment[];
  /** Names exactly the attached files of the package. */
  packageNote: string;
  legalVersionsSummary: string;
  powerOfAttorney: PowerOfAttorneyChoice;
};

/** The confirmation carries no files; it says where the signed documents are. */
export { SIGNED_CONTRACT_CONFIRMATION_DOCUMENT_NOTE };

/**
 * AVT-088: every delivery names the assignment it belongs to, so a customer
 * with several contracts or mandates can tell the mails apart; the customer
 * card and Mina sidor can group the communication log by it.
 */
function assignmentMetadata(receipt: OnlineSignatureReceipt, contractNumber: string, delivery: string) {
  return {
    delivery,
    assignment_type: "contract",
    assignment_id: receipt.contract_id,
    assignment_heading: `${receipt.contract_name} (${contractNumber})`,
  };
}

function signedContractDeliveryEmail(
  delivery: (typeof SIGNED_CONTRACT_DELIVERIES)[number],
  receipt: SignedOnlineSignatureReceipt,
  context: SignedReceiptContext,
  documents: SignedContractDocuments,
): Parameters<typeof sendCompanyEmail>[0] {
  const templateKey = SIGNED_CONTRACT_DELIVERY_TEMPLATE_KEYS[delivery];
  const variables = {
    ...context.variables,
    legal_versions_summary: documents.legalVersionsSummary,
    agreement_pdf_note: delivery === "package" ? documents.packageNote : SIGNED_CONTRACT_CONFIRMATION_DOCUMENT_NOTE,
  };
  return {
    companyId: receipt.company_id,
    customerId: receipt.customer_id,
    eventKey: templateKey,
    templateKey,
    to: context.customerEmail,
    legalOrCritical: true,
    idempotencyKey: `online_signature:${receipt.request_id}:${delivery}`,
    variables,
    ...(delivery === "package" ? { attachments: documents.attachments } : {}),
    metadata: {
      contract_id: receipt.contract_id,
      customer_number: receipt.customer_number,
      signature_request_id: receipt.request_id,
      pricing_snapshot_sha256: receipt.pricing_snapshot_sha256,
      signature_snapshot_sha256: receipt.signature_snapshot_sha256,
      document_sha256: documents.documentSha256,
      contract_publication_version_id: receipt.contract_publication_version_id,
      price_plan_version_id: receipt.price_plan_version_id,
      legal_bundle_version_id: receipt.legal_bundle_version_id,
      power_of_attorney_choice: documents.powerOfAttorney,
      source: "canonical_online_signature",
      ...assignmentMetadata(receipt, context.contractNumber, delivery),
    },
  };
}

/**
 * Lag 2005:59 2 kap. 4 §: the package carries the full text of the signed terms. Without them the
 * package stops (named in the delivery's last_error and retried); the other mails still go.
 */
async function withContractTerms(receipt: OnlineSignatureReceipt, documents: SignedContractDocuments): Promise<SignedContractDocuments> {
  const terms = await signedContractTermsAttachment({
    companyId: receipt.company_id, contractId: receipt.contract_id, customerIds: [receipt.customer_id],
  });
  const attachments = [...documents.attachments, terms];
  return { ...documents, attachments, packageNote: termsAttachmentNote(documents.packageNote, attachments) };
}

/** Archives and binds the signed agreement PDF and the fullmakt for the package. */
async function prepareSignedContractDocuments(receipt: SignedOnlineSignatureReceipt, context: SignedReceiptContext): Promise<SignedContractDocuments> {
  const { company, contractState, customerEmail, customerName, customerNumber, contractNumber, withdrawalDeadline, withdrawalRight, withdrawalLastDay: lastDay } = context;
  const archivedPoa = await archiveOnlineSignaturePoaWithValidity(receipt, contractState.signature_snapshot);
  const poaAttachment = archivedPoa?.attachment ?? null;
  const price = pricingFacts(receipt.pricing_snapshot);
  const legalVersions = legalVersionsForPdf(receipt);
  const legalChoices = signingLegalChoices(legalVersions, contractState.signature_snapshot, poaAttachment !== null);
  // Lag 2005:59 2 kap. 15 §: only the explicit request stored for this attempt counts.
  const earlyStart = lastDay
    ? await readEarlyStartChoice({ companyId: receipt.company_id, contractId: receipt.contract_id, signatureRequestId: receipt.request_id, signedAt: receipt.signed_at })
    : null;
  const earlyStartRequested = lastDay ? earlyStart?.requested === true : null;
  // Owner decision 2026-12-20: the documents name the recorded consent to quarter-hour pricing.
  const priceConsent = await signedContractPriceConsent(receipt);
  // Plan 20261219 avtalsmallar: a contract signed on its filled template gets that document as its
  // one signed PDF (no separate agreement confirmation).
  if (asObject(contractState.signature_snapshot).contract_document !== undefined) {
    return prepareSignedTemplateContractDocument(receipt, context, {
      poaAttachment, poaScopes: archivedPoa?.scopes ?? [], legalChoices, priceConsent, earlyStartRequested,
    });
  }
  // An archived original is never rebuilt; it is read back below.
  const attachment = contractState.document_sha256 ? {
    filename: `avtalsbekraftelse-${contractNumber}.pdf`,
    content: "",
    contentType: "application/pdf",
  } : await renderAgreementPdfAttachment({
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
    withdrawalRight,
    withdrawalLastDay: lastDay,
    earlyStartRequested,
    endsAt: receipt.ends_at,
    automaticRenewal: snapshotAutomaticRenewal(receipt.pricing_snapshot),
    includeBillingEnd: true,
    offerReference: receipt.offer_reference,
    contractPublicationVersionId: receipt.contract_publication_version_id,
    pricePlanVersionId: receipt.price_plan_version_id,
    legalBundleVersionId: receipt.legal_bundle_version_id,
    tenantSnapshotSha256:
      contractState.tenant_communication_snapshot_sha256 ?? company.snapshotSha256,
    evidenceId: `signature-request:${receipt.request_id}`,
    priceLines: frozenPriceLines(receipt.pricing_snapshot, context.priceOptions),
    monthlyFeeSek: price.monthlyFeeSek,
    spotMarkupOrePerKwh: price.spotMarkupOrePerKwh,
    fixedPriceOrePerKwh: price.fixedPriceOrePerKwh,
    variableFeeOrePerKwh: price.variableFeeOrePerKwh,
    bindingMonths: price.bindingMonths,
    noticeMonths: price.noticeMonths,
    noticeDays: snapshotNoticeDays(receipt.pricing_snapshot),
    legalVersions,
    powerOfAttorney: legalChoices.powerOfAttorney,
    powerOfAttorneyValidity: archivedPoa?.validity ?? null,
    powerOfAttorneyScopes: archivedPoa?.scopes ?? null,
    quarterHourPriceConsent: priceConsent,
    signatureSnapshotSha256: receipt.signature_snapshot_sha256,
  });
  let pdfBuffer: Buffer;
  if (contractState.document_sha256) {
    pdfBuffer = await readBoundSignedContractPdf(receipt, contractState.document_sha256);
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
    generatedAt: receipt.signed_at,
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
      receipt_legal_choices: receiptLegalChoicesSnapshot(legalChoices),
      early_start_requested: earlyStartRequested,
      withdrawal_right: withdrawalRight,
    },
  });

  await bindSignedContractDocument(receipt, contractState.document_sha256, documentSha256);

  return {
    documentSha256,
    attachments: [attachment, ...(poaAttachment ? [poaAttachment] : [])],
    legalVersionsSummary: legalVersionsSummaryWithPriceConsent(legalVersionsSummary(legalChoices), priceConsent),
    // Names exactly the attached files; the customer PDF holds no evidence data.
    packageNote: contractConfirmationPdfNote(poaAttachment ? archivedPoa?.scopes ?? [] : null),
    powerOfAttorney: legalChoices.powerOfAttorney,
  };
}

/** The archived and verified signed PDF bound to the contract; an original is never rebuilt. */
async function readBoundSignedContractPdf(receipt: OnlineSignatureReceipt, documentSha256: string): Promise<Buffer> {
  const boundDocument = await supabaseService
    .from("customer_contract_documents")
    .select("*")
    .eq("company_id", receipt.company_id)
    .eq("customer_contract_id", receipt.contract_id)
    .eq("document_type", "signed_contract_pdf")
    .eq("document_sha256", documentSha256)
    .eq("storage_bucket", CUSTOMER_CONTRACT_DOCUMENT_BUCKET)
    .eq("mime_type", "application/pdf")
    .not("archived_at", "is", null)
    .not("verified_at", "is", null)
    .maybeSingle();
  if (boundDocument.error) throw boundDocument.error;
  if (!boundDocument.data) throw new Error("signed_contract_document_binding_missing");
  return downloadAndVerifyCustomerContractDocument(boundDocument.data as CustomerContractDocumentRow);
}

/** Sets customer_contracts.document_sha256 once (compare-and-set); a bound value must match. */
async function bindSignedContractDocument(receipt: OnlineSignatureReceipt, bound: string | null, documentSha256: string) {
  if (bound && bound !== documentSha256) {
    throw new Error("signed_contract_document_hash_conflict");
  }
  if (bound) return;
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

/**
 * The signed PDF of a template contract: the frozen document with the customer's actual
 * checkbox states (from the hash-bound signature snapshot) and the signing evidence, archived
 * once as signed_contract_pdf and bound by document_sha256. An archived PDF is read back,
 * never rendered again.
 */
async function prepareSignedTemplateContractDocument(
  receipt: SignedOnlineSignatureReceipt,
  context: SignedReceiptContext,
  extra: {
    poaAttachment: EmailAttachment | null;
    poaScopes: string[];
    legalChoices: SigningLegalChoices;
    priceConsent: QuarterHourPriceConsentDocument | null;
    earlyStartRequested: boolean | null;
  },
): Promise<SignedContractDocuments> {
  const { contractState, contractNumber, withdrawalRight } = context;
  const signature = asObject(contractState.signature_snapshot);
  const signed = asObject(signature.contract_document);
  if (signature.signature_request_id !== receipt.request_id) throw new Error("signed_contract_document_attempt_mismatch");
  const document = await loadSignatureRequestContractDocument(receipt.company_id, receipt.request_id, receipt.contract_id);
  if (!document || signed.document_sha256 !== document.documentSha256 || signed.template_version_id !== document.templateVersionId
    || signed.template_body_sha256 !== document.bodySha256) {
    throw new Error("signed_contract_template_document_mismatch");
  }
  const states = signedTemplateCheckboxStates(document, signed.checkboxes);
  if (!states) throw new Error("signed_contract_template_checkboxes_invalid");
  const filename = `avtal-${contractNumber}.pdf`;
  let pdfBuffer: Buffer;
  if (contractState.document_sha256) {
    pdfBuffer = await readBoundSignedContractPdf(receipt, contractState.document_sha256);
  } else {
    const identity = asObject(signature.customer_identity_snapshot);
    pdfBuffer = await renderContractDocumentPdf(document, {
      checkboxes: states,
      signature: templateSignatureEvidence(document, {
        customerName: context.customerName,
        identityPersonalNumber: optionalString(identity.personal_number),
        signedAt: receipt.signed_at,
        signatureSnapshotSha256: receipt.signature_snapshot_sha256,
      }),
    });
  }
  const documentSha256 = createHash("sha256").update(pdfBuffer).digest("hex");
  if (!contractState.document_sha256) await archiveSignedCustomerContractPdf({
    companyId: receipt.company_id,
    customerContractId: receipt.contract_id,
    pdfBuffer,
    mimeType: "application/pdf",
    documentSha256,
    generatedAt: receipt.signed_at,
    generationSnapshot: {
      schema: "gridex_signed_template_contract_document_v1",
      signature_request_id: receipt.request_id,
      contract_id: receipt.contract_id,
      contract_number: contractNumber,
      signed_at: receipt.signed_at,
      template_version_id: document.templateVersionId,
      template_body_sha256: document.bodySha256,
      contract_document_sha256: document.documentSha256,
      checkbox_states: states,
      offer_reference: receipt.offer_reference,
      contract_publication_version_id: receipt.contract_publication_version_id,
      price_plan_version_id: receipt.price_plan_version_id,
      legal_bundle_version_id: receipt.legal_bundle_version_id,
      pricing_snapshot_sha256: receipt.pricing_snapshot_sha256,
      signature_snapshot_sha256: receipt.signature_snapshot_sha256,
      receipt_legal_choices: receiptLegalChoicesSnapshot(extra.legalChoices),
      early_start_requested: extra.earlyStartRequested,
      withdrawal_right: withdrawalRight,
    },
  });
  await bindSignedContractDocument(receipt, contractState.document_sha256, documentSha256);
  return {
    documentSha256,
    attachments: [
      { filename, content: pdfBuffer.toString("base64"), contentType: "application/pdf" },
      ...(extra.poaAttachment ? [extra.poaAttachment] : []),
    ],
    legalVersionsSummary: legalVersionsSummaryWithPriceConsent(legalVersionsSummary(extra.legalChoices), extra.priceConsent),
    packageNote: templateContractPdfNote(extra.poaAttachment ? extra.poaScopes : null),
    powerOfAttorney: extra.legalChoices.powerOfAttorney,
  };
}

/**
 * The recorded consent to quarter-hour pricing for a signed contract, as the
 * documents print it; null when the contract has none (it did not need one,
 * or it was signed before consents were recorded).
 */
async function signedContractPriceConsent(receipt: OnlineSignatureReceipt): Promise<QuarterHourPriceConsentDocument | null> {
  const evidence = await readQuarterHourPriceConsentEvidence({
    companyId: receipt.company_id, customerId: receipt.customer_id, contractId: receipt.contract_id,
  });
  return evidence ? { riskInformationVersion: evidence.riskInformationVersion, consentedAt: evidence.consentedAt } : null;
}

/**
 * Owner decision 2026-12-20, for the signing page: whether this signing needs
 * the separate consent to quarter-hour pricing. Same rule and sources as
 * finalizeOnlineContractSignature and the database trigger: the contract type,
 * the contract's stored price snapshots (read in its company) and the frozen
 * snapshot the page shows.
 */
export async function onlineSignatureRequiresPriceConsent(receipt: OnlineSignatureReceipt): Promise<boolean> {
  const { data, error } = await tenantSelect(receipt.company_id, "customer_contracts",
    "id,customer_id,contract_type,price_snapshot,price_plan_version_id,contract_price_snapshot_id")
    .eq("id", receipt.contract_id).eq("customer_id", receipt.customer_id).maybeSingle();
  if (error) throw error;
  const contract = (data ?? { contract_type: receipt.contract_type }) as Parameters<typeof contractQuarterHourPriceConsentRequirement>[1];
  const requirement = await contractQuarterHourPriceConsentRequirement(receipt.company_id,
    { ...contract, contract_type: contract.contract_type ?? receipt.contract_type }, [receipt.pricing_snapshot]);
  return requirement.required;
}

/**
 * The signing page's consent block: before signing whether the checkbox is
 * required; after signing the recorded consent (version and time) it shows.
 */
export async function loadOnlineSignaturePriceConsent(receipt: OnlineSignatureReceipt): Promise<{
  required: boolean;
  consent: QuarterHourPriceConsentDocument | null;
}> {
  if (receipt.signed_at) {
    const consent = await signedContractPriceConsent(receipt);
    return { required: consent !== null, consent };
  }
  return { required: await onlineSignatureRequiresPriceConsent(receipt), consent: null };
}

export async function finalizeOnlineContractSignature(input: {
  token: string;
  ipAddress?: string | null;
  userAgent?: string | null;
  powerOfAttorneyAccepted?: boolean;
  powerOfAttorneyTermsVersion?: string | null;
  dynamicPriceConsentAccepted?: boolean;
  dynamicPriceRiskVersion?: string | null;
  /** The separate, unticked-by-default early-start checkbox (lag 2005:59 2 kap. 15 §). */
  earlyStartRequested?: boolean;
  /** The early-start text version the page showed; absent when no checkbox was shown. */
  earlyStartTextVersion?: string | null;
  /**
   * Only for a link with a frozen contract document: the ticked checkbox keys and the document
   * hash the page showed. They replace the fullmakt, consent and early-start fields above.
   */
  contractCheckboxes?: readonly string[] | null;
  contractDocumentSha256?: string | null;
}) {
  // G2-DYNPRIS-SAMTYCKE: avtal med dynamiskt pris signeras bara efter särskilt
  // samtycke; samtycket sparas före signaturen, bundet till just detta försök
  // (AVT-033), så ett samtycke från ett annat försök aldrig räknas.
  // 6B: without its own evidence secret production signs nothing and stores nothing.
  assertSignatureEvidenceReady();
  const pending = await loadOnlineSignatureReceipt(input.token);
  // The page explains this to the customer; an old open page must not sign it either.
  if (passedSigningDate(pending)?.kind === 'end') throw new Error('signature_contract_end_date_passed');
  const tokenHash = hashOnlineSignatureToken(input.token);
  const frozen = await loadOnlineSignatureContractDocument(tokenHash);
  if (frozen.status === 'unverifiable') throw new Error('contract_document_unverifiable');
  if (frozen.status === 'frozen') {
    if (frozen.requestId !== pending.request_id || frozen.companyId !== pending.company_id || frozen.contractId !== pending.contract_id) {
      throw new Error('contract_document_scope_mismatch');
    }
    return finalizeTemplateContractSignature(input, pending, tokenHash, frozen.document);
  }
  if (pending && !pending.signed_at) {
    await ensureDynamicPriceConsentForSigning({
      companyId: pending.company_id, customerId: pending.customer_id, contractId: pending.contract_id,
      contractType: pending.contract_type, accepted: input.dynamicPriceConsentAccepted === true,
      riskInformationVersion: input.dynamicPriceRiskVersion ?? null,
      signatureRequestId: pending.request_id,
      today: new Intl.DateTimeFormat("sv-SE", { timeZone: "Europe/Stockholm" }).format(new Date()),
      // Owner decision 2026-12-20: also a contract priced or settled per quarter-hour by its snapshot.
      pricingSnapshots: [pending.pricing_snapshot],
    });
    // Tidig start: the explicit choice is stored before the signature, bound to
    // this attempt. Without a stored request supply waits for the period to end.
    await recordSigningEarlyStartChoice({
      tokenHash: hashOnlineSignatureToken(input.token),
      requested: input.earlyStartRequested === true,
      textVersion: input.earlyStartTextVersion ?? null,
    });
  }
  const { data, error } = await supabaseService.rpc(
    "gridex_finalize_customer_contract_signature_v2",
    {
      p_token_hash: hashOnlineSignatureToken(input.token),
      p_signed_ip_hash: evidenceIpHash(input.ipAddress),
      p_signed_user_agent: input.userAgent?.slice(0, 1000) ?? null,
      // 6B: the raw IP is stored as evidence for the contract (and the fullmakt) next to the HMAC.
      p_signer_ip: input.ipAddress?.trim() || null,
      p_poa_accepted: input.powerOfAttorneyAccepted === true,
      p_poa_scopes: input.powerOfAttorneyAccepted === true ? ONLINE_POA_SCOPES : [],
      p_poa_terms_version: input.powerOfAttorneyTermsVersion ?? null,
    },
  );
  if (error) throw error;
  return completeOnlineSignature(parseReceipt(data));
}

/** After the signing transaction: the pending delivery continuation (F27). */
async function completeOnlineSignature(receipt: OnlineSignatureReceipt) {
  await requireContractRecordsAvailable({ companyId: receipt.company_id, contractId: receipt.contract_id });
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

  return { receipt, deliveryError: delivery.error, confirmationState: delivery.state };
}

/**
 * Signing a link with a frozen contract document (plan 20261219 avtalsmallar, step C). The
 * customer's ticks are the evidence: the dynamic-price consent and the early-start choice are
 * stored before the signature, bound to this attempt; the fullmakt is exactly the ticked boxes;
 * gridex_finalize_customer_contract_signature_v3 checks the document and the boxes again and
 * puts the document hash and template version into the signature snapshot.
 */
async function finalizeTemplateContractSignature(
  input: Parameters<typeof finalizeOnlineContractSignature>[0],
  pending: OnlineSignatureReceipt,
  tokenHash: string,
  document: RenderedContractDocument,
) {
  let checkboxKeys: string[] = [];
  let poaAccepted = false;
  let poaScopes: string[] = [];
  if (!pending.signed_at) {
    if (input.contractDocumentSha256 !== document.documentSha256) {
      throw new TemplateSigningChoiceError('contract_document_changed', TEMPLATE_DOCUMENT_CHANGED_TEXT);
    }
    const poaTerms = await loadOnlineSignaturePoaTerms(pending);
    const choices = templateSigningChoices(document, input.contractCheckboxes ?? [], { powerOfAttorneyRequired: poaTerms.required });
    await ensureDynamicPriceConsentForSigning({
      companyId: pending.company_id, customerId: pending.customer_id, contractId: pending.contract_id,
      contractType: pending.contract_type, accepted: choices.dynamicPriceConsentAccepted,
      // The signing page shows the current risk information next to the document's consent box.
      riskInformationVersion: choices.dynamicPriceConsentAccepted ? DYNAMIC_PRICE_RISK_VERSION : null,
      signatureRequestId: pending.request_id,
      today: new Intl.DateTimeFormat("sv-SE", { timeZone: "Europe/Stockholm" }).format(new Date()),
      pricingSnapshots: [pending.pricing_snapshot],
    });
    if (choices.earlyStart) await recordTemplateEarlyStartChoice(tokenHash, choices.earlyStart);
    checkboxKeys = choices.checkboxKeys;
    poaAccepted = choices.powerOfAttorneyAccepted;
    poaScopes = choices.powerOfAttorneyScopes;
  }
  const rpc = supabaseService.rpc.bind(supabaseService) as unknown as (
    name: 'gridex_finalize_customer_contract_signature_v3', args: Record<string, unknown>,
  ) => PromiseLike<{ data: unknown; error: { message?: string } | null }>;
  // An already signed link replays its receipt before any check (the keys are not read).
  const { data, error } = await rpc('gridex_finalize_customer_contract_signature_v3', {
    p_token_hash: tokenHash,
    p_signed_ip_hash: evidenceIpHash(input.ipAddress),
    p_signed_user_agent: input.userAgent?.slice(0, 1000) ?? null,
    p_signer_ip: input.ipAddress?.trim() || null,
    p_poa_accepted: poaAccepted,
    p_poa_scopes: poaScopes,
    p_poa_terms_version: poaAccepted ? ONLINE_POA_TERMS_VERSION : null,
    p_contract_checkboxes: checkboxKeys,
  });
  if (error) throw error;
  return completeOnlineSignature(parseReceipt(data));
}

/**
 * The early-start choice of a template signing, stored as the existing evidence
 * (signing_early_start_choice_v1) with the text version of the document's own checkbox text.
 */
async function recordTemplateEarlyStartChoice(tokenHash: string, choice: { requested: boolean; textVersion: string }) {
  const rpc = supabaseService.rpc.bind(supabaseService) as unknown as (
    name: 'gridex_record_signing_early_start_choice_v1', args: Record<string, unknown>,
  ) => PromiseLike<{ data: unknown; error: { message?: string } | null }>;
  const { data, error } = await rpc('gridex_record_signing_early_start_choice_v1', {
    p_token_hash: tokenHash, p_requested: choice.requested, p_text_version: choice.textVersion,
  });
  if (error) throw new Error(error.message ?? 'early_start_choice_failed');
  const stored = asObject(data);
  if (stored.requested !== choice.requested || stored.text_version !== choice.textVersion || typeof stored.signature_request_id !== 'string') {
    throw new Error('early_start_choice_unverified');
  }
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
  for (const item of due) {
    const ref = { company_id: item.companyId, request_id: item.signatureRequestId };
    try {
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
      const delivery = await attemptContractConfirmationDelivery(receipt, deliverSignedContractReceipt);
      results.push({ signatureRequestId: item.signatureRequestId, state: delivery.state, error: delivery.error });
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error);
      await recordContractConfirmationFailure(ref, item.attempts, message);
      results.push({ signatureRequestId: item.signatureRequestId, state: "error", error: message });
    }
  }
  return { processed: results.length, results, poaRecovery };
}
