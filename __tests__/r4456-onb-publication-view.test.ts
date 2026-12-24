// r4456: NY.58
import {expect,it,vi} from 'vitest'
import {renderToStaticMarkup} from 'react-dom/server'
import {Publication} from '@/app/admin/ediel/ombud/publication'

const rpc = vi.hoisted(()=>vi.fn())
vi.mock('@/lib/supabase/service',()=>({supabaseService:{rpc}}))
vi.mock('@/app/admin/ediel/ombud/actions',()=>({savePublicationAction:vi.fn()}))

it('visar uppföljning under de sista två veckorna enbart för bolaget som väntar',async()=>{
  for (const [company,daysLeft,approved] of [['A',14,false],['B',15,false],['Gridex',14,true]] as const) {
    rpc.mockResolvedValueOnce({data:{publishedOn:'2026-03-01',deadline:'2026-05-30',daysLeft,approved,taskOpen:company==='A'}})
    const html = renderToStaticMarkup(await Publication({company}))
    expect(rpc).toHaveBeenLastCalledWith('gridex_agent_publication_v1',{p_company_id:company})
    expect(html.includes('Följ upp bolagets aktörstest')).toBe(company==='A')
    expect(html).toContain(approved?'Godkänt':daysLeft+' dagar kvar')
  }
})

it('visar läsfel utan uppdiktat datum',async()=>{
  rpc.mockResolvedValueOnce({error:{message:'unavailable'}})
  const html = renderToStaticMarkup(await Publication({company:'A'}))
  expect(html).toContain('kunde inte kontrolleras')
  expect(html).not.toContain('dagar kvar')
})
