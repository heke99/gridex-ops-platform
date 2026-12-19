// No Ediel masterplan ID: billing scenario regression
// Finding/scenario IDs: OPS-1811B-16 / SITE01.05 — customer intake and import require an explicit invoice delivery method
// with a consolidated-invoice choice, and the intake's first immutable price snapshot stores it (never a default).
import { describe, expect, it, vi } from 'vitest'
vi.mock('server-only', () => ({}))
vi.mock('@/lib/supabase/service', () => ({ supabaseService: { from: () => { throw new Error('unexpected_database_read') } } }))
import { buildCreateCustomerParams, validateCreateCustomerParams, getFormValues } from '@/app/admin/customers/actions.part-1'
import { buildCustomerParamsFromImportRow } from '@/app/admin/customers/actions.part-3'
import { buildIntakePriceSnapshot } from '@/lib/customers/intakePriceSnapshot'
import { CONSOLIDATED_INVOICE_DELIVERY_REQUIRED_MESSAGE } from '@/lib/customers/consolidatedInvoiceDelivery'

const company = '30000000-0000-4000-8000-000000000001', actor = '30000000-0000-4000-8000-000000000002'
function intakeForm(fields: Record<string, string>) {
  const form = new FormData()
  for (const [key, value] of Object.entries({ customerType: 'private', firstName: 'Anna', lastName: 'Test', email: 'anna@example.invalid', ...fields })) form.set(key, value)
  return form
}
const offer = { id: '30000000-0000-4000-8000-000000000003', spot_markup_ore_per_kwh: 4, monthly_fee_sek: 49, invoice_fee_sek: 0, vat_rate: 0.25, optional_fee_lines: [] }

describe('admin customer intake', () => {
  it('carries the explicit choice from the form into params, form values and the first price snapshot', () => {
    const form = intakeForm({ consolidatedInvoice: 'on', invoiceDeliveryMethod: 'email' })
    const params = buildCreateCustomerParams(form, actor, company)
    expect(params).toMatchObject({ consolidatedInvoice: true, invoiceDeliveryMethod: 'email' })
    expect(validateCreateCustomerParams(params).invoiceDeliveryMethod).toBeUndefined()
    expect(getFormValues(form).invoiceDeliveryMethod).toBe('email')
    expect(buildIntakePriceSnapshot(params, offer, 'variable_monthly')).toMatchObject({ pricing_model: 'variable_monthly', invoice_delivery_method: 'email',
      snapshot_json: { invoice_delivery_method: 'email', offerId: offer.id, spotMarkupOrePerKwh: 4, monthlyFeeSek: 49 } })
    // Owner decision 2026-12-19: no invoice fee (9 kap. 27 § ellagen).
    expect(buildIntakePriceSnapshot(params, offer, 'variable_monthly').snapshot_json).not.toHaveProperty('invoiceFeeSek')
  })

  it('refuses an invoice fee from the removed intake field or a stored offer', () => {
    const params = buildCreateCustomerParams(intakeForm({ invoiceDeliveryMethod: 'email' }), actor, company)
    expect(() => buildIntakePriceSnapshot({ ...params, invoiceFeeSek: 19 }, offer, 'variable_monthly')).toThrow(/avgift för fakturan.*9 kap\. 27 § ellagen/)
    expect(() => buildIntakePriceSnapshot(params, { ...offer, invoice_fee_sek: 19 }, 'variable_monthly')).toThrow(/avgift för fakturan/)
    expect(() => buildIntakePriceSnapshot({ ...params, invoiceFeeSek: 0 }, offer, 'variable_monthly')).not.toThrow()
  })

  it.each<Record<string, string>>([{}, { invoiceDeliveryMethod: '' }, { invoiceDeliveryMethod: 'e_invoice' }, { invoiceEmail: 'faktura@example.invalid', billingAddressSameAsSite: 'on' }])(
    'refuses consolidated invoicing without an explicit method (%o) with the Swedish validation error', fields => {
      const params = buildCreateCustomerParams(intakeForm({ consolidatedInvoice: 'on', ...fields }), actor, company)
      expect(validateCreateCustomerParams(params).invoiceDeliveryMethod).toBe(CONSOLIDATED_INVOICE_DELIVERY_REQUIRED_MESSAGE)
      expect(() => buildIntakePriceSnapshot(params, offer, 'variable_monthly')).toThrow(CONSOLIDATED_INVOICE_DELIVERY_REQUIRED_MESSAGE)
    })

  it('keeps a separate-invoice intake unchanged: no requirement and no delivery field invented', () => {
    const params = buildCreateCustomerParams(intakeForm({}), actor, company)
    expect(validateCreateCustomerParams(params).invoiceDeliveryMethod).toBeUndefined()
    expect(buildIntakePriceSnapshot(params, offer, 'variable_monthly')).not.toHaveProperty('invoice_delivery_method')
    expect(buildIntakePriceSnapshot(params, offer, 'variable_monthly').snapshot_json).not.toHaveProperty('invoice_delivery_method')
  })
})

describe('customer import row', () => {
  const row = { first_name: 'Anna', last_name: 'Test', email: 'anna@example.invalid', consolidated_invoice: 'true' }
  it('maps the parsed invoice_delivery_method and validates it like intake', async () => {
    const params = await buildCustomerParamsFromImportRow({ actorUserId: actor, companyId: company, row: { ...row, invoice_delivery_method: 'E-post' } })
    expect(params).toMatchObject({ consolidatedInvoice: true, invoiceDeliveryMethod: 'E-post' })
    expect(validateCreateCustomerParams(params).invoiceDeliveryMethod).toBeUndefined()
    expect(buildIntakePriceSnapshot(params, offer, 'variable_monthly')).toMatchObject({ invoice_delivery_method: 'email' })
  })

  it('refuses a consolidated import row without the column', async () => {
    const params = await buildCustomerParamsFromImportRow({ actorUserId: actor, companyId: company, row })
    expect(params.invoiceDeliveryMethod).toBeNull()
    expect(validateCreateCustomerParams(params).invoiceDeliveryMethod).toBe(CONSOLIDATED_INVOICE_DELIVERY_REQUIRED_MESSAGE)
  })
})
