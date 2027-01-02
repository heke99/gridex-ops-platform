// r4456: NY.42
import React from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'

const ports = vi.hoisted(() => ({ context: vi.fn(), rpc: vi.fn() }))
vi.mock('@/app/admin/ediel/metering-archive/accessContext', () => ({ archiveContext: ports.context }))
vi.mock('@/lib/supabase/server', () => ({ createSupabaseServerClient: async () => ({ rpc: ports.rpc }) }))
vi.mock('server-only', () => ({}))
import Page from '@/app/admin/ediel/metering-archive/page'
import { listArchiveAction, readArchiveAction } from '@/app/admin/ediel/metering-archive/actions'
import { ArchiveResult } from '@/app/admin/ediel/metering-archive/workspace'

const id = (n: number) => '21000000-0000-4000-8000-' + String(n).padStart(12,'0')
const context = (n: number) => ({ companyId:id(n), userId:id(n+10), owner:false, canRead:true })
const item = (n: number) => ({
  permissionId:id(n+20), siteId:id(n+30), facilityId:'73500000000000000'+n, reason:'consent_revoked',
  endAt:null, lockedFrom:'2027-01-05T12:30:00+00:00',
})
const period = { from:'2026-01-01', to:'2026-02-20' }
const basis = 'Granskning enligt ärende A-174'
const row = { start:'2026-01-06T09:00:00Z', end:'2026-01-06T09:15:00Z', kwh:'753.1200', direction:'consumption', revisionStatus:'current' }
function form(n: number) {
  const values = new FormData()
  for (const [k,v] of Object.entries({ companyId:id(n), userId:id(n+10), target:item(n).siteId+':'+item(n).permissionId, basis, ...period }))
    values.set(k,v)
  return values
}
beforeEach(() => {
  vi.stubGlobal('React', React)
  ports.context.mockReset().mockResolvedValue(context(1))
  ports.rpc.mockReset()
})
afterEach(() => { vi.unstubAllGlobals() })

it('visar ägarens länk utan att ge läsrätt och spärrar även en redan öppnad sida', async () => {
  for (const scope of [null, { ...context(1), owner:true, canRead:false }, { ...context(1), canRead:false }]) {
    ports.context.mockResolvedValue(scope)
    const html = renderToStaticMarkup(await Page())
    if (!scope) expect(html).toContain('Det gick inte att bekräfta åtkomsten')
    expect(html.includes('/admin/ediel/metering-archive/access')).toBe(scope?.owner === true)
    expect(html).not.toContain('name="basis"')
    expect((await readArchiveAction(form(1))).ok).toBe(false)
    expect((await listArchiveAction(id(1),id(11),id(31))).ok).toBe(false)
  }
  expect(ports.rpc).not.toHaveBeenCalled()
})

it('avgränsar lista, nästa sida och läsning till vart och ett av tre bolag', async () => {
  for (const n of [1,2,3]) {
    ports.context.mockResolvedValue(context(n))
    const entry = item(n)
    const listing = { companyId:id(n), items:[{...entry,rows:[row]}],nextSiteId:entry.siteId }
    ports.rpc.mockResolvedValue({data:listing,error:null})
    const html = renderToStaticMarkup(await Page())
    expect(html).toContain('Avsluta medgivandet')
    expect(html).toContain('historiken är levererad')
    expect(ports.rpc).toHaveBeenLastCalledWith('gridex_list_metering_archive_v1', { p_company_id:id(n), p_after_site_id:null })
    expect(html).toContain(entry.facilityId)
    expect(html).toContain('name="basis"')
    expect(html).not.toContain('/admin/ediel/metering-archive/access')
    expect(html).not.toContain(row.kwh)
    expect(html).not.toContain('href="?')
    expect(await listArchiveAction(id(n),id(n+10),entry.siteId)).toEqual({ok:true, data:{items:[entry],nextSiteId:entry.siteId}})
    expect(ports.rpc).toHaveBeenLastCalledWith('gridex_list_metering_archive_v1', { p_company_id:id(n),p_after_site_id:entry.siteId })
    const answer = { ...entry, earliestErasureDay:'2034-01-01',rows:[row] }
    ports.rpc.mockResolvedValue({data:{companyId:id(n),...answer,basis,raw:'särskilt underlag'},error:null})
    const result = await readArchiveAction(form(n))
    expect(ports.rpc).toHaveBeenLastCalledWith('gridex_read_metering_archive_v1', {
      p_company_id:id(n), p_permission_id:entry.permissionId,p_site_id:entry.siteId,p_from:period.from,p_to:period.to,p_basis:basis,
    })
    expect(result).toEqual({ok:true,data:{...answer,...period}})
    if (!result.ok) throw Error('Saknar svar')
    const shown = renderToStaticMarkup(React.createElement(ArchiveResult,{data:result.data}))
    expect(shown).toContain('2034-01-01')
    expect(shown).toContain('753,1200')
    expect(shown).not.toContain(basis)
    expect(shown).not.toContain('href=')
  }
})

