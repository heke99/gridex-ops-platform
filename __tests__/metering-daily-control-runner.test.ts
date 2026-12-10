// ediel-defect: G2-ELHANDEL-KONTROLLER, G2-SAKNADE-SERIER, G2-D-Z15-DYGNSSKIFTE (steg 9)
// Det dagliga jobbet anropar kontrollen och dygnsskiftessvepet per bolag. Saknas
// databasfunktionen larmar jobbet och fallerar för bolaget (ägarbeslut 2026-12-10, punkt 8).
import { beforeEach, describe, expect, it, vi } from 'vitest'

const io = vi.hoisted(() => ({ rpc: vi.fn(), alert: vi.fn() }))
vi.mock('@/lib/supabase/service', () => ({ supabaseService: { rpc: io.rpc } }))
vi.mock('@/lib/analytics/alerts', () => ({ createDashboardAlert: io.alert }))

import { MeteringControlUnavailableError, runDailyMeteringControl, runPermissionDayBoundarySweep } from '@/lib/metering/dailyMeteringControl'

describe('daglig mätvärdeskontroll i jobbet', () => {
  beforeEach(() => {
    io.rpc.mockReset()
    io.alert.mockReset()
    vi.spyOn(console, 'error').mockImplementation(() => undefined)
  })

  it('anropar kontrollen med bolag, mätdygn och slutdag', async () => {
    io.rpc.mockResolvedValue({ data: { companyId: 'c1' }, error: null })
    await runDailyMeteringControl({ companyId: 'c1', now: new Date('2027-02-02T02:25:00Z') })
    expect(io.rpc).toHaveBeenCalledWith('gridex_metering_daily_control_v1', {
      p_company_id: 'c1', p_measurement_day: '2027-02-01', p_final_due_date: '2027-02-15', p_now: '2027-02-02T02:25:00.000Z',
    })
  })

  it('larmar och fallerar när funktionen saknas, i stället för att hoppa över', async () => {
    io.rpc.mockResolvedValue({ data: null, error: { code: 'PGRST202' } })
    await expect(runDailyMeteringControl({ companyId: 'c1' })).rejects.toBeInstanceOf(MeteringControlUnavailableError)
    await expect(runPermissionDayBoundarySweep({ companyId: 'c1' })).rejects.toMatchObject({ code: 'metering_daily_control_unavailable' })
    expect(io.alert).toHaveBeenCalledTimes(2)
    expect(io.alert).toHaveBeenCalledWith(expect.objectContaining({ companyId: 'c1', severity: 'critical', alertType: 'metering_daily_control_unavailable' }))
  })

  it('larmet fallerar fortfarande jobbet om larmet inte kan skrivas', async () => {
    io.rpc.mockResolvedValue({ data: null, error: { code: '42883' } })
    io.alert.mockRejectedValue(new Error('alert down'))
    await expect(runDailyMeteringControl({ companyId: 'c1' })).rejects.toBeInstanceOf(MeteringControlUnavailableError)
  })

  it('kastar andra fel', async () => {
    io.rpc.mockResolvedValue({ data: null, error: { code: '42501', message: 'denied' } })
    await expect(runPermissionDayBoundarySweep({ companyId: 'c1' })).rejects.toMatchObject({ code: '42501' })
    expect(io.alert).not.toHaveBeenCalled()
  })
})
