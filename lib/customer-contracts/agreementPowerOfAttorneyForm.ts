import { POA_VALIDITY_MAX_MONTHS, PoaValidityInputError, lastDayAfterMonths, normalizePoaValidityChoice, resolvePoaValidity } from '@/lib/customers/poaValidity'
import { currentStockholmCalendarDate } from '@/lib/time/stockholm'
import type { PoaSignedScope } from '@/lib/customers/poaPurposes'

/**
 * The fullmakt inside a signed agreement (template sections 1.1 fullmakt.information and 1.2
 * fullmakt.byte, each ticked and signed by the customer). Staff state, one by one and never
 * preticked, what they checked in the document. Pure: shared by the form, the server and the tests.
 */

export const AGREEMENT_POA_HEADING = 'Fullmakt i avtalet'
export const AGREEMENT_POA_INFORMATION_LABEL =
  'Jag har kontrollerat i avtalet att kunden har kryssat i och skrivit under fullmakten att hämta uppgifter (avsnitt 1.1).'
export const AGREEMENT_POA_SWITCH_LABEL =
  'Jag har kontrollerat i avtalet att kunden har kryssat i och skrivit under fullmakten att byta elleverantör (avsnitt 1.2).'
export const AGREEMENT_POA_HELP =
  'Kryssa bara i det som syns i den uppladdade filen. Avtalet gäller även utan fullmakt, men leverantörsbytet kan då inte starta förrän kunden har skrivit under en fullmakt.'
export const AGREEMENT_POA_WHOLE_AGREEMENT_LABEL = 'Skicka hela avtalet till nätägaren i stället för ett fullmaktsintyg'
export const AGREEMENT_POA_WHOLE_AGREEMENT_HELP =
  'Lämna rutan tom om nätägaren inte uttryckligen kräver hela avtalet. Nätägaren får annars ett fullmaktsintyg utan pris och andra avtalsvillkor. Avtalet innehåller fler personuppgifter än nätägaren behöver.'

export const AGREEMENT_POA_FORBIDDEN_MESSAGE =
  'Du saknar behörighet att registrera fullmakter. Ta bort kryssen för fullmakten, eller be en kollega med behörighet att registrera avtalet.'
export const AGREEMENT_POA_SITE_REQUIRED_MESSAGE =
  'Avtalet behöver en anläggning innan fullmakten kan registreras. Välj anläggning på avtalet och försök igen.'
export const AGREEMENT_POA_NOT_REGISTERED_MESSAGE =
  'Avtalet är signerat, men fullmakten i avtalet kunde inte registreras. Kontrollera under Dokument om den finns där. Ladda annars upp den signerade PDF-filen som fullmakt, eller skicka en fullmaktslänk till kunden.'
export const AGREEMENT_SWITCH_POA_MISSING_MESSAGE =
  'Avtalet gäller, men leverantörsbytet kan inte starta utan kundens fullmakt att byta elleverantör. Skicka en fullmaktslänk till kunden.'

export const AGREEMENT_POA_FIELDS = [
  'poa_in_agreement_information', 'poa_in_agreement_switch', 'poa_in_agreement_signer', 'poa_in_agreement_last_day', 'poa_in_agreement_send_whole',
] as const
export type AgreementPoaField = (typeof AGREEMENT_POA_FIELDS)[number]
export type AgreementPoaValues = Partial<Record<AgreementPoaField, string>>

export class AgreementPoaError extends Error {
  constructor(message: string, readonly field: AgreementPoaField) {
    super(message)
    this.name = 'AgreementPoaError'
  }
}

export type AgreementPoaChoice = {
  scopes: PoaSignedScope[]; signerName: string; validFrom: string; validTo: string
  /** Staff's express choice; the grid owner otherwise gets a certificate. */
  sendWholeAgreement: boolean
}

/** Posted or stored values as a form; an absent field reads as null. */
export const agreementPoaFormFrom = (values: Readonly<Record<string, string | undefined>> | null | undefined) =>
  ({ get: (name: string) => values?.[name] ?? null })

const text = (form: { get(name: string): unknown }, name: AgreementPoaField) => {
  const value = form.get(name)
  return typeof value === 'string' ? value.trim() : ''
}

/** Null when staff state no fullmakt in the agreement. Throws AgreementPoaError with the text for staff. */
export function parseAgreementPoaForm(form: { get(name: string): unknown }, input: { signedOn: string; today?: string }): AgreementPoaChoice | null {
  const scopes: PoaSignedScope[] = [
    ...(text(form, 'poa_in_agreement_switch') === 'yes' ? ['supplier_switch' as const] : []),
    ...(text(form, 'poa_in_agreement_information') === 'yes' ? ['facility_information_lookup' as const] : []),
  ]
  if (scopes.length === 0) return null
  const signerName = text(form, 'poa_in_agreement_signer')
  if (signerName.length < 2 || signerName.length > 200) {
    throw new AgreementPoaError('Skriv namnet på den som skrev under fullmakten, som det står i avtalet.', 'poa_in_agreement_signer')
  }
  const lastDay = text(form, 'poa_in_agreement_last_day')
  let validity: { validFrom: string; validTo: string }
  try {
    // The agreement's own rule: 12 months from the signature, unless it names another last day.
    validity = resolvePoaValidity(lastDay ? normalizePoaValidityChoice({ ends: 'end_date', end_date: lastDay }, input.signedOn) : null, input.signedOn)
  } catch (error) {
    if (!(error instanceof PoaValidityInputError)) throw error
    throw new AgreementPoaError(
      `Fullmaktens sista dag måste ligga efter signeringsdagen och senast ${lastDayAfterMonths(input.signedOn, POA_VALIDITY_MAX_MONTHS)}.`, 'poa_in_agreement_last_day')
  }
  if (validity.validTo < (input.today ?? currentStockholmCalendarDate())) {
    throw new AgreementPoaError(
      `Fullmakten i avtalet gällde till och med ${validity.validTo}. Ta bort kryssen för fullmakten och be kunden om en ny.`, 'poa_in_agreement_last_day')
  }
  return { scopes, signerName, ...validity, sendWholeAgreement: text(form, 'poa_in_agreement_send_whole') === 'yes' }
}
