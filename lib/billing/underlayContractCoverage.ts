// Contract coverage and fixed-price binding rules for billing underlays (split from underlayEngine.ts).
import { hasContractStartDate, resolveContractStartDate } from "@/lib/customer-contracts/operationalDates";
import { lastBindingDay } from "@/lib/customer-contracts/contractDocumentTerms";
import { contractBindingEndsOn } from "@/lib/customer-contracts/contractTerm";
import { contractDocumentMixShares } from "@/lib/customer-contracts/documentProduct";
import { addDays, instantMicros, localDateBoundary, object, text, type JsonRecord } from "./underlayIntervals";

export function lastIncludedBillingDate(exclusiveEnd: string): string {
  const date = stockholmCivilDate(exclusiveEnd);
  return instantMicros(exclusiveEnd) === instantMicros(localDateBoundary(date)) ? addDays(date, -1) : date;
}

/**
 * The last day whose price the period needs. An Ediel month ends at normal-time midnight, 01:00 summer
 * time on the first of the next month; that hour belongs to the month that ends.
 */
export function lastPricedDate(exclusiveEnd: string): string {
  const date = lastIncludedBillingDate(exclusiveEnd);
  return Date.parse(exclusiveEnd) === Date.parse(`${date}T00:00:00+01:00`) ? addDays(date, -1) : date;
}

export function stockholmCivilDate(value: string): string {
  if (/^\d{4}-\d{2}-\d{2}$/.test(value)) return value;
  const instant = new Date(value);
  if (!Number.isFinite(instant.getTime())) {
    throw new Error(`Ogiltig tidpunkt för svensk kalenderdag: ${value}`);
  }
  const parts = new Intl.DateTimeFormat("en-CA", {
    timeZone: "Europe/Stockholm",
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
  }).formatToParts(instant);
  const part = (type: Intl.DateTimeFormatPartTypes) =>
    parts.find((entry) => entry.type === type)?.value ?? "";
  return `${part("year")}-${part("month")}-${part("day")}`;
}

export function contractCoversSegment(
  contract: JsonRecord | null,
  segmentStart: string,
  segmentEnd: string,
): boolean {
  if (!contract) return false;
  // OPS-1811B-13: coverage starts at the actual or confirmed start. Without
  // one, the confirmed supply period that produced this segment bounds it.
  // The planned start (starts_at) is preview information only.
  const confirmedStart = resolveContractStartDate(contract, "confirmed");
  if (!confirmedStart && hasContractStartDate(contract, "confirmed")) return false;
  const fixedEnd = text(contract.ends_at) ?? text(contract.end_date);
  // A registered notice can store a proposed date in ended_at while the
  // contract is still active. Actual delivery is bounded separately by segmentBounds.
  // Owner decisions 2026-12-19: a contract ended by its supply end is billed to
  // the confirmed market end, capped at ends_at (fixed term) or the stored
  // notice-period end (tillsvidare); ended_at only stamps the civil supply end
  // there. segmentBounds caps that segment with the database's contract cap
  // (contract_last_billing_day_v1), so ended_at does not bound its coverage.
  const supplyEndTermination = contract.termination_reason === "supply_end";
  const actualEnd = contract.status === "terminated" && !supplyEndTermination ? text(contract.ended_at) : null;
  const endsAt =
    fixedEnd && actualEnd
      ? stockholmCivilDate(fixedEnd) <= stockholmCivilDate(actualEnd)
        ? fixedEnd
        : actualEnd
      : (fixedEnd ?? actualEnd);
  const contractStartDate = confirmedStart;
  const contractEndDate = endsAt ? stockholmCivilDate(endsAt) : null;
  if (contractStartDate && contractStartDate > stockholmCivilDate(segmentStart)) return false;
  if (contractEndDate && contractEndDate < lastIncludedBillingDate(segmentEnd)) return false;
  return true;
}

function hasFixedShare(snapshot: JsonRecord | null): boolean {
  if (!snapshot) return false;
  // The agreed shares, and the base components the price resolver bills from.
  return [snapshot, { base_price_components_snapshot: snapshot.base_price_components_snapshot }]
    .some((source) => (contractDocumentMixShares(source).fixedPercent ?? 0) > 0);
}

/**
 * OPS-1811B-17 (owner decision): a fixed price applies unchanged during the
 * binding period only. A price version that took effect before the binding end
 * must never price a day on or after it by itself. What follows is a later price version: the
 * renewal price the customer was told in time, or (F2, owner decision 2026-12-22) the version
 * that lets the old price continue, written only when the contract the customer signed says so
 * (gridex_continue_contract_old_price_v1; renewalEffectivePriceVersions gives it the binding
 * end as its first day). Without one, as for older contract text, the segment is held for staff.
 * A fixed-term contract with ends_at is bounded by coverage.
 * QB25: the fixed share of a mixed contract follows the same rule; the same choices exist for it.
 * A mix without a fixed share is unaffected.
 * A period that spans the binding end is held whole, never split; the reason says so.
 */
export function fixedPriceBindingEndedReview(
  contract: JsonRecord | null,
  snapshot: JsonRecord | null,
  segmentEnd: string,
): string | null {
  if (!contract) return null;
  const pricingModel = text(snapshot?.pricing_model) ?? text(object(snapshot?.snapshot_json).pricing_model);
  const contractType = text(contract.contract_type);
  const mixedFixedShare = (pricingModel === "mixed" || contractType === "mixed") && hasFixedShare(snapshot);
  if (pricingModel !== "fixed" && !(pricingModel === null && contractType === "fixed") && !mixedFixedShare) return null;
  if (text(contract.ends_at) ?? text(contract.end_date)) return null;
  const bindingMonths = Number(contract.binding_months ?? 0);
  if (!Number.isInteger(bindingMonths) || bindingMonths <= 0) return null;
  // QB22: the shared binding end; an existing contract keeps its confirmed-then-planned start.
  const bindingEnd = contractBindingEndsOn(contract, "confirmed_then_planning");
  if (!bindingEnd) return null;
  const priceFrom = text(snapshot?.valid_from);
  if (priceFrom && priceFrom >= bindingEnd) return null;
  if (lastPricedDate(segmentEnd) < bindingEnd) return null;
  const lastBoundDay = lastBindingDay(bindingEnd);
  return `fixed_price_binding_ended: Bindningstiden för ${mixedFixedShare ? "den fasta andelen i mixavtalet" : "det fasta priset"} löpte ut ${lastBoundDay}. ` +
    "Kunden har inte fått besked om ett nytt pris i tid, så inget nytt pris gäller. " +
    "Säger avtalet kunden signerade att det tidigare priset då fortsätter, registrerar den dagliga körningen det och underlaget kan skapas igen. " +
    "Säger avtalstexten något annat ska ansvarig på bolaget besluta vad som ska gälla. Priset får inte höjas utan besked i tid. " +
    (mixedFixedShare ? "Kom överens med kunden om ett nytt avtal om priset inte kan bestämmas. När kunden har skrivit under kopplas det nya avtalet till den pågående leveransen från ett månadsskifte, se avtalet på kundkortet. Övriga avtal påverkas inte. " : "") +
    `Hela perioden väntar, även dagar till och med ${lastBoundDay}, tills priset från och med ${bindingEnd} är registrerat.`;
}
