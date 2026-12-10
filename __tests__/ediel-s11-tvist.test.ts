// ediel-defect: G2-TVIST
// Anmälan (Z03, Z09D) får inte skickas medan avtalets giltighet är tvistig (EIFS 2025:1 s. 19;
// Elmarknadshandboken 26B s. 197). Tvist är ett eget spärrbegrepp, inte en generell manuell paus.
import { readFileSync } from 'node:fs'
import { describe, expect, it } from 'vitest'
import { isSwitchBlockingCaseType, lifecycleDecisionTypeForCase, switchLifecycleBlockFromCase } from '@/lib/operations/switchLifecycleBlocks'
import type { CustomerCaseRow } from '@/lib/customer-cases/types'

describe('tvist om avtalets giltighet spärrar anmälan (G2-TVIST)', () => {
  it('ärendetypen contract_validity_disputed spärrar byte', () => {
    expect(isSwitchBlockingCaseType('contract_validity_disputed')).toBe(true)
    expect(lifecycleDecisionTypeForCase('contract_validity_disputed')).toBe('rejected')
    const block = switchLifecycleBlockFromCase({ id: '00000000-0000-4000-8000-000000000001', company_id: '00000000-0000-4000-8000-000000000002',
      customer_id: '00000000-0000-4000-8000-000000000003', site_id: null, metering_point_id: null, case_type: 'contract_validity_disputed',
      status: 'open', title: 'Tvist om avtalet', description: 'Kunden bestrider avtalet', created_at: '2026-12-01T00:00:00Z' } as unknown as CustomerCaseRow)
    expect(block).toMatchObject({ source: 'customer_case', decisionType: 'rejected' })
  })
  it('Z09D-anmälan prövar samma spärr innan den köas', () => {
    const src = readFileSync('lib/ediel/flows/prodatProductionContract.ts', 'utf8')
    expect(src).toMatch(/assertNoActiveSwitchLifecycleBlock\(supabaseService, \{ companyId: basis\.companyId, customerId: basis\.customerId/)
  })
})
