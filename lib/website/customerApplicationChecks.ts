import type { z } from "zod";
import { facilityIdRequestError } from "@/lib/api/facilityIdInput";
import { recordCanonicalEnergyEvent } from "@/lib/energy/canonicalEnergyEvents";
import type { IntegrationApiClient } from "@/lib/integrations/apiAuth";
import type { WebsiteQuoteRecord } from "@/lib/pricing/websiteQuotes";
import { websiteSettlementForContract, type WebsiteSettlement } from "@/lib/pricing/websiteSettlement";
import type { PublicContractOffer } from "@/lib/website/publicContracts";
import type { WebsiteContractCreateResult } from "./customerApplicationCommunication";
import type { WebsiteLegalAcceptanceVersion } from "./customerApplicationLegal";
import { WebsiteQuoteSettlementSchema, type ApplicationSchema } from "./customerApplicationSchemas";
import { WebsiteApplicationError, clean, isUuid } from "./customerApplicationShared";

// Checks that customerApplicationProcess.ts runs in order. They read the request and the chosen offer and write nothing;
// only recordWebsiteContractEvents writes, after the contract exists.

type Body = z.infer<typeof ApplicationSchema>;

export function customerTypeError(normalizedRaw: Record<string, unknown>): WebsiteApplicationError | null {
  // Reject unmappable customer types with a precise code instead of a generic
  // Zod validation error. Empty values default to 'private' in normalization.
  const normalizedCustomerType = (
    normalizedRaw.customer as Record<string, unknown> | undefined
  )?.customer_type;
  if (
    typeof normalizedCustomerType === "string" &&
    !["private", "business"].includes(normalizedCustomerType)
  ) {
    return new WebsiteApplicationError({
        message: `Kundtypen "${normalizedCustomerType}" stöds inte. Använd private eller business.`,
        status: 400,
        code: "customer_type_invalid",
        field: "customer.customer_type",
        stage: "validation",
        hint: "Skicka customer.customer_type som private eller business. company accepteras tillfälligt som deprecated alias för business.",
      });
  }
  return null;
}

/** The choices the accepted quote was made with; each is required with its own code. */
export function requiredChoicesError(body: Body): WebsiteApplicationError | null {
  if (!body.price_option_reference) {
    return new WebsiteApplicationError({
        message:
          "price_option_reference krävs och måste vara samma stabila referens som i den accepterade quoten.",
        status: 422,
        code: "price_option_reference_required",
        field: "price_option_reference",
        stage: "validation",
      });
  }
  if (!body.invoice_delivery_method) {
    return new WebsiteApplicationError({
        message:
          "invoice_delivery_method krävs och måste vara samma val som i den accepterade quoten.",
        status: 422,
        code: "invoice_delivery_method_required",
        field: "invoice_delivery_method",
        stage: "validation",
      });
  }
  if (!Array.isArray(body.selected_component_references)) {
    return new WebsiteApplicationError({
        message:
          "selected_component_references krävs som en array, även när inga valfria komponenter har valts.",
        status: 422,
        code: "selected_component_references_required",
        field: "selected_component_references",
        stage: "validation",
      });
  }
  if (!body.site_count) {
    return new WebsiteApplicationError({
        message:
          "site_count krävs och måste vara ett heltal större än noll.",
        status: 422,
        code: "site_count_required",
        field: "site_count",
        stage: "validation",
      });
  }
  // An application carries one site and creates one contract, which is billed
  // for one site. A price for several sites must not end up on that contract.
  if (body.site_count > 1) {
    return new WebsiteApplicationError({
        message:
          `Ansökan gäller ${body.site_count} anläggningar, men varje anläggning behöver ett eget avtal. Skicka en ansökan per anläggning eller kontakta elbolaget.`,
        status: 422,
        code: "one_application_per_site_required",
        field: "site_count",
        stage: "validation",
        hint: "Skapa en ny quote med site_count 1 för varje anläggning och skicka en ansökan per anläggning.",
      });
  }
  return null;
}

