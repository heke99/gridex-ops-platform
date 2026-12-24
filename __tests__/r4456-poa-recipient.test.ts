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

const sample=(rawText:string)=>createDocumentAiExtraction({companyId:'0',actorUserId:'staff',rawText})
const approve=(id:unknown,recipientConfirmed=false,reviewNotes='')=>reviewDocumentAiExtraction({
  companyId:'0',actorUserId:'reviewer',extractionId:String(id),status:'approved_for_apply',recipientConfirmed,reviewNotes})
it.each(['Ombud: Prov AB, org.nr 559000-0005','Fullmaktstagare Prov AB (559000-0005)',
  'Fullmaktstagare:\n\nProv AB (org.nr: 559000-0005)', 'Fullmaktstagare\r\nProv AB, org.nr (559000-0005)'])('identifierar %s',async block=>{
  const doc=await sample('Fullmakt\n'+block)
  expect(doc.extracted_fields).toMatchObject({recipientAssessment:'match'})
  await expect(approve(doc.id)).resolves.toMatchObject({approved_by:'reviewer'})
})
it.each(['Härmed ger jag Annat AB, org.nr: 559000-0013, fullmakt att företräda mig.',
 'Fullmaktstagare\nAnnat AB (559000-0013)', 'Fullmaktstagare Annat AB, org.nr 559000-0013'])('manuell bekräftelse upphäver inte avvikelse %s',async raw=>{
 const doc=await sample(raw)
 expect(doc.extracted_fields).toMatchObject({recipientAssessment:'mismatch'})
 await expect(approve(doc.id,true,'Kontroll')).rejects.toThrow(/fullmakt/i)
})
it.each(['Fullmakt utan angivet nummer','Fullmakt\nOmbud: Bolag AB\nKund: org.nr 559000-0005',
 'Fullmaktstagare:\nA AB (559000-0013)\nOmbud: B AB (559000-0005)'])('kräver dokumenterad kontroll av %s',async raw=>{
 const doc=await sample(raw)
 await expect(approve(doc.id,false,'Kontroll')).rejects.toThrow(/fullmakt/i)
 await expect(approve(doc.id,true,'  ')).rejects.toThrow(/fullmakt/i)
 await expect(approve(doc.id,true,'Läst sidan två')).resolves.toMatchObject({
   reviewed_by:'reviewer',reviewed_at:expect.any(String),review_notes:expect.stringMatching(/original.*Läst sidan två/i)})
})
it('kräver inte mottagarprov i vanliga avtal',async()=>{
 const doc=await sample('Elavtal\nOmbud: Anna Andersson')
 expect(doc.extracted_fields).not.toHaveProperty('recipientAssessment')
 await expect(approve(doc.id)).resolves.toMatchObject({status:'approved_for_apply'})
})

it.each(['Kund','Kunden','Kundens namn','Kunduppgifter','Uppgifter om kunden','Kundens organisationsnummer:','Kund AB'])(
  'NY.56 saknat nummer hos mottagaren följs av %s',async heading=>{
    for(const customer of ['559000-0005','559000-0013']){
      const doc=await sample('Fullmakt\nFullmaktstagare:\nOmbudsbolaget AB\n'+heading+'\nKundföretaget AB\nOrg.nr '+customer)
      expect(doc.extracted_fields).toMatchObject({recipientAssessment:'unidentified'})
      await expect(approve(doc.id)).rejects.toThrow(/fullmakt/i)
      await expect(approve(doc.id,true,'Kontroll i originalet')).resolves.toMatchObject({approved_by:'reviewer'})
    }
  })
it('NY.56 behåller en verklig avvikelse innan kundblocket',async()=>{
  const doc=await sample('Fullmaktstagare: Agent AB, org.nr 559000-0013\nKund\nBolaget AB org.nr 559000-0005')
  expect(doc.extracted_fields).toMatchObject({recipientAssessment:'mismatch'})
  await expect(approve(doc.id,true,'Kontroll')).rejects.toThrow(/fullmakt/i)
})
it('behåller namnet direkt efter mottagarrubriken och avgränsar nästa kundrad',async()=>{
  const direct=await sample('Fullmaktstagare: Kund AB org.nr 559000-0013')
  expect(direct.extracted_fields).toMatchObject({recipientAssessment:'mismatch'})
  const absent=await sample('Fullmaktstagare:\nKund\nBolaget AB org.nr 559000-0013')
  expect(absent.extracted_fields).toMatchObject({recipientAssessment:'unidentified'})
})
