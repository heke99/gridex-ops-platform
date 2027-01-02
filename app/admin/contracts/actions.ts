"use server";

import { unstable_rethrow } from 'next/navigation'
import { createHash, randomUUID } from "node:crypto";

import { revalidatePath, revalidateTag } from "next/cache";
import { redirect } from "next/navigation";
import { createSupabaseServerClient } from "@/lib/supabase/server";
import { createSupabaseServiceRequestClient, supabaseService } from "@/lib/supabase/service";
import { assertUserCanOperateCompany } from "@/lib/tenant/scope";
import { getCompanyById, requireCompanyOperationalForWrites } from "@/lib/tenant/governance";
import { getContractOfferById } from "@/lib/customer-contracts/db";
import { isCompanyWritableInTenantWorkspace } from "@/lib/tenant/lifecycle";
import { normalizeContractPricing, productionPriceText } from "@/lib/pricing/contractPricingVersioning";
import { readProductionSettings } from "@/lib/production/companySettings";
import { productionPriceModelSchema } from "@/lib/production/priceModel";
import { commonFixedPriceOrePerKwh } from "@/lib/pricing/fixedAreaPricing";
import { buildCanonicalContractPricingCommand } from "@/lib/pricing/canonicalInvoiceFee";
import { commercialComponentAsPriceComponent, isUnconditionalComponent } from "@/lib/pricing/commercialModel";
import { toSafeContractErrorPersisted } from "@/lib/errors/safeActionErrors";
import { INVOICE_FEE_REFUSED_MESSAGE, invoiceFeeRefused } from "@/lib/customer-contracts/invoiceFeeRule";
import { parseAdminContractForm } from "@/lib/contracts/adminContractSchema";
import { todayInStockholm } from "@/lib/customer-contracts/signingMethod";
import { requireContractPermissionAction } from "@/lib/contracts/permissions";
import { contractLifecycleError, type ContractLifecycleRpcResult } from "@/lib/contracts/lifecycleErrors";
import { archiveContractProduct, deleteContractProduct } from "@/lib/contracts/adminMutations";
import { contractChannelLabel } from "@/lib/contracts/lifecycle";
import {
  publishContractChannel,
  setContractChannelPermission,
  unpublishContractChannel,
} from "@/lib/contracts/channelPublication";
import type { ContractPublicationChannel } from "@/lib/customer-contracts/types";

function contractMutationServiceClient() {
  const requestId = randomUUID();
  return createSupabaseServiceRequestClient({
    requestId,
    correlationId: requestId,
  });
}

function getString(formData: FormData, key: string): string {
  return String(formData.get(key) ?? "").trim();
}

function contractChannel(value: string): ContractPublicationChannel {
  if (value === "internal" || value === "website" || value === "api") {
    return value;
  }
  throw new Error("Ogiltig avtalskanal.");
}

function redirectBack(params: {
  companyId?: string | null;
  offerId?: string | null;
  surface?: "contracts" | "company";
  success?: string;
  error?: string;
}): never {
  const search = new URLSearchParams();
  if (params.success) search.set("success", params.success);
  if (params.error) search.set("error", params.error);
  if (params.surface === "company" && params.companyId) {
    redirect(
      `/admin/companies/${params.companyId}${search.size ? `?${search.toString()}` : ""}#tenant-internal-contracts`,
    );
  }
  if (params.companyId) search.set("company_id", params.companyId);
  if (params.offerId) search.set("edit_offer", params.offerId);
  redirect(`/admin/contracts?${search.toString()}`);
}

function actionSurface(formData: FormData): "contracts" | "company" {
  return getString(formData, "return_surface") === "company"
    ? "company"
    : "contracts";
}

async function errorMessage(
  error: unknown,
  context: {
    action: string;
    companyId?: string | null;
    userId?: string | null;
    metadata?: Record<string, unknown>;
  },
): Promise<string> {
  let userId = context.userId ?? null;
  if (!userId) {
    try {
      const supabase = await createSupabaseServerClient();
      const {
        data: { user },
      } = await supabase.auth.getUser();
      userId = user?.id ?? null;
    } catch {
      // Error persistence must never mask the original action error.
    }
  }
  return toSafeContractErrorPersisted(error, { ...context, userId });
}

function contractLifecycleFailure(result: ContractLifecycleRpcResult | null, fallback: string): Error {
  return contractLifecycleError(result, fallback);
}

function revalidateContractSurfaces(companyId: string): void {
  revalidatePath("/admin/contracts");
  revalidatePath("/admin/companies");
  revalidatePath(`/admin/companies/${companyId}`);
  revalidatePath("/admin/customers/intake");
  revalidatePath("/admin/customers");
  revalidatePath("/api/v1/website/public-contracts");
  revalidatePath("/api/v1/website/public-contracts/diagnostics");
  for (const tag of [
    `tenant-contracts:${companyId}`,
    `public-contracts:${companyId}`,
    `quote-contracts:${companyId}`,
    `website-contracts:${companyId}`,
  ]) {
    revalidateTag(tag, "max");
  }
}

export type ProductionPricePreview =
  | { version: string; text: string }
  | { error: string };

class ProductionPriceError extends Error {}

