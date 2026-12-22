import { DatabaseRefusalError } from "@/lib/errors/databaseRefusals";
import { tenantSelect } from '@/lib/supabase/tenantQuery';
import "server-only";

import { sendOnlineContractSignatureRequest } from "@/lib/customer-contracts/onlineSigning";
import { SalesChannelError, type SigningSalesChannel } from "@/lib/customer-contracts/salesChannel";
import { loadSigningLinkSalesChannel } from "@/lib/customer-contracts/salesChannelStore";
import { PoaValidityInputError, type PoaValidityInput } from "@/lib/customers/poaValidity";
import { isVerifiedSenderRequiredError } from "@/lib/email/verifiedSenderRule";
import { supabaseService } from "@/lib/supabase/service";

/**
 * Automatically sends the online signing link after a contract has been
 * committed with status `pending_signature`. Mirrors the manual send action
 * on the contract signature page (same recipient, channel and send function),
 * but never throws: contract creation must not fail because the email could
 * not be queued.
 */

export const SIGNING_LINK_NO_EMAIL_MESSAGE =
  "Kunden saknar e-post – skicka signeringslänken manuellt.";
export const SIGNING_LINK_FAILED_MESSAGE =
  "Avtalet skapades men signeringslänken kunde inte skickas. Skicka den från avtalets signeringssida.";
export const SIGNING_LINK_NOT_PERMITTED_MESSAGE =
  "Avtalet skapades, men din roll får inte skicka signeringslänkar. Be en kollega som får skicka avtal att skicka länken från kundkortet.";

export const SIGNING_LINK_DRAFT_MESSAGE =
  "Avtalet sparades som utkast. Signeringslänk för engångsavtal kan inte skickas automatiskt ännu.";
export const SIGNING_LINK_SITE_REQUIRED_MESSAGE =
  'Avtalet behöver en verifierad koppling till kundens anläggning. Välj och spara anläggningen på kundkortets avtal innan signeringslänken skickas.';
export const SIGNING_LINK_SALES_CHANNEL_REQUIRED_MESSAGE =
  'Avtalet skapades, men uppgift om hur det såldes saknas. Ange säljkanalen och skicka signeringslänken från avtalets signeringssida.';
/** Owner decision 2026-12-20 ("Alla kundmejl"): customer mail only from the company's verified domain. */
export const SIGNING_LINK_SENDER_UNVERIFIED_MESSAGE =
  'Avtalet skapades, men signeringslänken skickas inte förrän bolagets avsändardomän är verifierad. Kundmejl skickas bara från bolagets verifierade domän. Verifiera domänen under Avsändare och F-skatt och skicka sedan länken från avtalets signeringssida.';
export const SIGNING_LINK_SENDER_HELD_MESSAGE =
  'Avtalet skapades. Signeringslänken väntar på att bolagets avsändardomän verifieras och skickas sedan automatiskt om länken fortfarande gäller.';

/** The sender rule stopped the signing link: thrown by the sender resolution or the database guard. */
function isSenderUnverified(error: unknown) {
  if (isVerifiedSenderRequiredError(error)) return true;
  const message = error instanceof Error ? error.message : typeof (error as { message?: unknown })?.message === "string" ? String((error as { message: string }).message) : "";
  return message.includes("online_signature_tenant_legal_email_not_ready");
}

/** No customer-wide/first-site fallback: a signing request uses the contract's
 * own unambiguous site, verified inside the exact tenant and customer. */
export async function contractHasValidSigningSite(input: { companyId: string; customerId: string; contractId: string }): Promise<boolean> {
  const contract = await tenantSelect(input.companyId, 'customer_contracts', 'site_id,customer_site_id')
    .eq('id', input.contractId).eq('company_id', input.companyId).eq('customer_id', input.customerId).maybeSingle();
  if (contract.error) throw contract.error;
  const contractRow = contract.data as { customer_site_id: string | null; site_id: string | null } | null;
  if (!contractRow) return false;
  const canonical = contractRow.customer_site_id;
  const legacy = contractRow.site_id;
  if (canonical && legacy && canonical !== legacy) return false;
  const siteId = canonical ?? legacy;
  if (!siteId) return false;
  const site = await tenantSelect(input.companyId, 'customer_sites', 'id')
    .eq('id', siteId).eq('company_id', input.companyId).eq('customer_id', input.customerId).maybeSingle();
  if (site.error) throw site.error;
  return Boolean(site.data);
}

