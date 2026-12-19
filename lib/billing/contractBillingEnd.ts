// Owner decisions 2026-12-19: the one place that says how far a contract is billed.
// The underlay engine (segment caps), the staff customer card and the portal read it,
// so the billing end shown to a person is the billing end the engine uses.
//
//  * An ended supply is billed to the Ediel-confirmed market end when that is later
//    than the civil end, but never past the contract's last day and never after a
//    move-out (20261219341000, 20261219390000).
//  * Fixed-term contract: last day = earlier of ends_at/end_date and, once terminated,
//    the Stockholm day of ended_at (unchanged rule of 20261219390000).
//  * Tillsvidare contract (no ends_at/end_date), owner decision 2026-12-19: "Avtal som
//    har tillsvidare fortsätter med fakturering enligt uppsägningstid eller bekräftelse
//    på upphört." With a registered customer notice the last day is the notice-period
//    end from the existing contract-notice rule (deriveContractEndsAt: the later of the
//    binding end and notice date + notice months). Without a notice, the confirmed
//    market end is the end. ended_at is not read for a tillsvidare contract: the supply
//    end stamps the civil end there. A notice registered on an already final contract,
//    or one whose notice end cannot be derived, gives no extension (fail closed; the
//    database stores no planned end for it either).
// Mirrored in gridex_billing_source.contract_last_billing_day_v1 (20261219410000).
import { deriveContractEndsAt } from "@/lib/customer-contracts/lifecycle";
import { contractCalendarDate, resolveContractStartDate } from "@/lib/customer-contracts/operationalDates";

type Row = Record<string, unknown>;

/** The customer's latest registered termination notice for a contract. */
export type ContractNoticeFact = {
  /** happened_at of the latest termination_notice_received event. */
  receivedAt: string;
  /** True when the contract was already terminated/cancelled/expired when the notice was registered. */
  registeredOnFinalContract?: boolean;
};

export type ContractBillingEnd =
  | { kind: "date"; date: string; basis: "fixed_term" | "notice_period" }
  /** Tillsvidare without a notice: billed until the confirmed market end. */
  | { kind: "open" }
  /** No extension past the supply's civil end (fail closed). */
  | { kind: "none" };

function text(value: unknown): string | null {
  return typeof value === "string" && value.trim() ? value.trim() : null;
}

function day(value: unknown): string | null {
  return contractCalendarDate(value);
}

function months(value: unknown): number | null {
  const parsed = typeof value === "number" ? value : typeof value === "string" && value.trim() ? Number(value) : NaN;
  return Number.isFinite(parsed) ? parsed : null;
}

export function isOpenEndedContract(contract: Row | null | undefined): boolean {
  return Boolean(contract) && !text(contract?.ends_at) && !text(contract?.end_date);
}

/** The notice-period end of a tillsvidare contract, by the existing contract-notice rule. */
export function noticePeriodEndDate(contract: Row, notice: ContractNoticeFact | null | undefined): string | null {
  if (!notice || notice.registeredOnFinalContract || !isOpenEndedContract(contract)) return null;
  const received = day(notice.receivedAt);
  if (!received) return null;
  const derived = deriveContractEndsAt({
    startsAt: resolveContractStartDate(contract, "delivered"),
    endsAt: null,
    bindingMonths: months(contract.binding_months),
    noticeMonths: months(contract.notice_months),
    terminationNoticeDate: notice.receivedAt,
  });
  const derivedDay = day(derived);
  // Same check as gridex_contract_notice_receipts.receipts: a planned end before the notice is not stored.
  return derivedDay && derivedDay >= received ? derivedDay : null;
}

/** The contract's last billable day (the cap of a market-end extension). */
export function contractBillingEnd(contract: Row | null | undefined, notice: ContractNoticeFact | null | undefined): ContractBillingEnd {
  if (!contract) return { kind: "none" };
  if (!isOpenEndedContract(contract)) {
    const ends = [day(contract.ends_at) ?? day(contract.end_date), contract.status === "terminated" ? day(contract.ended_at) : null]
      .filter((value): value is string => Boolean(value)).sort();
    return ends[0] ? { kind: "date", date: ends[0], basis: "fixed_term" } : { kind: "none" };
  }
  if (!notice) return { kind: "open" };
  const noticeEnd = noticePeriodEndDate(contract, notice);
  return noticeEnd ? { kind: "date", date: noticeEnd, basis: "notice_period" } : { kind: "none" };
}

/** Only an ordinary supply end (terminated with supply_end) runs past the civil end. */
export function extensionEligibleContract(contract: Row | null | undefined, supply: Row | null | undefined): boolean {
  return Boolean(contract && supply) && contract!.status === "terminated" && contract!.termination_reason === "supply_end"
    && text(contract!.customer_id) === text(supply!.customer_id)
    && (supply!.metadata as Row | null | undefined)?.planned_end_reason !== "move_out";
}