async function currentProductionPrice(companyId: string, userId: string) {
  const settings = await readProductionSettings(companyId, userId);
  if (settings.open !== true) {
    throw new ProductionPriceError("Bolaget måste vara öppet för produktionsavtal.");
  }
  const terms = settings.terms.production_contract;
  // The settings RPC returns the latest saved row, including future versions.
  // Its immutable id accompanies the model even for a second save on the same day.
  if (!terms || !("id" in terms) || typeof terms.id !== "string" || !terms.id.trim()) {
    throw new ProductionPriceError("En sparad prisversion för produktion krävs.");
  }
  if (!settings.today || !terms.valid_from || terms.valid_from > settings.today) {
    throw new ProductionPriceError("Bolagets senast sparade prisversion måste vara giltig i dag.");
  }
  const parsed = productionPriceModelSchema.safeParse(terms.price_model);
  if (!parsed.success) {
    throw new ProductionPriceError("Bolagets prismodell är ogiltig. Kontrollera produktionsvillkoren.");
  }
  const model = parsed.data;
  const version = createHash("sha256")
    .update(JSON.stringify([companyId, terms.id, terms.valid_from, model]))
    .digest("hex");
  return { companyId, model, versionId: terms.id, validFrom: terms.valid_from, version };
}

export async function previewProductionPriceAction(
  requestedCompanyId: string,
  editing: boolean,
): Promise<ProductionPricePreview> {
  try {
    const actor = await requireContractPermissionAction(
      editing ? "contracts.edit_draft" : "contracts.create",
      requestedCompanyId,
    );
    await requireContractPermissionAction("pricing.write", requestedCompanyId);
    if (typeof requestedCompanyId !== "string" || !requestedCompanyId.trim()) {
      throw new ProductionPriceError("Ett bolag krävs.");
    }
    const companyId = await assertUserCanOperateCompany(actor.userId, requestedCompanyId);
    if (companyId !== requestedCompanyId) throw new ProductionPriceError("Ogiltigt bolag.");
    await requireCompanyOperationalForWrites(companyId);
    const price = await currentProductionPrice(companyId, actor.userId);
    return {
      version: price.version,
      text: `${price.model.name} gäller från ${price.validFrom}. Villkoren är ${productionPriceText(price.model)}.`,
    };
  } catch (error) {
    unstable_rethrow(error);
    return { error: error instanceof ProductionPriceError
      ? error.message
      : "Kunde inte hämta bolagets prismodell. Kontrollera din behörighet och försök igen." };
  }
}

async function selectedProductionTerms(
  formData: FormData,
  input: ReturnType<typeof parseAdminContractForm>,
  companyId: string,
  userId: string,
) {
  const source = formData.has("production_price_source") ? getString(formData, "production_price_source") : "manual";
  const version = getString(formData, "production_price_version");
  if (["production_price_source", "production_price_version", "production_compensation_ore_per_kwh"]
    .some((key) => formData.getAll(key).length > 1)) {
    throw new ProductionPriceError("Ogiltigt prisval. Välj en ersättning för produktion.");
  }
  // Old forms and manually entered prices never inherit the company's default.
  if (source === "manual" && !version) return undefined;
  if (source !== "company" || !input.productionEnabled || input.companyId !== companyId ||
      !version || input.productionCompensationOrePerKwh) {
    throw new ProductionPriceError("Ogiltigt prisval. Välj fast pris eller hämta bolagets prismodell.");
  }
  const price = await currentProductionPrice(companyId, userId);
  if (version !== price.version) {
    throw new ProductionPriceError("Prisversionen är ogiltig eller har ändrats. Hämta och kontrollera villkoren på nytt.");
  }
  return { companyId: price.companyId, model: price.model, versionId: price.versionId };
}

export type SaveContractOfferState = {
  status: "idle" | "error";
  message: string | null;
};

export async function saveContractOfferAction(
  _previousState: SaveContractOfferState,
  formData: FormData,
): Promise<SaveContractOfferState> {
  const companyId = getString(formData, "company_id") || null;
  let result: { success: string; offerId: string };
  try {
    result = await saveContractOfferActionImpl(formData);
  } catch (error) {
    unstable_rethrow(error)
    return {
      status: "error",
      message: await errorMessage(error, {
        action: "save_contract_offer",
        companyId,
        metadata: { offerId: getString(formData, "id") || null },
      }),
    };
  }
  redirectBack({ companyId, offerId: result.offerId, success: result.success });
}