export function signingLinkSentMessage(email: string) {
  return `Signeringslänk skickad till ${email}`;
}

export type AutoSendSigningLinkResult =
  | { status: "sent"; email: string; message: string }
  | { status: "queued" | "needs_review"; email: string; message: string }
  | {
      status: "skipped";
      reason: "not_pending" | "no_email" | "active_request_exists" | "not_permitted" | "contract_not_found";
      message: string | null;
    }
  | { status: "failed"; error: string; message: string };

export type AutoSendSigningLinkInput = {
  companyId: string;
  customerId: string;
  contractId: string;
  actorUserId: string;
  /** Mirrors the manual action's `contracts.write` requirement. */
  actorCanWriteContracts: boolean;
  /** The staff choice of how long the fullmakt is valid (poaValidityInputFromForm); absent means the default, as on the signing page. */
  poaValidity?: PoaValidityInput | null;
};

export type AutoSendSigningLinkDeps = {
  loadContract: (input: {
    companyId: string;
    customerId: string;
    contractId: string;
  }) => Promise<{ status: string; signed_at: string | null } | null>;
  loadCustomerEmail: (input: { companyId: string; customerId: string }) => Promise<string | null>;
  hasActiveSignatureRequest: (input: { companyId: string; contractId: string }) => Promise<boolean>;
  hasValidSigningSite?: typeof contractHasValidSigningSite;
  /** N37: the registered sales channel; a staff link is not sent without it. */
  loadSalesChannel?: (input: { companyId: string; customerId: string; contractId: string }) => Promise<SigningSalesChannel | null>;
  send: typeof sendOnlineContractSignatureRequest;
  logError: (message: string, details: Record<string, unknown>) => void;
};

const EMAIL_PATTERN = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

export function normalizeSigningEmail(value: unknown): string | null {
  const email = String(value ?? "").trim().toLowerCase();
  return EMAIL_PATTERN.test(email) ? email : null;
}

const defaultDeps: AutoSendSigningLinkDeps = {
  hasValidSigningSite: contractHasValidSigningSite,
  loadSalesChannel: loadSigningLinkSalesChannel,
  async loadContract({ companyId, customerId, contractId }) {
    const { data, error } = await supabaseService
      .from("customer_contracts")
      .select("status,signed_at")
      .eq("id", contractId)
      .eq("company_id", companyId)
      .eq("customer_id", customerId)
      .maybeSingle();
    if (error) throw error;
    return data as { status: string; signed_at: string | null } | null;
  },
  async loadCustomerEmail({ companyId, customerId }) {
    const { data, error } = await supabaseService
      .from("customers")
      .select("email")
      .eq("id", customerId)
      .eq("company_id", companyId)
      .maybeSingle();
    if (error) throw error;
    return (data?.email as string | null | undefined) ?? null;
  },
  async hasActiveSignatureRequest({ companyId, contractId }) {
    // The prepare RPC revokes every unused request before inserting a new
    // one, so sending again would replace a live link. Skip instead.
    const { data, error } = await supabaseService
      .from("customer_contract_signature_requests")
      .select("id")
      .eq("company_id", companyId)
      .eq("customer_contract_id", contractId)
      .is("used_at", null)
      .is("revoked_at", null)
      .gt("expires_at", new Date().toISOString())
      .limit(1);
    if (error) throw error;
    return (data?.length ?? 0) > 0;
  },
  send: sendOnlineContractSignatureRequest,
  logError(message, details) {
    console.error(message, details);
  },
};

