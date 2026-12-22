/**
 * Plan 20261219 avtalsmallar §11 seam: the facility values staff enter or confirm
 * when they send a contract for signing.
 *
 * The send form (signature page, ContractSendFacilityFields) is prefilled from the
 * site and its metering point (contractSendFacilityFromFacts). Staff may complete a
 * missing value. `parseContractSendFacilityForm` turns the form into one typed
 * `ContractSendFacilityValues`; `applyContractSendFacility` puts the entered values
 * into the facts the frozen contract document is rendered from and returns a
 * `ContractSendFacility` with the values the document prints and the `changes`
 * against what is stored.
 *
 * Write-back (plan §11, built separately): this module stores nothing. The send
 * action (`sendSignatureAction`) gets `result.facility` from
 * `sendOnlineContractSignatureRequest`; the write-back hooks in there and stores
 * `facility.changes` on the customer, site and metering point (`facility.siteId`)
 * so the supplier switch uses them. Until then an entered value is printed in the
 * frozen document only.
 *
 * Rules:
 * - A blank entry keeps the stored value: the send never clears stored data.
 * - The same value written differently (lower case, a postnummer without space)
 *   is not a change.
 * - Facility id, area id and price area may stay empty (owner decision 2026-12-20,
 *   plan §11.1); the document then says they are requested from the grid owner.
 *   The facility street, postnummer and ort are required to send.
 */
import { facilityIdFromInput, facilityIdInputIssue } from '@/lib/identity/gsrn'
import {
  
  isValidSwedishPostalCode,
  normalizeSwedishPostalCode,
} from '@/lib/validation/customerFields'
import type { ContractDocumentAddressParts, ContractDocumentFacts } from './documentFacts'

export type ContractSendFacilityAddress = ContractDocumentAddressParts

export type ContractSendFacilityValues = {
  /** Anläggnings-ID (also the metering point id when the site has none). */
  facilityId: string | null
  /** Områdes-ID (grid area code). */
  gridAreaId: string | null
  /** Elområde, SE1–SE4. */
  priceArea: string | null
  address: ContractSendFacilityAddress
}

export type ContractSendFacilityField = 'facilityId' | 'gridAreaId' | 'priceArea' | 'street' | 'postalCode' | 'city'

export type ContractSendFacilityChange = {
  field: ContractSendFacilityField
  /** The value on the site or metering point at send time. */
  stored: string | null
  /** The value staff entered, normalised; never null (a blank entry is no change). */
  entered: string
}

export type ContractSendFacility = {
  /** The site the values belong to; null when the contract has no single site. */
  siteId: string | null
  /** The values the frozen contract document prints. */
  values: ContractSendFacilityValues
  /** Entered values that differ from what is stored: what the §11 write-back stores. */
  changes: ContractSendFacilityChange[]
}

/** The send form's input names. */
export const CONTRACT_SEND_FACILITY_FORM_FIELDS: Readonly<Record<ContractSendFacilityField, string>> = Object.freeze({
  facilityId: 'facility_id',
  gridAreaId: 'facility_grid_area_id',
  priceArea: 'facility_price_area',
  street: 'facility_street',
  postalCode: 'facility_postal_code',
  city: 'facility_city',
})

export const CONTRACT_SEND_FACILITY_LABELS: Readonly<Record<ContractSendFacilityField, string>> = Object.freeze({
  facilityId: 'Anläggnings-ID',
  gridAreaId: 'Områdes-ID',
  priceArea: 'Elområde',
  street: 'Anläggningens gatuadress',
  postalCode: 'Anläggningens postnummer',
  city: 'Anläggningens ort',
})

const FIELD_ORDER: readonly ContractSendFacilityField[] = ['facilityId', 'gridAreaId', 'priceArea', 'street', 'postalCode', 'city']
const PRICE_AREAS = new Set(['SE1', 'SE2', 'SE3', 'SE4'])
const CONTROL = /[\u0000-\u001f\u007f]/
const MAX_TEXT = 200

export type ContractSendFacilityIssue = { field: ContractSendFacilityField; message: string }

export class ContractSendFacilityInputError extends Error {
  constructor(readonly issues: readonly ContractSendFacilityIssue[]) {
    super(issues.map((issue) => issue.message).join(' '))
    this.name = 'ContractSendFacilityInputError'
  }
}

function clean(value: unknown): string | null {
  return typeof value === 'string' && value.trim() ? value.trim() : null
}

