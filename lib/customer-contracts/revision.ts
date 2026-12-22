import { breakFeeProblem } from '@/lib/pricing/breakFeePolicy'
import type {CustomerContractRow} from './types'
import {MAX_NOTICE_DAYS} from './contractTerm'
import {ELECTRICITY_INVOICE_FEE_FORBIDDEN} from '@/lib/pricing/electricityInvoiceFee'

type EditableContract = CustomerContractRow & {
  contract_price_snapshot_id?: string | null
  quote_reference?: string | null
  discount_months?: number | null
}
const unsignedStates = new Set(['draft', 'pending_signature', 'signature_failed'])
export function usesAtomicUnsignedEdit(contract: EditableContract): boolean {
  return unsignedStates.has(contract.status) && !contract.signed_at && !contract.locked_at && Boolean(
    contract.contract_offer_id || contract.public_contract_offer_id || contract.contract_publication_version_id ||
    contract.price_plan_version_id || contract.contract_price_snapshot_id,
  )
}

/** Eligibility is advisory; the RPC validates the authoritative immutable
 * ledger. Ordinary full component arrays must remain eligible after an edit. */
export function unsignedRevisionBlocker(contract: EditableContract): string | null {
  if (!usesAtomicUnsignedEdit(contract)) return 'Avtalet kan inte ändras som ett osignerat avtalsförslag.'
  if (contract.energy_direction === 'production' || !['fixed','variable_monthly','variable_hourly','variable_quarterly'].includes(contract.contract_type)) {
    return 'Denna prismodell behöver ändras genom sin avtalsmall så att hela prisunderlaget bevaras.'
  }
  const snapshot = contract.price_snapshot ?? {}
  const production = snapshot.production as {enabled?: boolean} | undefined
  const portfolio = snapshot.portfolio as {enabled?: boolean} | undefined
  const selected = snapshot.selected_component_references
  if (contract.quote_reference || (contract.optional_fee_lines?.length ?? 0) > 0 || contract.discount_value != null || contract.discount_months != null ||
    production?.enabled || portfolio?.enabled || (Array.isArray(selected) && selected.length > 0)) {
    return 'Avtalet har särskilda prisval eller komponenter. Skapa en ny version genom avtalsmallen för att bevara dessa.'
  }
  if (contract.vat_rate == null || Number(contract.vat_rate) !== 0.25) return 'Det äldre momsunderlaget behöver hanteras genom en ny avtalsmall innan nya konsumtionspriser kan säljas.'
  return null
}

const numericFields = ['fixed_price_ore_per_kwh','spot_markup_ore_per_kwh','variable_fee_ore_per_kwh',
  'monthly_fee_sek','invoice_fee_sek','green_fee_value','discount_value','start_fee_sek','admin_fee_sek','break_fee_sek','vat_rate',
  'binding_months','notice_months','auto_renew_term_months'] as const
const textFields = ['contract_name','contract_type','campaign_name','campaign_code','campaign_version','price_version','terms_version',
  'green_fee_mode','discount_unit','starts_at','ends_at','site_id','metering_point_id','override_reason'] as const
const noncommercial = new Set(['site_id','metering_point_id','override_reason'])
const uuid = /^[a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12}$/i
type NoticePatch = {notice_days?: number | null; notice_months?: number | null}
/**
 * The submitted notice period, when the form states it in days. A contract has one notice
 * period in one unit: days replace the months, and emptying the days field leaves the months
 * (the command then clears the stored days). The patch is built from the form alone, so a
 * resent command stays identical after its first response was lost. `months` is the already
 * checked months value, undefined when the form does not send it.
 */
function submittedNotice(contract: EditableContract, form: FormData, months: number | null | undefined, current: boolean):
  {ok: true; patch: NoticePatch} | {ok: false; field: string; message: string} {
  const raw = String(form.get('notice_days') ?? '').trim()
  if (!raw) return {ok:true, patch: months ? {} : {notice_days:null}}
  if (!/^\d+$/.test(raw) || Number(raw) > MAX_NOTICE_DAYS) {
    return {ok:false, field:'notice_days', message:`Uppsägningstiden i dagar ska vara ett heltal mellan 0 och ${MAX_NOTICE_DAYS}.`}
  }
  // Prefilled, unchanged months give way to the days. Changed months next to days are ambiguous.
  if (current && months != null && months !== (contract.notice_months ?? null)) {
    return {ok:false, field:'notice_months', message:'Ange uppsägningstiden antingen i dagar eller i månader. Töm fältet för dagar om den ska anges i månader. Inga ändringar har sparats.'}
  }
  return {ok:true, patch:{notice_days:Number(raw), notice_months:null}}
}

