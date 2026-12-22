import { createHash } from 'node:crypto'
import { isDeepStrictEqual } from 'node:util'
import { poaEdielReference } from '@/lib/customers/poaEdielReference'
import { readContractInvoicee, type ContractInvoiceeContext } from '@/lib/ediel/production/contractInvoicee'
import { prepareCustomerMasterdataSource } from '@/lib/ediel/production/customerMasterdataSource'
import { switchPointIdentifier } from '@/lib/ediel/prodat/bilateralSwitchScope'
import { invoiceeAddressesDiffer, type InvoiceeAddress, type ProdatInvoiceeObject } from '@/lib/ediel/prodat/prodatInvoicee'
import { prodatDate203, prodatMarketMinuteToUtc } from '@/lib/ediel/prodat/render/dates'
import type { EdielEnvironment } from '@/lib/ediel/types'
import { createSupplierSwitchEvent } from '@/lib/operations/db'
import { customerMasterdataMissing } from '@/lib/operations/switchSignedSources'
import { supabaseService } from '@/lib/supabase/service'
import { tenantSelect, tenantUpdate } from '@/lib/supabase/tenantQuery'

export type SwitchSendBasisBlocker = { code: string; message: string; source: 'contract' | 'legal' | 'input' }
export type SwitchSendBasisResult = { ok: true; written: boolean } | { ok: false; blockers: SwitchSendBasisBlocker[] }

type Json = Record<string, unknown>
type SwitchRow = {
  id: string; status: string; customer_id: string; site_id: string | null; metering_point_id: string | null
  contract_id: string | null; customer_contract_id: string | null; power_of_attorney_id: string | null
  requested_start_date: string | null; prodat_variant: string | null; prodat_reason: string | null
  submitted_at: string | null; outbound_z03_message_id: string | null; validation_snapshot: unknown; updated_at: string | null
}
type PoaRow = { id: string; customer_id: string; status: string; revoked_at: string | null; power_of_attorney_reference: string | null }

const SWITCH_COLUMNS = 'id,status,customer_id,site_id,metering_point_id,contract_id,customer_contract_id,power_of_attorney_id,requested_start_date,prodat_variant,prodat_reason,submitted_at,outbound_z03_message_id,validation_snapshot,updated_at'
const LINE_MAX = 35
const object = (value: unknown): Json => value && typeof value === 'object' && !Array.isArray(value) ? value as Json : {}
const stop = (code: string, message: string, source: SwitchSendBasisBlocker['source']): SwitchSendBasisResult => ({ ok: false, blockers: [{ code, message, source }] })

/** The same content gives the same digest, whatever key order the database returns. */
function digest(value: unknown): string {
  const sorted = (item: unknown): unknown => Array.isArray(item) ? item.map(sorted)
    : item && typeof item === 'object' ? Object.fromEntries(Object.keys(item).sort().map((key) => [key, sorted((item as Json)[key])])) : item
  return createHash('sha256').update(JSON.stringify(sorted(value)) ?? 'null').digest('hex')
}

/** A street longer than one PRODAT line is split between words, never cut. */
function addressLines(value: string): [string, string, string] | null {
  const lines = ['']
  for (const word of value.split(/\s+/).filter(Boolean)) {
    const last = lines.length - 1
    const joined = lines[last] ? `${lines[last]} ${word}` : word
    if (joined.length <= LINE_MAX) lines[last] = joined
    else lines.push(word)
  }
  return lines.length <= 3 && lines.every((line) => line.length <= LINE_MAX) ? [lines[0], lines[1] ?? '', lines[2] ?? ''] : null
}

const text = (value: unknown): string => typeof value === 'string' ? value.trim() : ''
function countryCode(value: string): string | null {
  const country = value.toUpperCase()
  if (['SVERIGE', 'SWEDEN', 'SWE'].includes(country)) return 'SE'
  return /^[A-Z]{2}$/.test(country) ? country : null
}

/** The billing address in the form PRODAT compares and sends; null when a part is missing or does not fit. */
function wireAddress(address: InvoiceeAddress): InvoiceeAddress | null {
  const given = address.lines.map(text).filter(Boolean)
  const lines = given.every((line) => line.length <= LINE_MAX) && given.length <= 3
    ? [given[0] ?? '', given[1] ?? '', given[2] ?? ''] as [string, string, string] : addressLines(given.join(' '))
  const postalCode = text(address.postalCode).replace(/\s+/g, ''), city = text(address.city), country = countryCode(text(address.country))
  if (!lines?.[0] || !postalCode || postalCode.length > 9 || !city || city.length > LINE_MAX || !country) return null
  return { ...address, lines, postalCode, city, country }
}