async function saveContractOfferActionImpl(
  formData: FormData,
): Promise<{ success: string; offerId: string }> {
  const input = parseAdminContractForm(formData);
  if (!["draft", "ready"].includes(input.lifecycleStatus)) {
    throw new Error(
      "Avtalsformuläret sparar endast utkast. Använd det separata publiceringskommandot efter kontroll av att avtalet är klart.",
    );
  }
  const actor = await requireContractPermissionAction(
    input.id ? "contracts.edit_draft" : "contracts.create",
    input.companyId,
  );
  await requireContractPermissionAction("pricing.write", input.companyId);

  const companyId = await assertUserCanOperateCompany(
    actor.userId,
    input.companyId,
  );
  await requireCompanyOperationalForWrites(companyId);

  let previous: Record<string, unknown> | null = null;
  if (input.id) {
    const { data: oldOffer, error: oldOfferError } = await supabaseService
      .from("contract_offers")
      .select("*")
      .eq("id", input.id)
      .eq("company_id", companyId)
      .maybeSingle();
    if (oldOfferError) throw oldOfferError;
    previous = (oldOffer as Record<string, unknown> | null) ?? null;
    if (!previous) throw new Error("Avtalet hittades inte för valt bolag.");

    const previousLifecycle = String(
      previous.lifecycle_status ??
        (previous.archived_at
          ? "archived"
          : previous.status === "active" && previous.is_active
            ? "published"
            : previous.status === "draft"
              ? "draft"
              : "paused"),
    );
    if (previousLifecycle === "closed") {
      throw new Error(
        "Ett stängt avtal är terminalt och får inte redigeras eller versioneras. Arkivera avtalet för historisk förvaring.",
      );
    }
    if (previousLifecycle === "archived") {
      throw new Error(
        "Ett arkiverat avtal är terminalt. Skapa en separat efterföljande produkt i stället för att återaktivera den arkiverade serien.",
      );
    }
    if (["published", "paused", "expired", "superseded"].includes(previousLifecycle)) {
      await requireContractPermissionAction("contracts.create_version", input.companyId);
    }
  }

  const productionTerms = await selectedProductionTerms(formData, input, companyId, actor.userId);
  const normalizedPricing = normalizeContractPricing({
    companyId,
    productionTerms,
    name: input.name,
    contractType: input.contractType,
    customerType: input.customerType,
    fixedPriceOrePerKwh: input.fixedPriceOrePerKwh,
    fixedPricesByArea: input.fixedPricesByArea,
    spotMarkupOrePerKwh: input.spotMarkupOrePerKwh,
    variableFeeOrePerKwh: input.variableFeeOrePerKwh,
    monthlyFeeSek: input.monthlyFeeSek,
    invoiceFeeSek: input.invoiceFeeSek,
    electricityCertificateOrePerKwh: getString(
      formData,
      "electricity_certificate_ore_per_kwh",
    ),
    portfolioManagementFeeAmount: input.portfolioManagementFeeAmount,
    portfolioManagementFeeUnit: input.portfolioManagementFeeUnit,
    portfolioManagementFeeCalculationBase:
      input.portfolioManagementFeeCalculationBase,
    portfolioId: input.portfolioId,
    portfolioSettlementTiming: input.portfolioSettlementTiming,
    portfolioEstimateRule: input.portfolioEstimateRule,
    portfolioShowHistoricalFinal: input.portfolioShowHistoricalFinal,
    portfolioShowIndication: input.portfolioShowIndication,
    greenFeeMode: input.greenFeeMode,
    greenFeeValue: input.greenFeeValue,
    startFeeSek: input.startFeeSek,
    administrationFeeSek: input.adminFeeSek,
    breakFeeSek: input.breakFeeSek,
    discountValue: input.discountValue,
    discountUnit: input.discountUnit,
    discountCalculationBase: input.discountCalculationBase,
    discountMonths: input.discountMonths,
    vatRate: input.vatRate,
    spotWeightPercent: input.spotWeightPercent,
    portfolioWeightPercent: input.portfolioWeightPercent,
    fixedWeightPercent: input.fixedWeightPercent,
    spotIntervalResolution: input.spotIntervalResolution,
    priceAreas: input.priceAreas,
    validFrom: input.validFrom,
    validTo: input.validTo,
    bindingMonths: input.bindingMonths,
    noticeMonths: input.noticeMonths,
    noticeDays: input.noticeDays,
    automaticRenewal: input.automaticRenewal,
    powerOfAttorneyRequired: input.powerOfAttorneyRequired,
    optionalFeeLines: input.optionalFees,
    productionEnabled: input.productionEnabled,
    productionCompensationOrePerKwh:
      input.productionCompensationOrePerKwh,
    productionVatRate: input.productionVatRate,
    productionSettlementMode: input.productionSettlementMode,
    websiteCardVisibility: {
      fixed_price: input.visibility.fixed_price,
      spot_markup: input.visibility.spot_markup,
      variable_fee: input.visibility.variable_fee,
      monthly_fee: input.visibility.monthly_fee,
      invoice_fee: input.visibility.invoice_fee,
      green_energy_fee: input.visibility.green_fee,
      electricity_certificate: input.visibility.electricity_certificate,
      start_fee: input.visibility.start_fee,
      administration_fee: input.visibility.admin_fee,
      break_fee: input.visibility.break_fee,
      portfolio_price: input.visibility.portfolio_price,
      portfolio_management_fee: input.visibility.portfolio_management_fee,
      campaign_discount: input.visibility.discount,
      optional_fees: input.visibility.optional_fees,
      production_compensation: productionTerms ? true : input.visibility.production_compensation,
    },
  });

  const legacyCommonFixedPriceOrePerKwh = commonFixedPriceOrePerKwh(
    normalizedPricing.snapshot,
    input.fixedPriceOrePerKwh,
    normalizedPricing.snapshot.price_areas,
  );

  const canonicalPricingCommand = buildCanonicalContractPricingCommand({
    pricingModel: normalizedPricing.pricingModel,
    pricingSnapshot: {
      ...normalizedPricing.snapshot,
      power_of_attorney_mode: input.powerOfAttorneyMode,
      automatic_renewal_term_months: input.automaticRenewalTermMonths,
      discount_starts_on_mode: input.discountStartsOnMode,
      max_customers: input.maxCustomers,
    },
    invoiceFeeSek: input.invoiceFeeSek,
  });
  const canonicalCommercialComponents = input.commercialComponents.map(
    (component) =>
      commercialComponentAsPriceComponent(component, {
        // Mallens egna rader används utan prisval vid kundintag. Där är villkoren inte prövade, och ett tillägg med
        // villkor får då inte tas ut.
        selected:
          isUnconditionalComponent(component) &&
          (component.selection_policy === "mandatory" ||
            component.selection_policy === "conditional" ||
            component.default_selected),
        selectionSource:
          component.selection_policy === "mandatory"
            ? "mandatory"
            : component.selection_policy === "conditional"
              ? "condition"
              : "default",
        eligible: true,
        siteCount: 1,
        invoiceDeliveryMethod: input.invoiceDeliveryMethods[0],
      }),
  );
  const canonicalCommercialSnapshot = {
    ...canonicalPricingCommand.pricing_snapshot,
    snapshot_schema: "gridex_contract_pricing_v6_selection",
    schema_version: "gridex_contract_pricing_v6_selection",
    price_options: input.priceOptions.map((option) => ({
      ...option,
      customer_type: option.customer_type ?? input.customerType,
      metadata: {
        ...option.metadata,
        customer_type: option.customer_type ?? input.customerType,
        is_default: option.default,
        selection_required: option.selection_required,
      },
    })),
    commercial_components: input.commercialComponents,
    // The price plan remains the one canonical engine. Selection metadata is
    // retained on each component and resolved to an exact subset at quote time.
    price_components: [
      ...(Array.isArray(
        canonicalPricingCommand.pricing_snapshot.price_components,
      )
        ? canonicalPricingCommand.pricing_snapshot.price_components
        : []),
      ...canonicalCommercialComponents,
    ],
    invoice_delivery_methods: input.invoiceDeliveryMethods,
    default_price_option_reference:
      input.priceOptions.find((option) => option.default)
        ?.price_option_reference ?? null,
  };

  if (invoiceFeeRefused({ energyDirection: normalizedPricing.snapshot.energy_direction, invoiceFeeSek: input.invoiceFeeSek, components: [...input.commercialComponents, ...input.optionalFees] })) {
    throw new Error(INVOICE_FEE_REFUSED_MESSAGE);
  }

  const payload = {
    name: input.name,
    slug: input.slug,
    status: input.legacyStatus,
    lifecycle_status: input.lifecycleStatus,
    contract_type: input.contractType,
    energy_direction: normalizedPricing.snapshot.energy_direction,
    customer_type: input.customerType,
    pricing_model: canonicalPricingCommand.pricing_model,
    campaign_name: input.campaignName,
    campaign_code: input.campaignCode,
    campaign_version: input.campaignVersion,
    terms_version: input.termsVersion,
    max_customers: input.maxCustomers,
    discount_value: input.discountValue,
    discount_unit: input.discountUnit,
    discount_calculation_base: input.discountCalculationBase,
    discount_months: input.discountMonths,
    discount_starts_on_mode: input.discountStartsOnMode,
    start_fee_sek: input.startFeeSek,
    admin_fee_sek: input.adminFeeSek,
    break_fee_sek: input.breakFeeSek,
    vat_rate: input.vatRate,
    description: input.description,
    // Legacy scalar is retained only when all area rows share one value.
    // Different SE prices live canonically in the immutable base components.
    fixed_price_ore_per_kwh: legacyCommonFixedPriceOrePerKwh,
    spot_markup_ore_per_kwh: input.spotMarkupOrePerKwh,
    variable_fee_ore_per_kwh: input.variableFeeOrePerKwh,
    monthly_fee_sek: input.monthlyFeeSek,
    invoice_fee_sek: canonicalPricingCommand.invoice_fee_sek,
    green_fee_mode: input.greenFeeMode,
    green_fee_value: input.greenFeeValue,
    default_binding_months: input.bindingMonths,
    default_notice_months: input.noticeMonths,
    default_notice_days: input.noticeDays,
    optional_fee_lines: input.optionalFees,
    automatic_renewal: input.automaticRenewal,
    automatic_renewal_term_months: input.automaticRenewalTermMonths,
    power_of_attorney_mode: input.powerOfAttorneyMode,
    power_of_attorney_required: input.powerOfAttorneyRequired,
    is_active: input.isActive,
    valid_from: input.validFrom,
    valid_to: input.validTo,
    channels: {
      // Draft/ready saves never publish. Channel activation is a separate,
      // readiness-gated lifecycle command.
      internal: "paused",
      website: "paused",
      api: "paused",
    },
  };

  const { data: commandData, error: commandError } = await contractMutationServiceClient().rpc(
    "gridex_upsert_internal_contract_offer_v3",
    {
      p_company_id: companyId,
      p_offer_id: input.id,
      p_payload: payload,
      p_pricing_snapshot: canonicalCommercialSnapshot,
      p_actor_user_id: actor.userId,
    },
  );
  if (productionTerms && commandError?.code === "23514") {
    if (commandError.message === "production_price_version_changed") {
      throw new ProductionPriceError("Prisversionen är ogiltig eller har ändrats. Hämta och kontrollera villkoren på nytt.");
    }
    if (commandError.message === "production_offers_closed") {
      throw new ProductionPriceError("Bolaget måste vara öppet för produktionsavtal.");
    }
  }
  if (commandError) throw commandError;
  if (!commandData || typeof commandData !== "object")
    throw new Error("Avtalskommandot returnerade inget resultat.");

  const lifecycleResult = commandData as ContractLifecycleRpcResult;
  if (lifecycleResult.ok === false) {
    throw contractLifecycleFailure(
      lifecycleResult,
      "Avtalsutkastet kunde inte sparas.",
    );
  }

  const command = commandData as unknown as {
    offer?: Record<string, unknown>;
    pricing?: {
      price_plan_id?: string;
      price_plan_version_id?: string;
      price_book_id?: string;
      version_label?: string;
      reused?: boolean;
    };
    contract_product_id?: string;
    contract_product_version_id?: string;
      tenant_contract_assignment_id?: string;
      price_option_references?: string[];
      component_references?: string[];
    company_id?: string;
    created_new_version?: boolean;
  };
  if (
    !command.offer?.id ||
    !command.pricing?.price_plan_id ||
    !command.pricing.price_plan_version_id ||
    !command.pricing.price_book_id ||
    !command.pricing.version_label ||
    !command.contract_product_id ||
    !command.contract_product_version_id ||
    !command.tenant_contract_assignment_id ||
    command.price_option_references?.length !== input.priceOptions.length ||
    command.component_references?.length !==
      input.commercialComponents.length ||
    command.company_id !== companyId ||
    command.offer.company_id !== companyId
  ) {
    throw new Error(
      "Avtalskommandot saknar fullständiga uppgifter om avtals- och prisversion.",
    );
  }

  // gridex_upsert_internal_contract_offer writes the canonical audit row atomically.
  // Do not write a second best-effort audit row outside the RPC transaction.

  revalidateContractSurfaces(companyId);

  return {
    offerId: String(command.offer.id),
    success: command.created_new_version
      ? `Ny låst avtalsversion skapades i samma produktserie. Prisversion ${command.pricing.version_label}.`
      : `Avtalsutkastet sparades. Prisversion ${command.pricing.version_label}.`,
  };
}

