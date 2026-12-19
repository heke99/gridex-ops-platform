// Owner decisions 2026-12-19: how far a contract is billed. The database is the one rule
// (gridex_billing_source.contract_last_billing_day_v1 / supply_billing_end_v1, migrations
// 20261219410000 and 20261219411000); the application reads its values through
// public.gridex_read_contract_billing_ends_v1 (lib/billing/supplyEndCaps.ts) and interprets
// them here, so the engine, the billing gate, the staff card and the portal never disagree
// with the store and the gate in the database.
//
//  * An ended supply is billed to the Ediel-confirmed market end when that is later than
//    the civil end, but never past the contract's last billable day and never after a
//    move-out. Only a contract terminated with supply_end is extended.
//  * Fixed-term contract terminated with supply_end: last billable day = ends_at (the
//    agreed term; ended_at only stamps the civil supply end). Other contracts: the earlier
//    of ends_at and ended_at.
//  * Tillsvidare contract ("fortsätter med fakturering enligt uppsägningstid eller
//    bekräftelse på upphört"): with a registered notice, the notice-period end stored with
//    the latest notice receipt; without one, no cap (billed to the confirmed market end).
//    A latest notice without a stored planned end gives no extension (fail closed).
import { contractCalendarDate } from "@/lib/customer-contracts/operationalDates";

type Row = Record<string, unknown>;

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

export function isOpenEndedContract(contract: Row | null | undefined): boolean {
  return Boolean(contract) && !text(contract?.ends_at) && !text(contract?.end_date);
}

/**
 * The contract's last billable day as the database stores it
 * (contract_last_billing_day_v1::text: a date, 'infinity' or NULL).
 */
export function contractBillingEnd(contract: Row | null | undefined, storedLastDay: string | null | undefined): ContractBillingEnd {
  if (!contract) return { kind: "none" };
  if (storedLastDay === "infinity") return isOpenEndedContract(contract) ? { kind: "open" } : { kind: "none" };
  const date = typeof storedLastDay === "string" && /^\d{4}-\d{2}-\d{2}$/.test(storedLastDay) ? day(storedLastDay) : null;
  if (!date) return { kind: "none" };
  return { kind: "date", date, basis: isOpenEndedContract(contract) ? "notice_period" : "fixed_term" };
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

const BASES = new Set<BillingEndBasis>(["notice_period_end", "contract_end", "market_end", "move_out", "supply_end"]);

export type DerivedBillingEnd = {
  /** Last billed calendar day (inclusive), or null while billing continues with no known end. */
  lastBillingDay: string | null;
  basis: BillingEndBasis | null;
};

/** The database's supply_billing_end_v1 result (last day and basis), validated. */
export function derivedBillingEndFromStored(lastDay: unknown, basis: unknown): DerivedBillingEnd {
  const date = typeof lastDay === "string" ? day(lastDay.slice(0, 10)) : null;
  const known = typeof basis === "string" && BASES.has(basis as BillingEndBasis) ? (basis as BillingEndBasis) : null;
  return date && known ? { lastBillingDay: date, basis: known } : { lastBillingDay: null, basis: null };
}

export const BILLING_END_BASIS_LABEL: Record<BillingEndBasis, string> = {
  notice_period_end: "uppsägningstidens slut",
  contract_end: "avtalets slutdatum",
  market_end: "bekräftat leveransslut",
  move_out: "utflyttning",
  supply_end: "leveransens slutdatum",
};

/** Swedish one-line text for staff and portal views ("Faktureras till och med …"). */
export function billingEndText(end: DerivedBillingEnd): string | null {
  if (!end.lastBillingDay || !end.basis) return null;
  return `Faktureras till och med ${end.lastBillingDay} (${BILLING_END_BASIS_LABEL[end.basis]})`;
}
