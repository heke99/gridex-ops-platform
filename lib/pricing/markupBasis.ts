import { priceNumber } from "@/lib/pricing/priceNumber";
import type { PriceComponent } from "@/lib/pricing/types";

/**
 * AVT-013: which kWh a per-kWh markup is charged on. A mix of a variable and a
 * fixed share (contract template "mixpris_fast") says "Fast påslag på rörlig
 * andel": the fixed price already includes every markup for its share. A
 * managed mix (template "mixpris_forvaltat") charges the markup once per
 * consumed kWh. The basis is frozen on the price row, never guessed at billing.
 */
export type MarkupBasis = "spot_share_kwh" | "all_kwh";

type Shares = { spot: number; portfolio: number; fixed: number };

export function markupBasisForShares(shares: Shares): MarkupBasis {
  return shares.spot > 0 && shares.fixed > 0 && shares.portfolio <= 0
    ? "spot_share_kwh"
    : "all_kwh";
}

/** The metadata a mix contract's markup row is frozen with. */
export function markupBasisMetadata(shares: Shares): Record<string, unknown> {
  return markupBasisForShares(shares) === "spot_share_kwh"
    ? { markup_basis: "spot_share_kwh", markup_share_percent: shares.spot }
    : { markup_basis: "all_kwh" };
}

export function markupRowName(name: string, shares: Shares): string {
  return markupBasisForShares(shares) === "spot_share_kwh"
    ? `${name} på rörlig andel`
    : name;
}

export class MarkupBasisError extends Error {
  readonly code = "markup_basis_invalid";
  constructor(name: string) {
    super(
      `Prisraden "${name}" gäller den rörliga andelen, men avtalets rörliga andel saknas på prisraden. Rätta andelen i avtalets priser innan fakturering.`,
    );
    this.name = "MarkupBasisError";
  }
}

/** The kWh share (percent) a frozen per-kWh row applies to; 100 without a basis. */
export function markupSharePercent(component: PriceComponent): number {
  if (component.metadata?.markup_basis !== "spot_share_kwh") return 100;
  const share = component.metadata.markup_share_percent;
  if (typeof share !== "number" || !(share > 0 && share <= 100))
    throw new MarkupBasisError(component.name);
  return share;
}

const PER_KWH_MARKUP_CODES = new Set(["spot_markup", "markup", "markup_ore_per_kwh", "variable_fee"]);

function rows(...values: unknown[]): Record<string, unknown>[] {
  const list = values.find((value) => Array.isArray(value) && value.length > 0) as unknown[] | undefined;
  return (list ?? []).filter((row): row is Record<string, unknown> =>
    Boolean(row && typeof row === "object" && !Array.isArray(row)));
}

/**
 * True for a published price of a variable and fixed mix whose markup row was
 * frozen before AVT-013, so it does not say that the markup applies to the
 * variable share only. It would be charged on all kWh against the contract text.
 */
export function hasOutdatedMarkupRule(input: {
  contractType: unknown;
  snapshot: unknown;
}): boolean {
  if (input.contractType !== "mixed") return false;
  if (!input.snapshot || typeof input.snapshot !== "object" || Array.isArray(input.snapshot)) return false;
  const snapshot = input.snapshot as Record<string, unknown>;
  const sources = new Set(
    rows(snapshot.base_price_components_snapshot, snapshot.base_components)
      .filter((row) => (priceNumber(row.weight_percent ?? row.weightPercent) ?? 0) > 0)
      .map((row) => row.source_type ?? row.sourceType),
  );
  if (!sources.has("spot") || !sources.has("fixed") || sources.has("portfolio")) return false;
  return rows(snapshot.price_components_snapshot, snapshot.price_components).some((row) => {
    const metadata = (row.metadata ?? {}) as Record<string, unknown>;
    const code = String(
      row.component_code ?? row.componentCode ?? row.component_type ?? row.componentType ?? metadata.component_code ?? "",
    ).toLowerCase();
    return PER_KWH_MARKUP_CODES.has(code) && (priceNumber(row.amount) ?? 0) > 0 && !metadata.markup_basis;
  });
}

/** The same check for a catalogue row, whichever of its frozen prices is used. */
export function offerHasOutdatedMarkupRule(offer: {
  contract_type: unknown;
  commercial_snapshot?: unknown;
  version_snapshot?: { pricing_snapshot?: unknown } | null;
}): boolean {
  return [offer.commercial_snapshot, offer.version_snapshot?.pricing_snapshot].some((snapshot) =>
    hasOutdatedMarkupRule({ contractType: offer.contract_type, snapshot }));
}

export const OUTDATED_MARKUP_RULE_CODE = "MARKUP_RULE_OUTDATED";
export const OUTDATED_MARKUP_RULE_MESSAGE =
  "Påslaget följer en äldre regel och skulle tas ut på hela förbrukningen i stället för på den rörliga andelen. En ny version av avtalet krävs: skapa och publicera den innan avtalet säljs.";

/** Stops a sale or publication of an offer with the older markup rule. */
export class OutdatedMarkupRuleError extends Error {
  readonly code = "offer_republish_required";
  constructor() {
    super(OUTDATED_MARKUP_RULE_MESSAGE);
    this.name = "OutdatedMarkupRuleError";
  }
}