export async function archiveContractOfferAction(formData: FormData) {
  const companyId = getString(formData, "company_id") || null;
  let success: string;
  try {
    success = (await archiveContractOfferActionImpl(formData)).success;
  } catch (error) {
    unstable_rethrow(error)
    redirectBack({
      companyId,
      error: await errorMessage(error, {
        action: "archive_contract_offer",
        companyId,
        metadata: { offerId: getString(formData, "id") || null },
      }),
    });
  }
  redirectBack({ companyId, success });
}

export async function copyContractOfferAction(formData: FormData) {
  const companyId = getString(formData, "company_id") || null;
  const sourceOfferId = getString(formData, "id");
  let newOfferId: string;
  try {
    if (!companyId || !sourceOfferId) {
      throw new Error("Bolag och källavtal krävs för att skapa en kopia.");
    }
    const actor = await requireContractPermissionAction("contracts.create", companyId);
    const scopedCompanyId = await assertUserCanOperateCompany(
      actor.userId,
      companyId,
    );
    await requireCompanyOperationalForWrites(scopedCompanyId);

    const { data, error } = await contractMutationServiceClient().rpc(
      "gridex_copy_contract_offer_v1",
      {
        p_company_id: scopedCompanyId,
        p_source_offer_id: sourceOfferId,
        p_actor_user_id: actor.userId,
      },
    );
    if (error) throw error;
    const result = data as ContractLifecycleRpcResult & {
      new_contract_offer_id?: string;
    };
    if (result?.ok === false) {
      throw contractLifecycleFailure(
        result,
        "Avtalskopian kunde inte skapas.",
      );
    }
    newOfferId = String(result?.new_contract_offer_id ?? "");
    if (!newOfferId) {
      throw new Error(
        "Kopieringskommandot returnerade inte det nya avtalsutkastet.",
      );
    }
    revalidateContractSurfaces(scopedCompanyId);
  } catch (error) {
    unstable_rethrow(error)
    redirectBack({
      companyId,
      error: await errorMessage(error, {
        action: "copy_contract_offer",
        companyId,
        metadata: { sourceOfferId: sourceOfferId || null },
      }),
    });
  }
  redirectBack({
    companyId,
    offerId: newOfferId,
    success:
      "Ett nytt opublicerat avtalsutkast skapades. Kundavtal, offerter, signaturer, fullmakter och publiceringar kopierades inte.",
  });
}

