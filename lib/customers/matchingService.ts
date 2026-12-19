import { supabaseService } from '@/lib/supabase/service'
import { postgrestEqAny } from '@/lib/ediel/matching/postgrestFilter'
import { normalizeSwedishIdentityNumber } from '@/lib/validation/customerFields'

/**
 * Shared tenant-scoped customer matching service.
 *
 * This is the single source of truth for "does this identity already exist in
 * this tenant?" used by:
 *  - website customer applications (lib/website/customerApplications.ts)
 *  - external contract intake / teckna-avtal (lib/external-contracts/intake.ts)
 *  - admin manual intake duplicate detection (app/admin/customers/actions.ts)
 *  - EDIEL inbound automation candidate lookup (lib/ediel/matching/customerMatcher.ts)
 *
 * Matching rules:
 *  - Private customer: legal identity key and normalized personal number → email/phone as candidate signals only
 *  - Company customer: legal identity key and normalized org number → email/phone as candidate signals only
 *  - customers.legal_identity_key (gridex_swedish_legal_identity_v1, set by a
 *    trigger) is the same person or organisation whatever format was stored:
 *    10 or 12 digits, with or without separator or 16 prefix. Customers found by
 *    the key and by the digit-only column are both candidates, so a row without a
 *    key (invalid or listed duplicate) still makes the result ambiguous.
 *  - Matching never crosses tenants (company_id is always required).
 *  - Multiple distinct customers on a strong signal → `ambiguous` (needs review),
 *    never silently merged.
 */

export type CustomerMatchSignal =
  | 'personal_number'
  | 'org_number'
  | 'email'
  | 'phone'

export type CustomerMatchStrength = 'strong' | 'weak'

export type CustomerMatchOutcome = 'matched' | 'no_match' | 'ambiguous'

export type MatchedCustomerRow = {
  id: string
  customer_number?: string | null
  email?: string | null
  full_name?: string | null
  company_name?: string | null
  [key: string]: unknown
}

export type CustomerMatchCandidate = {
  customer: MatchedCustomerRow
  matchedBy: CustomerMatchSignal
  strength: CustomerMatchStrength
}

export type CustomerMatchDecision = {
  outcome: CustomerMatchOutcome
  customer: MatchedCustomerRow | null
  matchedBy: CustomerMatchSignal | null
  candidates: CustomerMatchCandidate[]
  needsReview: boolean
  matchMethod: CustomerMatchSignal | null
  matchStrength: CustomerMatchStrength | null
  matchedIdentifiers: CustomerMatchSignal[]
  conflictingIdentifiers: CustomerMatchSignal[]
  requiresManualReview: boolean
  /** Structured metadata callers should persist on audit/timeline records. */
  auditMetadata: {
    matcher: 'customer_matching_service_v1'
    company_id: string
    outcome: CustomerMatchOutcome
    matched_by: CustomerMatchSignal | null
    matched_customer_id: string | null
    candidate_customer_ids: string[]
    evaluated_signals: CustomerMatchSignal[]
    evaluated_at: string
  }
}

export type CustomerMatchInput = {
  companyId: string
  personalNumber?: string | null
  orgNumber?: string | null
  email?: string | null
  phone?: string | null
  /**
   * Columns to select on matched customer rows. Defaults to the common set
   * required by intake flows.
   */
  select?: string
}

const DEFAULT_SELECT =
  'id,customer_number,email,full_name,company_name,first_name,last_name,phone,personal_number,org_number,customer_type,status,metadata'

export function normalizeIdentityDigits(value: unknown): string | null {
  if (typeof value !== 'string') return null
  const output = value.replace(/\D/g, '')
  return output || null
}

/**
 * The legal identity key a customer with this one identity field would get:
 * the TypeScript twin of gridex_normalize_swedish_identity per field (person:
 * 12 digits, organisation: 10 digits). null when the value cannot be
 * normalised; callers then rely on the digit-only comparison.
 */
export function legalIdentityKeyForField(
  value: unknown,
  kind: 'person' | 'organization',
  today: Date = new Date(),
): string | null {
  if (typeof value !== 'string') return null
  return normalizeSwedishIdentityNumber(value, kind, today)?.value ?? null
}

/** Two stored or entered values of one field are the same identity. */
function sameIdentity(requested: unknown, stored: unknown, kind: 'person' | 'organization'): boolean {
  const requestedDigits = normalizeIdentityDigits(requested)
  const storedDigits = normalizeIdentityDigits(stored)
  if (!requestedDigits || !storedDigits || requestedDigits === storedDigits) return true
  const requestedKey = legalIdentityKeyForField(requested, kind)
  return requestedKey !== null && requestedKey === legalIdentityKeyForField(stored, kind)
}

