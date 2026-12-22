import { contractDocumentMixShares } from "@/lib/customer-contracts/documentProduct";
import { hasOutdatedMarkupRule, OUTDATED_MARKUP_RULE_CODE, OUTDATED_MARKUP_RULE_MESSAGE } from "@/lib/pricing/markupBasis";

export const UNSUPPORTED_MIX_CODE = "CONTRACT_TEMPLATE_UNSUPPORTED_MIX";
export const UNSUPPORTED_MIX_MESSAGE =
  "Mixen kan inte säljas: det finns ingen avtalsmall för den. En mix består av rörligt pris och antingen fast pris eller förvaltat pris. Ett avtal med rörligt, förvaltat och fast pris samtidigt, eller med förvaltat och fast pris utan rörlig del, har ingen avtalsmall. En ny version av avtalet krävs, med en mix som har avtalsmall.";

/** Only spot + fixed and spot + managed have a contract template (documentProduct.ts). */
export function isUnsupportedMix(shares: { spot: number | null; portfolio: number | null; fixed: number | null }): boolean {
  return (shares.fixed ?? 0) > 0 && (shares.portfolio ?? 0) > 0;
}

export type OfferSaleBlock = { code: string; message: string };

/** Why an offer cannot be published or sold until the company has published a new version of it. */
export function offerSaleBlock(input: { contractType: unknown; snapshot: unknown }): OfferSaleBlock | null {
  if (hasOutdatedMarkupRule(input)) return { code: OUTDATED_MARKUP_RULE_CODE, message: OUTDATED_MARKUP_RULE_MESSAGE };
  if (input.contractType !== "mixed" || !input.snapshot || typeof input.snapshot !== "object" || Array.isArray(input.snapshot)) return null;
  const { spotPercent, portfolioPercent, fixedPercent } = contractDocumentMixShares(input.snapshot as Record<string, unknown>);
  return isUnsupportedMix({ spot: spotPercent, portfolio: portfolioPercent, fixed: fixedPercent })
    ? { code: UNSUPPORTED_MIX_CODE, message: UNSUPPORTED_MIX_MESSAGE }
    : null;
}

/** The same check for a catalogue row, whichever of its frozen prices is used. */
export function catalogueOfferSaleBlock(offer: {
  contract_type: unknown;
  commercial_snapshot?: unknown;
  version_snapshot?: { pricing_snapshot?: unknown } | null;
}): OfferSaleBlock | null {
  for (const snapshot of [offer.commercial_snapshot, offer.version_snapshot?.pricing_snapshot]) {
    const block = offerSaleBlock({ contractType: offer.contract_type, snapshot });
    if (block) return block;
  }
  return null;
}

/** Stops a publication; `code` tells an integration that a new version is needed. */
export class OfferSaleBlockedError extends Error {
  readonly code = "offer_republish_required";
  constructor(block: OfferSaleBlock) {
    super(block.message);
    this.name = "OfferSaleBlockedError";
  }
}