async function archiveContractOfferActionImpl(
  formData: FormData,
): Promise<{ success: string }> {
  const actor = await requireContractPermissionAction("contracts.archive", getString(formData, "company_id"));
  const supabase = await createSupabaseServerClient();
  const {
    data: { user },
  } = await supabase.auth.getUser();
  if (!user) throw new Error("Unauthorized");

  const companyId = await assertUserCanOperateCompany(
    user.id,
    getString(formData, "company_id"),
  );
  const id = getString(formData, "id");
  if (!id) throw new Error("Avtal saknas.");

  const result = await archiveContractProduct({
    companyId,
    offerId: id,
    actorUserId: actor.userId,
  });
  if (!result?.ok || result.mode !== "archived") {
    throw contractLifecycleFailure(result, "Avtalet kunde inte arkiveras säkert.");
  }

  revalidateContractSurfaces(companyId);
  return {
    success:
      "Avtalet arkiverades och är dolt från kundintaget. Historiska kundavtal påverkas inte.",
  };
}

export async function deleteContractOfferAction(formData: FormData) {
  const companyId = getString(formData, "company_id") || null;
  let success: string;
  try {
    success = (await deleteContractOfferActionImpl(formData)).success;
  } catch (error) {
    unstable_rethrow(error)
    redirectBack({
      companyId,
      error: await errorMessage(error, {
        action: "delete_contract_offer",
        companyId,
        metadata: { offerId: getString(formData, "id") || null },
      }),
    });
  }
  redirectBack({ companyId, success });
}

async function deleteContractOfferActionImpl(
  formData: FormData,
): Promise<{ success: string }> {
  const actor = await requireContractPermissionAction("contracts.delete_unused", getString(formData, "company_id"));
  const supabase = await createSupabaseServerClient();
  const {
    data: { user },
  } = await supabase.auth.getUser();
  if (!user) throw new Error("Unauthorized");

  const companyId = await assertUserCanOperateCompany(
    user.id,
    getString(formData, "company_id"),
  );
  const id = getString(formData, "id");
  if (!id) throw new Error("Avtal saknas.");

  const result = await deleteContractProduct({
    companyId,
    offerId: id,
    actorUserId: actor.userId,
    expectedPreviewToken:
      getString(formData, "expected_preview_token") || null,
  });
  if (!result?.ok || result.mode !== "deleted") {
    throw contractLifecycleFailure(result, "Avtalet kunde inte tas bort säkert.");
  }

  revalidateContractSurfaces(companyId);
  return {
    success:
      "Oanvänt avtalsutkast raderades. Signerade kundavtal raderas aldrig automatiskt.",
  };
}

