// The price of a billing segment for underlayEngine.ts: the windows of the price versions and the frozen price an underlay carries.
import { isPriceArea } from "@/lib/pricing/types";
import { isFullMonthFee } from "@/lib/pricing/monthlyFee";
import { normalizePriceComponent } from "@/lib/pricing/snapshotComponents";
import { type EstimateProposal } from "@/lib/billing/estimatedUnderlay";
import { type HeldUnderlayPoint } from "@/lib/billing/underlayPeriodOverlap";
import { type JsonRecord, addDays, instantMicros, localDateBoundary, object, text } from "./underlayIntervals";
import { lastIncludedBillingDate, stockholmCivilDate } from "./underlayContractCoverage";

export function normalizedPriceArea(value: unknown): string | null {
  const candidate = text(value)?.toUpperCase() ?? null;
  return candidate && isPriceArea(candidate) ? candidate : null;
}

export type PriceWindow = { start: string; end: string; snapshot: JsonRecord | null };

export function isCanonicalZeroInvoiceFeeOnly(components: unknown): boolean {
  if (!Array.isArray(components) || components.length !== 1) return false;
  const fee = object(components[0]);
  return fee.component_code === "invoice_fee" &&
    fee.component_type === "invoice_fee" &&
    fee.calculation_type === "per_invoice" &&
    fee.unit === "sek_invoice" &&
    fee.status === "active" &&
    object(fee.metadata).lifecycle === "per_invoice" &&
    fee.amount === 0;
}

type RenewalMonthlyFee = { amount: number; vatApplicable: boolean };

/**
 * The monthly fee of one price version and the version without it (and without the hidden zero
 * invoice fee), so the energy rules can judge the rest. Null: the fees cannot be read as at most
 * one ordinary monthly fee, or the frozen JSON and the stored rows disagree.
 */
export function separateMonthlyFee(snapshot: JsonRecord): { fee: RenewalMonthlyFee | null; energyOnly: JsonRecord } | null {
  const read = (components: unknown) => {
    if (!Array.isArray(components)) return { fee: null, rest: components };
    const fees: RenewalMonthlyFee[] = [];
    const rest = components.filter((item) => {
      const row = object(item);
      const component = normalizePriceComponent(row);
      if (component && isFullMonthFee(component) && component.amount >= 0 && (row.status === undefined || row.status === "active")) {
        fees.push({ amount: component.amount, vatApplicable: component.vatApplicable !== false });
        return false;
      }
      return !isCanonicalZeroInvoiceFeeOnly([item]);
    });
    return fees.length > 1 ? null : { fee: fees[0] ?? null, rest };
  };
  const json = object(snapshot.snapshot_json);
  const parts = [["snapshot", snapshot], ["json", json]] as const;
  const fees: Array<RenewalMonthlyFee | null> = [];
  const copies = { snapshot: { ...snapshot } as JsonRecord, json: { ...json } as JsonRecord };
  for (const [key, source] of parts) {
    for (const field of ["price_components_snapshot", "price_components"]) {
      if (!Array.isArray(source[field])) continue;
      const separated = read(source[field]);
      if (!separated) return null;
      fees.push(separated.fee);
      copies[key][field] = separated.rest;
    }
  }
  if (fees.some((fee) => !sameMonthlyFee(fee, fees[0]))) return null;
  return { fee: fees[0] ?? null, energyOnly: { ...copies.snapshot, snapshot_json: copies.json } };
}

function sameMonthlyFee(left: RenewalMonthlyFee | null, right: RenewalMonthlyFee | null): boolean {
  const amount = left?.amount ?? 0;
  return amount === (right?.amount ?? 0) && (amount === 0 || left?.vatApplicable === right?.vatApplicable);
}

export function planPriceWindows(segment: { start: string; end: string }, snapshots: JsonRecord[]): PriceWindow[] | null {
  if (!snapshots.length) return [{ start: segment.start, end: segment.end, snapshot: null }];
  const windows: PriceWindow[] = [];
  let cursor = instantMicros(segment.start);
  const segmentEnd = instantMicros(segment.end);
  if (cursor === null || segmentEnd === null || snapshots.length > 32) return null;
  const firstDate = stockholmCivilDate(segment.start);
  const lastDate = lastIncludedBillingDate(segment.end);
  for (const snapshot of snapshots) {
    const validFrom = text(snapshot.valid_from);
    const validTo = text(snapshot.valid_to);
    if (!validFrom || validFrom > lastDate || (validTo !== null && validTo < validFrom)) return null;
    const start = validFrom <= firstDate ? segment.start : localDateBoundary(validFrom);
    const end = validTo === null || validTo >= lastDate ? segment.end : localDateBoundary(addDays(validTo, 1));
    const windowEnd = instantMicros(end);
    if (instantMicros(start) !== cursor || windowEnd === null || windowEnd <= cursor || windowEnd > segmentEnd) return null;
    windows.push({ start, end, snapshot });
    cursor = windowEnd;
  }
  return cursor === segmentEnd ? windows : null;
}

export function snapshotPayload(snapshot: JsonRecord | null): JsonRecord {
  if (!snapshot) return {};
  const snapshotJson = object(snapshot.snapshot_json);
  const schemaVersion =
    text(snapshot.snapshot_schema_version) ??
    text(snapshotJson.snapshot_schema) ??
    text(snapshotJson.schema_version);
  if (schemaVersion === "gridex_contract_pricing_v6_selection") {
    const contractType = text(snapshotJson.contract_type);
    if (
      (!text(snapshot.price_option_reference) &&
        !text(snapshotJson.price_option_reference)) ||
      (!text(snapshot.invoice_delivery_method) &&
        !text(snapshotJson.invoice_delivery_method)) ||
      (contractType === "fixed" &&
        !text(snapshot.area_price_reference) &&
        !text(snapshotJson.area_price_reference)) ||
      !Array.isArray(snapshot.base_price_components_snapshot) ||
      !Array.isArray(snapshot.price_components_snapshot) ||
      !normalizedPriceArea(snapshotJson.price_area)
    ) {
      throw new Error(
        "Kundavtalets v6-prissnapshot saknar prisalternativ, områdesrad, faktureringssätt, låst prisområde eller exakta komponenter.",
      );
    }
  }
  return {
    ...snapshotJson,
    contract_price_snapshot_id: text(snapshot.id),
    pricing_model:
      text(snapshot.pricing_model) ??
      text(object(snapshot.snapshot_json).pricing_model),
    base_price_components: Array.isArray(
      snapshot.base_price_components_snapshot,
    )
      ? snapshot.base_price_components_snapshot
      : [],
    price_components: Array.isArray(snapshot.price_components_snapshot)
      ? snapshot.price_components_snapshot
      : [],
  };
}

export type UnderlayResult = {
  underlayId: string | null;
  status: "ready_for_pricing" | "needs_review";
  sourceTable: "normalized_metering_values";
  sourceRows: number;
  warnings: string[];
  /** Databasen nekade mätpunkten; det tidigare underlaget är oförändrat. Följer med i kvittot. */
  heldPoint?: HeldUnderlayPoint;
  historyNeed?: {
    state: "awaiting_qualification";
    customerId: string;
    meteringPointId: string;
    supplyPeriodId: string | null;
    start: string;
    end: string;
  };
  estimateProposal?: EstimateProposal;
};