it('stoppar byte av aktör eller bolag och ogiltig grund, period eller anläggning före läsningen', async () => {
  for (const [key,value] of [['companyId',id(2)],['userId',id(13)],['target',''],['from','2026-02-30'],['to','2025-12-31'],
    ['basis','  '],['basis','a'.repeat(241)],['basis','Mätning 18,54 kWh'],['basis','42'],['basis','Mätning 78 Wh'],['basis','Ärende 9 , 12'],['basis','Mätning 3 wattimmar'],['basis','A\nB']]) {
    const data = form(1)
    data.set(key,value)
    expect((await readArchiveAction(data)).ok).toBe(false)
  }
  expect((await listArchiveAction(id(2),id(11),id(31))).ok).toBe(false)
  expect(ports.rpc).not.toHaveBeenCalled()
})

it('visar aldrig feltext, främmande svar eller delar av en felaktig serie', async () => {
  const data = { companyId:id(1), ...item(1), earliestErasureDay:null,rows:[row] }
  for (const invalid of [{...data,siteId:id(32)}, {...data,permissionId:id(22)}, {...data,rows:[row,{}]}]) {
    ports.rpc.mockResolvedValue({data:invalid,error:null})
    const response = await readArchiveAction(form(1))
    expect(response.ok).toBe(false)
    expect(JSON.stringify(response)).not.toContain(row.kwh)
  }
  ports.rpc.mockResolvedValue({data,error:{message:'metering_archive_period_too_large',details:row.kwh}})
  expect(await readArchiveAction(form(1))).toMatchObject({ok:false,error:expect.stringMatching(/kortare/)})
  ports.rpc.mockRejectedValue(new Error(row.kwh))
  expect(JSON.stringify(await readArchiveAction(form(1)))).not.toContain(row.kwh)
  expect(renderToStaticMarkup(await Page())).not.toContain(row.kwh)
})

it('stänger både listan och läsningen om kvittot saknar rätt bolag', async () => {
  for (const companyId of [undefined,id(2),id(3)]) {
    const data = {companyId,items:[item(1)],nextSiteId:null}
    ports.rpc.mockResolvedValue({data,error:null})
    expect(renderToStaticMarkup(await Page())).not.toContain(item(1).facilityId)
    expect((await listArchiveAction(id(1),id(11),id(31))).ok).toBe(false)
    ports.rpc.mockResolvedValue({data:{companyId,...item(1),earliestErasureDay:null,rows:[row]},error:null})
    expect((await readArchiveAction(form(1))).ok).toBe(false)
  }
})

it('isolerar trasig anläggning men behåller exakt sidmarkör', async () => {
  const n=1, entry=item(n)
  ports.context.mockResolvedValue(context(n))
  ports.rpc.mockResolvedValue({data:{companyId:id(n),items:[{...entry,permissionId:'bad'},entry],nextSiteId:entry.siteId},error:null})
  expect(await listArchiveAction(id(n),id(n+10),entry.siteId)).toEqual({ok:true,data:{items:[entry],nextSiteId:entry.siteId}})
})