function invoiceeBasis(fact: ProdatInvoiceeObject): { fact: ProdatInvoiceeObject; invoicee: ContractInvoiceeContext | null } | null {
  // The end user is stated exactly as registered: the Z03 states the same value.
  const endUser = fact.endUser.address
  if (invoiceeAddressesDiffer(endUser, fact.invoicee.address) === false) return { fact, invoicee: null }
  let address = wireAddress(fact.invoicee.address)
  if (!address) return null
  let differs = invoiceeAddressesDiffer(endUser, address)
  if (differs === null && text(endUser.postalCode).replace(/\s+/g, '') === address.postalCode) {
    // The same postcode written with a space is the same address.
    address = { ...address, postalCode: endUser.postalCode }
    differs = invoiceeAddressesDiffer(endUser, address)
  }
  if (differs === null) return null
  const lines = address.lines.filter((line): line is string => typeof line === 'string' && line !== '')
  const { identity, nameLines } = fact.invoicee
  return {
    fact: { ...fact, invoicee: { ...fact.invoicee, address } },
    invoicee: differs
      ? { id: identity.id, idCodeListQualifier: identity.qualifier, idAgency: '260', name: nameLines[0] ?? '', nameLines: [...nameLines],
        address: lines[0] ?? '', addressLines: lines, city: String(address.city), postalCode: String(address.postalCode), country: String(address.country) }
      : null,
  }
}

async function switchPowerOfAttorney(companyId: string, row: SwitchRow, contractId: string): Promise<PoaRow | null> {
  const read = async (id: string) => {
    const { data, error } = await tenantSelect(companyId, 'powers_of_attorney', 'id,customer_id,status,revoked_at,power_of_attorney_reference')
      .eq('id', id).eq('customer_id', row.customer_id).maybeSingle()
    if (error) throw error
    const poa = data as unknown as PoaRow | null
    return poa && poa.status === 'signed' && !poa.revoked_at ? poa : null
  }
  const own = row.power_of_attorney_id ? await read(row.power_of_attorney_id) : null
  if (own) return own
  // The request names no usable fullmakt: the one the send gate itself accepts for this contract.
  const { data, error } = await supabaseService.rpc('gridex_supplier_switch_power_of_attorney_v1', { p_company_id: companyId, p_contract_id: contractId })
  if (error) throw error
  return typeof data === 'string' ? read(data) : null
}

/**
 * Puts what the Z03 must state about the invoicee and the fullmakt on the
 * switch request, read from the customer's own contract, registered data and
 * fullmakt. Called right before every dispatch, so the values are current.
 *
 * A value that somebody else has written is never replaced. Values written here
 * are recognised by the digest in validation_snapshot.sendBasis and follow a
 * change in their source until the request has been sent. What is missing is
 * returned with where to complete it; nothing is assumed.
 */
export async function ensureSwitchSendBasis(input: {
  companyId: string; switchRequestId: string; actorUserId: string; environment: EdielEnvironment
}): Promise<SwitchSendBasisResult> {
  for (let attempt = 0; attempt < 3; attempt += 1) {
    const result = await writeBasis(input)
    if (result) return result
  }
  return stop('switch_changed_during_preparation', 'Bytet ändrades av någon annan samtidigt. Inget har skickats. Försök igen.', 'input')
}

