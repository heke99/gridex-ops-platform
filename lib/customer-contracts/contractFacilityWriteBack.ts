import 'server-only'

import { databaseRefusalText } from '@/lib/errors/databaseRefusals'
import { applyCustomerSiteAddressCandidate } from '@/lib/customer-sites/addressIntake'
import { supabaseService } from '@/lib/supabase/service'
import { tenantSelect } from '@/lib/supabase/tenantQuery'
import type { ReverificationDeps, ReverificationOutcome } from '@/lib/customer-contracts/contractFacilityReverification'
import {
  CONTRACT_SEND_FACILITY_LABELS,
  type ContractSendFacility,
  type ContractSendFacilityField,
} from '@/lib/customer-contracts/contractSendFacility'

// Plan §11 phase 2: the facility values of a sent contract are written back to the
// contract's own site and metering point (gridex_register_contract_facility_values_v1,
// migration 20261222810000). Empty values are filled; a different stored value is a
// conflict staff confirm on the facility-values page; a grid-owner verified value, a
// value on a signed contract, a verified metering point and a facility id of another
// site are refused. The address goes through the existing address commit and is only
// filled when the site has none: a changed address invalidates grid owner and open
// requests, so it is changed on the customer card, never from the send form.
//
// Owner decisions 2026-12-20 (migration 20261222811000): a grid-owner verified value and a
// value on a signed contract are no longer refused; they are conflicts with `protections`
// and are overwritten only after staff confirm the exact stored value (audited with the
// reason). The facility id is also copied into the metering point's empty meter_point_id
// when it is a valid Swedish GSRN; a different meter_point_id follows the same confirm flow.
//
// Owner decision 2026-12-20 (migration 20261222812000): a confirmed overwrite of a grid-owner
// verified value resets the site's / metering point's verification and opens one grid-owner
// follow-up, unless the grid owner already confirmed the new value for this site (then it
// stays verified). The result carries `verification`; on a reset the grid owner is asked
// through the facility lookup when a valid fullmakt exists (contractFacilityReverification.ts).

/** Values staff enter or confirm; the database derives meter_point_id from facility_id. */
export type WriteBackInputField = 'facility_id' | 'grid_area_code' | 'price_area_code'
export type WriteBackDbField = WriteBackInputField | 'meter_point_id'

/** Why a stored value is protected: overwritten only with an explicit confirmation. */
export type WriteBackProtection = 'grid_owner_verified' | 'contract_signed'

export type WriteBackChange = {
  field: WriteBackDbField
  target: 'site' | 'metering_point'
  from: string | null
  to: string
  confirmed?: boolean
  /** Audit reason of a confirmed overwrite of a protected value. */
  reason?: string
}
export type WriteBackConflict = {
  field: WriteBackDbField
  /** The site's stored value; null when only the verified metering point has one. */
  stored: string | null
  entered: string
  /** The verified metering point's different value, when there is one. */
  pointStored?: string | null
  protections: WriteBackProtection[]
}
export type WriteBackRefusalReason =
  | 'grid_owner_verified' | 'contract_signed' | 'metering_point_verified' | 'facility_id_used_by_other_site' | 'invalid_value'
  | 'meter_point_id_used_by_other_point' | 'not_swedish_facility_id'
export type WriteBackRefusal = { field: WriteBackDbField; stored?: string | null; entered: string; reason: WriteBackRefusalReason }

export type WriteBackAddressOutcome = 'unchanged' | 'filled' | 'needs_site_edit' | 'verified_address' | 'not_saved'

/** 812000: what a confirmed overwrite of a verified value did to the verification. */
export type WriteBackVerification = {
  site: 'reset' | 'kept' | null
  meteringPoint: 'reset' | 'kept' | null
  followupIssueId: string | null
}

/** How the grid owner is asked after a reset (null when nothing was reset). */
export type WriteBackReverification = ReverificationOutcome | null

export type ContractFacilityWriteBack =
  | { status: 'skipped'; reason: 'no_facility' | 'no_site' | 'contract_site_required' }
  | {
      status: 'done'
      siteId: string
      changed: WriteBackChange[]
      conflicts: WriteBackConflict[]
      refused: WriteBackRefusal[]
      issueId: string | null
      address: WriteBackAddressOutcome
      verification?: WriteBackVerification | null
      reverification?: WriteBackReverification
    }
  | { status: 'failed'; code: string }

