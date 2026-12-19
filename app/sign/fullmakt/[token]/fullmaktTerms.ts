// What the customer reads before accepting the fullmakt. Pure: built only from
// the terms frozen when the link was created, never from today's registry.
import { maskPersonalIdentity, type PoaSigningLinkTerms } from '@/lib/customers/poaSigningLinkModel'
import { poaValidityCustomerText, storedPoaValidityChoice } from '@/lib/customers/poaValidity'
import { poaPurposeLabels, poaPurposeSentence } from '@/lib/customers/poaPurposes'

/** `items`: the same content as `value`, as a list for the page. */
export type FullmaktTermRow = { label: string; value: string; items?: string[] }

/** What the fullmakt covers, from the scopes frozen in the link terms (AVT-026/AVT-067).
 * Terms without scopes keep their frozen purpose sentence. */
function purposeRow(terms: PoaSigningLinkTerms): FullmaktTermRow {
  const scopes = Array.isArray(terms.scopes) ? terms.scopes : []
  const sentence = poaPurposeSentence(scopes)
  if (!sentence) return { label: 'Ändamål', value: dash(terms.purpose) }
  return { label: 'Fullmakten omfattar', value: sentence, items: poaPurposeLabels(scopes) }
}

const dash = (value: string | null | undefined) => value?.trim() || '—'

export function fullmaktTermRows(terms: PoaSigningLinkTerms): FullmaktTermRow[] {
  const holder = terms.holder ?? {}
  const executor = terms.executor
  const facility = terms.facility ?? {}
  const address = [facility.street, [facility.postal_code, facility.city].filter(Boolean).join(' ')].filter(Boolean).join(', ')
  return [
    { label: 'Fullmaktshavare', value: `${dash(holder.name)} (org.nr ${dash(holder.organization_number)})` },
    ...(executor?.name ? [{ label: 'Utförs av', value: `${executor.name}${executor.organization_number ? ` (org.nr ${executor.organization_number})` : ''}, som arbetar för fullmaktshavaren` }] : []),
    { label: 'Kund', value: `${dash(terms.customer?.name)} (${dash(maskPersonalIdentity(terms.customer?.identity))})` },
    { label: 'Anläggning', value: dash(address) },
    { label: 'Anläggnings-ID', value: dash(facility.facility_id) },
    { label: 'Mätpunkt', value: terms.metering_point?.metering_point_id?.trim() || 'Hämtas från nätägaren med fullmakten' },
    { label: 'Avtal', value: [terms.contract_number, terms.contract_name].filter(Boolean).join(' · ') || '—' },
    purposeRow(terms),
    { label: 'Giltighet', value: fullmaktValidityText(terms) },
  ]
}

/** The validity frozen in the link terms. An unreadable value makes no claim. */
export function fullmaktValidityText(terms: PoaSigningLinkTerms): string {
  if (terms.validity === undefined || terms.validity === null) return poaValidityCustomerText(null)
  const choice = storedPoaValidityChoice(terms.validity)
  return choice ? poaValidityCustomerText(choice) : 'Giltighetstiden kunde inte läsas. Kontakta din elhandlare.'
}

/** Who signs, stated in the fullmakt itself. */
export function fullmaktSignerStatement(terms: PoaSigningLinkTerms): string {
  const signer = terms.signer ?? {}
  if (signer.kind === 'authorized_representative') {
    const identity = signer.identity_masked ? `, personnummer ${signer.identity_masked}` : ''
    return `Du godkänner fullmakten som ${dash(signer.role_label).toLowerCase()} för ${dash(signer.signs_for)} `
      + `(org.nr ${dash(signer.signs_for_organization_number)}). Undertecknare: ${dash(signer.name)}${identity}. `
      + 'Genom att godkänna intygar du att du har rätt att företräda bolaget.'
  }
  if (terms.sole_trader) return `Du godkänner fullmakten som innehavare av den enskilda firman. Undertecknare: ${dash(signer.name)}.`
  return `Du godkänner fullmakten för egen räkning. Undertecknare: ${dash(signer.name)}.`
}

export const FULLMAKT_METHOD_NOTICE = 'Fullmakten godkänns via den personliga länken i e-postmeddelandet, utan BankID. '
  + 'Vi sparar tidpunkt, IP-adress, webbläsaruppgifter och en kontrollkod för de villkor du ser här som bevis. '
  + 'Ångerrätt gäller inte för en fullmakt, men du kan när som helst återkalla den genom att kontakta din elhandlare.'

export type FullmaktPageError = 'not_found' | 'expired' | 'revoked' | 'superseded' | 'terms_mismatch' | 'terms_changed'
  | 'tenant_not_operational' | 'contract_not_signed' | 'valid_poa_exists' | 'signer_ip_required' | 'validity_elapsed' | 'consent_required' | 'outcome_unknown'

/** A link that can no longer be used: why, and what to do. */
export function fullmaktRefusalText(code: string): { title: string; body: string } {
  switch (code) {
    case 'expired':
      return { title: 'Länken har gått ut', body: 'Länken till fullmakten gäller inte längre. Kontakta din elhandlare för en ny länk.' }
    case 'superseded':
      return { title: 'Länken har ersatts', body: 'En nyare länk har skickats till dig. Använd den senaste länken i din e-post.' }
    case 'revoked':
      return { title: 'Länken har återkallats', body: 'Länken kan inte användas. Kontakta din elhandlare om du behöver en ny länk.' }
    case 'valid_poa_exists':
      return { title: 'Fullmakten finns redan', body: 'Det finns redan en giltig fullmakt för anläggningen. Du behöver inte göra något mer.' }
    case 'contract_not_signed':
    case 'tenant_not_operational':
      return { title: 'Fullmakten kan inte godkännas just nu', body: 'Kontakta din elhandlare.' }
    default:
      return { title: 'Länken kan inte användas', body: 'Länken är ogiltig. Kontrollera att du använder hela länken från e-postmeddelandet.' }
  }
}

/** A problem with a submit on a link that is still usable. */
export function fullmaktSubmitErrorText(code: string | undefined): string | null {
  switch (code) {
    case 'consent_required': return 'Markera rutan för att bekräfta att du har läst och godkänner fullmakten.'
    case 'terms_mismatch': return 'Fullmaktstexten har uppdaterats sedan du öppnade sidan. Läs igenom den igen innan du godkänner.'
    case 'terms_changed': return 'Uppgifterna i fullmakten stämmer inte längre. Kontakta din elhandlare för en ny länk.'
    case 'validity_elapsed': return 'Fullmaktens sista giltighetsdag har redan passerat. Kontakta din elhandlare för en ny länk.'
    case 'signer_ip_required': return 'Godkännandet kunde inte registreras säkert. Försök igen från en annan uppkoppling eller kontakta din elhandlare.'
    case 'outcome_unknown': return 'Vi kunde inte bekräfta om godkännandet sparades. Läs in sidan igen med samma länk innan du försöker på nytt.'
    default: return null
  }
}
