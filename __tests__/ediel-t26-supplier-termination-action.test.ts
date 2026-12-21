// ediel-rule: UPPSAGNING-ANMALAN-FRIST
// R44.3 J03, T26 och R10: behörig handläggare registrerar leverantörens uppsägning av
// ett uttagsavtal med faktisk tid och klockslag i svensk tid. Kör den riktiga
// serveråtgärden och formuläret; avtalshändelsens databasväg har egen svit
// (ediel-s3-uppsagning-anmalan.test.ts).
import { renderToStaticMarkup } from 'react-dom/server'
import React from 'react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

const io = vi.hoisted(() => ({ events: [] as Array<Record<string, unknown>>, error: null as unknown, tenantChecks: 0 }))
vi.mock('server-only', () => ({}))
vi.mock('next/link', () => ({ default: 'a' }))
vi.mock('next/cache', () => ({ revalidatePath: () => undefined }))
vi.mock('next/navigation', () => ({ redirect: (url: string) => { throw Error('REDIRECT:' + url) } }))
vi.mock('@/lib/admin/guards', () => ({ requireAdminActionAccess: async () => ({ userId: 'staff-a' }) }))
vi.mock('@/lib/supabase/server', () => ({ createSupabaseServerClient: async () => ({ auth: { getUser: async () => ({ data: { user: { id: 'staff-a' } } }) } }) }))
vi.mock('@/lib/tenant/entityGuards', () => ({
  loadCustomerTenantContext: async () => ({ companyId: 'company-a' }),
  assertContractTenant: async (scope: Record<string, string>) => {
    io.tenantChecks += 1
    if (scope.companyId !== 'company-a' || scope.contractId !== 'contract-a') throw Error('tenant')
  },
}))
vi.mock('@/lib/customer-contracts/db', () => ({
  addCustomerContractEvent: async (input: Record<string, unknown>) => {
    io.events.push(input)
    if (io.error) throw io.error
    return { id: 'event-a' }
  },
}))

import { logContractEventAction } from '@/components/admin/customers/contracts/actions'
import { EditContractForm } from '@/components/admin/customers/contracts/ContractForms'
import type { CustomerContractRow } from '@/lib/customer-contracts/types'

function form(values: Record<string, string>) {
  const data = new FormData()
  for (const [key, value] of Object.entries({ customer_id: 'customer-a', customer_contract_id: 'contract-a', ...values })) data.set(key, value)
  return data
}

beforeEach(() => { vi.stubGlobal('React', React); io.events = []; io.error = null; io.tenantChecks = 0 })
afterEach(() => vi.unstubAllGlobals())

describe('registrering av leverantörens uppsägning av uttagsavtal', () => {
  it('R10 tolkar lördag 23.50 som svensk tid och skickar faktisk uppsägningstid och slutdag', async () => {
    await logContractEventAction(form({ event_type: 'supplier_termination_withdrawal', terminated_at: '2027-01-02T23:50', supply_end_on: '2027-02-28', note: 'Syntetisk' }))
    expect(io.tenantChecks).toBe(1)
    expect(io.events).toEqual([expect.objectContaining({
      companyId: 'company-a', customerContractId: 'contract-a', customerId: 'customer-a', actorUserId: 'staff-a',
      eventType: 'supplier_termination_withdrawal', happenedAt: '2027-01-02T22:50:00.000Z', metadata: { supply_end_on: '2027-02-28' },
    })])
  })

  it('kräver klockslag och val vid dubbel timme innan något skrivs', async () => {
    await expect(logContractEventAction(form({ event_type: 'supplier_termination_withdrawal', happened_at: '2027-01-02' })))
      .rejects.toThrow('Ange när leverantören sade upp avtalet')
    await expect(logContractEventAction(form({ event_type: 'supplier_termination_withdrawal', terminated_at: '2027-10-31T02:30' })))
      .rejects.toThrow('Välj sommartid eller vintertid')
    await expect(logContractEventAction(form({ event_type: 'supplier_termination_withdrawal', terminated_at: '2027-01-02T23:50', supply_end_on: '2027-02-30' })))
      .rejects.toThrow('giltigt kalenderdatum')
    expect(io.events).toEqual([])
  })

  it('visar avslag för produktionsavtal och avtal utan mätpunkt på svenska', async () => {
    io.error = Error('supplier_termination_failed:supplier_termination_requires_withdrawal_contract')
    await expect(logContractEventAction(form({ event_type: 'supplier_termination_withdrawal', terminated_at: '2027-01-04T09:00' })))
      .rejects.toThrow('gäller bara avtal om uttag')
    io.error = Error('supplier_termination_failed:supplier_termination_metering_point_required')
    await expect(logContractEventAction(form({ event_type: 'supplier_termination_withdrawal', terminated_at: '2027-01-04T09:00' })))
      .rejects.toThrow('Avtalet saknar mätpunkt')
  })

  it('formuläret erbjuder leverantörens uppsägning med datum och klockslag', () => {
    const contract = { id: 'contract-a', customer_id: 'customer-a', company_id: 'company-a', status: 'active', metadata: {}, price_snapshot: {},
      contract_type: 'variable_monthly', energy_direction: 'consumption', green_fee_mode: 'none', vat_rate: 0.25 } as unknown as CustomerContractRow
    const html = renderToStaticMarkup(React.createElement(EditContractForm, { contract, customerId: 'customer-a', siteOptions: [], meteringPointOptions: [] }))
    expect(html).toContain('value="supplier_termination_withdrawal"')
    expect(html).toMatch(/<input[^>]*type="datetime-local"[^>]*name="terminated_at"/)
    expect(html).toContain('name="terminated_at_offset"')
    expect(html).toContain('name="supply_end_on"')
  })
})
