// r4456: GD4, NY.61, NY.66
import React from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { addEnergySharingPointAction, transitionEnergySharingCaseAction } from '@/app/admin/ediel/energy-sharing/actions'
import EnergySharingPage from '@/app/admin/ediel/energy-sharing/page'

const io = vi.hoisted(() => ({ rpc: vi.fn(), access: vi.fn(), selected: vi.fn(), from: vi.fn(), review: vi.fn() }))
vi.mock('next/cache', () => ({ revalidatePath: vi.fn() }))
vi.mock('next/navigation', () => ({ redirect: (url: string) => { throw Error(url) } }))
vi.mock('@/lib/admin/guards', () => ({ requireAdminActionAccess: io.access, requireAdminPageAccess: io.access }))
vi.mock('@/lib/tenant/scope', () => ({ requireOperationalCompanyId: io.selected }))
vi.mock('@/lib/ediel/operations/sharingStartReviews', () => ({ reviewSharingStart: io.review }))
vi.mock('@/lib/supabase/server', () => ({ createSupabaseServerClient: async () => ({
  auth: { getUser: async () => ({ data: { user: { id: actor } } }) }, rpc: io.rpc, from: io.from,
}) }))
vi.mock('@/app/admin/ediel/energy-sharing/SModeActivationForm', () => ({ SModeActivationForm: () => null }))
vi.mock('@/app/admin/ediel/energy-sharing/SModeRequestList', () => ({ SModeRequestList: () => null }))
vi.mock('@/app/admin/ediel/energy-sharing/SModeInboundList', () => ({ SModeInboundList: () => null }))
vi.mock('@/app/admin/ediel/energy-sharing/ServiceLinks', () => ({ ServiceLinks: () => null }))

const id = (n: number) => '31000000-0000-4000-8000-' + String(n).padStart(12, '0')
const company = id(1), actor = id(10), caseId = id(20), point = '735999000000000022'
const close = { company_id: company, case_id: caseId, to_status: 'avslutad', last_day: '2028-02-29' }
const external = { company_id: company, case_id: caseId, point_type: 'uttag', external_supplier: 'yes',
  metering_point_id: point, share: '0,123456', valid_from: '2027-01-01', note: ' Anmälan A ' }
function form(values: Record<string,string>) {
  const data = new FormData()
  for (const [k,v] of Object.entries(values)) data.set(k,v)
  return data
}

beforeEach(() => {
  vi.stubGlobal('React', React)
  vi.resetAllMocks()
  io.access.mockResolvedValue({ companyId: company, userId: actor })
  io.selected.mockResolvedValue(company)
  io.rpc.mockResolvedValue({ data: id(42), error: null })
  io.review.mockResolvedValue(null)
})
afterEach(() => { vi.unstubAllGlobals() })

it('avslutar bara den valda delningen och sparar den sista dagen oförändrad', async () => {
  io.rpc.mockResolvedValue({ data: {caseId,from:'bekraftad',to:'avslutad',lastDay:close.last_day}, error:null })
  await expect(transitionEnergySharingCaseAction(form(close))).rejects.toThrow('ok=1')
  expect(io.rpc).toHaveBeenCalledExactlyOnceWith('gridex_energy_sharing_end_v1', {
    p_company_id: company, p_case_id: caseId, p_last_day: close.last_day, p_note:null,
  })
})

it.each(['', '2027-02-29', '2028-02-29T00:00Z'])('stoppar felaktig sista dag %s före lagring', async date => {
  await expect(transitionEnergySharingCaseAction(form({...close,last_day:date}))).rejects.toThrow('energy_sharing_end_date_required')
  expect(io.rpc).not.toHaveBeenCalled()
})

it('visar inget lyckat avslut när kvittot gäller ett annat ärende', async () => {
  io.rpc.mockResolvedValue({ data: {caseId:id(21),from:'bekraftad',to:'avslutad',lastDay:close.last_day}, error:null })
  await expect(transitionEnergySharingCaseAction(form(close))).rejects.toThrow('energy_sharing_failed')
})

