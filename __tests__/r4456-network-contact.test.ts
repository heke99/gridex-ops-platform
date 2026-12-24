// r4456: NY.56
import {expect,it} from 'vitest'
import {networkDraft} from '@/lib/ediel/tenant/networkDraft'

const companies = ['A','B','Gridex'].map((id,i)=>({
  id,name:id,org_number:'000000-000'+i,production_ediel_id:['11001','11002','21660'][i],
}))
const contacts = companies.map(({id})=>({company_id:id,recipient_type:'Nätföretag',contact_name:id,contact_email:id+'@example.test'}))
const agents = companies.slice(0,2).map(({id})=>({company_id:id,ediel:'21660'}))
it('använder bolagets eget id och egen kontakt även när ombudet är gemensamt',()=>{
  for (const [i,c] of companies.entries()) {
    const draft = networkDraft(c,contacts[i],agents[i])
    expect(draft).toContain(c.org_number)
    expect(draft).toContain(c.production_ediel_id)
    expect(draft).toContain(contacts[i].contact_email)
    expect(draft).toContain(i===2?'Inget ombud':'Gridex El AB')
  }
})
it('stoppar fel bolag, mottagare, ombud, självrepresentation och saknat Ediel-id',()=>{
  const [a,,g] = companies
  expect(networkDraft(a,contacts[1],agents[0])).toBeNull()
  expect(networkDraft(a,{...contacts[0],recipient_type:'Annan'},agents[0])).toBeNull()
  expect(networkDraft(a,contacts[0],agents[1])).toBeNull()
  expect(networkDraft(g,contacts[2],{company_id:g.id,ediel:'21660'})).toBeNull()
  expect(networkDraft({...a,production_ediel_id:''},contacts[0],agents[0])).toBeNull()
})
