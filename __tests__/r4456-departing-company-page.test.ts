// r4456: NY.53, NY.58
import { renderToStaticMarkup } from 'react-dom/server'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import OmbudPage from '@/app/admin/ediel/ombud/page'

const from = vi.hoisted(()=>vi.fn())
const rpc = vi.hoisted(()=>vi.fn(async()=>({data:true,error:null})))
const company = '00000000-0000-4000-8000-000000000102'
const other = '00000000-0000-4000-8000-000000000101'
const end = '2027-01-24T23:00:00Z'

vi.mock('@/lib/supabase/service',()=>({supabaseService:{from,rpc}}))
vi.mock('@/lib/admin/guards',()=>({requirePlatformAdminAccess:async()=>({companyId:other,userId:'admin'})}))
vi.mock('@/components/admin/AdminHeader',()=>({default:()=>null}))
vi.mock('@/app/admin/ediel/ombud/actions',()=>({
  closeAgentMandateAction:vi.fn(),createTransportAgentAction:vi.fn(),saveAgentMandateAction:vi.fn(),
  saveTransportAgentAgreementAction:vi.fn(),setTransportAgentStatusAction:vi.fn(),
}))
vi.mock('@/app/admin/ediel/ombud/publication',()=>({Publication:()=>null}))
vi.mock('@/app/admin/ediel/ombud/evidence',()=>({Evidence:()=>null}))
vi.mock('@/app/admin/ediel/ombud/HandoverFollowup',()=>({HandoverFollowup:()=>null}))

beforeEach(()=>{ vi.setSystemTime(new Date(end)) })
afterEach(()=>{ vi.useRealTimers() })

async function render(status:string|null,validTo:string|null=end,outsideFirstPage=false) {
  const selected = {id:company,name:'Provbolaget',status}
  from.mockImplementation((table:string)=>{
    const data = table==='companies'
      ? [{id:other,name:'Annat bolag',status:status==='closed'?'active':'closed'},...(outsideFirstPage?[]:[selected])]
      : table==='tenant_counterparty_relations' ? [{
        id:'avtal',environment:'production',counterparty_actor_id:'ombud',is_enabled:true,
        valid_from:'2026-01-01T00:00:00Z',valid_to:validTo,agent_notice_on:validTo?'2027-01-08':null,
      }] : []
    const choose = vi.fn().mockReturnThis()
    const result = {data,error:null,eq:choose,
      select(columns:string) {
        if (table==='companies') expect(columns.split(',')).toContain('status')
        return this
      },
      maybeSingle() {
        expect(choose).toHaveBeenCalledWith('id',company)
        return {data:selected,error:null}
      },
      order:vi.fn().mockReturnThis(),limit:vi.fn().mockReturnThis()}
    return result
  })
  return renderToStaticMarkup(await OmbudPage({searchParams:Promise.resolve({company})}))
}

it('skiljer på registrerat och genomfört avslut kring midnatt i Sverige',async()=>{
  vi.setSystemTime(new Date('2027-01-24T22:59:59Z'))
  const before = await render('active')
  expect(before).toContain('Uppdraget avslutas efter 2027-01-24')
  expect(before).toContain('Bolaget är aktivt')
  vi.setSystemTime(new Date(end))
  const after = await render('active')
  expect(after).toContain('Uppdraget har upphört')
  expect(after).toContain('Första dagen utan uppdrag 2027-01-25')
  expect(after).toContain('Bolaget är aktivt')
  expect(after).toContain('skapa egna ärenden')
  expect(after).not.toContain('Bolaget är stängt')
})

it('visar stängning av rätt bolag oberoende av om ett uppdrag fått slutdag',async()=>{
  const closed = await render('closed')
  expect(closed).toContain('Bolaget är stängt')
  expect(closed).toContain('Uppdraget har upphört')
  expect(closed).not.toContain('skapa egna ärenden')
  expect(closed).toContain('sena mätvärden')
  expect(closed).toContain('mätvärdesarkivet')
  const noEnd = await render('closed',null)
  expect(noEnd).toContain('Bolaget är stängt')
  expect(noEnd).toContain('Inget slut angivet')
  expect(noEnd).not.toContain('Uppdraget har upphört')
})

it('anger att ett pausat bolag är pausat och gissar inget vid okänd status',async()=>{
  expect(await render('paused')).toContain('Pausat')
  const unknown = await render(null)
  expect(unknown).toContain('Bolagets status kunde inte läsas')
  expect(unknown).not.toMatch(/Bolaget är (aktivt|stängt)/)
})

it('hämtar beslutet för valt bolag även utanför den första listan',async()=>{
  const text = await render('closed',end,true)
  expect(text).toContain('Provbolaget')
  expect(text).toContain('Bolaget är stängt')
})