export async function closeContractOfferAction(formData: FormData) {
  const companyId = getString(formData, "company_id") || null;
  let success: string;
  try {
    const actor = await requireContractPermissionAction("contracts.close", companyId);
    if (!companyId) throw new Error("Bolag saknas.");
    await assertUserCanOperateCompany(actor.userId, companyId);
    const offerId = getString(formData, "id");
    const reason = getString(formData, "reason");
    if (!offerId) throw new Error("Avtal saknas.");
    if (!reason) throw new Error("Ange varför avtalet ska stängas.");

    const { data, error } = await contractMutationServiceClient().rpc(
      "gridex_close_contract_product",
      {
        p_company_id: companyId,
        p_offer_id: offerId,
        p_actor_user_id: actor.userId,
        p_reason: reason,
      },
    );
    if (error) throw error;
    const result = data as ContractLifecycleRpcResult | null;
    if (!result?.ok) {
      throw contractLifecycleFailure(result, "Avtalet kunde inte stängas.");
    }
    revalidateContractSurfaces(companyId);
    success =
      "Avtalet stängdes för ny försäljning och kan nu arkiveras. Kundavtal och sparade avtalskopior finns kvar.";
  } catch (error) {
    unstable_rethrow(error)
    redirectBack({
      companyId,
      error: await errorMessage(error, {
        action: "close_contract_offer",
        companyId,
        metadata: { offerId: getString(formData, "id") || null },
      }),
    });
  }
  redirectBack({ companyId, success });
}

export async function updateTenantContractChannelAction(formData: FormData) {
  let success: string;
  try {
    success = await updateTenantContractChannelActionImpl(formData);
  } catch (error) {
    unstable_rethrow(error)
    redirectBack({
      companyId: getString(formData, "company_id") || null,
      error: await errorMessage(error, {
        action: "update_contract_channel",
        companyId: getString(formData, "company_id") || null,
      }),
    });
  }
  redirectBack({
    companyId: getString(formData, "company_id") || null,
    success,
  });
}

async function updateTenantContractChannelActionImpl(
  formData: FormData,
): Promise<string> {
  const companyId = getString(formData, "company_id");
  const assignmentId = getString(formData, "assignment_id");
  const channel = getString(formData, "channel") || "website";
  const status = getString(formData, "status") || "paused";
  if (!companyId || !assignmentId) {
    throw new Error("Bolag eller avtalstilldelning saknas.");
  }
  const canonicalChannel = contractChannel(channel);
  if (!["active", "paused", "ended"].includes(status)) {
    throw new Error("Ogiltig kanalstatus.");
  }

  const requiredPermission =
    status === "active"
      ? `contracts.publish.${canonicalChannel}`
      : "contracts.pause";
  const actor = await requireContractPermissionAction(requiredPermission, companyId);
  if (status === "active") {
    await requireContractPermissionAction("pricing.publish", companyId);
  }
  await assertUserCanOperateCompany(actor.userId, companyId);
  if (status === "active") {
    await requireCompanyOperationalForWrites(companyId);
  }

  const { data: assignment, error: assignmentError } = await supabaseService
    .from("tenant_contract_assignments")
    .select(
      "id,company_id,contract_product_version_id,website_publication_allowed,internal_sales_allowed,api_publication_allowed",
    )
    .eq("id", assignmentId)
    .eq("company_id", companyId)
    .maybeSingle();
  if (assignmentError) throw assignmentError;
  if (!assignment) throw new Error("Avtalstilldelningen hittades inte.");
  const { data: offer, error: offerError } = await supabaseService
    .from("contract_offers")
    .select("id,lifecycle_status")
    .eq("company_id", companyId)
    .eq("contract_product_version_id", assignment.contract_product_version_id)
    .order("version_number", { ascending: false })
    .limit(1)
    .maybeSingle();
  if (offerError) throw offerError;
  if (!offer) throw new Error("Avtalsversionen för tilldelningen saknas.");
  if (!(["published", "paused"] as const).includes(offer.lifecycle_status as "published" | "paused") && status === "active") {
    throw new Error("Endast en publicerad eller pausad avtalsversion kan aktiveras i en kanal.");
  }

  if (status === "active") {
    await publishContractChannel({
      companyId,
      offerId: offer.id,
      channel: canonicalChannel,
      actorUserId: actor.userId,
    });
  } else if (status === "paused") {
    await unpublishContractChannel({
      companyId,
      offerId: offer.id,
      channel: canonicalChannel,
      actorUserId: actor.userId,
    });
  } else {
    const { data, error } = await contractMutationServiceClient().rpc(
      "gridex_end_contract_channel",
      {
        p_company_id: companyId,
        p_offer_id: offer.id,
        p_channel: canonicalChannel,
        p_actor_user_id: actor.userId,
      },
    );
    if (error) throw error;
    const result = data as ContractLifecycleRpcResult | null;
    if (!result?.ok) {
      throw contractLifecycleFailure(
        result,
        "Kanalen kunde inte avslutas atomärt.",
      );
    }
  }

  revalidateContractSurfaces(companyId);
  return status === "active"
    ? "Försäljningskanalen publicerades från samma låsta avtalsversion."
    : status === "ended"
      ? "Försäljningskanalen avslutades utan att ändra signerad historik."
      : "Försäljningskanalen pausades utan att ändra signerad historik.";
}


export async function pauseContractOfferAction(formData: FormData) {
  const companyId = getString(formData, "company_id") || null;
  try {
    const actor = await requireContractPermissionAction("contracts.pause", companyId);
    if (!companyId) throw new Error("Bolag saknas.");
    await assertUserCanOperateCompany(actor.userId, companyId);
    const offerId = getString(formData, "id");
    if (!offerId) throw new Error("Avtal saknas.");
    const { data, error } = await contractMutationServiceClient().rpc("gridex_pause_contract_channels", {
      p_company_id: companyId,
      p_offer_id: offerId,
      p_actor_user_id: actor.userId,
    });
    if (error) throw error;
    const result = data as ContractLifecycleRpcResult | null;
    if (!result?.ok) throw contractLifecycleFailure(result, "Avtalet kunde inte pausas.");
    revalidateContractSurfaces(companyId);
  } catch (error) {
    unstable_rethrow(error)
    redirectBack({
      companyId,
      error: await errorMessage(error, {
        action: "pause_contract_offer",
        companyId,
        metadata: { offerId: getString(formData, "id") || null },
      }),
    });
  }
  redirectBack({ companyId, success: "Avtalet pausades i samtliga aktiva försäljningskanaler." });
}