/**
 * The earliest stored move-out day of a supply: its planned move-out end, the
 * contract's move-out termination, the site's move_out_date and the customer's
 * moved_out_at (the last supplied day). Nothing is billed after it.
 */
export function earliestMoveOutDay(input: {
  period: Row;
  contract?: Row | null;
  site?: Row | null;
  customer?: Row | null;
}): string | null {
  const { period, contract } = input;
  const candidates = [
    (period.metadata as Row | null | undefined)?.planned_end_reason === "move_out" ? day(period.end_date) : null,
    contract && text(contract.customer_id) === text(period.customer_id) && contract.termination_reason === "move_out"
      ? day(contract.ended_at) ?? day(contract.ends_at) ?? day(period.end_date) : null,
    day(input.site?.move_out_date),
    day(input.customer?.moved_out_at),
  ].filter((date): date is string => Boolean(date)).sort();
  return candidates[0] ?? null;
}

export type BillingEndBasis = "notice_period_end" | "contract_end" | "market_end" | "move_out" | "supply_end";

export type DerivedBillingEnd = {
  /** Last billed calendar day (inclusive), or null while billing continues with no known end. */
  lastBillingDay: string | null;
  basis: BillingEndBasis | null;
};

export const BILLING_END_BASIS_LABEL: Record<BillingEndBasis, string> = {
  notice_period_end: "uppsägningstidens slut",
  contract_end: "avtalets slutdatum",
  market_end: "bekräftat leveransslut",
  move_out: "utflyttning",
  supply_end: "leveransens slutdatum",
};

function marketLastDay(marketEndAt: unknown): string | null {
  const raw = text(marketEndAt);
  if (!raw || !/(?:Z|[+-]\d{2}:?\d{2})$/i.test(raw)) return null;
  const instant = Date.parse(raw);
  // An exclusive end at Stockholm midnight belongs to the previous day.
  return Number.isFinite(instant) ? day(new Date(instant - 1).toISOString()) : null;
}

/**
 * The billing end a person should see, by the rule the engine applies: the
 * confirmed market end (capped at the contract's last day: the fixed end or the
 * notice-period end), the notice-period/contract end while the supply still runs,
 * and always no later than a move-out day.
 */
export function derivedBillingEnd(input: {
  contract: Row | null | undefined;
  notice?: ContractNoticeFact | null;
  /** The contract's supply period, when one exists. */
  supply?: Row | null;
  /** Earliest stored move-out day (site move_out_date, customer moved_out_at, move-out termination). */
  moveOutDate?: string | null;
}): DerivedBillingEnd {
  const { contract, supply } = input;
  const capByMoveOut = (result: DerivedBillingEnd): DerivedBillingEnd => {
    const moveOut = day(input.moveOutDate);
    if (moveOut && (!result.lastBillingDay || moveOut < result.lastBillingDay)) return { lastBillingDay: moveOut, basis: "move_out" };
    return result;
  };
  const contractEnd = contractBillingEnd(contract, input.notice ?? null);
  const supplyEnded = supply?.status === "ended" || supply?.status === "ending";
  const civilEnd = supplyEnded ? day(supply?.end_date) : null;
  const marketEnd = supply?.status === "ended" ? marketLastDay(supply.market_end_at) : null;
  if (civilEnd || marketEnd) {
    const base: DerivedBillingEnd = civilEnd && (!marketEnd || civilEnd <= marketEnd)
      ? { lastBillingDay: civilEnd, basis: "supply_end" }
      : { lastBillingDay: marketEnd, basis: "market_end" };
    if (civilEnd && marketEnd && marketEnd > civilEnd && extensionEligibleContract(contract, supply)) {
      if (contractEnd.kind === "open") return capByMoveOut({ lastBillingDay: marketEnd, basis: "market_end" });
      if (contractEnd.kind === "date" && contractEnd.date > civilEnd) {
        return capByMoveOut(contractEnd.date < marketEnd
          ? { lastBillingDay: contractEnd.date, basis: contractEnd.basis === "notice_period" ? "notice_period_end" : "contract_end" }
          : { lastBillingDay: marketEnd, basis: "market_end" });
      }
    }
    return capByMoveOut(base);
  }
  if (contractEnd.kind === "date") {
    return capByMoveOut({ lastBillingDay: contractEnd.date, basis: contractEnd.basis === "notice_period" ? "notice_period_end" : "contract_end" });
  }
  return capByMoveOut({ lastBillingDay: null, basis: null });
}

/** Swedish one-line text for staff and portal views ("Faktureras till och med …"). */
export function billingEndText(end: DerivedBillingEnd): string | null {
  if (!end.lastBillingDay || !end.basis) return null;
  return `Faktureras till och med ${end.lastBillingDay} (${BILLING_END_BASIS_LABEL[end.basis]})`;
}