export function normalizeMatchEmail(value: unknown): string | null {
  if (typeof value !== 'string') return null
  const output = value.trim().toLowerCase()
  return output || null
}

export function normalizeMatchPhone(value: unknown): string | null {
  if (typeof value !== 'string') return null
  let output = value.replace(/[^\d+]/g, '')
  if (output.startsWith('00')) output = `+${output.slice(2)}`
  if (output.startsWith('0')) output = `+46${output.slice(1)}`
  return output.length >= 7 ? output : null
}

function schemaMissing(error: unknown): boolean {
  const code = (error as { code?: string } | null)?.code ?? ''
  return ['42703', '42P01', 'PGRST204', 'PGRST205'].includes(code)
}

async function findCustomersByColumn(input: {
  companyId: string
  column: string
  value: string
  select: string
  limit: number
}): Promise<MatchedCustomerRow[]> {
  const { data, error } = await supabaseService
    .from('customers')
    .select(input.select)
    .eq('company_id', input.companyId)
    .eq(input.column, input.value)
    .order('created_at', { ascending: false })
    .limit(input.limit)

  if (error) {
    if (schemaMissing(error)) return []
    throw error
  }
  return (data ?? []) as unknown as MatchedCustomerRow[]
}

async function findCustomersBySignal(input: {
  companyId: string
  signal: CustomerMatchSignal
  normalizedValue: string
  rawValue: string | null
  identityKey: string | null
  select: string
}): Promise<MatchedCustomerRow[]> {
  const limit = 5
  const columnsBySignal: Record<CustomerMatchSignal, string[]> = {
    personal_number: ['normalized_personal_number', 'personal_number'],
    org_number: ['normalized_org_number', 'org_number'],
    email: ['normalized_email', 'email'],
    phone: ['phone'],
  }

  const seen = new Map<string, MatchedCustomerRow>()
  if (input.identityKey) {
    // Kept together with the digit-only hits below: both are candidates.
    const rows = await findCustomersByColumn({
      companyId: input.companyId,
      column: 'legal_identity_key',
      value: input.identityKey,
      select: input.select,
      limit,
    })
    for (const row of rows) {
      if (typeof row.id === 'string' && !seen.has(row.id)) seen.set(row.id, row)
    }
  }
  const keyHits = seen.size
  for (const column of columnsBySignal[input.signal]) {
    const isNormalizedColumn = column.startsWith('normalized_')
    const value = isNormalizedColumn ? input.normalizedValue : (input.rawValue ?? input.normalizedValue)
    if (!value) continue
    const rows = await findCustomersByColumn({
      companyId: input.companyId,
      column,
      value,
      select: input.select,
      limit,
    })
    for (const row of rows) {
      if (typeof row.id === 'string' && !seen.has(row.id)) seen.set(row.id, row)
    }
    // Normalized column resolved matches; raw column is only a fallback when
    // normalized columns yielded nothing (legacy rows / missing schema).
    if (isNormalizedColumn && seen.size > keyHits) break
  }
  return Array.from(seen.values())
}

/**
 * Match an incoming customer identity against existing customers in the same
 * tenant. Only strong identity (person/org number) may produce an automatic
 * match. Email and phone are weak candidate signals and never merge customers
 * on their own.
 */