export async function publishContractVersionAction(formData: FormData) {
  const companyId = getString(formData, "company_id") || null;
  let startsLater: string | null = null;
  let notSellableYet = false;
  try {
    const actor = await requireContractPermissionAction("contracts.publish", companyId);
    await requireContractPermissionAction("pricing.publish", companyId);
    if (!companyId) throw new Error("Bolag saknas.");
    if (!actor.isPlatformAdmin) {
      await assertUserCanOperateCompany(actor.userId, companyId);
    }
    const company = await requireCompanyOperationalForWrites(companyId);
    if (actor.isPlatformAdmin && !isCompanyWritableInTenantWorkspace(company.status)) {
      throw new Error("Bolaget är inte operativt för avtalspublicering.");
    }
    const offerId = getString(formData, "id");
    if (!offerId) throw new Error("Avtal saknas.");

    const { data, error } = await contractMutationServiceClient().rpc(
      "gridex_publish_internal_contract_version",
      {
        p_company_id: companyId,
        p_offer_id: offerId,
        p_actor_user_id: actor.userId,
      },
    );
    if (error) throw error;
    const result = data as ContractLifecycleRpcResult | null;
    if (!result?.ok) {
      throw contractLifecycleFailure(
        result,
        "Avtalsversionen kunde inte publiceras.",
      );
    }
    // Den låsta versionen syns i kundregistreringen först när den interna försäljningen är publicerad.
    // Databasen kräver samma rättigheter som ovan och gör om sina kontroller. Hemsidan ingår inte.
    const validFrom = (data as { offer?: { valid_from?: string | null } } | null)?.offer?.valid_from ?? null;
    if (validFrom && validFrom > todayInStockholm()) startsLater = validFrom;
    else {
      try {
        await publishContractChannel({ companyId, offerId, channel: "internal", actorUserId: actor.userId });
      } catch (error) {
        // Publiceringen är sparad. Ett bolag som inte är aktiverat ännu får avtalet valbart när det aktiveras.
        if (!(error instanceof Error) || error.message !== "contract_channel_availability_verification_failed") throw error;
        notSellableYet = true;
      }
    }
    revalidateContractSurfaces(companyId);
  } catch (error) {
    unstable_rethrow(error)
    redirectBack({
      companyId,
      error: await errorMessage(error, {
        action: "publish_contract_version",
        companyId,
        metadata: { offerId: getString(formData, "id") || null },
      }),
    });
  }
  redirectBack({
    companyId,
    success: startsLater
      ? `Avtalet är kontrollerat och låst. Det gäller från ${startsLater}. Ta det i bruk här den dagen, så går det att välja när du registrerar en kund.`
      : notSellableYet
        ? "Avtalet är kontrollerat och låst, men går inte att välja för kunder ännu. Det går när bolaget är aktivt. Är bolaget redan aktivt, kontrollera avtalets datum och högsta antal kunder."
      : "Avtalet är kontrollerat och i bruk. Det går nu att välja när du registrerar en kund.",
  });
}


// A website publication can be saved before the company itself is active.
// Only explain this after reading back the same company's saved channel.
async function websiteAwaitingActivation(companyId: string, offerId: string) {
  const [company, offer] = await Promise.all([
    getCompanyById(companyId),
    getContractOfferById(offerId, companyId),
  ]);
  return company?.id === companyId && company.status === "onboarding" &&
    offer?.company_id === companyId && offer.id === offerId &&
    offer.assignment_status === "active" && offer.website_publication_allowed &&
    offer.website_channel_status === "active" && offer.website_available_now === false;
}

export async function publishContractChannelAction(formData: FormData) {
  const companyId = getString(formData, "company_id") || null;
  const channelInput = getString(formData, "channel") || "website";
  const surface = actionSurface(formData);
  let websiteOfferId: string | null = null;
  let channel: ContractPublicationChannel;
  try {
    channel = contractChannel(channelInput);
    const actor = await requireContractPermissionAction(
      `contracts.publish.${channel}`,
      companyId,
    );
    await requireContractPermissionAction("pricing.publish", companyId);
    if (!companyId) throw new Error("Bolag saknas.");
    await assertUserCanOperateCompany(actor.userId, companyId);
    await requireCompanyOperationalForWrites(companyId);
    const offerId = getString(formData, "id");
    if (!offerId) throw new Error("Avtal saknas.");
    if (channel === "website") websiteOfferId = offerId;
    await publishContractChannel({
      companyId,
      offerId,
      channel,
      actorUserId: actor.userId,
    });
    revalidateContractSurfaces(companyId);
  } catch (error) {
    unstable_rethrow(error)
    const message = await errorMessage(error, {
      action: "contract_channel_publish_failed",
      companyId,
      metadata: {
        offerId: getString(formData, "id") || null,
        channel: channelInput,
      },
    });
    const awaitingActivation = companyId && websiteOfferId && error instanceof Error &&
      error.message === "contract_channel_availability_verification_failed" &&
      await websiteAwaitingActivation(companyId, websiteOfferId).catch(() => false);
    redirectBack({
      companyId,
      surface,
      error: awaitingActivation
        ? "Hemsidans avtalskanal är sparad. Avtalet är ännu inte tillgängligt på hemsidan. Slutför bolagets aktivering i Bolag och kontrollera sedan avtalet igen." +
          (message.match(/ Referens: [A-Z0-9]+\.$/)?.[0] ?? "")
        : message,
    });
  }
  redirectBack({
    companyId,
    surface,
    success: `${contractChannelLabel(channel)} publicerades från samma låsta avtalsversion.`,
  });
}