it('registrerar ett anmält uttag med annan elhandlare utan uppslag i andra bolag', async () => {
  await expect(addEnergySharingPointAction(form(external))).rejects.toThrow('ok=1')
  expect(io.access).toHaveBeenCalledWith({ allOf: ['ediel.energy_sharing.manage'] })
  expect(io.rpc).toHaveBeenCalledExactlyOnceWith('gridex_energy_sharing_add_external_v1', {
    p_company_id: company, p_case_id: caseId, p_metering_point_id: point, p_share: '0.123456',
    p_valid_from: '2027-01-01', p_valid_to: null, p_note: 'Anmälan A',
  })
  expect(io.from).not.toHaveBeenCalled()
})

it.each<Record<string, string>>([{point_type:'inmatning'}, {note:' '}, {external_supplier:'?'}, {share:''}, {valid_to:'2026-12-31'}])(
  'stoppar felaktiga uppgifter för extern mottagare %j', async patch => {
    await expect(addEnergySharingPointAction(form({...external,...patch}))).rejects.toThrow('error=energy_sharing_')
    expect(io.rpc).not.toHaveBeenCalled()
  })

it('stoppar gamla formulär efter bolagsbyte och kräver behörighet vid varje anrop', async () => {
  io.access.mockResolvedValue({ companyId:id(2),userId:actor })
  io.selected.mockResolvedValue(id(2))
  await expect(addEnergySharingPointAction(form(external))).rejects.toThrow('energy_sharing_forbidden')
  await expect(transitionEnergySharingCaseAction(form(close))).rejects.toThrow('energy_sharing_forbidden')
  io.access.mockRejectedValue(Error('Forbidden'))
  await expect(addEnergySharingPointAction(form(external))).rejects.toThrow('Forbidden')
  await expect(transitionEnergySharingCaseAction(form(close))).rejects.toThrow('Forbidden')
  expect(io.rpc).not.toHaveBeenCalled()
})

async function page(status:string, lastDay:string|null, error?:string) {
  const row = { id:caseId, metering_point_id:'735999000000000011',status,sharing_start_date:'2027-01-01',
    sharing_end_date:lastDay,notified_at:'2027-01-01T10:00:00Z' }
  const points = [row.metering_point_id, point].map((metering_point_id,i)=>({ id:id(31+i),case_id:caseId,metering_point_id,
    point_type:i ? 'uttag':'inmatning',external_supplier:!!i,valid_from:'2027-01-01',valid_to:null,share:'0.3' }))
  io.from.mockImplementation((table:string)=>{
    const data = table==='energy_sharing_cases'?[row]:table==='energy_sharing_case_points'?points:[]
    const query = { data,error:null,select:vi.fn().mockReturnThis(),eq:vi.fn().mockReturnThis(),in:vi.fn().mockReturnThis(),
      order:vi.fn().mockReturnThis(),is:vi.fn().mockReturnThis(),limit:vi.fn().mockReturnThis() }
    return query
  })
  io.rpc.mockResolvedValue({data:[],error:null})
  return renderToStaticMarkup(await EnergySharingPage({searchParams:Promise.resolve({error})}))
}

it('kräver sista delningsdag vid avslut och visar vilken uttagspunkt som har en annan elhandlare', async () => {
  const html = await page('bekraftad', null)
  expect(html).toMatch(/Sista delningsdag[^<]*<input(?=[^>]*required)[^>]*name="last_day"/)
  expect(html).toContain('min="2027-01-01"')
  expect(html).toContain('name="external_supplier"')
  expect(html).toMatch(/Referens till anmälan[^<]*<input(?=[^>]*required)[^>]*name="note"/)
  expect(html).toContain(point+' · annan elhandlare')
  expect(html).not.toMatch(/name="share"[^>]*value=/)
})

it('visar sparad sista dag utan nytt avslutsformulär eller ny mottagare', async () => {
  const html = await page('avslutad','2028-02-29')
  expect(html).toContain('sista delningsdag')
  expect(html).toContain('2028')
  expect(html).not.toMatch(/name="(last_day|external_supplier)"/)
})

it('skiljer på anmälan och avslut och förklarar vad som behöver rättas', async () => {
  const html = await page('anmald',null,'energy_sharing_external_conflict')
  expect(html).not.toContain('name="last_day"')
  expect(html).toMatch(/role="alert"[^>]*>[^<]*uttagspunkt/i)
})
