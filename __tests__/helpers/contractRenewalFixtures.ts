// QB23: shared fixtures of the contract renewal notice tests.
import { buildAgreementSummary } from '@/lib/customer-contracts/agreementSummary'
import { priceCustomerKind } from '@/lib/customer-contracts/customerPriceText'
import { summaryInput } from './agreementSummaryFixture'
import type { ContractNoticeSource, DueContractNotice, NoticeCompanyContact } from '@/lib/contract-renewals/types'

export function noticeRow(extra: Partial<ContractNoticeSource> = {}): ContractNoticeSource {
  return {
    company_id: '00000000-0000-4000-8000-0000000000a1', customer_id: '00000000-0000-4000-8000-0000000000c1',
    contract_id: '00000000-0000-4000-8000-000000000101', source: 'renewing', term_end_on: '2027-03-01', customer_type: 'private',
    customer_name: 'Anna Andersson', customer_email: 'anna@example.invalid', customer_invoice_email: 'faktura.anna@example.invalid',
    contract_invoice_email: null, contract_name: 'Rörligt elavtal', contract_number: 'AV-100001', customer_contract_reference: null,
    contract_type: 'variable_monthly', binding_months: 12, auto_renew_term_months: 12, notice_days: null, notice_months: 1,
    break_fee_sek: null, fixed_price_ore_per_kwh: null, spot_markup_ore_per_kwh: 6, markup_ore_per_kwh: null, monthly_fee_sek: 49,
    vat_rate: 0.25, supply_start_on: '2026-03-01', supply_started: true, contract_price_snapshot: null, price_snapshot_id: null, price_snapshot_pricing_model: null,
    price_snapshot_invoice_delivery_method: 'email', price_snapshot_json: null, reminder_days: 30, lead_days: 75,
    follow_on_product_name: null, follow_on_price_reference: null, follow_on_description: null, follow_on_notice_months: null,
    ...extra,
  }
}

export const FOLLOW_ON = {
  follow_on_product_name: 'Rörligt månadspris',
  follow_on_price_reference: 'Månadens spotpris + 7,5 öre/kWh och 61,25 kr/mån inkl. moms enligt prislistan på alpha.example.invalid/priser',
  follow_on_notice_months: 1,
}

export const CONTACT: NoticeCompanyContact = { companyName: 'Alpha El', email: 'kundservice@alpha.example.invalid', phone: '010-123 45 67',
  url: 'https://alpha.example.invalid', portalUrl: null }

export function dueRow(extra: Partial<DueContractNotice> = {}): DueContractNotice {
  return {
    ...noticeRow(),
    kind: 'binding_end_notice', window_from: '2026-12-01', due_by: '2026-12-31', scheduled_on: '2026-12-16',
    notice_id: null, notice_status: null, operator_task_id: null,
    ...extra,
  }
}

/** The contract's statutory summary as loadAgreementSummary builds it from the same contract. */
export function noticeAgreement(row: ContractNoticeSource) {
  return buildAgreementSummary(summaryInput({
    customerKind: priceCustomerKind(row.customer_type),
    company: { name: CONTACT.companyName, phone: CONTACT.phone, website: CONTACT.url, email: CONTACT.email },
    contract: { contractType: row.contract_type, startsOn: row.supply_start_on, actualStartOn: row.supply_started ? row.supply_start_on : null,
      endsOn: row.source === 'fixed_term' ? row.term_end_on : null, bindingMonths: row.binding_months, noticeDays: row.notice_days,
      noticeMonths: row.notice_months, automaticRenewal: row.source === 'renewing' },
    ...(row.contract_type === 'fixed' ? { pricingSnapshot: { vat_rate: 0.25, fixed_price_ore_per_kwh: row.fixed_price_ore_per_kwh } } : {}),
  }))
}
