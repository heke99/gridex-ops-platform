// masterplan: FK-12 P6 (2026-12-19)
// An older hourly_spot contract without an interval resolution in its price
// snapshot is priced hour by hour, as its metering request already is, never
// on the monthly mean. An unreadable explicit resolution stops pricing.
import { describe, expect, it } from "vitest";

import { spotIntervalResolution } from "@/lib/pricing/spotIntervalResolution";

describe("spot interval resolution for pricing", () => {
  it("prices a legacy hourly_spot contract per hour", () => {
    expect(spotIntervalResolution({ contractType: "hourly_spot", pricingSnapshot: {} })).toBe("hourly");
    expect(spotIntervalResolution({ contractType: "HOURLY_SPOT", pricingSnapshot: null })).toBe("hourly");
  });

  it("keeps the existing contract-type defaults", () => {
    expect(spotIntervalResolution({ contractType: "variable_hourly" })).toBe("hourly");
    expect(spotIntervalResolution({ contractType: "variable_quarterly" })).toBe("quarterly");
    expect(spotIntervalResolution({ contractType: "variable_monthly" })).toBe("monthly");
    expect(spotIntervalResolution({ contractType: "fixed" })).toBe("monthly");
    expect(spotIntervalResolution({ contractType: null })).toBe("monthly");
  });

  it("follows the frozen snapshot first, also in its nested pricing block", () => {
    expect(spotIntervalResolution({ contractType: "hourly_spot", pricingSnapshot: { interval_resolution: "quarterly" } })).toBe("quarterly");
    expect(spotIntervalResolution({ contractType: "variable_monthly", pricingSnapshot: { pricing: { interval_resolution: "hourly" } } })).toBe("hourly");
  });

  it("reads the resolution spellings the metering side uses", () => {
    for (const value of ["hour", "PT60M", "pt1h"]) expect(spotIntervalResolution({ pricingSnapshot: { interval_resolution: value } })).toBe("hourly");
    for (const value of ["quarter_hour", "PT15M", "kvart"]) expect(spotIntervalResolution({ pricingSnapshot: { interval_resolution: value } })).toBe("quarterly");
    for (const value of ["month", "P1M"]) expect(spotIntervalResolution({ pricingSnapshot: { interval_resolution: value } })).toBe("monthly");
  });

  it("stops on a resolution it cannot price instead of falling back to the monthly mean", () => {
    expect(spotIntervalResolution({ contractType: "variable_hourly", pricingSnapshot: { interval_resolution: "daily" } })).toBeNull();
    expect(spotIntervalResolution({ pricingSnapshot: { interval_resolution: "PT5M" } })).toBeNull();
  });
});
