// r4456: PM.02, PM.08, NY.63
import { expect, it } from 'vitest'
import { propose, type Facts } from '@/lib/production/proposals'

const facts: Facts = { companyId:'A', customerId:'C', point:'P', pointId:'mp', siteId:'site', now:'2027-01-02T09:00:00Z',
  fingerprint:'a'.repeat(64), brp:'12345', events:[], messages:[], consumption:[], previous:null }
it.each(['A','B','C'])('plans only for the selected company %s',companyId=>{
  const own = {...facts,companyId}
  expect(propose(own,{kind:'other',date:'2027-03-01'})).toMatchObject({code:'Z03L',date:'2027-03-01',deadline:'2027-02-15'})
  expect(propose(own,{kind:'move',date:'2027-03-01'}).code).toBe('Z03LK')
  expect(propose(own,{kind:'obligation',date:'2027-03-01'}).code).toBe('Z09D')
  expect(()=>propose({...own,brp:null},{kind:'other',date:'2027-03-01'})).toThrow()
  const basis = {companyId,customerId:'C',pointId:'P',siteId:'site',meteringPointId:'mp',eventId:'signed',eventKind:'signed',
    status:'authorized',environment:'production',brpEdielId:'12345',contractId:'contract',sourceReference:'ref',gridArea:'TES',boundaryAt:'2027-02-28T23:00:00Z'}
  const choice = {kind:'signed',origin:'obligation'}
  expect(propose({...own,basis},choice)).toMatchObject({code:'Z09D',date:'2027-03-01'})
  for (const patch of [{companyId:'foreign'},{customerId:'other'},{siteId:'elsewhere'},{meteringPointId:'unknown'},{environment:'test'},{status:'held'}])
    expect(()=>propose({...own,basis:{...basis,...patch}},choice)).toThrow()
})

it('requires the same linked cancellation, supplier end and day before requesting customer contact',()=>{
  const selected={kind:'cancel',date:'2027-01-02',consumption:'C',supply:'s',end:'end',cancel:'cancel'}
  const messages=[{id:'s',reference:'s',code:'Z05L',point:'C',day:selected.date,supply:'s'},
    {id:'end',reference:'end',code:'Z05L',point:'P',day:selected.date,supply:'s'},
    {id:'cancel',reference:'end',code:'Z05C',point:'P',day:selected.date,supply:'s'}]
  const source={...facts,messages,consumption:['C']}
  expect(propose(source,selected)).toMatchObject({code:'Inget meddelande',task:expect.stringContaining('Kontakta kunden')})
  for(const patch of [{date:'2027-01-03'},{supply:'end'},{consumption:'P'},{end:'other'}])
    expect(()=>propose(source,{...selected,...patch})).toThrow()
  expect(()=>propose({...source,messages:messages.map(m=>m.id==='cancel'?{...m,reference:'other'}:m)},selected)).toThrow()
})

it('proposes an ordinary change only for the authorized event, BRP, point and notice period',()=>{
  const basis={companyId:'A',customerId:'C',pointId:'P',siteId:'site',meteringPointId:'mp',eventId:'event',environment:'production',
    status:'authorized',gridArea:'TES',effectiveAt:'2027-03-01T00:00:00+01:00',brpActorId:'actor',brpEdielId:'12345',
    registryGroundId:'ground',registrySha256:'a'.repeat(64),sourceDigest:'b'.repeat(64)}
  expect(propose({...facts,basis},{kind:'event'})).toMatchObject({code:'Z09B',date:'2027-03-01',brp:'12345'})
  expect(()=>propose({...facts,basis,now:'2027-03-10T09:00:00Z'},{kind:'event'})).toThrow()
})

it('uses the exact Z04D object and its approved BRP before proposing an immediate change',()=>{
  const basis={companyId:'A',customerId:'C',pointId:'P',siteId:'site',meteringPointId:'mp',eventId:'event',environment:'production',
    status:'authorized',gridArea:'TES',effectiveAt:'2027-01-02T00:00:00+01:00',brpActorId:'actor',brpEdielId:'12345',
    legalReceiverId:'91100',legalActorId:'legal',supplySourceMessageId:'original',supplyPeriodId:'period',supplyStateVersion:1,identityAgency:'9',
    registryGroundId:'ground',registrySha256:'a'.repeat(64),sourceDigest:'b'.repeat(64)}
  const snapshot={...basis,qualified:true,basisKind:'exact_source_point',periodId:'period',sourceMessageId:'original',
    initialSourceMessageId:'original',marketStateVersion:1,dsoEdielId:'91100',at:basis.effectiveAt,marketStartAt:basis.effectiveAt,
    sourceObjects:[{li:'line',point:'P',gridArea:'TES',identityAgency:'9',start:'202701020000',reason:'Z70'}]}
  const input={...facts,basis,snapshot,reportedBrp:'54321',receivedAt:'2027-01-02T07:00:00Z'}
  expect(propose(input,{kind:'event'})).toMatchObject({code:'Z09B',date:'2027-01-02',task:expect.stringContaining('omgående')})
  expect(propose({...input,reportedBrp:'12345'},{kind:'event'}).code).toBe('Inget meddelande')
  expect(()=>propose({...input,snapshot:{...snapshot,periodId:'other'}},{kind:'event'})).toThrow()
})
