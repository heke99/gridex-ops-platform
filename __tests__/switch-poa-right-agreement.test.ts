import { describe, expect, it, vi } from 'vitest'
vi.mock('server-only', () => ({}))
vi.mock('@/lib/supabase/service', () => ({ supabaseService: {} }))
import { matchingSwitchPoa } from '@/lib/ediel/prodatContext'

const row = { company_id: 'bolag', customer_id: 'kund', customer_contract_id: 'avtal', site_id: 'anlaggning', metering_point_id: 'punkt', power_of_attorney_id: null }
const poa = { id: 'fullmakt', company_id: 'bolag', customer_id: 'kund', customer_contract_id: 'avtal', site_id: 'anlaggning', metering_point_id: null, scope: 'supplier_switch', status: 'signed' }

describe('fullmakten väljs bara för rätt avtal och anläggning', () => {
  it.each([
    ['ett annat avtal', { customer_contract_id: 'annat' }], ['en annan anläggning', { site_id: 'annan' }],
    ['ingen anläggning', { site_id: null }], ['inget avtal', { customer_contract_id: null }],
    ['en annan mätpunkt', { metering_point_id: 'annan' }], ['ett annat bolag', { company_id: 'annat' }],
    ['två olika avtal', { contract_id: 'annat' }],
  ])('en enda fullmakt för %s väljs inte', (_, change) => {
    expect(matchingSwitchPoa([{ ...poa, ...change }], row)).toBeNull()
    expect(matchingSwitchPoa([{ ...poa, ...change }], { ...row, power_of_attorney_id: 'fullmakt' })).toBeNull()
  })
  it('rätt fullmakt väljs även när en felaktig ligger först', () => {
    const wrong = { ...poa, id: 'fel', site_id: 'annan' }
    expect(matchingSwitchPoa([wrong, poa], row)?.id).toBe('fullmakt')
    expect(matchingSwitchPoa([wrong, poa], { ...row, power_of_attorney_id: 'fullmakt' })?.id).toBe('fullmakt')
  })
})