export async function matchCustomerIdentity(input: CustomerMatchInput): Promise<CustomerMatchDecision> {
  if (!input.companyId) {
    throw new Error('matchCustomerIdentity requires companyId (tenant scope)')
  }

  const select = input.select ?? DEFAULT_SELECT
  const evaluatedSignals: CustomerMatchSignal[] = []
  const candidates: CustomerMatchCandidate[] = []

  const signals: Array<{
    signal: CustomerMatchSignal
    normalizedValue: string | null
    rawValue: string | null
    identityKey?: string | null
    strength: CustomerMatchStrength
  }> = [
    {
      signal: 'personal_number',
      normalizedValue: normalizeIdentityDigits(input.personalNumber),
      rawValue: typeof input.personalNumber === 'string' ? input.personalNumber.trim() || null : null,
      identityKey: legalIdentityKeyForField(input.personalNumber, 'person'),
      strength: 'strong',
    },
    {
      signal: 'org_number',
      normalizedValue: normalizeIdentityDigits(input.orgNumber),
      rawValue: typeof input.orgNumber === 'string' ? input.orgNumber.trim() || null : null,
      identityKey: legalIdentityKeyForField(input.orgNumber, 'organization'),
      strength: 'strong',
    },
    {
      signal: 'email',
      normalizedValue: normalizeMatchEmail(input.email),
      rawValue: typeof input.email === 'string' ? input.email.trim() || null : null,
      strength: 'weak',
    },
    {
      signal: 'phone',
      normalizedValue: normalizeMatchPhone(input.phone),
      rawValue: typeof input.phone === 'string' ? input.phone.trim() || null : null,
      strength: 'weak',
    },
  ]

  let decidedOutcome: CustomerMatchOutcome | null = null
  let matchedCustomer: MatchedCustomerRow | null = null
  let matchedBy: CustomerMatchSignal | null = null

  for (const { signal, normalizedValue, rawValue, identityKey, strength } of signals) {
    if (!normalizedValue) continue
    evaluatedSignals.push(signal)

    const rows = await findCustomersBySignal({
      companyId: input.companyId,
      signal,
      normalizedValue,
      rawValue,
      identityKey: identityKey ?? null,
      select,
    })
    for (const row of rows) {
      if (!candidates.some((candidate) => candidate.customer.id === row.id)) {
        candidates.push({ customer: row, matchedBy: signal, strength })
      }
    }

    if (decidedOutcome) continue
    if (strength === 'weak') continue

    if (rows.length === 1) {
      decidedOutcome = 'matched'
      matchedCustomer = rows[0]
      matchedBy = signal
    } else if (rows.length > 1) {
      decidedOutcome = 'ambiguous'
      matchedBy = signal
    }
  }

  const outcome: CustomerMatchOutcome = decidedOutcome ?? 'no_match'
  const strongCandidates = candidates.filter((candidate) => candidate.strength === 'strong')
  const strongCustomerIds = new Set(strongCandidates.map((candidate) => candidate.customer.id))
  const conflictingIdentifiers = new Set<CustomerMatchSignal>()
  if (strongCustomerIds.size > 1) {
    for (const candidate of strongCandidates) conflictingIdentifiers.add(candidate.matchedBy)
  }
  if (matchedCustomer) {
    // A different format of the same identity (10 vs 12 digits, 16 prefix) is no conflict.
    if (!sameIdentity(input.personalNumber, matchedCustomer.personal_number, 'person')) {
      conflictingIdentifiers.add('personal_number')
    }
    if (!sameIdentity(input.orgNumber, matchedCustomer.org_number, 'organization')) {
      conflictingIdentifiers.add('org_number')
    }
  }
  const requiresManualReview =
    outcome === 'ambiguous' || conflictingIdentifiers.size > 0
  const safeOutcome: CustomerMatchOutcome = requiresManualReview
    ? 'ambiguous'
    : outcome
  const matchedIdentifiers = candidates
    .filter((candidate) => candidate.customer.id === matchedCustomer?.id)
    .map((candidate) => candidate.matchedBy)

  return {
    outcome: safeOutcome,
    customer: safeOutcome === 'matched' ? matchedCustomer : null,
    matchedBy: safeOutcome === 'no_match' ? null : matchedBy,
    candidates,
    needsReview: requiresManualReview,
    matchMethod: safeOutcome === 'no_match' ? null : matchedBy,
    matchStrength: safeOutcome === 'matched' ? 'strong' : null,
    matchedIdentifiers: [...new Set(matchedIdentifiers)],
    conflictingIdentifiers: [...conflictingIdentifiers],
    requiresManualReview,
    auditMetadata: {
      matcher: 'customer_matching_service_v1',
      company_id: input.companyId,
      outcome: safeOutcome,
      matched_by: safeOutcome === 'no_match' ? null : matchedBy,
      matched_customer_id: safeOutcome === 'matched' && matchedCustomer ? matchedCustomer.id : null,
      candidate_customer_ids: candidates.map((candidate) => candidate.customer.id),
      evaluated_signals: evaluatedSignals,
      evaluated_at: new Date().toISOString(),
    },
  }
}

/**
 * Candidate lookup used by flows that only need raw customer rows for a set of
 * loose identifiers (EDIEL automation and similar), still tenant-scoped.
 */
export async function findCustomersByIdentifierValues(input: {
  companyId?: string | null
  values: string[]
  /** Text columns; every value is compared with them. */
  columns: string[]
  /** uuid columns; only UUID-shaped values are compared with them (anything else is 22P02). */
  uuidColumns?: string[]
  select?: string
  limit?: number
}): Promise<MatchedCustomerRow[]> {
  const values = input.values.map((value) => value.trim()).filter(Boolean)
  if (values.length === 0) return []

  const orFilter = postgrestEqAny(input.columns, input.uuidColumns ?? [], values)
  // Nothing comparable must not widen into an unfiltered tenant read.
  if (!orFilter) return []

  let query = supabaseService
    .from('customers')
    .select(input.select ?? DEFAULT_SELECT)
    .limit(input.limit ?? 20)

  if (input.companyId) query = query.eq('company_id', input.companyId)
  query = query.or(orFilter)

  const { data, error } = await query
  if (error) {
    if (schemaMissing(error)) return []
    throw error
  }
  return (data ?? []) as unknown as MatchedCustomerRow[]
}
