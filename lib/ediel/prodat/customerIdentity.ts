import { isProdatCalendarDate } from '@/lib/ediel/prodat/render/dates'
import {copyProdatEndUserAddressObjects,type ProdatEndUserAddressObject} from '@/lib/ediel/prodat/prodatEndUserAddress'
import type { CustomerLifeEventExportProjection } from '@/lib/ediel/production/customerLifeEventExport'
import type { SourceQualifiedCustomerMasterdataProjection } from '@/lib/ediel/production/customerMasterdataSource'
import { normalizeSwedishIdentityNumber } from '@/lib/validation/customerFields'
export type SwedishProdatEndUserQualifier = 'SE1' | 'SE2'

export type SwedishProdatCustomerIdentity = {
  id: string | null
  /** SE1/SE2 (lagligt id) eller 1 (födelsedatum); null för nätets kund-id (3055=89). */
  qualifier: SwedishProdatEndUserQualifier | '1' | null
  /** 3055: 260 (Ediel) eller 89 (nätets kund-id, utan 1131). */
  agency: '260' | '89'
  name: string
}

/**
 * G2-SKYDDAD-ID: kund med skyddad folkbokföring. De en gång anmälda personuppgifterna
 * används inte; nätets registrerade kund-id (3055=89) i första hand, annars
 * födelsedatum (1131=1). Källa: public.customer_protected_identities (EMH 26B s. 33;
 * EIFS 2025:1; matrisrader GA7-02, GA7-02-SVAR, VP-10).
 */
function protectedIdentity(customer: CustomerIdentitySource): { id: string; qualifier: '1' | null; agency: '260' | '89' } | null {
  const source = customer?.protected_identity
  // The ordinary export uses the same three absence markers. A malformed
  // protection record must never fall back to the ordinary legal identifier.
  if (source == null || source === false) return null
  const invalid = () => new Error('prodat_protected_identity_source_required')
  if (typeof source !== 'object' || Array.isArray(source)) throw invalid()
  const row = source as Record<string, unknown>
  // The scoped database projection omits these IDs. When supplied in a
  // fuller record they must agree with the customer being exported.
  if (row.revoked_at != null
    || ('company_id' in row && (!sanitize(row.company_id) || row.company_id !== customer?.company_id))
    || ('customer_id' in row && (!sanitize(row.customer_id) || row.customer_id !== customer?.id))) throw invalid()

  const gridId = row.grid_owner_customer_id
  if (gridId != null) {
    if (typeof gridId !== 'string' || !gridId || gridId.trim() !== gridId || gridId.length > 35
      || /[\x00-\x1f\x7f-\x9f]/.test(gridId)) throw invalid()
    return { id: gridId, qualifier: null, agency: '89' }
  }
  const birth = row.birth_date
  if (typeof birth !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(birth)) throw invalid()
  const id = birth.replaceAll('-', '')
  if (!isProdatCalendarDate(id)) throw invalid()
  return { id, qualifier: '1', agency: '260' }
}

type CustomerIdentitySource = Record<string, unknown> | null | undefined

function sanitize(value: unknown): string {
  if(typeof value!=='string')return ''
  if(/[\x00-\x1f\x7f]/.test(value))throw new Error('prodat_customer_identity_field_invalid')
  return value.trim()
}

function field(customer: CustomerIdentitySource, key: string): string | null {
  const value = sanitize(customer?.[key])
  return value || null
}

/** SE1 is a 10-digit organisationsnummer and SE2 a 12-digit personnummer with
 * century (P 26.A r4 §2.6, Bil. 4 s. 126). A sole trader's organisation number
 * is the owner's personnummer, sent as 10 digits under SE1. The database
 * compares received and bound identities with the same normalisation
 * (gridex_swedish_legal_identity_v1). An invalid format or date stops the build
 * instead of reaching the grid owner as 42/227. A wrong check digit does not:
 * stored identities are corrected by the identity backfill, and readiness
 * warns until then (customerIdentityChecksumValid). */
function legalIdentityValue(value: string, qualifier: SwedishProdatEndUserQualifier): string {
  const normalized = normalizeSwedishIdentityNumber(value, qualifier === 'SE1' ? 'organization' : 'person')
  if (!normalized) throw new Error('prodat_customer_identity_invalid')
  return normalized.value
}

/** Check digit of the legal identity PRODAT sends for this customer (the same
 * source field and qualifier as resolveSwedishProdatCustomerIdentity). null
 * when there is no identity or its format is invalid; the build reports the
 * latter. Only false means a sendable identity with a wrong check digit. */
export function customerIdentityChecksumValid(customer: CustomerIdentitySource, today?: Date): boolean | null {
  let organisationNumber: string | null
  let personalNumber: string | null
  try {
    organisationNumber = field(customer, 'org_number')
    personalNumber = field(customer, 'personal_number')
  } catch {
    return null
  }
  const stored = organisationNumber ?? personalNumber
  if (!stored) return null
  return normalizeSwedishIdentityNumber(stored, organisationNumber ? 'organization' : 'person', today)?.checksumValid ?? null
}

