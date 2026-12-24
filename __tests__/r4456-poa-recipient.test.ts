// r4456: NY.56
import {expect,it,vi} from 'vitest'
import {createDocumentAiExtraction,reviewDocumentAiExtraction} from '@/lib/customers/documentAiExtraction'

const state = vi.hoisted(()=>({docs:[] as Record<string,unknown>[],companies:['559000-0005','559000-0013','559000-0021']}))
vi.mock('@/lib/tenant/governance',()=>({requireCompanyOperationalForWrites:async()=>undefined}))
vi.mock('@/lib/supabase/service',()=>({supabaseService:{from(table:string){
  const where:Record<string,unknown>={}
  let patch:Record<string,unknown>={}
  const q={
    select:()=>q,eq:(key:string,value:unknown)=>{where[key]=value;return q},
    insert:(row:Record<string,unknown>)=>{where.id=String(state.docs.length);state.docs.push({...row,id:where.id});return q},
    update:(row:Record<string,unknown>)=>{patch=row;return q},
    maybeSingle:async()=>{
      const rows:Record<string,unknown>[]=table==='companies'?state.companies.map((org_number,i)=>({org_number,id:String(i)})):state.docs
      const row=rows.find(r=>Object.entries(where).every(([k,v])=>r[k]===v))
      return {data:row?Object.assign(row,patch):null,error:null}
    },
    single:async()=>q.maybeSingle(),
  }
  return q
}}}))
const create = (i:number,recipient:string)=>createDocumentAiExtraction({companyId:String(i),actorUserId:'staff',
  rawText:'Fullmakt\nKundens organisationsnummer: '+state.companies[i]+'\nBefullmäktigad (ombud):\nBolaget företräder kunden gentemot nätägaren.\nOrganisationsnummer: '+recipient})
it('skiljer kund från fullmaktstagare, väntar på människa även vid träff',async()=>{
  for (const [i,id] of state.companies.entries()) {
    const row=await create(i,id)
    expect(row).toMatchObject({status:'needs_review',extracted_fields:{recipientAssessment:'match'}})
    await expect(reviewDocumentAiExtraction({companyId:String(i),actorUserId:'reviewer',extractionId:String(row.id),status:'approved_for_manual_create'})).resolves.toMatchObject({reviewed_by:'reviewer'})
  }
})
it('stoppar fel bolag också vid ett direkt granskningsanrop',async()=>{
  for(const [i,id] of state.companies.entries()){
    const companyId=String((i+1)%3)
    const row=await create(Number(companyId),id)
    expect(row).toMatchObject({status:'needs_review',extracted_fields:{recipientAssessment:'mismatch'}})
    await expect(reviewDocumentAiExtraction({companyId,actorUserId:'staff',extractionId:String(row.id),status:'approved_for_apply'})).rejects.toThrow(/fullmakt/i)
  }
})

it('stoppar ett andra ombud och enbart en annan organisations identitet',async()=>{
  for (const rawText of ['Fullmakt\nOmbud: org.nr 559000-0013','Fullmaktstagare: org.nr 559000-0005\nOmbud: org.nr 559000-0013']) {
    const row=await createDocumentAiExtraction({companyId:'0',actorUserId:'staff',rawText})
    await expect(reviewDocumentAiExtraction({companyId:'0',actorUserId:'staff',extractionId:String(row.id),status:'approved_for_manual_create'})).rejects.toThrow(/fullmakt/i)
  }
})