/** Null when the request changed between the read and the write. */
async function writeBasis(input: { companyId: string; switchRequestId: string; actorUserId: string; environment: EdielEnvironment }): Promise<SwitchSendBasisResult | null> {
  const { companyId, switchRequestId, actorUserId, environment } = input
  const request = await tenantSelect(companyId, 'supplier_switch_requests', SWITCH_COLUMNS).eq('id', switchRequestId).maybeSingle()
  if (request.error) throw request.error
  const row = request.data as unknown as SwitchRow | null
  if (!row) return stop('supplier_switch_request_missing_or_out_of_scope', 'Leverantörsbytet hittades inte i bolaget.', 'input')
  // A cancellation states its original message; a sent request states what was sent.
  const cancelling = row.prodat_variant === 'C' || row.prodat_reason === 'Z24' || row.status === 'cancellation_requested'
  if (cancelling || row.submitted_at || row.outbound_z03_message_id) return { ok: true, written: false }

  const contractId = row.customer_contract_id ?? row.contract_id
  if (!contractId) return stop('contract_missing', 'Leverantörsbytet saknar kundens avtal. Koppla avtalet till anläggningen på kundkortet.', 'contract')
  const point = row.metering_point_id
    ? await tenantSelect(companyId, 'metering_points', 'id,ediel_metering_point_id,ediel_reference,meter_point_id').eq('id', row.metering_point_id).eq('customer_id', row.customer_id).maybeSingle()
    : null
  if (point?.error) throw point.error
  const pointIdentifier = point?.data ? switchPointIdentifier(point.data as unknown as Parameters<typeof switchPointIdentifier>[0], false) : ''
  if (!pointIdentifier) return stop('meter_point_id_missing', 'Mätpunktens ID saknas. Fyll i anläggnings-ID på kundens anläggning.', 'input')
  const asOf = prodatMarketMinuteToUtc(prodatDate203(row.requested_start_date))
  if (!asOf) return stop('contract_start_date_missing', 'Startdatum saknas för leverantörsbytet. Ange det på kundens anläggning.', 'contract')

  const poa = await switchPowerOfAttorney(companyId, row, contractId)
  if (!poa) return stop('valid_power_of_attorney_missing', 'Kunden har ingen giltig undertecknad fullmakt för bytet. Registrera eller skicka en fullmakt från kundkortet.', 'legal')
  const reference = poaEdielReference(poa)

  const snapshot = object(row.validation_snapshot), portal = object(snapshot.portalData)
  const facts = object(portal.dependentConditionFacts), previous = object(snapshot.sendBasis)
  const ownInvoicee = facts.invoiceeObjects === undefined || digest(facts.invoiceeObjects) === previous.invoiceeDigest
  const ownReference = !text(portal.powerOfAttorneyReference) || portal.powerOfAttorneyReference === previous.powerOfAttorneyReference

  let nextFacts = facts, nextInvoicee: unknown = portal.invoicee, source: Json = object(previous.customerMasterdata), invoiceeDigest = previous.invoiceeDigest
  if (ownInvoicee) {
    let customer: Awaited<ReturnType<typeof prepareCustomerMasterdataSource>>
    try {
      customer = await prepareCustomerMasterdataSource({ companyId, customerId: row.customer_id, actorUserId, asOf, environment })
    } catch (error) {
      const missing = customerMasterdataMissing(error)
      if (!missing) throw error
      return stop('customer_masterdata_source_missing', missing, 'legal')
    }
    const { nameParts, streetParts, postalCode, city, country } = customer.endUserMasterdata
    const read = await readContractInvoicee({
      companyId, customerId: row.customer_id, contractId, meteringPointId: pointIdentifier, identityAgency: '9',
      endUser: { identity: { ...customer.customerIdentity }, nameParts, streetParts, postalCode, city, country },
    })
    const basis = invoiceeBasis(read.fact)
    if (!basis) {
      return stop('billing_address_incomplete', 'Avtalets fakturaadress är ofullständig eller för lång. Den ska ha gata, postnummer, postort (högst 35 tecken) och land. Rätta fakturaadressen på kundens avtal.', 'contract')
    }
    nextFacts = { ...facts, invoiceeObjects: [basis.fact] }
    nextInvoicee = basis.invoicee ?? undefined
    invoiceeDigest = digest(nextFacts.invoiceeObjects)
    source = { kind: customer.sourceKind, reference: customer.sourceReference, digest: customer.sourceDigest }
  }

  const { invoicee: _replaced, ...portalRest } = portal
  const nextPortal: Json = { ...portalRest, dependentConditionFacts: nextFacts, powerOfAttorneyReference: ownReference ? reference : portal.powerOfAttorneyReference }
  if (nextInvoicee !== undefined) nextPortal.invoicee = nextInvoicee
  const sendBasis: Json = {
    version: 1, environment, contractId, powerOfAttorneyId: poa.id,
    ...(ownReference ? { powerOfAttorneyReference: reference } : {}),
    ...(ownInvoicee ? { invoiceeDigest, customerMasterdata: source } : {}),
  }
  const { writtenAt: _at, writtenBy: _by, ...unchanged } = previous
  if (isDeepStrictEqual(nextPortal, portal) && isDeepStrictEqual(unchanged, sendBasis) && row.power_of_attorney_id === poa.id) return { ok: true, written: false }

  const writtenAt = new Date().toISOString()
  let update = tenantUpdate(companyId, 'supplier_switch_requests', {
    validation_snapshot: { ...snapshot, portalData: nextPortal, sendBasis: { ...sendBasis, writtenAt, writtenBy: actorUserId } },
    power_of_attorney_id: poa.id, updated_at: writtenAt,
  }).eq('id', row.id).is('submitted_at', null).is('outbound_z03_message_id', null)
  update = row.updated_at ? update.eq('updated_at', row.updated_at) : update.is('updated_at', null)
  const saved = await update.select('id')
  if (saved.error) throw saved.error
  if (!Array.isArray(saved.data) || saved.data.length !== 1) return null

  await createSupplierSwitchEvent(supabaseService, {
    switchRequestId: row.id, companyId, eventType: 'send_basis_written', eventStatus: 'info',
    message: 'Uppgifterna om fakturamottagare och fullmakt är hämtade till bytet från kundens avtal och fullmakt.',
    payload: { actorUserId, contractId, powerOfAttorneyId: poa.id, powerOfAttorneyReference: nextPortal.powerOfAttorneyReference,
      invoiceeDigest: invoiceeDigest ?? null, customerMasterdataSource: source, environment, replacedOwnReference: ownReference && Boolean(text(portal.powerOfAttorneyReference)) },
  })
  return { ok: true, written: true }
}
