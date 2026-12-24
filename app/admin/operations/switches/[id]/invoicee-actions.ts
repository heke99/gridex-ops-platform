'use server'
// r4456: NY.41
// Sparar handläggarens val av fakturamottagare i Z03 på ärendet. Valet blir en händelse med vem och när.
// Avtalet ändras inte, och inget sänds. Ett nytt val ersätter det gamla, som står kvar i ärendets historik.
import { revalidatePath } from 'next/cache'
import { requireAdminActionAccess } from '@/lib/admin/guards'
import { assertEdifactUnocText } from '@/lib/ediel/core/edifactEncoding'
import { prodatDate102 } from '@/lib/ediel/prodat/render/dates'
import { invoiceeNameLines, isCustomersOwnId } from '@/lib/ediel/production/contractInvoicee'
import { Z03_INVOICEE_EVENT, Z03_INVOICEE_OPEN, type Z03InvoiceeChoice } from '@/lib/ediel/production/z03InvoiceeChoice'
import { userFacingMessage } from '@/lib/http/userMessage'
import { createSupplierSwitchEvent, getSupplierSwitchRequestById } from '@/lib/operations/db'
import { createSupabaseServerClient } from '@/lib/supabase/server'
import { assertCompanyAccessForGuard } from '@/lib/tenant/entityGuards'
import { normalizeSwedishIdentityNumber } from '@/lib/validation/customerFields'
import { isUuid } from '@/lib/validation/uuid'

export type Z03InvoiceeResult = { error: string } | { saved: true } | null

const value = (form: FormData, key: string) => {
  const entry = form.get(key)
  return typeof entry === 'string' ? entry.trim() : ''
}
const sendable = (text: string) => { try { assertEdifactUnocText(text); return true } catch { return false } }

type Payload = Z03InvoiceeChoice & { basis: string }

/** Mottagarens eget id, i den form som det skickas. Null när det inte är giltigt. */
function payerId(type: string, given: string): { idType: 'SE1' | 'SE2' | '1'; id: string } | null {
  if (type === '1') { const id = prodatDate102(given); return id ? { idType: type, id } : null }
  if (type !== 'SE1' && type !== 'SE2') return null
  const identity = normalizeSwedishIdentityNumber(given, type === 'SE1' ? 'organization' : 'person')
  return identity?.checksumValid ? { idType: type, id: identity.value } : null
}

function readChoice(form: FormData): { error: string } | { payload: Payload } {
  const kind = value(form, 'kind'), basis = value(form, 'basis')
  if (kind !== 'customer' && kind !== 'address' && kind !== 'other') return { error: 'Välj vem som ska ha fakturan.' }
  if (basis.length < 3 || basis.length > 300) return { error: 'Skriv vad valet bygger på, med 3 till 300 tecken.' }
  if (kind === 'customer') return { payload: { kind, basis } }
  const street = value(form, 'street'), city = value(form, 'city'), country = value(form, 'country').toUpperCase()
  const postalCode = value(form, 'postal_code').replace(/\s/g, '')
  if (!street || !postalCode || !city || !country) return { error: 'Fyll i gata, postnummer, ort och land.' }
  if (street.length > 35 || city.length > 35) return { error: 'Gata och ort får ha högst 35 tecken var.' }
  if (!/^[A-Z]{2}$/.test(country)) return { error: 'Ange landet med två bokstäver, till exempel SE.' }
  if (country === 'SE' && !/^\d{5}$/.test(postalCode)) return { error: 'Ett svenskt postnummer har fem siffror.' }
  if (!/^[A-Za-z0-9-]{1,9}$/.test(postalCode)) return { error: 'Postnumret får ha högst 9 bokstäver, siffror eller bindestreck.' }
  if (!sendable(street) || !sendable(city)) return { error: 'Gata eller ort har tecken som inte går att skicka.' }
  const address = { street, postalCode, city, country }
  if (kind === 'address') return { payload: { kind, ...address, basis } }
  const name = value(form, 'name'), payer = payerId(value(form, 'id_type'), value(form, 'payer_id'))
  if (!name) return { error: 'Fyll i fakturamottagarens namn.' }
  if (!payer) return { error: 'Välj typ av id och fyll i mottagarens eget, giltiga id. Kundens id får inte användas.' }
  if (!invoiceeNameLines(name, payer.idType === 'SE1')) return { error: 'Namnet är för långt. En person får ha högst 35 tecken och ett företag högst 70.' }
  if (!sendable(name)) return { error: 'Namnet har tecken som inte går att skicka.' }
  return { payload: { kind, name, ...payer, ...address, basis } }
}

const MESSAGE = {
  customer: 'Fakturamottagare i Z03: kunden, till kundens egen adress.',
  address: 'Fakturamottagare i Z03: kunden, till en annan adress.',
  other: 'Fakturamottagare i Z03: en annan person eller ett annat företag än kunden.',
}

export async function saveZ03InvoiceeAction(_previous: Z03InvoiceeResult, form: FormData): Promise<Z03InvoiceeResult> {
  const guard = await requireAdminActionAccess(['switching.write'])
  try {
    const switchRequestId = value(form, 'switch_request_id')
    const supabase = await createSupabaseServerClient()
    // Läses med användarens egen åtkomst. Ett ärende som användaren inte får se finns inte här.
    const request = isUuid(switchRequestId) ? await getSupplierSwitchRequestById(supabase, switchRequestId) : null
    if (!request) return { error: 'Ärendet hittades inte.' }
    const companyId = await assertCompanyAccessForGuard(request.company_id, guard)
    const contractId = request.customer_contract_id ?? request.contract_id
    if (!contractId || (request.contract_id && request.contract_id !== contractId)) return { error: 'Ärendet saknar ett bestämt avtal. Valet är inte sparat.' }
    if (!Z03_INVOICEE_OPEN.includes(request.status)) return { error: 'Ärendet är avslutat. Valet är inte sparat.' }
    const read = readChoice(form)
    if ('error' in read) return read
    if (read.payload.kind === 'other') {
      const { data: customer, error } = await supabase.from('customers').select('personal_number,org_number').eq('id', request.customer_id).eq('company_id', companyId).maybeSingle<{ personal_number: string | null; org_number: string | null }>()
      if (error) throw error
      if (!customer) return { error: 'Kunden hittades inte. Valet är inte sparat.' }
      const { idType, id } = read.payload
      if ([customer.personal_number, customer.org_number].some(own => isCustomersOwnId(idType, id, own))) return { error: 'Det är kundens eget id. Fyll i mottagarens eget id, eller välj att kunden ska ha fakturan.' }
    }
    await createSupplierSwitchEvent(supabase, {
      switchRequestId: request.id, companyId, eventType: Z03_INVOICEE_EVENT, eventStatus: 'success',
      // Namn, id och adress står bara i händelsens uppgifter, inte i texten som visas i tidslinjen.
      message: MESSAGE[read.payload.kind],
      payload: { ...read.payload, contractId },
    })
    revalidatePath(`/admin/operations/switches/${request.id}`)
    return { saved: true }
  } catch (error) {
    return { error: userFacingMessage(error, { context: 'z03_invoicee_save', fallback: 'Valet kunde inte sparas. Försök igen, eller kontakta drift om felet kvarstår.' }) }
  }
}