/** Both portal ids from the same verified session, or none where the checkout allows it. */
export function portalIdentityError(
  authUserId: string | null,
  customerPortalUserId: string | null,
  portalIdentitySubmissionMode: "pre_auth_required" | "post_auth_allowed",
): WebsiteApplicationError | null {
  const hasAuthUserId = Boolean(authUserId);
  const hasCustomerPortalUserId = Boolean(customerPortalUserId);

  if (hasAuthUserId !== hasCustomerPortalUserId) {
    return new WebsiteApplicationError({
        message:
          "auth_user_id och customer_portal_user_id måste skickas tillsammans eller utelämnas tillsammans.",
        status: 422,
        code: "portal_auth_identity_mismatch",
        field: "customer_portal_user_id",
        stage: "validation",
        hint:
          "Skicka båda från samma verifierade serversession, eller utelämna båda när tenantens checkout tillåter post-auth onboarding.",
      });
  }

  if (
    !authUserId &&
    !customerPortalUserId &&
    portalIdentitySubmissionMode === "pre_auth_required"
  ) {
    return new WebsiteApplicationError({
        message:
          "Tenantens checkout-policy kräver verifierad portalidentitet före kundansökan.",
        status: 422,
        code: "portal_auth_identity_required",
        field: "customer_portal_user_id",
        stage: "validation",
        hint:
          "Skicka auth_user_id och customer_portal_user_id från samma verifierade serversession, eller aktivera post_auth_allowed för tenantens checkout-policy.",
      });
  }

  if (
    authUserId &&
    customerPortalUserId &&
    (authUserId !== customerPortalUserId ||
      !isUuid(authUserId) ||
      !isUuid(customerPortalUserId))
  ) {
    return new WebsiteApplicationError({
        message:
          "auth_user_id och customer_portal_user_id måste vara samma giltiga UUID från den verifierade serversessionen.",
        status: 422,
        code: "portal_auth_identity_mismatch",
        field: "customer_portal_user_id",
        stage: "validation",
      });
  }
  return null;
}

export function assertFacilityIdsAndPowerOfAttorney(input: {
  body: Body;
  reviewed: boolean;
  legalAcceptanceVersions: WebsiteLegalAcceptanceVersion[];
  powerOfAttorneyAccepted: boolean;
}): void {
  const { body, legalAcceptanceVersions } = input;
  // When the resolved public contract publishes a power_of_attorney legal
  // version, fullmakt is required (legal.power_of_attorney_required = true).
  // A structured powerOfAttorney object accepted by the customer is then
  // mandatory — consents.power_of_attorney=true alone is not enough, because a
  // bare boolean can never carry the signer identity needed for external
  // grid-owner communication.
  // An id with a wrong check digit is told before anything is stored; an empty one is allowed.
  const facilityIdError = input.reviewed ? undefined : facilityIdRequestError([
    { value: body.site?.facility_id, field: "site.facility_id" },
    { value: body.metering_point?.site_facility_id, field: "metering_point.site_facility_id" },
    { value: body.metering_point?.anlage_id, field: "metering_point.anlage_id" },
    { value: body.metering_point?.metering_point_id, field: "metering_point.metering_point_id", label: "Mätpunkts-ID" },
    { value: body.metering_point?.meter_point_id, field: "metering_point.meter_point_id", label: "Mätpunkts-ID" },
    { value: body.metering_point?.ediel_metering_point_id, field: "metering_point.ediel_metering_point_id", label: "Mätpunkts-ID" },
  ]);
  if (facilityIdError) {
    throw new WebsiteApplicationError({
      message: facilityIdError.message,
      status: 422,
      code: facilityIdError.code,
      field: facilityIdError.field ?? undefined,
      stage: "validation",
    });
  }
  // The facility id, grid area and price area are optional. Without them the
  // fullmakt is what lets the electricity supplier fetch them, so it is
  // required also when the offer itself does not publish one.
  // An application staff have reviewed was accepted under the rules it was sent under.
  const facilityDetailsMissing = !input.reviewed &&
    !(clean(body.site?.facility_id) ?? clean(body.metering_point?.site_facility_id) ?? clean(body.metering_point?.anlage_id) ??
      clean(body.metering_point?.metering_point_id) ?? clean(body.metering_point?.meter_point_id) ??
      clean(body.metering_point?.ediel_metering_point_id));
  const powerOfAttorneyRequired = facilityDetailsMissing || legalAcceptanceVersions.some(
    (version) => version.type === "power_of_attorney",
  );
  if (powerOfAttorneyRequired && !input.powerOfAttorneyAccepted) {
    throw new WebsiteApplicationError({
      message: facilityDetailsMissing
        ? "Anläggnings-ID saknas. Då behövs kundens fullmakt så att elbolaget kan hämta uppgifterna. Skicka ett strukturerat powerOfAttorney-objekt med accepted=true, eller kundens anläggnings-ID."
        : "Det valda avtalet kräver fullmakt. Skicka ett strukturerat powerOfAttorney-objekt med accepted=true.",
      status: 422,
      code: "power_of_attorney_missing",
      field: "powerOfAttorney",
      stage: "power_of_attorney",
      hint: "consents.power_of_attorney=true räcker inte. Skicka powerOfAttorney med accepted, signerName, signerIdentityNumber, method och exakt scope.",
    });
  }
}

