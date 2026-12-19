// ediel-defect: G2-ELHANDEL-KONTROLLER, G2-SAKNADE-SERIER, G2-D-Z15-DYGNSSKIFTE (steg 9)
// Det dagliga jobbet anropar kontrollen och dygnsskiftessvepet per bolag. Saknas
// databasfunktionen larmar jobbet och fallerar för bolaget (ägarbeslut 2026-12-10, punkt 8).
import { beforeEach, describe, expect, it, vi } from 'vitest'

import * as deadlines from '@/lib/ediel/operations/meteringDeadlines'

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

  it('avvisar tomt bolag före båda anropen och begränsar svaret', async () => {
    for (const run of [runDailyMeteringControl, runPermissionDayBoundarySweep]) {
      await expect(run({ companyId: '  ' })).rejects.toThrow()
    }
    expect(io.rpc).not.toHaveBeenCalled()
    const counts = { companyId: 'c1', closedSites: 3, closedPermissions: 4 }
    io.rpc.mockResolvedValue({ data: { ...counts, extra: 'private' }, error: null })
    await expect(runPermissionDayBoundarySweep({ companyId: 'c1' })).resolves.toEqual(counts)
  })

  it('anropar kontrollen med bolag, mätdygn och slutdag', async () => {
    io.rpc.mockResolvedValue({ data: { companyId: 'c1', measurementDay: '2027-02-01', created: 0, received: 0, requested: 0, overdue: 0, open: 0, quarantinedValues: 0, openAttributionAnomalies: 0 }, error: null })
    await runDailyMeteringControl({ companyId: 'c1', now: new Date('2027-02-02T02:25:00Z') })
    expect(io.rpc).toHaveBeenCalledWith('gridex_metering_daily_control_v1', {
      p_company_id: 'c1', p_measurement_day: '2027-02-01', p_final_due_date: '2027-02-15', p_now: '2027-02-02T02:25:00.000Z',
    })
  })

  it('stoppar bevakningen före RPC när K06 inte kan fastställa ett avslutat mätdygn', async () => {
    const failure = new RangeError('Ogiltig mättid')
    const clock = vi.spyOn(deadlines, 'lastCompletedMeteringDay').mockImplementationOnce(() => { throw failure })
    try {
      const now = new Date('2027-03-28T07:00:00Z')
      await expect(runDailyMeteringControl({ companyId: 'c1', now })).rejects.toBe(failure)
      expect(clock).toHaveBeenCalledExactlyOnceWith(now)
      expect(io.rpc).not.toHaveBeenCalled()
    } finally {
      clock.mockRestore()
    }
  })

  it.each([
    ['2027-03-28T22:59:59.999Z', '2027-03-27'],
    ['2027-03-28T23:00:00Z', '2027-03-28'],
    ['2027-10-31T22:59:59.999Z', '2027-10-30'],
    ['2027-10-31T23:00:00Z', '2027-10-31'],
    ['2027-06-30T22:59:59Z', '2027-06-29'],
    ['2027-06-30T23:00:00Z', '2027-06-30'],
  ])('väljer senast avslutade mätdygn i fast UTC+01 vid %s', async (instant, expectedDay) => {
    const data = { companyId: 'c1', measurementDay: expectedDay, created: 1, received: 0, requested: 0, overdue: 0,
      open: 1, quarantinedValues: 0, openAttributionAnomalies: 0 }
    io.rpc.mockResolvedValue({ data, error: null })
    await runDailyMeteringControl({ companyId: 'c1', now: new Date(instant) })
    expect(io.rpc).toHaveBeenCalledWith('gridex_metering_daily_control_v1', expect.objectContaining({ p_measurement_day: expectedDay }))
  })

  it.each([{ companyId: 'c2' }, { measurementDay: '2027-02-02' }, { open: -1 }, { received: null }])('stoppar felaktigt resultat %j', async patch => {
    io.rpc.mockResolvedValue({ data: { companyId: 'c1', measurementDay: '2027-02-01', created: 0, received: 0,
      requested: 0, overdue: 0, open: 0, quarantinedValues: 0, openAttributionAnomalies: 0, ...patch }, error: null })
    await expect(runDailyMeteringControl({ companyId: 'c1', now: new Date('2027-02-02T02:25:00Z') })).rejects.toThrow()
  })

  it('stoppar annat bolag i tillståndssvepet och släpper rätt bolag', async () => {
    const data = { companyId: 'c2', closedSites: 3, closedPermissions: 1 }
    io.rpc.mockResolvedValue({ data, error: null })
    await expect(runPermissionDayBoundarySweep({ companyId: 'c1' })).rejects.toThrow()
    expect(await runPermissionDayBoundarySweep({ companyId: 'c2' })).toEqual(data)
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