type RpcResult = {
  ok: boolean
  code?: string
  site_id?: string
  changed?: WriteBackChange[]
  conflicts?: unknown[]
  refused?: WriteBackRefusal[]
  issue_id?: string | null
  verification?: { site?: string | null; metering_point?: string | null; followup_issue_id?: string | null } | null
}

type Rpc = (fn: string, args: Record<string, unknown>) => PromiseLike<{ data: unknown; error: { message?: string } | null }>

const ADDRESS_FIELDS: readonly ContractSendFacilityField[] = ['street', 'postalCode', 'city']
const DB_FIELDS: readonly WriteBackDbField[] = ['facility_id', 'grid_area_code', 'price_area_code', 'meter_point_id']
/** The fields staff enter; meter_point_id is derived from facility_id in the database. */
export const WRITE_BACK_INPUT_FIELDS: readonly WriteBackInputField[] = ['facility_id', 'grid_area_code', 'price_area_code']

export const WRITE_BACK_FIELD_LABELS: Readonly<Record<WriteBackDbField, string>> = Object.freeze({
  facility_id: CONTRACT_SEND_FACILITY_LABELS.facilityId,
  grid_area_code: CONTRACT_SEND_FACILITY_LABELS.gridAreaId,
  price_area_code: CONTRACT_SEND_FACILITY_LABELS.priceArea,
  meter_point_id: 'Mätpunkts-ID',
})

/** Staff text for a protected stored value on the confirm page. */
export const WRITE_BACK_PROTECTION_TEXT: Readonly<Record<WriteBackProtection, string>> = Object.freeze({
  grid_owner_verified: 'Verifierat av nätägaren',
  contract_signed: 'Avtalet är signerat',
})

export const WRITE_BACK_REFUSAL_TEXT: Readonly<Record<WriteBackRefusalReason, string>> = Object.freeze({
  grid_owner_verified: 'nätägaren har redan verifierat det sparade värdet',
  contract_signed: 'avtalet är redan signerat',
  metering_point_verified: 'mätpunkten har ett verifierat värde',
  facility_id_used_by_other_site: 'anläggnings-ID:t finns på en annan anläggning hos bolaget. Vid inflytt eller övertagande: registrera utflytt eller avslut på den andra kunden först',
  invalid_value: 'värdet är inte giltigt',
  meter_point_id_used_by_other_point: 'mätpunkts-ID:t används redan av en annan mätpunkt hos bolaget',
  not_swedish_facility_id: 'anläggnings-ID:t är inte ett giltigt svenskt mätpunkts-ID (18 siffror som börjar med 735999, med kontrollsiffra)',
})

const PROTECTIONS: readonly WriteBackProtection[] = ['grid_owner_verified', 'contract_signed']

function verificationOutcome(value: unknown): 'reset' | 'kept' | null {
  return value === 'reset' || value === 'kept' ? value : null
}

/** Reads the RPC's verification object (812000); null when no verified value was replaced. */
export function parseWriteBackVerification(raw: unknown): WriteBackVerification | null {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return null
  const value = raw as Record<string, unknown>
  const site = verificationOutcome(value.site)
  const meteringPoint = verificationOutcome(value.metering_point)
  if (!site && !meteringPoint) return null
  const followupIssueId = typeof value.followup_issue_id === 'string' && value.followup_issue_id ? value.followup_issue_id : null
  return { site, meteringPoint, followupIssueId }
}

/** Reads conflict entries from the database (RPC result or conflict row); drops malformed ones. */
export function parseWriteBackConflicts(raw: unknown): WriteBackConflict[] {
  if (!Array.isArray(raw)) return []
  return raw.flatMap((entry): WriteBackConflict[] => {
    const value = (entry ?? {}) as Record<string, unknown>
    const field = value.field as WriteBackDbField
    if (!DB_FIELDS.includes(field) || typeof value.entered !== 'string') return []
    if (value.stored !== null && value.stored !== undefined && typeof value.stored !== 'string') return []
    const stored = typeof value.stored === 'string' ? value.stored : null
    const pointStored = typeof value.point_stored === 'string' ? value.point_stored : null
    if (stored === null && pointStored === null) return []
    const protections = Array.isArray(value.protections)
      ? value.protections.filter((item): item is WriteBackProtection => PROTECTIONS.includes(item as WriteBackProtection))
      : []
    return [{ field, stored, entered: value.entered, ...(pointStored !== null ? { pointStored } : {}), protections }]
  })
}

