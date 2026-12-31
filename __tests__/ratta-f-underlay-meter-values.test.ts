// OPS-106, OPS-107 och OPS-108: månadens köåtgärd läser rätt kunds värden för den svenska månaden, oavsett volym.
import { beforeEach, describe, expect, it, vi } from 'vitest'

const transport = vi.hoisted(() => vi.fn<typeof fetch>())
vi.mock('@/lib/supabase/service', async () => {
  const { createClient } = await import('@supabase/supabase-js')
  return { supabaseService: createClient('https://f.invalid', 'k', { auth: { persistSession: false, autoRefreshToken: false }, global: { fetch: transport } }) }
})
import { evaluateBillingUnderlayReadiness, findMeterValuesForUnderlay } from '@/lib/cis/billingReadiness'
import { loadUnderlayMeterValues } from '@/lib/cis/underlayMeterValues'
import type { BillingUnderlayRow, MeteringValueRow } from '@/lib/cis/types'

const underlay = (more: Partial<BillingUnderlayRow> = {}) => ({
  id: 'u', company_id: 'c', customer_id: 'ny', site_id: null, metering_point_id: 'm', source_request_id: null, grid_owner_id: null, underlay_year: 2026, underlay_month: 1,
  status: 'received', total_kwh: null, total_sek_ex_vat: 1, currency: 'SEK', source_system: 'manual', payload: {}, ...more,
}) as unknown as BillingUnderlayRow
const value = (id: string, start: string | null, more: Partial<MeteringValueRow> = {}) => ({
  id, company_id: 'c', customer_id: 'ny', metering_point_id: 'm', source_request_id: null, period_start: start, period_end: start && new Date(Date.parse(start) + 900_000).toISOString(), read_at: '2026-01-15T00:00:00Z', created_at: '2026-02-01T00:00:00Z', ...more,
}) as unknown as MeteringValueRow
const ids = (row: BillingUnderlayRow, values: MeteringValueRow[]) => findMeterValuesForUnderlay(row, values).map((item) => item.id)

describe('träffar för ett manuellt underlag', () => {
  it('räknar den svenska månaden vid årsskifte och sommartid', () => {
    expect(ids(underlay(), [value('före', '2025-12-31T22:45:00Z'), value('första', '2025-12-31T23:00:00Z'), value('sista', '2026-01-31T22:45:00Z'), value('februari', '2026-01-31T23:00:00Z')])).toEqual(['första', 'sista'])
    expect(ids(underlay({ underlay_month: 7 }), [value('juni', '2026-06-30T21:45:00Z'), value('första', '2026-06-30T22:00:00Z'), value('sista', '2026-07-31T21:45:00Z'), value('augusti', '2026-07-31T22:00:00Z')])).toEqual(['första', 'sista'])
    // Ett värde med bara slut hör till månaden som slutar då.
    expect(ids(underlay(), [value('slut', null, { period_end: '2026-01-31T23:00:00Z' })])).toEqual(['slut'])
  })
  it('en tidigare kunds värden på samma mätpunkt släpper inte fram underlaget', () => {
    const other = value('gammal', '2026-01-10T00:00:00Z', { customer_id: 'gammal' })
    expect(evaluateBillingUnderlayReadiness({ underlay: underlay(), meterValues: [other] })).toMatchObject({ isExportable: false, matchedMeterValueCount: 0 })
    expect(evaluateBillingUnderlayReadiness({ underlay: underlay(), meterValues: [other, value('egen', '2026-01-20T00:00:00Z')] })).toMatchObject({ isExportable: true, matchedMeterValueCount: 1 })
  })
})

describe('läsningen före köläggning', () => {
  beforeEach(() => { transport.mockReset() })
  it('begär bara underlagens punkter och månad, och läser vidare förbi första sidan', async () => {
    const all = Array.from({ length: 2500 }, (_, index) => ({ id: String(index).padStart(5, '0') }))
    const reads: URLSearchParams[] = []
    transport.mockImplementation(async (request) => {
      const url = new URL(String(request)), query = url.searchParams
      expect(url.pathname).toMatch(/\/metering_values_list_readable_v1$/)
      reads.push(query)
      const after = query.get('id')?.slice(3) ?? ''
      // Servern ger färre rader än vad som begärdes.
      return Response.json(all.filter((row) => row.id > after).slice(0, 700))
    })
    expect(await loadUnderlayMeterValues({ companyId: 'c', billingMonth: '2026-01', underlays: [underlay()] })).toHaveLength(2500)
    for (const query of reads) {
      expect(query.get('company_id')).toBe('eq.c')
      expect(query.get('metering_point_id')).toBe('in.(m)')
      expect(query.get('or')).toContain('period_start.gte.2025-12-31T23:00:00.000Z,period_start.lt.2026-01-31T23:00:00.000Z')
    }
  })
  it('läser inget utan underlag och stoppar vid läsfel', async () => {
    expect(await loadUnderlayMeterValues({ companyId: 'c', billingMonth: '2026-01', underlays: [] })).toEqual([])
    expect(transport).not.toHaveBeenCalled()
    transport.mockImplementation(async () => Response.json({ message: 'nere' }, { status: 400 }))
    await expect(loadUnderlayMeterValues({ companyId: 'c', billingMonth: '2026-01', underlays: [underlay()] })).rejects.toMatchObject({ message: 'nere' })
  })
})
