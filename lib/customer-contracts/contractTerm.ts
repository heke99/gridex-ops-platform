// AVT-015, AVT-016, AVT-037: one source for a customer contract's term.
//
// - Notice period (AVT-015): stored in days (customer_contracts.notice_days) or, for
//   existing contracts and offers, in whole months (notice_months). At most one unit is
//   stored; days win when both are passed.
// - Binding (AVT-016): the binding period ends `binding_months` calendar months after the
//   start. It is not the contract's end date. ends_at is the contract's last day and is
//   derived from the binding only for a fixed-term contract (binding without automatic
//   renewal). A renewing contract with a binding runs on after the binding (tillsvidare)
//   and has no ends_at until a notice is registered.
// - One source (AVT-037): the database trigger gridex_customer_contracts_auto_renew_guard
//   uses public.gridex_contract_binding_end_v1 and public.gridex_contract_notice_period_end_v1
//   (migration 20261224620000); this module is their mirror. The contract store
//   (lib/customer-contracts/db.ts), the notice receipt and every contract document read the
//   term from here. __tests__/contract-term-single-source-sql.test.ts runs both on the same
//   vectors.
// - Binding start (QB22, owner decision 2026-12-20): the binding usually starts at the supply
//   (delivery) start, and its length is the contract's own binding_months. A contract created
//   from migration 20261224670000 on carries customer_contracts.binding_start_basis =
//   'supply_start': its binding starts at the actual or confirmed supply start when one is
//   known, otherwise at the planned or requested start, so the binding end moves when the
//   confirmed start arrives later than planned. Existing contracts (binding_start_basis NULL)
//   are not corrected: every reader keeps the start it used before. The fullmakt's validity
//   (through the day before the same date, lib/customers/poaValidity.ts) is a separate rule;
//   neither module uses the other.

import { contractDocumentMixShares } from './documentProduct'
import {
  contractCalendarDate,
  hasContractStartDate,
  resolveContractStartDate,
  type ContractDateFields,
  type ContractStartDatePolicy,
} from './operationalDates'

const ISO_DATE = /^\d{4}-\d{2}-\d{2}$/

export const MAX_NOTICE_DAYS = 3650

export type NoticePeriod =
  | { unit: 'days'; days: number }
  | { unit: 'months'; months: number }

function wholeNumber(value: unknown, minimum: number): number | null {
  const number = typeof value === 'string' && value.trim() ? Number(value) : value
  return typeof number === 'number' && Number.isInteger(number) && number >= minimum ? number : null
}

/** A stored calendar date (YYYY-MM-DD prefix), or null. */
function calendarDay(value: string | null | undefined): string | null {
  const text = typeof value === 'string' ? value.trim().slice(0, 10) : ''
  if (!ISO_DATE.test(text)) return null
  const [year, month, day] = text.split('-').map(Number)
  const date = new Date(Date.UTC(year, month - 1, day))
  return date.getUTCFullYear() === year && date.getUTCMonth() === month - 1 && date.getUTCDate() === day ? text : null
}

function format(date: Date): string {
  return date.toISOString().slice(0, 10)
}

/**
 * `months` calendar months after `day`, the day clamped to the target month's last
 * day (2026-01-31 + 1 = 2026-02-28), as PostgreSQL `date + make_interval(months => n)`.
 */
export function addCalendarMonths(day: string, months: number): string {
  const [year, month, date] = day.split('-').map(Number)
  const target = month - 1 + months
  const targetYear = year + Math.floor(target / 12)
  const targetMonth = ((target % 12) + 12) % 12
  const lastDay = new Date(Date.UTC(targetYear, targetMonth + 1, 0)).getUTCDate()
  return format(new Date(Date.UTC(targetYear, targetMonth, Math.min(date, lastDay))))
}

export function addCalendarDays(day: string, days: number): string {
  const [year, month, date] = day.split('-').map(Number)
  return format(new Date(Date.UTC(year, month - 1, date + days)))
}

/**
 * The stored notice period. Days win over months; a zero is a stored "no notice
 * period" and is kept (0 days, 0 months). Null when neither is stored.
 */
export function contractNoticePeriod(input: {
  noticeDays?: number | string | null
  noticeMonths?: number | string | null
}): NoticePeriod | null {
  const days = wholeNumber(input.noticeDays, 0)
  if (days !== null && days <= MAX_NOTICE_DAYS) return { unit: 'days', days }
  const months = wholeNumber(input.noticeMonths, 0)
  return months !== null ? { unit: 'months', months } : null
}