export type UnsignedEditPreparation =
  | {ok: false; field?: string; message: string}
  | {ok: true; editId: string; expectedUpdatedAt: string; patch: Record<string, string | number | boolean | null>; acknowledgeCurrentTerms: boolean; commercialChange: boolean}

export function prepareUnsignedContractEdit(contract: EditableContract, form: FormData): UnsignedEditPreparation {
  if (!usesAtomicUnsignedEdit(contract)) return {ok:false, message:'Avtalet har ändrats eller signerats. Ladda om kundkortet innan du fortsätter.'}
  const editId = String(form.get('edit_request_id') ?? '').trim()
  const expectedUpdatedAt = String(form.get('expected_updated_at') ?? '').trim()
  if (!uuid.test(editId) || !/^\d{4}-\d\d-\d\dT.*(?:Z|[+-]\d\d:\d\d)$/.test(expectedUpdatedAt) || !Number.isFinite(Date.parse(expectedUpdatedAt))) {
    return {ok:false, message:'Redigeringsunderlaget saknas. Ladda om kundkortet och försök igen.'}
  }
  if (form.has('status') && String(form.get('status')) !== contract.status) {
    return {ok:false, field:'status', message:'Använd avtalets åtgärder för att ändra status. En sparning kan inte registrera signering eller aktivering.'}
  }
  const patch: Record<string,string | number | boolean | null> = {}
  let commercialChange = false
  const storedDiscountMonths = contract.discount_months ?? null
  if (form.has('discount_months')) {
    const raw = String(form.get('discount_months') ?? '').trim()
    if ((raw ? Number(raw) : null) !== (storedDiscountMonths === null ? null : Number(storedDiscountMonths))) {
      return {ok:false, field:'discount_months', message:'Rabattens längd ändras genom avtalsmallen. Inga ändringar har sparats.'}
    }
  }
  for (const field of numericFields) {
    if (!form.has(field)) continue
    const raw = String(form.get(field) ?? '').trim().replace(',', '.')
    if (raw && !/^(?:\d+(?:\.\d*)?|\.\d+)$/.test(raw)) return {ok:false, field, message:'Ange ett giltigt belopp eller antal, exempelvis 12,50 eller 0.'}
    let next = raw ? Number(raw) : null
    if (next !== null && (!Number.isFinite(next) || (field.endsWith('_months') && !Number.isInteger(next)))) return {ok:false, field, message:'Ange ett giltigt helt antal månader.'}
    if (field === 'vat_rate' && next !== null) next /= 100
    const current = contract[field as keyof EditableContract] ?? null
    // Owner decision 2026-12-19: no invoice fee (9 kap. 27 § ellagen). A new
    // value must be 0; an unchanged stored value from before stays as it is.
    if (field === 'invoice_fee_sek' && next !== null && next > 0 && next !== (current === null ? null : Number(current))) {
      return {ok:false, field, message: ELECTRICITY_INVOICE_FEE_FORBIDDEN}
    }
    patch[field] = next
    if (field !== 'notice_months' && next !== (current === null ? null : Number(current))) commercialChange = true
  }
  if (form.has('notice_days')) {
    const notice = submittedNotice(contract, form, patch.notice_months as number | null | undefined, expectedUpdatedAt === contract.updated_at)
    if (!notice.ok) return notice
    Object.assign(patch, notice.patch)
  }
  for (const field of ['notice_months','notice_days'] as const) {
    if (Object.hasOwn(patch, field) && patch[field] !== (contract[field] ?? null)) commercialChange = true
  }
  for (const field of textFields) {
    if (!form.has(field)) continue
    const raw = String(form.get(field) ?? '').trim()
    const next = raw || (field === 'green_fee_mode' ? 'none' : null)
    const stored = (field === 'site_id' ? contract.customer_site_id ?? contract.site_id : contract[field as keyof EditableContract]) ?? null
    const current = (field === 'starts_at' || field === 'ends_at') && typeof stored === 'string' ? stored.slice(0,10) : stored
    patch[field] = next
    if (next !== current && !noncommercial.has(field)) commercialChange = true
  }
  // Distinguish an unchecked rendered checkbox from an omitted field in a
  // partial request; omission alone must never clear stored renewal terms.
  const autoRenew = form.has('auto_renew_enabled') && !['','0','false','off'].includes(String(form.get('auto_renew_enabled')))
  if (form.has('auto_renew_present')) {
    patch.auto_renew_enabled = autoRenew
    if (autoRenew !== Boolean(contract.auto_renew_enabled)) commercialChange = true
  }
  if (commercialChange) {
    const value = (field: 'break_fee_sek' | 'contract_type' | 'binding_months' | 'ends_at') =>
      (Object.hasOwn(patch, field) ? patch[field] : contract[field] ?? null) as string | number | null
    const problem = breakFeeProblem({breakFeeSek: value('break_fee_sek'), contractType: value('contract_type') as string | null,
      bindingMonths: value('binding_months'), endsAt: value('ends_at') as string | null})
    if (problem) return {ok:false, field:'break_fee_sek', message:problem}
  }
  if (patch.contract_name === null) return {ok:false, field:'contract_name', message:'Avtalsnamn krävs.'}
  for (const field of ['campaign_name','campaign_code','campaign_version','price_version','terms_version'] as const) {
    if (Object.hasOwn(patch,field) && patch[field] !== (contract[field] ?? null)) return {ok:false, field, message:'Kampanj- och versionsuppgifter ändras genom en ny avtalsmall. Avgifter och avtalsperiod kan ändras i detta avtalsförslag.'}
  }
  if (patch.contract_type !== undefined && !['fixed','variable_monthly','variable_hourly','variable_quarterly'].includes(String(patch.contract_type))) {
    return {ok:false, field:'contract_type', message:'Välj en giltig avtalstyp för denna avtalsversion.'}
  }
  for (const field of ['starts_at','ends_at'] as const) {
    const value = patch[field]
    if (typeof value === 'string' && (!/^\d{4}-\d\d-\d\d$/.test(value) || !Number.isFinite(Date.parse(value)) || new Date(value).toISOString().slice(0,10) !== value)) {
      return {ok:false, field, message:'Ange ett giltigt kalenderdatum.'}
    }
  }
  const start = Object.hasOwn(patch,'starts_at') ? patch.starts_at : contract.starts_at?.slice(0,10)
  const end = Object.hasOwn(patch,'ends_at') ? patch.ends_at : contract.ends_at?.slice(0,10)
  if (typeof start === 'string' && typeof end === 'string' && end < start) return {ok:false, field:'ends_at', message:'Slutdatum kan inte vara före startdatum.'}
  const acknowledgeCurrentTerms = form.get('acknowledge_current_terms') === 'on'
  if (commercialChange) {
    const blocker = unsignedRevisionBlocker(contract)
    if (blocker) return {ok:false, message:blocker}
    if (!acknowledgeCurrentTerms) return {ok:false, field:'acknowledge_current_terms', message:'Bekräfta att en ny kundspecifik avtalsversion med aktuella villkor ska skapas. Kunden behöver granska och signera hela den nya versionen.'}
    if (!String(form.get('override_reason') ?? '').trim()) return {ok:false, field:'override_reason', message:'Ange varför priser eller villkor ändras.'}
    if (patch.vat_rate !== undefined && patch.vat_rate !== 0.25) return {ok:false, field:'vat_rate', message:'Moms för nya konsumtionspriser måste vara 25 procent.'}
    if (patch.discount_value !== undefined && patch.discount_value !== null) return {ok:false, field:'discount_value', message:'Rabatter behöver versionshanteras genom avtalsmallen.'}
  }
  return {ok:true, editId:editId.toLowerCase(), expectedUpdatedAt, patch, acknowledgeCurrentTerms, commercialChange}
}
