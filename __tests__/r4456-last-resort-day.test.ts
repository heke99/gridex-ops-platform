// r4456: NY.48, NY.52, J04, SV.08
import { expect, it, vi } from 'vitest'
import { clientA, NETWORK, noticeWire } from './helpers/supplyReceptionStack'
import { receivedAreaIssues } from '@/lib/ediel/lastResort/receivedArea'
import type { EdielMessageRow } from '@/lib/ediel/types'
const rpc = vi.hoisted(() => vi.fn())
vi.mock('@/lib/supabase/service', () => ({ supabaseService: { rpc } }))
function read(document: string, start: string, subtype: 'A'|'D' = 'A') {
  return receivedAreaIssues({
    company_id: clientA.id, environment:'test', direction:'inbound', message_family:'PRODAT', message_code:'Z04',
    raw_payload: noticeWire(clientA, { document, start, subtype, count:2 }),
  } as EdielMessageRow)
}
it('väljer regel efter start och slår upp rollen en gång på anmälningsdagen', async () => {
  rpc.mockResolvedValue({ data: { companyId:clientA.id, environment:'test', gridArea:'TES', day:'2028-06-30', decision:'other' } })
  expect(await read('202806301200','202807010000')).toHaveLength(2)
  expect(rpc).toHaveBeenCalledExactlyOnceWith('gridex_last_resort_lookup_v1', {
    p_company_id:clientA.id, p_environment:'test', p_grid_area:'TES', p_day:'2028-06-30',
    p_supplier_ediel_id:clientA.ediel, p_dso_ediel_id:NETWORK,
  })
})
it('avvisar inte utifrån denna regel före skiftet, över gränsen eller för Z04D', async () => {
  rpc.mockClear()
  expect(await read('202706301200','202706300000')).toEqual([])
  expect(await read('202706301200','202707010000')).toEqual([])
  expect(await read('202707011200','202706300000')).toEqual([])
  expect(await read('202707011200','202707010000','D')).toEqual([])
  expect(rpc).not.toHaveBeenCalled()
})

import { receivedAreaDecisions } from '@/lib/ediel/lastResort/receivedArea'
import { companies } from './helpers/supplyReceptionStack'
const message = (c: typeof clientA,document='202707011200', start='202707020000') => ({
  company_id:c.id, environment:'test', direction:'inbound', message_family:'PRODAT', message_code:'Z04',
  raw_payload:noticeWire(c,{document,start,subtype:'A',count:2}),
} as EdielMessageRow)
it.each(['own','never','other','unknown'])('ger ett områdesbesked per objekt även med avstängd roll %s', async decision=>{
  for (const c of companies) {
    rpc.mockResolvedValue({data:{companyId:c.id,environment:'test',gridArea:'TES',day:'2027-07-01',decision,enabled:false}})
    const result=await receivedAreaDecisions(message(c))
    expect(result).toHaveLength(2)
    result.forEach((item,index)=>expect(item).toMatchObject({lineIndex:index,companyId:c.id,environment:'test',startDay:'2027-07-02',
      decision:decision==='own'?'positive':decision==='unknown'?'pending':'negative'}))
  }
})
it('avvaktar handläggare vid datumskifte, fel bolag, läsfel eller saknad grund',async()=>{
  for (const response of [{data:{companyId:'other',environment:'test',gridArea:'TES',day:'2027-07-01',decision:'never'}},
    {error:{message:'unavailable'}},{data:null}]) {
    rpc.mockResolvedValue(response)
    expect((await receivedAreaDecisions(message(clientA))).map(x=>x.decision)).toEqual(['pending','pending'])
  }
  rpc.mockClear()
  expect((await receivedAreaDecisions(message(clientA,'202706301200'))).map(x=>x.decision)).toEqual(['pending','pending'])
  expect(rpc).not.toHaveBeenCalled()
})