function clean(value: unknown): string | null {
  return typeof value === 'string' && value.trim() ? value.trim() : null
}

async function writeAddress(input: {
  companyId: string
  customerId: string
  contractId: string
  actorUserId: string
  facility: ContractSendFacility & { siteId: string }
}): Promise<WriteBackAddressOutcome> {
  if (!input.facility.changes.some((change) => ADDRESS_FIELDS.includes(change.field))) return 'unchanged'
  const { data, error } = await tenantSelect(input.companyId, 'customer_sites', 'id,street,postal_code,city,address_hash,address_verified_at,address_verification_method')
    .eq('id', input.facility.siteId).eq('customer_id', input.customerId).maybeSingle()
  if (error) throw error
  const site = data as Record<string, unknown> | null
  if (!site) throw new Error('contract_facility_site_not_found')
  const verified = Boolean(clean(site.address_verified_at)) || clean(site.address_verification_method) === 'grid_owner_response'
  const incomplete = !clean(site.street) || !clean(site.postal_code) || !clean(site.city)
  if (!incomplete || clean(site.address_hash)) return verified ? 'verified_address' : 'needs_site_edit'
  const { street, postalCode, city } = input.facility.values.address
  const result = await applyCustomerSiteAddressCandidate({
    companyId: input.companyId,
    customerId: input.customerId,
    siteId: input.facility.siteId,
    address: {
      street, postalCode, city, country: 'SE', source: 'manual_intake',
      sourceReference: `contract-send:${input.contractId}`, actorUserId: input.actorUserId,
      metadata: { channel: 'contract_send', contract_id: input.contractId },
    },
  })
  return result.status === 'updated' || result.status === 'unchanged' ? 'filled' : 'not_saved'
}

/**
 * Writes the sent contract's facility values back. Never throws: the signing link has
 * already been sent, so a failure is returned for staff to see.
 */
export async function registerContractSendFacility(
  input: {
    companyId: string
    customerId: string
    contractId: string
    actorUserId: string
    facility: ContractSendFacility | null
    /** The open conflict row staff confirmed (facility-values page). */
    confirmIssueId?: string | null
    /** Values to confirm; default the facility's printed values. */
    values?: Partial<Record<WriteBackInputField, string | null>>
  },
  deps: {
    rpc?: Rpc
    /** Asks the grid owner after a verification reset (default: requestGridOwnerReverification). */
    reverify?: (input: { companyId: string; customerId: string; siteId: string; actorUserId: string; followupIssueId: string | null }, deps?: ReverificationDeps) => Promise<ReverificationOutcome>
  } = {},
): Promise<ContractFacilityWriteBack> {
  if (!input.facility && !input.values) return { status: 'skipped', reason: 'no_facility' }
  const siteId = input.facility?.siteId ?? null
  if (input.facility && !siteId) return { status: 'skipped', reason: 'no_site' }
  try {
    let address: WriteBackAddressOutcome = 'unchanged'
    if (input.facility && siteId) {
      // Before the identifiers: a first address commit never clears the grid context.
      address = await writeAddress({ ...input, facility: { ...input.facility, siteId } })
    }
    const values = input.values ?? {
      facility_id: input.facility?.values.facilityId ?? null,
      grid_area_code: input.facility?.values.gridAreaId ?? null,
      price_area_code: input.facility?.values.priceArea ?? null,
    }
    const rpc: Rpc = deps.rpc ?? ((fn, args) => supabaseService.rpc(fn, args))
    const { data, error } = await rpc('gridex_register_contract_facility_values_v1', {
      p_company_id: input.companyId,
      p_customer_id: input.customerId,
      p_contract_id: input.contractId,
      p_actor_user_id: input.actorUserId,
      p_values: values,
      p_confirm_issue_id: input.confirmIssueId ?? null,
    })
    if (error) {
      const code = /contract_facility_[a-z_]+/.exec(error.message ?? '')?.[0] ?? 'write_back_failed'
      console.error('[contracts] facility write-back refused', { companyId: input.companyId, contractId: input.contractId, code })
      return { status: 'failed', code }
    }
    const result = (data ?? {}) as RpcResult
    if (!result.ok) {
      if (result.code === 'contract_site_required') return { status: 'skipped', reason: 'contract_site_required' }
      return { status: 'failed', code: result.code ?? 'write_back_failed' }
    }
    const resultSiteId = result.site_id ?? siteId ?? ''
    const verification = parseWriteBackVerification(result.verification)
    let reverification: WriteBackReverification = null
    if (verification && (verification.site === 'reset' || verification.meteringPoint === 'reset') && resultSiteId) {
      // Loaded on demand: only a reset reaches the grid-owner request path.
      const reverify = deps.reverify
        ?? (await import('@/lib/customer-contracts/contractFacilityReverification')).requestGridOwnerReverification
      reverification = await reverify({
        companyId: input.companyId,
        customerId: input.customerId,
        siteId: resultSiteId,
        actorUserId: input.actorUserId,
        followupIssueId: verification.followupIssueId,
      })
    }
    return {
      status: 'done',
      siteId: resultSiteId,
      changed: result.changed ?? [],
      conflicts: parseWriteBackConflicts(result.conflicts),
      refused: result.refused ?? [],
      issueId: result.issue_id ?? null,
      address,
      verification,
      reverification,
    }
  } catch (error) {
    console.error('[contracts] facility write-back failed', {
      companyId: input.companyId, contractId: input.contractId, error: error instanceof Error ? error.message : String(error),
    })
    return { status: 'failed', code: 'write_back_failed' }
  }
}