/** "30 dagar", "1 dag", "1 månad", "3 månader"; "Ej angivet" without a period. */
export function noticePeriodLabel(period: NoticePeriod | null): string {
  if (!period) return 'Ej angivet'
  if (period.unit === 'days') return `${period.days} ${period.days === 1 ? 'dag' : 'dagar'}`
  return `${period.months} ${period.months === 1 ? 'månad' : 'månader'}`
}

/** The notice-period end (public.gridex_contract_notice_period_end_v1). */
export function noticePeriodEnd(noticeOn: string | null | undefined, period: NoticePeriod | null): string | null {
  const day = calendarDay(noticeOn)
  if (!day) return null
  if (!period) return day
  return period.unit === 'days' ? addCalendarDays(day, period.days) : addCalendarMonths(day, period.months)
}

/** The binding end (public.gridex_contract_binding_end_v1); null without a start or a positive binding. */
export function contractBindingEnd(startsOn: string | null | undefined, bindingMonths: number | string | null | undefined): string | null {
  const day = calendarDay(startsOn)
  const months = wholeNumber(bindingMonths, 1)
  return day && months ? addCalendarMonths(day, months) : null
}

/** QB22: the binding-start marker every contract created from migration 20261224670000 on carries. */
export const BINDING_START_BASIS_SUPPLY_START = 'supply_start'

export type BindingStartContract = ContractDateFields & {
  binding_start_basis?: unknown
  requested_start_date?: unknown
  binding_months?: unknown
}

/** True for a contract created under the supply-start binding rule (QB22). */
export function followsSupplyStartBinding(contract: { binding_start_basis?: unknown } | null | undefined): boolean {
  return contract?.binding_start_basis === BINDING_START_BASIS_SUPPLY_START
}

/**
 * The start an existing contract's reader used before QB22 (existing contracts are not
 * corrected): 'commercial' = the signed starts_at (the contract store and the database
 * trigger), 'confirmed_then_planning' = the fixed-price binding review, otherwise an
 * operationalDates policy ('planning' for the portal and the invoice file, 'delivered' for
 * the notice receipt).
 */
export type LegacyBindingStartPolicy = ContractStartDatePolicy | 'commercial' | 'confirmed_then_planning'

const PLANNED_SUPPLY_START = ['starts_at', 'expected_start_at', 'requested_start_date'] as const

/**
 * The day the binding starts (public.gridex_contract_binding_start_v1). A supply-start
 * contract: the actual or confirmed supply start (actual, confirmed, grid owner or Ediel
 * confirmed), else the planned start (starts_at, expected_start_at, requested_start_date). An
 * invalid authoritative date is never replaced by a planned one. An existing contract: the
 * reader's previous start (`legacy`).
 */
export function contractBindingStartOn(
  contract: BindingStartContract | null | undefined,
  legacy: LegacyBindingStartPolicy,
): string | null {
  if (!contract) return null
  if (followsSupplyStartBinding(contract)) {
    if (hasContractStartDate(contract, 'confirmed')) return resolveContractStartDate(contract, 'confirmed')
    for (const field of PLANNED_SUPPLY_START) {
      const value = contract[field]
      if (value == null || (typeof value === 'string' && !value.trim())) continue
      return contractCalendarDate(value)
    }
    return null
  }
  if (legacy === 'commercial') return contractCalendarDate(contract.starts_at)
  if (legacy === 'confirmed_then_planning') {
    return resolveContractStartDate(contract, 'confirmed') ?? resolveContractStartDate(contract, 'planning')
  }
  return resolveContractStartDate(contract, legacy)
}

/**
 * The binding end every reader shows (PDF data, notice receipt, billing review, portal,
 * invoice file): the binding start plus the contract's own binding_months. Null without a
 * known start or a positive binding. Never the fullmakt's day-before rule.
 */
export function contractBindingEndsOn(
  contract: BindingStartContract | null | undefined,
  legacy: LegacyBindingStartPolicy,
): string | null {
  const months = contract?.binding_months
  return contractBindingEnd(contractBindingStartOn(contract, legacy), typeof months === 'number' || typeof months === 'string' ? months : null)
}

/**
 * The automatic-renewal flag the contract is stored with: the explicit choice, or
 * renewal when the contract has a binding (the store's long-standing default).
 */
export function effectiveAutomaticRenewal(input: {
  autoRenewEnabled?: boolean | null
  bindingMonths?: number | null
}): boolean {
  if (typeof input.autoRenewEnabled === 'boolean') return input.autoRenewEnabled
  return (input.bindingMonths ?? 0) > 0
}

/** Fixed term: an explicit last day, or a binding that does not renew. */
export function isFixedTermContract(input: {
  endsAt?: string | null
  bindingMonths?: number | null
  automaticRenewal?: boolean | null
}): boolean {
  if (calendarDay(input.endsAt)) return true
  return (wholeNumber(input.bindingMonths, 1) ?? 0) > 0 && input.automaticRenewal === false
}

