/**
 * FK-12 P6: which spot price interval a run uses. The frozen price snapshot
 * decides first; without it the contract type does. An older hourly_spot
 * contract is priced per hour, as its metering request already is
 * (lib/metering/contractMeteringResolution.ts). A resolution that is set but
 * cannot be priced returns null, so the run stops instead of silently using
 * the monthly mean.
 */
export type SpotIntervalResolution = "hourly" | "quarterly" | "monthly";

function text(value: unknown): string | null {
  return typeof value === "string" && value.trim() ? value.trim().toLowerCase() : null;
}

function record(value: unknown): Record<string, unknown> {
  return value && typeof value === "object" && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : {};
}

const SPELLINGS: Record<string, SpotIntervalResolution> = {
  hourly: "hourly",
  hour: "hourly",
  pt60m: "hourly",
  pt1h: "hourly",
  tim: "hourly",
  quarterly: "quarterly",
  quarter_hour: "quarterly",
  "quarter-hour": "quarterly",
  quarter: "quarterly",
  pt15m: "quarterly",
  kvart: "quarterly",
  monthly: "monthly",
  month: "monthly",
  p1m: "monthly",
};

export function spotIntervalResolution(input: {
  contractType?: string | null;
  pricingSnapshot?: Record<string, unknown> | null;
}): SpotIntervalResolution | null {
  const snapshot = record(input.pricingSnapshot);
  const explicit =
    text(snapshot.interval_resolution) ?? text(record(snapshot.pricing).interval_resolution);
  if (explicit) return SPELLINGS[explicit] ?? null;
  switch (text(input.contractType)) {
    case "variable_quarterly":
      return "quarterly";
    case "variable_hourly":
    case "hourly_spot":
      return "hourly";
    default:
      return "monthly";
  }
}
