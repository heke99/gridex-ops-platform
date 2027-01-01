// Ett avtal med handskrivet pris som ännu inte har gjorts klart för underskrift: prisunderlaget kompletteras när elområdet har kommit.
import { contractPriceArea } from '@/lib/customer-contracts/contractPriceArea'
import { prepareManualCanonicalBinding } from '@/lib/customer-contracts/db'
import { manualPricingBasis, OWN_FEE_LINES_DRAFT_MESSAGE, toPriceArea } from '@/lib/customer-contracts/manualPricingBasis'
import { usesAtomicUnsignedEdit } from '@/lib/customer-contracts/revision'
import { PRICE_AREA_MISSING_MESSAGE, PRICE_ROW_MISSING_MESSAGE, signingRefusalMessage } from '@/lib/customer-contracts/signingRefusal'
import type { CustomerContractRow } from '@/lib/customer-contracts/types'
import { tenantSelect, tenantUpdate } from '@/lib/supabase/tenantQuery'

type Scope = { companyId: string; customerId: string; contractId: string }
const COLUMNS = 'id,status,signed_at,locked_at,updated_at,contract_offer_id,public_contract_offer_id,contract_publication_version_id,price_plan_version_id,contract_price_snapshot_id,' +
  'optional_fee_lines,contract_type,energy_direction,price_snapshot,price_area_used,site_id,customer_site_id,metering_point_id,fixed_price_ore_per_kwh,spot_markup_ore_per_kwh,variable_fee_ore_per_kwh,' +
  'monthly_fee_sek,invoice_fee_sek,green_fee_mode,green_fee_value,start_fee_sek,admin_fee_sek,break_fee_sek'
type Row = CustomerContractRow & { updated_at: string; customer_site_id?: string | null; price_area_used?: string | null; locked_at?: string | null; public_contract_offer_id?: string | null; contract_price_snapshot_id?: string | null }
const SIMPLE_TYPES = ['fixed', 'spot', 'variable_monthly', 'variable_hourly', 'variable_quarterly']
const BINDING_COLUMNS = ['contract_offer_id', 'contract_product_id', 'contract_product_version_id', 'contract_publication_version_id', 'price_plan_id', 'price_plan_version_id', 'price_book_id', 'legal_bundle_version_id',
  'offer_reference', 'commercial_snapshot', 'legal_snapshot']
const CHANGED = 'Avtalet har ändrats. Ladda om sidan och försök igen.'
const filled = (value: unknown) => Array.isArray(value) && value.length > 0

async function read(scope: Scope, columns = COLUMNS) {
  const { data, error } = await tenantSelect(scope.companyId, 'customer_contracts', columns).eq('id', scope.contractId).eq('customer_id', scope.customerId).maybeSingle()
  if (error) throw error
  return data as unknown as Row | null
}

/** Sant när det hjälper att öppna avtalet och spara det. Ett avtal med låst pris eller egna tillägg kräver ett nytt avtal. */
export async function draftCanBeRepaired(scope: Scope): Promise<boolean> {
  const contract = await read(scope)
  return Boolean(contract && !usesAtomicUnsignedEdit(contract) && !filled(contract.optional_fee_lines))
}

/**
 * Sant när avtalet har ett handskrivet pris med färdiga prisrader. Saknas bara raderna byggs de av avtalets egna priser och kundens elområde.
 * Saknas elområdet eller priset nekas avtalet här, så att det aldrig blir ett priskvitto utan pris.
 */
