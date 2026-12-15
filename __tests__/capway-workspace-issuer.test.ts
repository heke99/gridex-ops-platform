import { expect, it, vi, beforeEach } from 'vitest'
import { resolveCapwayIssuer } from '@/lib/integrations/billing/capway/workspaceIssuer'
import { buildCapwayInvoicePayload } from '@/lib/integrations/billing/capway/payloadBuilder'
import type { CapwayConnectionConfig } from '@/lib/integrations/billing/capway/types'

const eq = vi.hoisted(() => vi.fn())
vi.mock('@/lib/supabase/service', () => ({
  supabaseService: { from: () => ({ select: () => ({ eq }) }) },
}))
const config: CapwayConnectionConfig = {
  companyId: 'workspace', environment: 'test', provider: 'capway_aptic', authMode: 'apikey',
  baseUrl: 'https://example.invalid', defaultService: 'test', defaultFinancingMode: 'invoice_service',
}
const owner = {
  id: 'owner', normalized_org_number: '5599990000', legal_name: 'Gridex El AB',
  legal_company_id: null, status: 'active', is_active: true, is_paused: false, customer_number_prefix: 'DX',
}
const workspace = { ...owner, id: 'workspace', legal_company_id: owner.id, name: 'Gridex El AB 2',
  legal_name: 'Internal', customer_number_prefix: 'GE2' }
const customer = { id: 'customer', customer_number: 'GE2-00012' }
beforeEach(() => {
  eq.mockReset().mockResolvedValue({ data: [owner, workspace] })
})

it('uses the owner on the invoice while preserving customer, workspace, pricing and VAT', async () => {
  const company = await resolveCapwayIssuer(workspace, config, customer)
  expect(eq).toHaveBeenCalledWith('normalized_org_number', owner.normalized_org_number)
  expect(company.id).toBe(workspace.id)
  expect(workspace.name).toBe('Gridex El AB 2')
  const payload = buildCapwayInvoicePayload({
    config, company, customer, pricingRun: { id: 'pricing', total_inc_vat: 125 },
    underlay: { price_area: 'SE3' },
    pricingLines: [{ description: 'El', amount_ex_vat: 100, vat_rate: 0.25, vat_amount: 25, amount_inc_vat: 125 }],
  })
  expect(payload).toMatchObject({
    claimantName: owner.legal_name, creditorReference: owner.normalized_org_number,
    externalReferenceCode: 'pricing', referenceNumber: customer.customer_number,
    customer: { customerReference: customer.customer_number },
  })
  expect(payload.extraFields).toContainEqual({ name: 'gridex_company_id', value: [workspace.id] })
  expect(payload.debts[0].debtRows?.[0]).toMatchObject({ includingVAT: false, vatCode: 'SE25', rowPrincipalAmount: 100 })
})
it('leaves standalone companies unchanged', async () => {
  expect(await resolveCapwayIssuer(owner, { ...config, companyId: owner.id }, customer)).toBe(owner)
  expect(eq).not.toHaveBeenCalled()
})
it.each([
  [], [owner], [workspace], [{ ...owner, legal_name: '' }, workspace],
  [{ ...owner, legal_company_id: 'third' }, workspace],
  [{ ...owner, normalized_org_number: '5599990001' }, workspace],
  [{ ...owner, is_paused: true }, workspace], [owner, { ...workspace, is_active: false }],
  [owner, { ...workspace, legal_company_id: 'other' }],
  [owner, workspace, { ...workspace, id: 'sibling', customer_number_prefix: 'ge2' }],
].map(data => ({ data })))('blocks missing, conflicting or inactive records %#', async ({ data }) => {
  eq.mockResolvedValue({ data })
  await expect(resolveCapwayIssuer(workspace, config, customer)).rejects.toThrow('blockerad')
})
it('blocks mismatched connection, creditor and customer references', async () => {
  await expect(resolveCapwayIssuer(workspace, { ...config, companyId: owner.id }, customer)).rejects.toThrow('blockerad')
  await expect(resolveCapwayIssuer(workspace, { ...config, rawSettings: { creditor_reference: 'other' } }, customer)).rejects.toThrow('blockerad')
  for (const customer_number of ['DX-001', 'GE21-001', 'GE2-', 'GE2-abc']) {
    await expect(resolveCapwayIssuer(workspace, config, { customer_number })).rejects.toThrow('blockerad')
  }
})
