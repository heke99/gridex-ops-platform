// r4456: NY.42
import { afterEach, expect, it, vi } from 'vitest'
import { refreshMeteringPermissionLocks } from '@/lib/metering/dailyMeteringControl'

const ports = vi.hoisted(() => ({ rpc: vi.fn(), alert: vi.fn() }))
vi.mock('@/lib/supabase/service', () => ({ supabaseService: { rpc: ports.rpc } }))
vi.mock('@/lib/analytics/alerts', () => ({ createDashboardAlert: ports.alert }))
afterEach(() => { vi.restoreAllMocks(); vi.resetAllMocks() })

it('keeps only the company and count and never supplies a caller-selected clock', async () => {
  const companies = ['Gridex', 'client1', 'client2']
  const rows = companies.map((companyId,changed) => ({ companyId, changed }))
  for (const row of rows) ports.rpc.mockResolvedValueOnce({data:{...row, detail:'private'},error:null})
  await expect(Promise.all(companies.map(refreshMeteringPermissionLocks))).resolves.toEqual(rows)
  expect(ports.rpc.mock.calls).toEqual(companies.map(p_company_id => ['gridex_refresh_metering_permission_locks_v1',{p_company_id}]))
})
it.each([null, {companyId:'client2',changed:1},{companyId:'client1',changed:-1},{companyId:'client1',changed:0.5}])('requires a valid receipt %j', async data => {
  ports.rpc.mockResolvedValue({data,error:null})
  await expect(refreshMeteringPermissionLocks('client1')).rejects.toThrow()
})
it('reports missing function without storing the database error text',async()=>{
  const log = vi.spyOn(console,'error').mockImplementation(()=>undefined)
  ports.rpc.mockResolvedValue({data:null,error:{code:'PGRST202',message:'private'}})
  await expect(refreshMeteringPermissionLocks('client1')).rejects.toMatchObject({code:'metering_daily_control_unavailable'})
  expect(ports.alert).toHaveBeenCalledWith(expect.objectContaining({companyId:'client1',severity:'critical'}))
  expect(JSON.stringify([ports.alert.mock.calls,log.mock.calls])).not.toContain('private')
})
it('rejects invalid company and masks errors before job logging',async()=>{
  await expect(refreshMeteringPermissionLocks(' ')).rejects.toThrow()
  expect(ports.rpc).not.toHaveBeenCalled()
  ports.rpc.mockResolvedValue({data:null,error:{code:'57014',message:'private'}})
  const failure = await refreshMeteringPermissionLocks('client1').catch(e=>e)
  expect(failure).toMatchObject({code:'57014'})
  expect(String(failure.message)).not.toContain('private')
})