/** Normalises one value, or returns the Swedish reason it is refused. */
function normalise(field: ContractSendFacilityField, raw: string | null): { value: string | null } | { issue: string } {
  if (raw === null) return { value: null }
  if (CONTROL.test(raw)) return { issue: `${CONTRACT_SEND_FACILITY_LABELS[field]} får inte innehålla radbrytningar eller styrtecken.` }
  if (raw.length > MAX_TEXT) return { issue: `${CONTRACT_SEND_FACILITY_LABELS[field]} får vara högst ${MAX_TEXT} tecken.` }
  switch (field) {
    case 'facilityId': {
      const value = facilityIdFromInput(raw)
      const issue = facilityIdInputIssue(value)
      return issue ? { issue } : { value }
    }
    case 'gridAreaId': {
      const value = raw.toUpperCase()
      return /^[A-Z0-9]{3,8}$/.test(value) ? { value } : { issue: 'Områdes-ID ska vara 3–8 bokstäver eller siffror, till exempel STH.' }
    }
    case 'priceArea': {
      const value = raw.toUpperCase().replace(/\s+/g, '')
      return PRICE_AREAS.has(value) ? { value } : { issue: 'Elområde ska vara SE1, SE2, SE3 eller SE4.' }
    }
    case 'postalCode':
      return isValidSwedishPostalCode(raw) ? { value: normalizeSwedishPostalCode(raw) } : { issue: 'Postnummer ska anges som 12345 eller 123 45.' }
    default:
      return { value: raw }
  }
}

function valuesFrom(entries: Record<ContractSendFacilityField, string | null>): ContractSendFacilityValues {
  return {
    facilityId: entries.facilityId,
    gridAreaId: entries.gridAreaId,
    priceArea: entries.priceArea,
    address: { street: entries.street, postalCode: entries.postalCode, city: entries.city },
  }
}

function entriesOf(values: ContractSendFacilityValues): Record<ContractSendFacilityField, string | null> {
  return {
    facilityId: values.facilityId,
    gridAreaId: values.gridAreaId,
    priceArea: values.priceArea,
    street: values.address.street,
    postalCode: values.address.postalCode,
    city: values.address.city,
  }
}

/**
 * The facility values of the send form. Null when the form has none of the fields
 * (no template, or a form without them). Throws ContractSendFacilityInputError
 * with every refused value.
 */
export function parseContractSendFacilityForm(formData: FormData): ContractSendFacilityValues | null {
  if (!FIELD_ORDER.some((field) => formData.has(CONTRACT_SEND_FACILITY_FORM_FIELDS[field]))) return null
  const issues: ContractSendFacilityIssue[] = []
  const entries = {} as Record<ContractSendFacilityField, string | null>
  for (const field of FIELD_ORDER) {
    const raw = formData.get(CONTRACT_SEND_FACILITY_FORM_FIELDS[field])
    const result = normalise(field, typeof raw === 'string' ? (raw.trim() ? raw.trim() : null) : null)
    if ('issue' in result) {
      issues.push({ field, message: result.issue })
      entries[field] = null
    } else {
      entries[field] = result.value
    }
  }
  if (issues.length) throw new ContractSendFacilityInputError(issues)
  return valuesFrom(entries)
}

/** The stored values, to prefill the send form. */
export function contractSendFacilityFromFacts(facts: Pick<ContractDocumentFacts, 'site'>): ContractSendFacilityValues {
  const site = facts.site
  return {
    facilityId: clean(site.facilityId),
    gridAreaId: clean(site.gridAreaId),
    priceArea: clean(site.priceArea),
    address: {
      street: clean(site.addressParts?.street ?? site.address?.street),
      postalCode: clean(site.addressParts?.postalCode ?? site.address?.postalCode),
      city: clean(site.addressParts?.city ?? site.address?.city),
    },
  }
}

function sameValue(field: ContractSendFacilityField, a: string | null, b: string | null): boolean {
  if (a === null || b === null) return a === b
  const key = (value: string) => {
    const normalised = normalise(field, value)
    const text = 'value' in normalised && normalised.value !== null ? normalised.value : value
    return text.normalize('NFKC').replace(/\s+/g, ' ').toLocaleLowerCase('sv-SE')
  }
  return key(a) === key(b)
}

/**
 * Puts the entered values into the facts the document is rendered from. A blank entry
 * keeps the stored value; an entry equal to the stored value keeps the stored spelling.
 */
export function applyContractSendFacility(
  facts: ContractDocumentFacts,
  entered: ContractSendFacilityValues | null,
): { facts: ContractDocumentFacts; facility: ContractSendFacility } {
  const stored = contractSendFacilityFromFacts(facts)
  if (!entered) return { facts, facility: { siteId: facts.site.siteId, values: stored, changes: [] } }
  const storedEntries = entriesOf(stored)
  const enteredEntries = entriesOf(entered)
  const effective = { ...storedEntries }
  const changes: ContractSendFacilityChange[] = []
  for (const field of FIELD_ORDER) {
    const value = clean(enteredEntries[field])
    if (value === null || sameValue(field, value, storedEntries[field])) continue
    effective[field] = value
    changes.push({ field, stored: storedEntries[field], entered: value })
  }
  const values = valuesFrom(effective)
  if (!changes.length) return { facts, facility: { siteId: facts.site.siteId, values, changes } }
  const { street, postalCode, city } = values.address
  return {
    facts: {
      ...facts,
      site: {
        ...facts.site,
        facilityId: values.facilityId,
        gridAreaId: values.gridAreaId,
        priceArea: values.priceArea,
        addressParts: { street, postalCode, city },
        address: street && postalCode && city ? { street, postalCode, city, country: facts.site.address?.country ?? 'SE' } : null,
      },
    },
    facility: { siteId: facts.site.siteId, values, changes },
  }
}