export async function unpublishContractChannelAction(formData: FormData) {
  const companyId = getString(formData, "company_id") || null;
  const channelInput = getString(formData, "channel") || "website";
  const surface = actionSurface(formData);
  let channel: ContractPublicationChannel;
  try {
    channel = contractChannel(channelInput);
    const actor = await requireContractPermissionAction("contracts.pause", companyId);
    if (!companyId) throw new Error("Bolag saknas.");
    await assertUserCanOperateCompany(actor.userId, companyId);
    const offerId = getString(formData, "id");
    if (!offerId) throw new Error("Avtal saknas.");
    await unpublishContractChannel({
      companyId,
      offerId,
      channel,
      actorUserId: actor.userId,
    });
    revalidateContractSurfaces(companyId);
  } catch (error) {
    unstable_rethrow(error)
    redirectBack({
      companyId,
      surface,
      error: await errorMessage(error, {
        action: "unpublish_contract_channel",
        companyId,
        metadata: {
          offerId: getString(formData, "id") || null,
          channel: channelInput,
        },
      }),
    });
  }
  redirectBack({
    companyId,
    surface,
    success: `${contractChannelLabel(channel)} avpublicerades. Publiceringsbehörigheten finns kvar.`,
  });
}

export async function setContractChannelPermissionAction(formData: FormData) {
  const companyId = getString(formData, "company_id") || null;
  const channelInput = getString(formData, "channel");
  const allowed = getString(formData, "allowed") === "true";
  const surface = actionSurface(formData);
  let channel: ContractPublicationChannel;
  try {
    channel = contractChannel(channelInput);
    const actor = await requireContractPermissionAction(
      "contracts.permissions.manage",
      companyId,
    );
    if (!companyId) throw new Error("Bolag saknas.");
    const scopedCompanyId = await assertUserCanOperateCompany(
      actor.userId,
      companyId,
    );
    const assignmentId = getString(formData, "assignment_id");
    if (!assignmentId) throw new Error("Avtalstilldelning saknas.");
    await setContractChannelPermission({
      companyId: scopedCompanyId,
      assignmentId,
      channel,
      allowed,
      actorUserId: actor.userId,
      reason: getString(formData, "reason") || null,
    });
    revalidateContractSurfaces(scopedCompanyId);
  } catch (error) {
    unstable_rethrow(error)
    redirectBack({
      companyId,
      surface,
      error: await errorMessage(error, {
        action: "set_contract_channel_permission",
        companyId,
        metadata: {
          assignmentId: getString(formData, "assignment_id") || null,
          channel: channelInput,
          allowed,
        },
      }),
    });
  }
  redirectBack({
    companyId,
    surface,
    success: allowed
      ? `${contractChannelLabel(channel)} fick publiceringsbehörighet. Publicera kanalen som ett separat steg.`
      : `${contractChannelLabel(channel)} förlorade publiceringsbehörigheten. Kanalstatus ändrades inte.`,
  });
}

export async function cleanupUnusedContractDraftsAction(formData: FormData) {
  const companyId = getString(formData, "company_id") || null;
  const apply = getString(formData, "apply") === "true";
  let success: string;
  try {
    const actor = await requireContractPermissionAction("contracts.delete_unused", companyId);
    if (!companyId) throw new Error("Bolag saknas.");
    await assertUserCanOperateCompany(actor.userId, companyId);
    const { data, error } = await contractMutationServiceClient().rpc("gridex_cleanup_unused_contract_drafts", {
      p_company_id: companyId,
      p_actor_user_id: actor.userId,
      p_apply: apply,
    });
    if (error) throw error;
    const result = data as {
      ok?: boolean;
      scanned_count?: number;
      deletable_count?: number;
      deleted_count?: number;
      blocked_count?: number;
      error_count?: number;
      items?: Array<{
        action?: string;
        name?: string;
        reference?: string;
        reason_codes?: string[];
      }>;
    } | null;
    if (!result?.ok) throw new Error("Rensningsanalysen misslyckades.");
    revalidateContractSurfaces(companyId);
    const blockedExamples = (result.items ?? [])
      .filter((item) => item.action === "blocked" || item.action === "error")
      .slice(0, 3)
      .map((item) => {
        const reason = item.reference
          ? `referens ${item.reference}`
          : item.reason_codes?.join(", ") || "okänd blockerare";
        return `${item.name ?? "Namnlöst avtal"}: ${reason}`;
      })
      .join(" · ");
    success = apply
      ? `${result.deleted_count ?? 0} av ${result.deletable_count ?? 0} raderbara utkast raderades. ${result.blocked_count ?? 0} blockerades och ${result.error_count ?? 0} fick tekniska fel.${blockedExamples ? ` Exempel: ${blockedExamples}` : ""}`
      : `Dry-run klar: ${result.scanned_count ?? 0} utkast analyserades, ${result.deletable_count ?? 0} kan raderas och ${result.blocked_count ?? 0} är blockerade.${blockedExamples ? ` Exempel: ${blockedExamples}` : ""}`;
  } catch (error) {
    unstable_rethrow(error)
    redirectBack({
      companyId,
      error: await errorMessage(error, {
        action: "cleanup_unused_contract_drafts",
        companyId,
      }),
    });
  }
  redirectBack({ companyId, success });
}