/** Swedish summary for staff; null when there is nothing to say. */
export function contractFacilityWriteBackNotice(result: ContractFacilityWriteBack): string | null {
  if (result.status === 'skipped') {
    return result.reason === 'no_facility' ? null
      : 'Anläggningsuppgifterna sparades inte eftersom avtalet saknar en anläggning. Koppla avtalet till anläggningen på kundkortet.'
  }
  if (result.status === 'failed') {
    return `Anläggningsuppgifterna kunde inte sparas på anläggningen. ${databaseRefusalText(result.code) ?? 'Kontrollera och uppdatera anläggningen på kundkortet.'}`
  }
  const parts: string[] = []
  const saved = [...new Set(result.changed.filter((change) => change.target === 'site').map((change) => WRITE_BACK_FIELD_LABELS[change.field].toLocaleLowerCase('sv-SE')))]
  if (saved.length) parts.push(`Sparat på anläggningen: ${saved.join(', ')}.`)
  if (result.address === 'filled') parts.push('Anläggningens adress sparades.')
  if (result.address === 'needs_site_edit' || result.address === 'not_saved') {
    parts.push('Adressen i avtalet skiljer sig från anläggningens adress och sparades inte. Ändra adressen på kundkortet om den ska gälla, eftersom en adressändring gör om nätägarkontrollen.')
  }
  if (result.address === 'verified_address') {
    parts.push('Adressen i avtalet skiljer sig från anläggningens verifierade adress och sparades inte.')
  }
  for (const refusal of result.refused) {
    parts.push(`${WRITE_BACK_FIELD_LABELS[refusal.field]} sparades inte: ${WRITE_BACK_REFUSAL_TEXT[refusal.reason] ?? 'värdet kunde inte sparas'}.`)
  }
  if (result.changed.some((change) => change.reason)) {
    parts.push('Skyddade värden skrevs över efter bekräftelse och ändringen är loggad.')
  }
  const verification = result.verification ?? null
  if (verification && (verification.site === 'reset' || verification.meteringPoint === 'reset')) {
    parts.push('Nätägarens verifiering togs bort för de ändrade uppgifterna eftersom nätägaren inte har bekräftat de nya värdena.')
    parts.push(result.reverification?.status === 'requested'
      ? 'En begäran till nätägaren om att bekräfta uppgifterna är skapad.'
      : 'En uppgift att be nätägaren bekräfta uppgifterna finns bland anläggningens ärenden.')
  } else if (verification && (verification.site === 'kept' || verification.meteringPoint === 'kept')) {
    parts.push('De nya värdena stämmer med det nätägaren redan har bekräftat, så de förblir verifierade.')
  }
  if (result.conflicts.length) {
    parts.push(result.conflicts.some((conflict) => conflict.protections.length)
      ? 'Några uppgifter skiljer sig från det som redan är sparat, bland dem värden som nätägaren har verifierat eller som gäller ett signerat avtal. De behöver bekräftas innan de sparas.'
      : 'Några uppgifter skiljer sig från det som redan är sparat och behöver bekräftas innan de sparas.')
  }
  return parts.length ? parts.join(' ') : null
}

