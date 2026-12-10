// ediel-defect: G2-ELHANDEL-KONTROLLER, G2-SAKNADE-SERIER, G2-RADERING-TILLSTAND (steg 9)
// Det dagliga jobbet anropar kontrollen och svepet per bolag med mätdygnet,
// slutdagen och bolaget; en ännu inte driftsatt funktion hoppas över.
import { beforeEach, describe, expect, it, vi } from 'vitest'

const io = vi.hoisted(() => ({ rpc: vi.fn() }))
vi.mock('@/lib/supabase/service', () => ({ supabaseService: { rpc: io.rpc } }))

import { runDailyMeteringControl, runPermissionLifecycleSweep } from '@/lib/metering/dailyMeteringControl'

describe('daglig mätvärdeskontroll i jobbet', () => {
  beforeEach(() => io.rpc.mockReset())

  it('anropar kontrollen med bolag, mätdygn och slutdag', async () => {
    io.rpc.mockResolvedValue({ data: { companyId: 'c1' }, error: null })
    await runDailyMeteringControl({ companyId: 'c1', now: new Date('2027-02-02T02:25:00Z') })
    expect(io.rpc).toHaveBeenCalledWith('gridex_metering_daily_control_v1', {
      p_company_id: 'c1', p_measurement_day: '2027-02-01', p_final_due_date: '2027-02-15', p_now: '2027-02-02T02:25:00.000Z',
    })
  })

  it('hoppar över en saknad funktion men kastar andra fel', async () => {
    io.rpc.mockResolvedValue({ data: null, error: { code: 'PGRST202' } })
    expect(await runDailyMeteringControl({ companyId: 'c1' })).toEqual({ skipped: true })
    expect(await runPermissionLifecycleSweep({ companyId: 'c1' })).toEqual({ skipped: true })
    io.rpc.mockResolvedValue({ data: null, error: { code: '42501', message: 'denied' } })
    await expect(runPermissionLifecycleSweep({ companyId: 'c1' })).rejects.toMatchObject({ code: '42501' })
  })
})
