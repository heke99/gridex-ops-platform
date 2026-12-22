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
