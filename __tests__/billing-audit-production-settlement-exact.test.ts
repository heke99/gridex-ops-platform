// finding: OPS-1811C-08 (avrundningspolicy, produktionsrad)
// Audit 2026-12-02: produktionsersättningens radnetto ska vara exakt kWh × ersättning,
// avrundat en gång halva bort från noll (docs/billing/rounding-policy.md). Egenskapstest
// mot en BigInt-referens plus de fall där binär flyttalsmultiplikation hamnar under halvöret.
import { describe, expect, it } from "vitest";
import { buildProductionSettlement } from "@/lib/pricing/productionSettlement";
import { finalizePricingPreview } from "@/lib/pricing/pricePreviewBuilder";

function rng(seed: number) {
  return () => {
    seed = (seed + 0x6d2b79f5) | 0;
    let t = Math.imul(seed ^ (seed >>> 15), 1 | seed);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/** Reference: integer kWh-milli × öre-hundredths, rounded half away from zero to öre. */
function referenceMinor(kwhMilli: bigint, sekMicro: bigint): bigint {
  // kWh (10^-3) × SEK (10^-6) = SEK × 10^-9; öre = SEK × 10^-2 → divide by 10^7.
  const product = kwhMilli * sekMicro;
  const divisor = BigInt(10_000_000);
  const whole = product / divisor;
  return product % divisor * BigInt(2) >= divisor ? whole + BigInt(1) : whole;
}

function settle(quantityKwh: number, production: Record<string, unknown>) {
  return buildProductionSettlement({
    quantityKwh,
    pricingSnapshot: { production: { enabled: true, settlement_mode: "credit_invoice", vat_rate: 0.25, ...production } },
  });
}

describe("production settlement row net is exact (rounding policy)", () => {
  it("rounds 1,15 kWh × 0,70 kr = 0,805 kr to −0,81 (not the float −0,80)", () => {
    expect(settle(1.15, { compensation_sek_per_kwh: 0.7 }).line.amountExVat).toBe(-0.81);
    expect(settle(1.15, { compensation_ore_per_kwh: 70 }).line.amountExVat).toBe(-0.81);
    expect(settle(2.75, { compensation_sek_per_kwh: 0.06 }).line.amountExVat).toBe(-0.17);
  });

  it("keeps the canonical decimal spelling of the frozen compensation", () => {
    expect(settle(1.15, { compensation_sek_per_kwh: "0.7" }).line.amountExVat).toBe(-0.81);
    expect(settle(1.15, { compensation_ore_per_kwh: "70" }).line.amountExVat).toBe(-0.81);
  });

  it("property: net = −round(kWh × kr/kWh) exactly, and VAT/gross reconcile after finalization", () => {
    const random = rng(20261202);
    const failures: string[] = [];
    for (let i = 0; i < 4000; i += 1) {
      const kwhMilli = BigInt(1 + Math.floor(random() * 5_000_000));
      // Bias the price so that many products land on an exact half öre.
      const sekMicro = BigInt(1 + Math.floor(random() * 3_000_000));
      const quantity = Number(kwhMilli) / 1000;
      const compensation = Number(sekMicro) / 1_000_000;
      const expected = -referenceMinor(kwhMilli, sekMicro);
      const settlement = settle(quantity, { compensation_sek_per_kwh: compensation });
      if (BigInt(Math.round(settlement.line.amountExVat * 100)) !== expected) {
        failures.push(`${quantity} × ${compensation}`);
        continue;
      }
      const finalized = finalizePricingPreview({ lines: [settlement.line], vatRate: settlement.vatRate });
      const net = Math.round(finalized.totalExVat * 100);
      const vat = Math.round(finalized.vatAmount * 100);
      if (BigInt(net) !== expected || Math.round(finalized.totalIncVat * 100) !== net + vat) {
        failures.push(`finalized ${quantity} × ${compensation}`);
      }
    }
    for (const [kwh, ore] of [[1.15, 70], [2.75, 6], [0.115, 7], [1.005, 100], [3.35, 15]] as const) {
      const expected = -referenceMinor(BigInt(Math.round(kwh * 1000)), BigInt(ore * 10_000));
      if (BigInt(Math.round(settle(kwh, { compensation_ore_per_kwh: ore }).line.amountExVat * 100)) !== expected) {
        failures.push(`tie ${kwh} × ${ore} öre`);
      }
    }
    expect(failures).toEqual([]);
  });

  it("keeps the facit row (1,005 kWh × 1 kr, 25 %) and the existing guards", () => {
    const settlement = settle(1.005, { compensation_sek_per_kwh: 1 });
    const finalized = finalizePricingPreview({ lines: [settlement.line], vatRate: settlement.vatRate });
    expect([finalized.totalExVat, finalized.vatAmount, finalized.totalIncVat]).toEqual([-1.01, -0.25, -1.26]);
    expect(() => settle(0, { compensation_sek_per_kwh: 1 })).toThrow();
    // Zero is a valid compensation (the floor for spot minus 2 öre); a negative one still needs its own consent.
    expect(settle(1, { compensation_sek_per_kwh: 0 }).line.amountExVat).toBe(0);
    expect(() => settle(1, { compensation_sek_per_kwh: -0.01 })).toThrow();
    expect(() => settle(1, { compensation_sek_per_kwh: 1, vat_rate: 150 })).toThrow();
  });
});