/**
 * F2 (owner decision 2026-12-22): a fixed price or a fixed share. The supply goes on after the binding, so
 * such a contract gets no end date from it; the signed text decides the price that follows. Mirrors
 * public.gridex_contract_has_fixed_share_v1 (migration 20261224882000).
 */
export function contractHasFixedShare(contractType: string | null | undefined, priceSnapshot: Record<string, unknown> | null | undefined): boolean {
  if (contractType === 'fixed') return true
  return contractType === 'mixed' && (contractDocumentMixShares(priceSnapshot).fixedPercent ?? 0) > 0
}

/**
 * ends_at as the contract store writes it, the same rule as the database trigger for an
 * unsigned row:
 * - an explicit last day is kept; with a registered notice it is moved to the latest of
 *   itself, the binding end and the notice-period end;
 * - without one, a registered notice ends the contract at the later of the binding end and
 *   the notice-period end;
 * - otherwise only a fixed-term contract (binding without renewal) ends at the binding
 *   end. A renewing contract keeps no end date (AVT-016), nor does a new contract with a fixed
 *   share (F2, `runsOnAfterBinding`).
 */
export function storedContractEndsAt(input: {
  startsAt?: string | null
  endsAt?: string | null
  bindingMonths?: number | null
  noticeDays?: number | null
  noticeMonths?: number | null
  terminationNoticeDate?: string | null
  autoRenewEnabled: boolean
  runsOnAfterBinding?: boolean
}): string | null {
  const bindingEnd = contractBindingEnd(input.startsAt, input.bindingMonths)
  const noticeOn = calendarDay(input.terminationNoticeDate)
  const period = contractNoticePeriod({ noticeDays: input.noticeDays, noticeMonths: input.noticeMonths })
  // As the trigger: a notice without a positive notice period derives no end here.
  const positive = period !== null && (period.unit === 'days' ? period.days > 0 : period.months > 0)
  const noticeEnd = noticeOn && positive ? noticePeriodEnd(noticeOn, period) : null
  const latest = (...days: Array<string | null>) =>
    days.filter((day): day is string => Boolean(day)).sort().at(-1) ?? null
  const explicit = calendarDay(input.endsAt)
  if (explicit) return noticeOn ? latest(explicit, bindingEnd, noticeEnd) : explicit
  if (noticeOn) return latest(bindingEnd, noticeEnd)
  return !input.autoRenewEnabled && !input.runsOnAfterBinding ? bindingEnd : null
}

/**
 * The planned contract end when a customer's notice is registered: the contract's own
 * last day when it has one, otherwise the later of the binding end and the notice-period
 * end. Null when the binding has no known start.
 */
export function plannedEndAfterNotice(input: {
  startsOn?: string | null
  endsAt?: string | null
  bindingMonths?: number | null
  noticeDays?: number | null
  noticeMonths?: number | null
  noticeOn: string | null | undefined
}): string | null {
  const explicit = calendarDay(input.endsAt)
  if (explicit) return explicit
  const binding = wholeNumber(input.bindingMonths, 1)
  const bindingEnd = contractBindingEnd(input.startsOn, binding)
  if (binding && !bindingEnd) return null
  const noticeEnd = noticePeriodEnd(input.noticeOn, contractNoticePeriod(input))
  return [bindingEnd, noticeEnd].filter((day): day is string => Boolean(day)).sort().at(-1) ?? null
}

/** How the contract runs, for every customer-facing document. */
export type ContractTerm =
  | { kind: 'fixed_term_until'; lastDay: string; bindingMonths: number | null; bindingEndsOn: string | null }
  | { kind: 'fixed_term_months'; months: number; lastDay: string | null }
  | { kind: 'open_ended'; bindingMonths: number | null; bindingEndsOn: string | null; notice: NoticePeriod | null }

export function contractTerm(input: {
  endsAt?: string | null
  startsOn?: string | null
  bindingMonths?: number | null
  noticeDays?: number | null
  noticeMonths?: number | null
  automaticRenewal?: boolean | null
}): ContractTerm {
  const binding = wholeNumber(input.bindingMonths, 1)
  const bindingEndsOn = contractBindingEnd(input.startsOn, binding)
  const lastDay = calendarDay(input.endsAt)
  if (lastDay) return { kind: 'fixed_term_until', lastDay, bindingMonths: binding, bindingEndsOn }
  if (binding && input.automaticRenewal === false) return { kind: 'fixed_term_months', months: binding, lastDay: bindingEndsOn }
  return { kind: 'open_ended', bindingMonths: binding, bindingEndsOn, notice: contractNoticePeriod(input) }
}