/**
 * Resolve the Swedish legal end-user identity used by PRODAT.
 *
 * Ediel PRODAT defines SE1 as Swedish organisation number and SE2 as Swedish
 * personal identity number. The semantic source field therefore decides the
 * qualifier; identifier length must never be used to guess it. Internal
 * customer numbers are intentionally excluded from the legal identity.
 */
export function resolveSwedishProdatCustomerIdentity(
  customer: CustomerIdentitySource,
): SwedishProdatCustomerIdentity {
  const organisationNumber = field(customer, 'org_number')
  const personalNumber = field(customer, 'personal_number')

  const qualifier: SwedishProdatEndUserQualifier | null = organisationNumber
    ? 'SE1'
    : personalNumber
      ? 'SE2'
      : null
  const stored = organisationNumber ?? personalNumber
  const skyddad = protectedIdentity(customer)
  const id = skyddad ? skyddad.id : stored && qualifier ? legalIdentityValue(stored, qualifier) : null

  const firstName = field(customer, 'first_name')
  const lastName = field(customer, 'last_name')
  const composedName = [firstName, lastName].filter(Boolean).join(' ').trim()
  const name =
    field(customer, 'company_name') ??
    field(customer, 'full_name') ??
    (composedName || null) ??
    ''

  return skyddad ? { id, qualifier: skyddad.qualifier, agency: skyddad.agency, name } : { id, qualifier, agency: '260', name }
}

/** Preserve the end user's literal source components. Installation and billing
 * addresses describe other objects and cannot complete a missing NAD+UD value.
 * A future-only life-event projection has not changed the current customer. */
export function resolveSwedishProdatEndUserExport(input: {
  customer: CustomerIdentitySource
  customerLifeEvent?: CustomerLifeEventExportProjection | null
  customerMasterdata?: SourceQualifiedCustomerMasterdataProjection | null
}): {
  identity: SwedishProdatCustomerIdentity
  nameLines: string[] | undefined
  addressLines: string[]
  postalCode: string | null
  city: string | null
  country: string
  sourceContextId: string | null
} {
  // An ordinary projection can predate protection. The guide defines the id of a
  // protected customer (3055=89, the grid company's own id for the metering point)
  // but NAD+UD also requires a name (field 228), and the handbook says that the
  // details once given are not used. No source says which name to send, so the
  // message is held even when the id is bound to the receiving network.
  const protection = input.customer?.protected_identity
  if (protection != null && protection !== false) {
    const bound = typeof protection === 'object' && typeof (protection as Record<string, unknown>).grid_owner_customer_id === 'string'
    throw Object.assign(new Error('prodat_protected_identity_source_required'), { reason: bound ? 'name_rule_missing' : 'grid_binding_missing' })
  }
  const masterdata = input.customerMasterdata
  if (masterdata) {
    const nameLines = [...masterdata.endUserMasterdata.nameParts]
    return {
      identity: { id: legalIdentityValue(sanitize(masterdata.customerIdentity.id), masterdata.customerIdentity.qualifier), qualifier: masterdata.customerIdentity.qualifier, agency: '260', name: nameLines.join(' ').trim() },
      nameLines,
      addressLines: [...masterdata.endUserMasterdata.streetParts],
      postalCode: masterdata.endUserMasterdata.postalCode || null,
      city: masterdata.endUserMasterdata.city || null,
      country: sanitize(masterdata.endUserMasterdata.country),
      sourceContextId: masterdata.sourceContextId,
    }
  }
  const identity = resolveSwedishProdatCustomerIdentity(input.customer)
  const source = input.customerLifeEvent && input.customerLifeEvent.effectiveVersionCount > 0
    ? input.customerLifeEvent.endUserMasterdata : undefined
  const nameLines = source?.name?.map(sanitize)
  return {
    identity: { ...identity, name: nameLines ? nameLines.join(' ').trim() : identity.name },
    nameLines,
    addressLines: source ? (source.street ?? []).map(sanitize) : [],
    postalCode: source ? sanitize(source.postCode) || null : null,
    city: source ? sanitize(source.city) || null : null,
    // Empty is deliberate: the serializer must not manufacture a Swedish
    // country from the legal-id qualifier or the installation's country.
    country: source ? sanitize(source.country) : '',
    sourceContextId: null,
  }
}

/** A selected server export context is protocol input, not a market mandate.
 * Preserve its own customer/object/address and tenant through render/persist. */
export function prodatAddressFactsFromExportContext(input:{companyId:string;reference:string;meterPointId:string;identityAgency:'9'|'89';customer:SwedishProdatCustomerIdentity;addressLines:readonly string[]}):ProdatEndUserAddressObject[] {
  if(!input.customer.id||(!input.customer.qualifier&&input.customer.agency!=='89')||!input.customer.name)throw new Error('prodat_verified_customer_identity_required')
  return copyProdatEndUserAddressObjects([{meteringPointId:input.meterPointId,identityAgency:input.identityAgency,
    endUser:{id:input.customer.id,qualifier:input.customer.qualifier??'',agency:input.customer.agency},
    availability:input.addressLines.some(Boolean)?'available':'unavailable',addressLines:[...input.addressLines],
    source:{kind:'caller_selection',companyId:input.companyId,reference:input.reference}}])
}