export async function completeOwnDraftBasis(scope: Scope): Promise<boolean> {
  const contract = await read(scope)
  if (!contract || contract.signed_at || contract.locked_at || !['draft', 'pending_signature', 'signature_failed'].includes(contract.status)) return false
  const fromPriceList = contract.contract_offer_id || contract.public_contract_offer_id || contract.contract_publication_version_id || contract.price_plan_version_id
  if (!fromPriceList && filled(contract.optional_fee_lines)) throw new Error(OWN_FEE_LINES_DRAFT_MESSAGE)
  if (usesAtomicUnsignedEdit(contract)) return false
  if (contract.energy_direction === 'production' || !SIMPLE_TYPES.includes(contract.contract_type)) return false
  const snapshot = contract.price_snapshot ?? {}
  if (filled(snapshot.base_components) || filled(snapshot.base_price_components_snapshot)) return true
  const priceArea = toPriceArea(contract.price_area_used)
    ?? await contractPriceArea({ companyId: scope.companyId, siteId: contract.customer_site_id ?? contract.site_id, meteringPointId: contract.metering_point_id ?? null })
  if (!priceArea) throw new Error(PRICE_AREA_MISSING_MESSAGE)
  const basis = manualPricingBasis({
    contractType: contract.contract_type, priceArea, fixedPriceOrePerKwh: contract.fixed_price_ore_per_kwh, spotMarkupOrePerKwh: contract.spot_markup_ore_per_kwh,
    variableFeeOrePerKwh: contract.variable_fee_ore_per_kwh, monthlyFeeSek: contract.monthly_fee_sek, invoiceFeeSek: contract.invoice_fee_sek,
    greenFeeMode: contract.green_fee_mode, greenFeeValue: contract.green_fee_value, startFeeSek: contract.start_fee_sek, adminFeeSek: contract.admin_fee_sek, breakFeeSek: contract.break_fee_sek,
  })
  if (!('base_components' in basis)) throw new Error(PRICE_ROW_MISSING_MESSAGE)
  // Bara den version som lästes får ändras. Annars kan raderna få ett annat pris än avtalet.
  const saved = await tenantUpdate(scope.companyId, 'customer_contracts', { price_area_used: priceArea, price_snapshot: { ...snapshot, ...basis } })
    .eq('id', scope.contractId).eq('customer_id', scope.customerId).eq('updated_at', contract.updated_at).is('signed_at', null).is('contract_price_snapshot_id', null).select('id')
  if (saved.error) throw saved.error
  if (!saved.data?.length) throw new Error(CHANGED)
  return true
}

/**
 * Databasens underskriftssteg känner bara privatkunder och företag. En förenings avtal får därför sina villkor på samma sätt som när kundkortet sparar det,
 * med villkor som gäller alla kundtyper. Kontrollerna före utskicket är desamma.
 */
export async function bindAssociationDraft(scope: Scope & { actorUserId: string }): Promise<void> {
  const customer = await tenantSelect(scope.companyId, 'customers', 'customer_type').eq('id', scope.customerId).maybeSingle()
  if (customer.error) throw customer.error
  if ((customer.data as { customer_type?: string } | null)?.customer_type !== 'association') return
  const contract = await read(scope, COLUMNS + ',contract_name,campaign_name,campaign_code,campaign_version,terms_version,vat_rate,discount_value,discount_unit,binding_months,notice_months,notice_days,starts_at,ends_at,auto_renew_enabled')
  if (!contract || usesAtomicUnsignedEdit(contract)) return
  let binding: Record<string, unknown>
  try {
    binding = await prepareManualCanonicalBinding({
      intendedContractId: contract.id, companyId: scope.companyId, siteId: contract.customer_site_id ?? contract.site_id, meteringPointId: contract.metering_point_id, contractName: contract.contract_name,
      contractType: contract.contract_type, energyDirection: contract.energy_direction, campaignName: contract.campaign_name, campaignCode: contract.campaign_code, campaignVersion: contract.campaign_version,
      termsVersion: contract.terms_version, fixedPriceOrePerKwh: contract.fixed_price_ore_per_kwh, spotMarkupOrePerKwh: contract.spot_markup_ore_per_kwh, variableFeeOrePerKwh: contract.variable_fee_ore_per_kwh,
      monthlyFeeSek: contract.monthly_fee_sek, invoiceFeeSek: contract.invoice_fee_sek, startFeeSek: contract.start_fee_sek, adminFeeSek: contract.admin_fee_sek, breakFeeSek: contract.break_fee_sek,
      vatRate: contract.vat_rate, discountValue: contract.discount_value, discountUnit: contract.discount_unit, greenFeeMode: contract.green_fee_mode, greenFeeValue: contract.green_fee_value,
      bindingMonths: contract.binding_months, noticeMonths: contract.notice_months, noticeDays: contract.notice_days, startsAt: contract.starts_at, endsAt: contract.ends_at,
      autoRenewEnabled: contract.auto_renew_enabled, priceSnapshot: { ...contract.price_snapshot, ...(contract.price_area_used ? { price_areas: [contract.price_area_used] } : {}) }, actorUserId: scope.actorUserId,
    })
  } catch (error) {
    throw new Error(signingRefusalMessage(error as { message?: string }) ?? 'Avtalets villkor kunde inte göras klara. Ladda om sidan och försök igen.')
  }
  const saved = await tenantUpdate(scope.companyId, 'customer_contracts', { ...Object.fromEntries(BINDING_COLUMNS.map(column => [column, binding[column] ?? null])), updated_by: scope.actorUserId })
    .eq('id', scope.contractId).eq('customer_id', scope.customerId).eq('updated_at', contract.updated_at).is('signed_at', null).is('contract_offer_id', null).select('id')
  if (saved.error) throw saved.error
  if (!saved.data?.length) throw new Error(CHANGED)
}
