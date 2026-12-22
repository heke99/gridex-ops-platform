import { describe, expect, it } from "vitest";

import {
  frozenPriceLines,
  frozenPriceSummary,
} from "@/lib/customer-contracts/frozenPriceDisplay";
import { campaignCoversPeriod } from "@/lib/pricing/priceSourceResolver";
import {
  discountPeriodText,
  normalizeContractPricing,
} from "@/lib/pricing/contractPricingVersioning";

// Avtalsgranskning 2026-12-17, AVT-060: the price text a customer reads must
// say when a discount ends and that the ordinary price follows. The end date
// follows the same rule billing uses (campaignCoversPeriod).

const base = {
  name: "Rörligt med kampanj",
  contractType: "variable_monthly" as const,
  customerType: "private" as const,
  spotMarkupOrePerKwh: "4",
  monthlyFeeSek: "39",
  vatRate: "25",
  discountValue: "32",
  discountUnit: "sek_month",
  discountMonths: "12",
  websiteCardVisibility: { campaign_discount: true },
};

function discountRow(snapshot: Record<string, unknown>) {
  const rows = snapshot.price_components as Record<string, unknown>[];
  return rows.find((row) => row.component_code === "campaign_discount")!;
}

describe("AVT-060: discount end in the offer price text", () => {
  it("states the length, from when it counts and the ordinary price after", () => {
    const result = normalizeContractPricing(base);
    expect(result.publicPriceText).toContain(
      "rabatt 32 kr/mån i 12 månader räknat från den månad leveransen startar, därefter gäller avtalets pris utan rabatt",
    );
  });

  it("states the first whole calendar month when the discount starts then", () => {
    const result = normalizeContractPricing({
      ...base,
      discountStartsOnMode: "calendar_month",
    });
    expect(result.publicPriceText).toContain(
      "i 12 månader från första hela kalendermånaden efter leveransstart, därefter gäller avtalets pris utan rabatt",
    );
  });

  it("says a one-time discount is given once on the first invoice", () => {
    const result = normalizeContractPricing({ ...base, discountUnit: "sek_once" });
    expect(result.publicPriceText).toContain("rabatt 32 kr en gång på första fakturan");
    expect(result.publicPriceText).not.toContain("12 mån");
  });
});

describe("AVT-060: discount end in the frozen contract price lines", () => {
  const snapshot = normalizeContractPricing(base).snapshot as Record<string, unknown>;

  it("adds the rule to the discount line when the start is not known", () => {
    const line = frozenPriceLines(snapshot).find((text) => text.startsWith("Kampanjrabatt"));
    expect(line).toBe(
      "Kampanjrabatt: 32 kr/mån exkl. moms i 12 månader räknat från den månad leveransen startar, därefter gäller avtalets pris utan rabatt",
    );
    expect(frozenPriceSummary(snapshot)).toContain("därefter gäller avtalets pris utan rabatt");
  });

  it("gives the last discount day once the delivery start is known", () => {
    const line = frozenPriceLines(snapshot, { deliveryStart: "2026-01-01" }).find((text) =>
      text.startsWith("Kampanjrabatt"),
    );
    expect(line).toBe(
      "Kampanjrabatt: 32 kr/mån exkl. moms i 12 månader till och med 31 december 2026, därefter gäller avtalets pris utan rabatt",
    );
  });

  it("moves the end with a delayed start, as billing does", () => {
    const row = discountRow(snapshot);
    const text = discountPeriodText({
      durationMonths: 12,
      startsOnMode: "contract_start",
      deliveryStart: "2026-03-15",
    });
    expect(text).toBe("i 12 månader till och med 28 februari 2027, därefter gäller avtalets pris utan rabatt");
    const metadata = row.metadata as Record<string, unknown>;
    const covers = (periodStart: string) =>
      campaignCoversPeriod({ metadata }, { activeFrom: "2026-03-15", periodStart });
    expect(covers("2027-02-01")).toBe(true);
    expect(covers("2027-03-01")).toBe(false);
  });

  it("follows the calendar-month rule after a mid-month start", () => {
    expect(
      discountPeriodText({
        durationMonths: 12,
        startsOnMode: "calendar_month",
        deliveryStart: "2026-01-31",
      }),
    ).toBe("i 12 månader till och med 31 januari 2027, därefter gäller avtalets pris utan rabatt");
    const metadata = { duration_months: 12, starts_on_mode: "calendar_month" };
    expect(
      campaignCoversPeriod({ metadata }, { activeFrom: "2026-01-31", periodStart: "2027-01-01" }),
    ).toBe(true);
    expect(
      campaignCoversPeriod({ metadata }, { activeFrom: "2026-01-31", periodStart: "2027-02-01" }),
    ).toBe(false);
  });

  it("handles a leap day start", () => {
    expect(
      discountPeriodText({ durationMonths: 12, startsOnMode: "contract_start", deliveryStart: "2028-02-29" }),
    ).toBe("i 12 månader till och med 31 januari 2029, därefter gäller avtalets pris utan rabatt");
  });

  it("leaves lines without a discount length unchanged", () => {
    expect(discountPeriodText({ durationMonths: null })).toBeNull();
    expect(discountPeriodText({ durationMonths: 0 })).toBeNull();
  });
});

describe("AVT-060: only a calendar date gives a last day", () => {
  it("ignores a timestamp that could be the previous Swedish day", () => {
    expect(
      discountPeriodText({ durationMonths: 12, deliveryStart: "2025-12-31T23:00:00.000Z" }),
    ).toBe("i 12 månader räknat från den månad leveransen startar, därefter gäller avtalets pris utan rabatt");
  });
});
