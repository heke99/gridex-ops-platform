// r4456: NY.56, NY.57
import {expect,it} from 'vitest'
import {networkDraft} from '@/lib/ediel/tenant/networkDraft'

const companies = ['A','B','Gridex'].map((id,i)=>({
  id,name:id,org_number:'000000-000'+i,ediel:['11001','11002','22003'][i],
}))
const platform = {actor_id:'shared',environment:'production',ediel:'22003',name:'Gridex El AB'}
const contact = {actor_id:'shared',environment:'production',contact_name:'Ombud',contact_email:'kontakt@example.test',contact_phone:'000000'}
const cases = companies.map(({id},i)=>({company_id:id,case_reference:'GX-FIR-0000000'+i,environment:'production'}))
const agents = companies.slice(0,2).map(({id})=>({company_id:id,counterparty_actor_id:'shared',environment:'production',is_enabled:true,valid_from:'2027-01-01T00:00:00Z',valid_to:'2027-02-01T00:00:00Z'}))
const now = Date.parse('2027-01-01T00:00:00Z')
const input = (i:number)=>({company:companies[i],contact,platform,request:cases[i],relation:agents[i],now})

it('visar samma nätkontakt för tre bolag men separata referenser och aktörer',()=>{
  for (const [i,c] of companies.entries()) {
    const draft = networkDraft(input(i))
    for (const detail of [c.org_number,c.ediel,contact.contact_email,contact.contact_phone,cases[i].case_reference,
      i===2?'Inget ombud':'Gridex El AB']) expect(draft).toContain(detail)
    expect(draft).not.toContain(cases[(i+1)%3].case_reference)
  }
})
it('stoppar fel bolag, ombud, miljö, självrepresentation och saknade uppgifter',()=>{
  const a = input(0)
  for(const patch of [
    {request:cases[1]},{request:{...cases[0],case_reference:''}},{relation:agents[1]},
    {contact:{...contact,actor_id:'B'}},{contact:{...contact,environment:'test'}},{contact:{...contact,contact_phone:''}},
    {company:{...a.company,ediel:''}},{relation:undefined},
  ]) expect(networkDraft({...a,...patch})).toBeNull()
  expect(networkDraft({...input(2),relation:{...agents[0],company_id:'Gridex'}})).toBeNull()
})
it('stoppar avstängt, framtida och avslutat uppdrag',()=>{
  expect(networkDraft({...input(0),relation:{...agents[0],is_enabled:false}})).toBeNull()
  for (const time of [now-1,Date.parse(agents[0].valid_to)]) expect(networkDraft({...input(0),now:time})).toBeNull()
})
