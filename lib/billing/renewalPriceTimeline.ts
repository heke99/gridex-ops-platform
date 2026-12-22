// N6: which price a period of an extended contract is billed on, and how a month is split when the price
// changes inside it. The signed price version is immutable and keeps its open end, so every later month
// loads it together with the version that took over. The database makes the same decision when the
// underlay is stored (gridex_billing_source.renewal_price_applies_v1, 20261224985000); this file only
// decides what billing asks for.
import { RENEWAL_NOTICE_RULE } from "@/lib/contract-renewals/noticeDeadline";
import {
  OLD_PRICE_CONTINUED_SNAPSHOT_SOURCE, renewalEffectivePriceVersions, RENEWAL_PRICE_SNAPSHOT_SOURCE, TERMS_CHANGE_PRICE_SNAPSHOT_SOURCE,
} from "@/lib/contract-renewals/renewalPrice";
import { priceNumber } from "@/lib/pricing/priceNumber";
import { normalizePriceComponent } from "@/lib/pricing/snapshotComponents";
import { spotIntervalResolution } from "@/lib/pricing/spotIntervalResolution";
import { normalizePricingUnitForComponent } from "@/lib/pricing/unitConversion";
import { lastIncludedBillingDate, lastPricedDate, stockholmCivilDate } from "./underlayContractCoverage";
import { object, text, type JsonRecord } from "./underlayIntervals";

type Window = { start: string; end: string; snapshot: JsonRecord | null };

export const RENEWAL_NOTICE_REVIEW =
  `renewal_price_notice_not_sent: Kunden har inte fått besked om det nya priset i tid (${RENEWAL_NOTICE_RULE}). ` +
  "Det nya priset faktureras inte; perioden behöver granskas.";

/**
 * The price versions of the segment, each ended where the next takes over. An Ediel month ends at
 * normal-time midnight (01:00 in summer): that hour belongs to the ending month, so a price change on
 * the first day of the next month starts with the next month.
 */
export function renewalPriceVersions(snapshots: JsonRecord[], segment: { start: string; end: string }): JsonRecord[] {
  const lastDay = lastPricedDate(segment.end);
  return renewalEffectivePriceVersions(snapshots, stockholmCivilDate(segment.start))
    .filter((version) => (text(version.valid_from) ?? "") <= lastDay)
    .map((version) => version.valid_to === lastDay ? { ...version, valid_to: null } : version);
}

/**
 * One price version per window when the other loaded versions are explained by the renewal; null keeps
 * the whole timeline and with it the invoice review.
 */
export function renewalPriceTimelines(snapshots: JsonRecord[], windows: Window[] | null) {
  if (!windows?.length) return null;
  const isRenewal = (row: JsonRecord) =>
    [RENEWAL_PRICE_SNAPSHOT_SOURCE, OLD_PRICE_CONTINUED_SNAPSHOT_SOURCE, TERMS_CHANGE_PRICE_SNAPSHOT_SOURCE].includes(String(row.source));
  const timelines = windows.map(({ start, end, snapshot }) => {
    const first = stockholmCivilDate(start), last = lastIncludedBillingDate(end);
    const others = snapshots.filter((row) => !isRenewal(row) && (text(row.valid_from) ?? "") <= last &&
      (row.valid_to == null || String(row.valid_to) >= first));
    return text(snapshot?.id) && others.length <= 1 ? { from: start, until: end, snapshotIds: [String(snapshot?.id)] } : null;
  });
  return timelines.every((timeline) => timeline !== null) ? timelines : null;
}

const ONE_OFF_UNITS = ["sek_once", "sek_contract", "sek_event"];

/** A price part that gives the same total when the month is billed in two parts. */
function splittableComponent(item: unknown): boolean {
  const component = normalizePriceComponent(object(item));
  if (!component) return false;
  if (component.selected === false || component.eligible === false || component.calculationInclusion === "excluded") return true;
  // Pricing charges a one-off only in the contract's first period or on its event, never at the binding end.
  if (ONE_OFF_UNITS.includes(component.unit ?? "") && [undefined, "once_per_contract", "event_only"].includes(component.lifecycle)) return true;
  if (component.unit === "sek_invoice" && component.amount === 0) return true;
  const unit = normalizePricingUnitForComponent(component);
  return ["per_kwh", "ore_per_kwh", "discount_per_kwh"].includes(component.calculationType) &&
    (unit === "ore_per_kwh" || unit === "sek_per_kwh");
}

/**
 * Can the frozen price (without its monthly fee) be billed in two parts of the month? A fixed price and
 * the month's average spot price have one price per kWh for the whole month, also as shares of a mix.
 * An hourly or quarterly price, a managed share and every other period charge need review.
 */
export function splittableRenewalPrice(frozen: JsonRecord): boolean {
  const model = text(frozen.pricing_model);
  if (model !== "fixed" && model !== "spot" && model !== "mixed") return false;
  const stored = frozen.base_price_components_snapshot ?? frozen.base_price_components ?? [];
  if (!Array.isArray(stored)) return false;
  const bases = stored.map(object);
  if (bases.length === 0 && (model !== "fixed" || priceNumber(frozen.fixed_price_ore_per_kwh) === null)) return false;
  if (bases.some(({ source_type: type }) => type !== "fixed" && (type !== "spot" || model === "fixed"))) return false;
  if (bases.some(({ source_type: type }) => type === "spot") &&
      spotIntervalResolution({ contractType: text(frozen.contract_type), pricingSnapshot: frozen }) !== "monthly") return false;
  const components = frozen.price_components_snapshot ?? frozen.price_components ?? [];
  return Array.isArray(components) && components.every(splittableComponent);
}

/**
 * The part of a split month that charges the monthly fee: one full fee per month (owner decision B2),
 * and with different fees before and after the change the lower one, so the customer never pays more
 * than either price. A new price the customer was not told in time does not decide the fee.
 */
export async function monthlyFeePart(
  amounts: number[], windows: Window[], noticeStated: (snapshotId: string) => Promise<boolean>,
): Promise<number> {
  let lowest = 0;
  for (let index = 1; index < amounts.length; index += 1) {
    if (amounts[index] >= amounts[lowest]) continue;
    const snapshot = windows[index].snapshot;
    if (snapshot?.source !== RENEWAL_PRICE_SNAPSHOT_SOURCE || await noticeStated(String(snapshot.id))) lowest = index;
  }
  return lowest;
}