export async function autoSendSigningLinkAfterCreate(
  input: AutoSendSigningLinkInput,
  deps: Partial<AutoSendSigningLinkDeps> = {},
): Promise<AutoSendSigningLinkResult> {
  const d = { ...defaultDeps, ...deps };
  let recipient = "";
  try {
    const contract = await d.loadContract(input);
    if (!contract) return { status: "skipped", reason: "contract_not_found", message: null };
    if (contract.status === "draft" && !contract.signed_at) {
      return { status: "skipped", reason: "not_pending", message: SIGNING_LINK_DRAFT_MESSAGE };
    }
    if (contract.status !== "pending_signature" || contract.signed_at) {
      return { status: "skipped", reason: "not_pending", message: null };
    }

    const email = normalizeSigningEmail(await d.loadCustomerEmail(input));
    if (!email) {
      return { status: "skipped", reason: "no_email", message: SIGNING_LINK_NO_EMAIL_MESSAGE };
    }
    recipient = email;
    if (!input.actorCanWriteContracts) {
      return { status: "skipped", reason: "not_permitted", message: SIGNING_LINK_NOT_PERMITTED_MESSAGE };
    }
    if (!await (d.hasValidSigningSite ?? contractHasValidSigningSite)(input)) {
      return { status: 'needs_review', email, message: SIGNING_LINK_SITE_REQUIRED_MESSAGE };
    }
    if (await d.hasActiveSignatureRequest(input)) {
      return { status: "skipped", reason: "active_request_exists", message: null };
    }

    const salesChannel = await (d.loadSalesChannel ?? loadSigningLinkSalesChannel)(input);
    if (!salesChannel) return { status: 'needs_review', email, message: SIGNING_LINK_SALES_CHANNEL_REQUIRED_MESSAGE };

    const delivery = await d.send({
      companyId: input.companyId,
      customerId: input.customerId,
      contractId: input.contractId,
      recipientEmail: email,
      actorUserId: input.actorUserId,
      channel: "internal",
      salesChannel,
      ...(input.poaValidity ? { poaValidity: input.poaValidity } : {}),
    });
    if (delivery.deliveryStatus === 'sent') {
      return { status: "sent", email, message: signingLinkSentMessage(email) };
    }
    if (delivery.deliveryStatus === 'queued' || delivery.deliveryStatus === 'processing') {
      return { status: 'queued', email, message: `Signeringslänken är köad för utskick till ${email}.` };
    }
    // The outbox worker held the link: the company's sender was not verified at send time.
    if (delivery.deliveryStatus === 'blocked_tenant_state') {
      return { status: 'needs_review', email, message: SIGNING_LINK_SENDER_HELD_MESSAGE };
    }
    return { status: 'needs_review', email,
      message: 'Avtalet skapades. Signeringslänkens leverans behöver granskas; skapa inget nytt utskick innan det befintliga utfallet har kontrollerats.' };
  } catch (error) {
    if (isSenderUnverified(error)) {
      // Not a failure: nothing was queued and the contract stays pending until the domain is verified.
      return { status: "needs_review", email: recipient, message: SIGNING_LINK_SENDER_UNVERIFIED_MESSAGE };
    }
    if (error instanceof SalesChannelError) {
      // Lag 2005:59 2 kap.: the offer or the withdrawal information is not complete; nothing was sent.
      return { status: "needs_review", email: recipient, message: `Avtalet skapades. ${error.message}` };
    }
    if (error instanceof DatabaseRefusalError) {
      // The database refused the link; nothing was sent and the text says what to correct.
      return { status: "needs_review", email: recipient, message: `Avtalet skapades. ${error.message}` };
    }
    if (error instanceof PoaValidityInputError) {
      // The choice is checked before anything is queued: staff correct it on the signing page.
      return { status: "needs_review", email: recipient, message: `Avtalet skapades, men signeringslänken skickades inte. ${error.message} Välj fullmaktens giltighet och skicka länken från avtalets signeringssida.` };
    }
    const message = error instanceof Error ? error.message : String(error);
    d.logError("[contracts] automatic signing link send failed", {
      companyId: input.companyId,
      customerId: input.customerId,
      contractId: input.contractId,
      error: message,
    });
    return { status: "failed", error: message, message: SIGNING_LINK_FAILED_MESSAGE };
  }
}