/** Staff keep the stored values: closes the contract's open conflict row (company-bound, audited). */
export async function keepContractSendFacilityValues(
  input: { companyId: string; customerId: string; contractId: string; actorUserId: string; issueId: string },
  deps: { rpc?: Rpc } = {},
): Promise<{ status: 'kept' } | { status: 'not_found' }> {
  const rpc: Rpc = deps.rpc ?? ((fn, args) => supabaseService.rpc(fn, args))
  const { data, error } = await rpc('gridex_keep_contract_facility_values_v1', {
    p_company_id: input.companyId,
    p_customer_id: input.customerId,
    p_contract_id: input.contractId,
    p_actor_user_id: input.actorUserId,
    p_issue_id: input.issueId,
  })
  if (error) throw new Error(error.message ?? 'contract_facility_keep_failed')
  return (data as { ok?: boolean } | null)?.ok ? { status: 'kept' } : { status: 'not_found' }
}

export type ContractFacilityConflictRow = {
  issueId: string
  siteId: string | null
  conflicts: WriteBackConflict[]
}


/**
 * The values a confirmation sends back: the entered value of each conflicting input field.
 * meter_point_id is derived from facility_id in the database, so a meter_point_id conflict
 * alone confirms with its entered value as the facility id (the site already has it).
 */
export function confirmedFacilityValues(conflicts: readonly WriteBackConflict[]): Partial<Record<WriteBackInputField, string>> {
  const values: Partial<Record<WriteBackInputField, string>> = {}
  for (const entry of conflicts) {
    if (entry.field !== 'meter_point_id') values[entry.field] = entry.entered
  }
  const meterPoint = conflicts.find((entry) => entry.field === 'meter_point_id')
  if (meterPoint && !values.facility_id) values.facility_id = meterPoint.entered
  return values
}

/** The contract's open conflict row, read company- and customer-bound; null when none is open. */
export async function readOpenContractFacilityConflict(input: {
  companyId: string
  customerId: string
  contractId: string
  issueId: string
}): Promise<ContractFacilityConflictRow | null> {
  const { data, error } = await tenantSelect(input.companyId, 'facility_data_quality_issues', 'id,customer_site_id,metadata')
    .eq('id', input.issueId)
    .eq('customer_id', input.customerId)
    .eq('issue_type', 'contract_send_value_conflict')
    .eq('status', 'open')
    .maybeSingle()
  if (error) throw error
  const row = data as { id?: string; customer_site_id?: string | null; metadata?: Record<string, unknown> | null } | null
  if (!row?.id || row.metadata?.contract_id !== input.contractId) return null
  const conflicts = parseWriteBackConflicts(row.metadata?.conflicts)
  return { issueId: row.id, siteId: row.customer_site_id ?? null, conflicts }
}

/**
 * 812000: the conflicting fields whose entered value the grid owner already confirmed for this
 * site (gridex_contract_facility_value_grid_owner_confirmed_v1, company- and site-bound). Only
 * rows protected as grid-owner verified are checked; the confirm page shows that the others
 * will need the grid owner's confirmation again. A failed check reads as "not confirmed".
 */
export async function readGridOwnerConfirmedConflictFields(
  input: { companyId: string; siteId: string | null; conflicts: readonly WriteBackConflict[] },
  deps: { rpc?: Rpc } = {},
): Promise<Set<WriteBackDbField>> {
  const confirmed = new Set<WriteBackDbField>()
  if (!input.siteId) return confirmed
  const rpc: Rpc = deps.rpc ?? ((fn, args) => supabaseService.rpc(fn, args))
  const verified = input.conflicts.filter((entry) => entry.protections.includes('grid_owner_verified'))
  await Promise.all(verified.map(async (entry) => {
    const { data, error } = await rpc('gridex_contract_facility_value_grid_owner_confirmed_v1', {
      p_company_id: input.companyId,
      p_site_id: input.siteId,
      p_field: entry.field,
      p_value: entry.entered,
    })
    if (!error && data === true) confirmed.add(entry.field)
  }))
  return confirmed
}
