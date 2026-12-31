// r4456: 14.5
import { beforeEach, expect, it, vi } from 'vitest'
import { uid, CLIENT_A as A, CLIENT_B as B, GRIDEX } from './helpers/newBusinessGateDatabase'
import { runInternalJob, watchInternalJobs } from '@/lib/analytics/internalJobs'

const io = vi.hoisted(() => ({
  rpc: vi.fn(), metrics: vi.fn(), consumption: vi.fn(), forecast: vi.fn(), scan: vi.fn(), alerts: vi.fn(),
  permissions: vi.fn(), locks: vi.fn(),
}))
vi.mock('@/lib/supabase/service', () => ({ supabaseService: { rpc: io.rpc } }))
vi.mock('@/lib/analytics/monthlyMetricsBuilder', () => ({
  buildCompanyMonthlyMetrics: io.metrics, refreshMeteringActuals: io.consumption,
  hasCustomerAnalyticsData: async () => true,
}))
vi.mock('@/lib/forecasting/forecastRuns', () => ({ runCompanyForecast: io.forecast }))
vi.mock('@/lib/analytics/dataQuality', () => ({ scanCompanyDataQuality: io.scan }))
vi.mock('@/lib/analytics/alerts', () => ({ refreshDashboardAlerts: io.alerts }))
vi.mock('@/lib/metering/dailyMeteringControl', async original => ({
  ...await original<typeof import('@/lib/metering/dailyMeteringControl')>(),
  runPermissionDayBoundarySweep: io.permissions, refreshMeteringPermissionLocks: io.locks,
}))

const token = uid(110)
const period = (day: string, current = false, utc = '08:00') => ({ day, dueAt: day + 'T' + utc + ':00Z', current })
let periods: ReturnType<typeof period>[]
beforeEach(() => {
  vi.clearAllMocks()
  periods = [period('2027-01-31'),period('2027-02-01',true)]
  io.scan.mockResolvedValue({ issues: 0 })
  io.rpc.mockImplementation(async (name: string, args: Record<string,unknown>) => {
    switch (name) {
      case 'gridex_internal_job_claim_v1':
        return { data: { companyId: args.p_company_id,job:args.p_job,token,periods }, error:null }
      case 'gridex_internal_job_finish_v1': return { data:true,error:null }
      case 'gridex_metering_daily_control_v1':
        return { data:{companyId:args.p_company_id,measurementDay:args.p_measurement_day,
          created:0,received:0,requested:0,overdue:0,open:0,quarantinedValues:0,openAttributionAnomalies:0},error:null }
      case 'gridex_internal_job_watch_v1':
        return { data:{ alarms:1,work:[A,B,GRIDEX].map(companyId=>({companyId,job:'analytics/daily'})) },error:null }
      default: throw Error('Oväntat anrop ' + name)
    }
  })
})

it('avbruten äldre dag lämnar luckan men dagens körning kommer fram', async () => {
  io.metrics.mockRejectedValueOnce(Error('provstopp'))
  await expect(runInternalJob(A,'analytics/daily')).rejects.toThrow('provstopp')
  expect(io.metrics.mock.calls).toEqual([[A,'2027-01-01'],[A,'2027-02-01'],[A,'2027-01-01']])
  expect(io.rpc.mock.calls.slice(1).map(([,args])=>[args.p_period,args.p_success])).toEqual([['2027-01-31',false],['2027-02-01',true]])
})

it('månadsanalysen återskapar föregående månad och dess tolvmånadersunderlag', async () => {
  periods = [period('2027-01-01'),period('2027-02-01',true)]
  await runInternalJob(B,'analytics/monthly')
  expect(io.consumption.mock.calls).toEqual([[B,'2026-01-01','2026-11-01'],[B,'2026-02-01','2026-12-01']])
  // OPS-019: månaden själv byggs en gång, med sin förbrukning, i nyckeltalssteget.
  expect(io.metrics.mock.calls).toEqual([[B,'2026-12-01'],[B,'2027-01-01']])
})

it('kör bara datakvalitet vid återtag och lämnar tillstånd och mätvärden till sina ordinarie körningar', async () => {
  periods = [period('2027-01-31')]
  await runInternalJob(A,'data-quality/scan',{ mode:'watch' })
  expect(io.scan.mock.calls).toEqual([[A,'2027-01-01']])
  expect(io.permissions).not.toHaveBeenCalled()
  expect(io.locks).not.toHaveBeenCalled()
  expect(io.rpc.mock.calls.map(([name])=>name)).toEqual(['gridex_internal_job_claim_v1','gridex_internal_job_finish_v1'])
})

it('kör prognosen för veckans måndag en gång och gör inget när någon redan äger perioden', async () => {
  periods = [period('2027-02-01',true)]
  await runInternalJob(GRIDEX,'forecast/run',{ mode:'watch' })
  periods = []
  await runInternalJob(GRIDEX,'forecast/run')
  expect(io.forecast.mock.calls).toEqual([[{companyId:GRIDEX,periodStart:'2027-02-01'}]])
})

it('kontrollerar båda mätdygnen med deras ursprungliga frister över sommartidsbytet', async () => {
  periods = [period('2027-03-27'),period('2027-03-28',true,'07:00')]
  await runInternalJob(A,'metering/deadline')
  expect(io.rpc.mock.calls.filter(([name]) => name==='gridex_metering_daily_control_v1').map(([,args])=>args)).toEqual([
    { p_company_id:A,p_measurement_day:'2027-03-26',p_final_due_date:'2027-04-07',p_now:'2027-03-27T08:00:00.000Z' },
    { p_company_id:A,p_measurement_day:'2027-03-27',p_final_due_date:'2027-04-08',p_now:'2027-03-28T07:00:00.000Z' },
  ])
})

it('stoppar fel bolag i kvittot innan något arbete görs', async () => {
  io.rpc.mockResolvedValueOnce({ data: {companyId:B,job:'analytics/daily',token,periods},error:null })
  await expect(runInternalJob(A,'analytics/daily')).rejects.toThrow()
  expect(io.metrics).not.toHaveBeenCalled()
})

it('bevakningen fortsätter efter fel i ett bolag och slutar ta nya jobb när tidsbudgeten är slut', async () => {
  periods = [period('2027-01-31')]
  io.metrics.mockRejectedValueOnce(Error('provstopp'))
  expect(await watchInternalJobs(Date.now()+30000)).toMatchObject({ alarms:1, failed:1, completed:2 })
  expect(io.metrics.mock.calls.map(([id])=>id)).toEqual([A,B,B,GRIDEX,GRIDEX])
  expect(await watchInternalJobs(0)).toMatchObject({ completed:0 })
  expect(io.metrics).toHaveBeenCalledTimes(5)
})
