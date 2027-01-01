// r4456: NY.41
// Handläggarens val av fakturamottagare i Z03, för när avtalets faktureringsadress inte går att använda eller
// när någon annan än kunden betalar.
// Valet ligger som en händelse på ärendet, med vem och när. Det gäller före avtalet, och avtalet ändras aldrig.
import type { supabaseService } from '@/lib/supabase/service'
import { tenantDb } from '@/lib/supabase/tenantDb'

type ScopedSelect = ReturnType<ReturnType<typeof supabaseService.from>['select']>

export const Z03_INVOICEE_EVENT = 'z03_invoicee_selected'
export const Z03_INVOICEE_HEADING = 'Fakturamottagare i anmälan'
/** Så länge ärendet kan få ett Z03 till. Även en omsändning eller ett återtagande läser valet och kan stoppas utan det. */
export const Z03_INVOICEE_OPEN: readonly string[] = ['draft', 'prepared', 'queued', 'submitted', 'accepted', 'failed', 'cancellation_requested', 'manual_followup_required']

type Address = { street: string; postalCode: string; city: string; country: string }
/** Mottagarens id i fält 250: organisationsnummer (SE1), personnummer (SE2) eller födelsedatum (1). */
export const Z03_INVOICEE_ID_TYPES = ['SE1', 'SE2', '1'] as const
type Payer = { name: string; idType: (typeof Z03_INVOICEE_ID_TYPES)[number]; id: string }
/** customer: kunden, till kundens adress. address: kunden, till en annan adress. other: någon annan, med eget namn och id. */
export type Z03InvoiceeChoice = { kind: 'customer' } | ({ kind: 'address' } & Address) | ({ kind: 'other' } & Payer & Address)
type ChoiceEvent = { company_id: string; switch_request_id: string; payload: Record<string, unknown> | null; created_at: string; archived_at: string | null }
export type SavedZ03InvoiceeChoice = { choice: Z03InvoiceeChoice; basis: string; savedAt: string }

/** Är id:t kundens eget i kundregistret? Databasen jämför, så att kundens nummer aldrig hämtas och en maskerad kund inte missas. */
export async function isRegisteredCustomersId(input: { companyId: string; customerId: string; idType: Payer['idType']; id: string }): Promise<boolean> {
  const digits = input.id.replace(/\D/g, '')
  // Numret kan vara sparat med eller utan sekel och bindestreck.
  const patterns = input.idType === '1' ? [digits, `${digits.slice(0, 4)}-${digits.slice(4, 6)}-${digits.slice(6)}`] : [`%${digits.slice(-10, -4)}%${digits.slice(-4)}`]
  const { data, error } = await (tenantDb(input.companyId).from('customers').select('id') as ScopedSelect).eq('id', input.customerId)
    .or(['personal_number', 'org_number'].flatMap(column => patterns.map(pattern => `${column}.ilike.${pattern}`)).join(',')).maybeSingle()
  if (error) throw error
  return data !== null
}

/** Det senaste valet för just det här ärendet och avtalet. Är det arkiverat är valet borttaget, och ett äldre börjar inte gälla igen.
 * Null när inget är sparat, och när ärendet har fått ett annat avtal. */
export async function readZ03InvoiceeChoice(input: { companyId: string; switchRequestId: string; contractId: string }): Promise<SavedZ03InvoiceeChoice | null> {
  const { data, error } = await (tenantDb(input.companyId).from('supplier_switch_events').select('company_id,switch_request_id,payload,created_at,archived_at') as ScopedSelect)
    .eq('switch_request_id', input.switchRequestId).eq('event_type', Z03_INVOICEE_EVENT)
    .order('created_at', { ascending: false }).order('id', { ascending: false }).limit(1)
    .returns<ChoiceEvent[]>().maybeSingle()
  if (error) throw error
  const row = data as ChoiceEvent | null
  if (!row || row.archived_at) return null
  const saved = row.payload ?? {}
  if (row.company_id !== input.companyId || row.switch_request_id !== input.switchRequestId) throw new Error('z03_invoicee_choice_scope_mismatch')
  if (saved.contractId !== input.contractId) return null
  const text = (key: string) => typeof saved[key] === 'string' ? saved[key] as string : ''
  const basis = text('basis'), savedAt = row.created_at
  if (saved.kind === 'customer') return { choice: { kind: 'customer' }, basis, savedAt }
  const address = { street: text('street'), postalCode: text('postalCode'), city: text('city'), country: text('country') }
  if (Object.values(address).some(part => !part)) throw new Error('z03_invoicee_choice_invalid')
  if (saved.kind === 'address') return { choice: { kind: 'address', ...address }, basis, savedAt }
  const idType = Z03_INVOICEE_ID_TYPES.find(type => type === saved.idType), id = text('id'), name = text('name')
  if (saved.kind !== 'other' || !idType || !id || !name) throw new Error('z03_invoicee_choice_invalid')
  return { choice: { kind: 'other', name, idType, id, ...address }, basis, savedAt }
}
