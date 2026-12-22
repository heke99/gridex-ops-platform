import type { EstateCase, SocialServicesNotice } from '@/lib/customer-legal/obligations'
import { currentStockholmCalendarDate } from '@/lib/time/stockholm'

// J6: what staff fill in for a dödsbo/konkursbo and for the notice to the socialnämnd. Pure: shared by the forms, the
// server actions and the tests. The database checks the same lists.

export type StaffLegalCaseKind = 'estate_case' | 'social_services_notice'
export type StaffLegalCase = {
  id: string
  kind: StaffLegalCaseKind
  contractId: string | null
  occurredOn: string
  closedAt: string | null
  details: Record<string, unknown>
}

export class StaffLegalCaseError extends Error {
  constructor(message: string) {
    super(message)
    this.name = 'StaffLegalCaseError'
  }
}

export const ESTATE_KINDS: Record<EstateCase['kind'], string> = { dodsbo: 'Dödsbo', konkursbo: 'Konkursbo' }
export const ESTATE_ROLES: Record<NonNullable<EstateCase['representativeRole']>, string> = {
  dodsbodelagare: 'Dödsbodelägare', forvaltare: 'Förvaltare', konkursforvaltare: 'Konkursförvaltare', annan: 'Annan behörig företrädare' }
export const ESTATE_DECISIONS: Record<NonNullable<EstateCase['contractDecision']>, string> = {
  fortsatter: 'Boet fortsätter avtalet', sags_upp: 'Avtalet sägs upp', overtas: 'Någon annan tar över anläggningen' }
export const SOCIAL_MEASURES: Record<SocialServicesNotice['chosenMeasure'], string> = {
  avvaktan: 'Avvakta', betalningsplan: 'Betalningsplan', avbrott: 'Begära avbrott', annan: 'Annan åtgärd' }

type Form = { get(name: string): unknown }
const text = (form: Form, name: string) => {
  const value = form.get(name)
  return typeof value === 'string' ? value.trim() : ''
}
const known = <T extends string>(labels: Record<T, string>, value: string): value is T => Object.hasOwn(labels, value)

function pastDate(form: Form, name: string, label: string, today: string): string {
  const value = text(form, name)
  const parsed = /^\d{4}-\d{2}-\d{2}$/.test(value) ? new Date(`${value}T00:00:00Z`) : null
  if (!parsed || Number.isNaN(parsed.getTime()) || parsed.toISOString().slice(0, 10) !== value) throw new StaffLegalCaseError(`Ange ${label}.`)
  if (value > today) throw new StaffLegalCaseError(`${label.charAt(0).toUpperCase()}${label.slice(1)} kan inte ligga framåt i tiden.`)
  return value
}

function reference(form: Form, name: string, label: string, required: boolean): string | null {
  const value = text(form, name)
  if (!value && !required) return null
  if (!value) throw new StaffLegalCaseError(`Ange ${label}.`)
  if (value.length > 100) throw new StaffLegalCaseError(`${label.charAt(0).toUpperCase()}${label.slice(1)} får vara högst 100 tecken.`)
  // Data minimisation: a reference to a document, never the identity of the deceased or the representative.
  if (/(?:\d{2})?\d{6}[-+ ]?\d{4}(?!\d)/.test(value)) throw new StaffLegalCaseError('Skriv ett dokument- eller ärendenummer, inte ett personnummer.')
  return value
}

export type EstateDetails = {
  estateKind: EstateCase['kind']
  representativeRole: EstateCase['representativeRole']
  representativeVerified: boolean
  contractDecision: EstateCase['contractDecision']
  documentReference: string | null
}

export function parseEstateDetails(form: Form): EstateDetails {
  const kind = text(form, 'estate_kind'), role = text(form, 'representative_role'), decision = text(form, 'contract_decision')
  const verified = text(form, 'representative_verified') === 'yes'
  if (!known(ESTATE_KINDS, kind)) throw new StaffLegalCaseError('Välj dödsbo eller konkursbo.')
  if (role && !known(ESTATE_ROLES, role)) throw new StaffLegalCaseError('Välj företrädarens roll i listan.')
  if (decision && !known(ESTATE_DECISIONS, decision)) throw new StaffLegalCaseError('Välj beslutet om avtalet i listan.')
  if (verified && !role) throw new StaffLegalCaseError('Välj vilken roll den verifierade företrädaren har.')
  const documentReference = reference(form, 'document_reference', 'underlagets nummer', verified)
  if (decision && !verified) throw new StaffLegalCaseError('Verifiera företrädaren innan beslutet om avtalet registreras.')
  return { estateKind: kind, representativeRole: (role || null) as EstateCase['representativeRole'], representativeVerified: verified,
    contractDecision: (decision || null) as EstateCase['contractDecision'], documentReference }
}

export type SocialServicesMeasure = Pick<SocialServicesNotice, 'protectedCustomer' | 'chosenMeasure'>

export function parseSocialServicesMeasure(form: Form): SocialServicesMeasure {
  const protectedCustomer = text(form, 'protected_customer'), chosenMeasure = text(form, 'chosen_measure')
  if (protectedCustomer !== 'yes' && protectedCustomer !== 'no') throw new StaffLegalCaseError('Ange om kunden är skyddad.')
  if (!known(SOCIAL_MEASURES, chosenMeasure)) throw new StaffLegalCaseError('Välj åtgärd.')
  if (protectedCustomer === 'yes' && chosenMeasure === 'avbrott') throw new StaffLegalCaseError('Avbrott får inte väljas för en skyddad kund. Välj en annan åtgärd.')
  return { protectedCustomer: protectedCustomer === 'yes', chosenMeasure }
}

export type SocialServicesInput = SocialServicesMeasure & {
  municipalityCode: string; paymentDemandReference: string; paymentDemandSentOn: string; notifiedOn: string }

export function parseSocialServicesNotice(form: Form, today = currentStockholmCalendarDate()): SocialServicesInput {
  const municipalityCode = text(form, 'municipality_code')
  if (!/^\d{4}$/.test(municipalityCode)) throw new StaffLegalCaseError('Ange kommunkoden med fyra siffror, för kommunen där kunden får elen.')
  return { municipalityCode, paymentDemandReference: reference(form, 'payment_demand_reference', 'betalningsuppmaningens nummer', true)!,
    paymentDemandSentOn: pastDate(form, 'payment_demand_sent_on', 'dagen då betalningsuppmaningen skickades', today),
    notifiedOn: pastDate(form, 'notified_on', 'dagen då socialnämnden underrättades', today), ...parseSocialServicesMeasure(form) }
}

export function parseEstateNotifiedOn(form: Form, today = currentStockholmCalendarDate()): string {
  return pastDate(form, 'notified_on', 'dagen då bolaget fick veta det', today)
}
