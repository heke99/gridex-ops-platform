import { meteringResolutionForContract } from "@/lib/metering/contractMeteringResolution";
import { isPriceArea } from "@/lib/pricing/types";
import { lastIncludedBillingDate, stockholmCivilDate } from "./underlayContractCoverage";
import { addDays, instantMicros, localDateBoundary, object, text, type JsonRecord } from "./underlayIntervals";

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

export function canonicalFixedBaseRate(components: unknown, area: unknown): number | null {
  if (typeof area !== "string" || !isPriceArea(area) || !Array.isArray(components) || components.length !== 1) return null;
  const component = object(components[0]);
  const rate = component.fixed_price_sek_per_kwh;
  return component.source_type === "fixed" && component.weight_percent === 100 && component.price_area === area &&
    typeof rate === "number" && Number.isFinite(rate) && rate >= 0 ? rate : null;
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

/** Interval step for estimates: the contract's resolution (quarter-hour or hour). */
export function estimateStepMs(contract: JsonRecord | null, snapshotJson: JsonRecord): number {
  const resolution = meteringResolutionForContract({
    contractType: text(contract?.contract_type),
    priceSnapshot: snapshotJson,
  });
  return resolution === "quarter_hour" ? 15 * 60_000 : 60 * 60_000;
}
