// Reads one contract's frozen data for the agreement summary (agreementSummary.ts), within its
// company and customer. Never the live offer: a changed offer must not change a contract's summary.
import 'server-only'

import { contractPaymentMethodText } from '@/lib/billing/paymentMethods/contractPaymentMethod'
import { requireContractRecordsAvailable } from '@/lib/ediel/retention/customerRecordClasses'
import { tenantDb } from '@/lib/supabase/tenantDb'
import { tenantSelect } from '@/lib/supabase/tenantQuery'
import { companyEmailContext } from '@/lib/website/customerApplicationCommunication'
import { buildAgreementSummary, type AgreementSummary } from './agreementSummary'
import { effectiveAutomaticRenewal } from './contractTerm'
import { priceCustomerKind } from './customerPriceText'
import { contractCalendarDate, resolveContractStartDate, type ContractDateFields } from './operationalDates'

type Row = Record<string, unknown>

function record(value: unknown): Row | null {
  return value && typeof value === 'object' && !Array.isArray(value) && Object.keys(value).length > 0 ? value as Row : null
}

function text(value: unknown): string | null {
  return typeof value === 'string' && value.trim() ? value.trim() : null
}

function number(value: unknown): number | null {
  if (value === null || value === undefined || value === '') return null
  const parsed = Number(value)
  return Number.isFinite(parsed) ? parsed : null
}

async function one(query: PromiseLike<{ data: unknown; error: unknown }>): Promise<Row | null> {
  const { data, error } = await query
  if (error) throw error
  return record(data)
}

export type LoadedAgreementSummary = { contractName: string | null; contractNumber: string | null; summary: AgreementSummary }

/** The summary of one of `customerIds`' contracts in `companyId`; null when there is no such contract. A failed read throws. */
export async function loadAgreementSummary(input: {
  companyId: string
  contractId: string
  customerIds: readonly string[]
}): Promise<LoadedAgreementSummary | null> {
  const { companyId, contractId } = input
  if (input.customerIds.length === 0) return null
  const contract = await one(tenantSelect(companyId, 'customer_contracts', '*').eq('id', contractId).maybeSingle())
  const customerId = text(contract?.customer_id)
  if (!contract || contract.company_id !== companyId || !customerId || !input.customerIds.includes(customerId)) return null
  await requireContractRecordsAvailable({ companyId, contractId })

  const snapshotId = text(contract.contract_price_snapshot_id)
  const [customer, snapshotRow, company, companyRow] = await Promise.all([
    one(tenantSelect(companyId, 'customers', 'id,customer_type').eq('id', customerId).maybeSingle()),
    snapshotId
      ? one(tenantSelect(companyId, 'contract_price_snapshots', 'id,contract_id,snapshot_json,invoice_delivery_method')
        .eq('id', snapshotId).eq('contract_id', contractId).maybeSingle())
      : null,
    companyEmailContext(companyId, contractId),
    one(tenantDb(companyId).unscoped().from('companies').select('id,contract_payment_method').eq('id', companyId).maybeSingle()),
  ])
  if (snapshotId && !snapshotRow) throw new Error('agreement_summary_price_snapshot_missing')
  const pricingSnapshot: Row = record(snapshotRow?.snapshot_json) ?? record(contract.price_snapshot) ?? {
    // A contract from before price snapshots: its own stored price columns.
    monthly_fee_sek: contract.monthly_fee_sek, spot_markup_ore_per_kwh: contract.spot_markup_ore_per_kwh,
    variable_fee_ore_per_kwh: contract.variable_fee_ore_per_kwh, fixed_price_ore_per_kwh: contract.fixed_price_ore_per_kwh,
    vat_rate: contract.vat_rate,
  }
  const bindingMonths = number(contract.binding_months)
  const deliveryMethod = text(snapshotRow?.invoice_delivery_method) ?? text(pricingSnapshot.invoice_delivery_method)
  return {
    contractName: text(contract.contract_name),
    contractNumber: text(contract.contract_number),
    summary: buildAgreementSummary({
      customerKind: priceCustomerKind(customer?.customer_type),
      company: {
        name: company.legalName === 'din elhandlare' ? null : company.legalName,
        organizationNumber: company.organizationNumber,
        address: company.postalAddress,
        phone: company.phone,
        website: company.website,
        email: company.supportEmail,
      },
      contract: {
        contractType: text(contract.contract_type),
        startsOn: contractCalendarDate(contract.starts_at) ?? contractCalendarDate(contract.expected_start_at),
        actualStartOn: resolveContractStartDate(contract as ContractDateFields, 'confirmed'),
        endsOn: contractCalendarDate(contract.ends_at),
        bindingMonths,
        noticeDays: number(contract.notice_days),
        noticeMonths: number(contract.notice_months),
        automaticRenewal: effectiveAutomaticRenewal({
          autoRenewEnabled: typeof contract.auto_renew_enabled === 'boolean' ? contract.auto_renew_enabled : null, bindingMonths,
        }),
        priceArea: text(contract.price_area_used) ?? text(pricingSnapshot.price_area),
        startFeeSek: number(contract.start_fee_sek),
        adminFeeSek: number(contract.admin_fee_sek),
        breakFeeSek: number(contract.break_fee_sek),
      },
      pricingSnapshot,
      paymentMethod: await contractPaymentMethodText({
        companyId, customerId, deliveryMethod, companyText: companyRow?.contract_payment_method,
      }),
    }),
  }
}