export function assertOfferSelectorsMatch(input: {
  publicOffer: PublicContractOffer;
  selectedOfferReference: string;
  selectedPricePlanVersionId: string | null;
  selectedPricePlanId: string | null;
  selectedProductCode: string | null;
  selectedContractOfferId: string | null;
}): void {
  const { publicOffer, selectedOfferReference, selectedPricePlanVersionId, selectedPricePlanId, selectedProductCode, selectedContractOfferId } = input;
  const selectorMismatches = [
    selectedPricePlanVersionId &&
    selectedPricePlanVersionId !== publicOffer.price_plan_version_id
      ? "price_plan_version_id"
      : null,
    selectedPricePlanId && selectedPricePlanId !== publicOffer.price_plan_id
      ? "price_plan_id"
      : null,
    selectedProductCode && selectedProductCode !== publicOffer.product_code
      ? "product_code"
      : null,
    selectedContractOfferId &&
    ![publicOffer.id, selectedOfferReference].includes(
      selectedContractOfferId,
    )
      ? "contract_offer_id"
      : null,
  ].filter((value): value is string => Boolean(value));
  if (selectorMismatches.length > 0) {
    throw new WebsiteApplicationError({
      message:
        "Kundansökan innehåller avtalsfält som motsäger valt offer_reference.",
      status: 422,
      code: "offer_reference_mismatch",
      field: selectorMismatches[0],
      stage: "public_contract_lookup",
      hint: "Ta bort äldre avtalsidentifierare från POST-payloaden och använd uppgifterna som returneras för samma offer_reference.",
      details: { mismatched_fields: selectorMismatches, legacy_code: "offer_selector_mismatch" },
    });
  }
}

/** The contract and its price snapshot, recorded once the canonical rows exist. */
export async function recordWebsiteContractEvents(input: {
  client: IntegrationApiClient;
  customerId: string;
  customerNumber: string;
  siteId: string | null;
  meteringPointId: string | null;
  resolutionId: string | null;
  applicationId: string | null;
  priceArea: string | null;
  websiteQuote: WebsiteQuoteRecord | null;
  contract: WebsiteContractCreateResult & { id: string };
}): Promise<void> {
  const { contract, websiteQuote } = input;
  await recordCanonicalEnergyEvent({
    eventType: "contract.created",
    companyId: input.client.company_id,
    customerId: input.customerId,
    siteId: input.siteId,
    meteringPointId: input.meteringPointId,
    resolutionId: input.resolutionId,
    quoteId: websiteQuote?.id ?? null,
    contractId: contract.id,
    source: "website_customer_application",
    actorType: "api_client",
    actorId: input.client.id,
    payload: {
      application_id: input.applicationId,
      customer_number: input.customerNumber,
      quote_reference: websiteQuote?.quote_reference ?? null,
      quote_hash: websiteQuote?.quote_hash ?? null,
      price_plan_version_id: contract.price_plan_version_id ?? null,
      contract_price_snapshot_id: contract.contract_price_snapshot_id ?? null,
    },
  });
  await recordCanonicalEnergyEvent({
    eventType: "billing_price_snapshot.created",
    companyId: input.client.company_id,
    customerId: input.customerId,
    siteId: input.siteId,
    meteringPointId: input.meteringPointId,
    resolutionId: input.resolutionId,
    quoteId: websiteQuote?.id ?? null,
    contractId: contract.id,
    source: "website_customer_application",
    actorType: "api_client",
    actorId: input.client.id,
    payload: {
      contract_price_snapshot_id: contract.contract_price_snapshot_id ?? null,
      quote_reference: websiteQuote?.quote_reference ?? null,
      price_area: input.priceArea,
      market_reference: websiteQuote?.market_reference ?? {},
    },
  });
}

/** The offer's published price snapshots, for the quarter-hour price consent rule (owner 2026-12-20). */
export function websiteOfferPricingSnapshots(offer: PublicContractOffer | null): unknown[] {
  if (!offer) return [];
  return [offer.pricing_snapshot ?? null, (offer as unknown as Record<string, unknown>).canonical_pricing_snapshot ?? null];
}

export function canonicalQuoteSettlement(
  quote: WebsiteQuoteRecord,
  offer: PublicContractOffer,
): WebsiteSettlement {
  const parsed = WebsiteQuoteSettlementSchema.safeParse(quote.quote_snapshot?.settlement)
  if (parsed.success) return parsed.data
  const pricingInterval = typeof quote.quote_snapshot?.pricing_interval === 'string'
    ? quote.quote_snapshot.pricing_interval
    : null
  return websiteSettlementForContract({
    contractType: offer.contract_type,
    pricingInterval,
  })
}

export function sameSettlement(left: WebsiteSettlement, right: WebsiteSettlement): boolean {
  return left.model === right.model
    && left.customer_accepts === right.customer_accepts
    && left.energy_price_locked_at_signup === right.energy_price_locked_at_signup
    && left.uses_actual_metered_consumption === right.uses_actual_metered_consumption
    && left.market_data_role === right.market_data_role
    && left.settlement_resolution === right.settlement_resolution
}
