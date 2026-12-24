// r4456: NY.66, PF.13, PB.06, GD3, NY.61, GD4, GD5, GD6
import { expect, it } from 'vitest'
import { calculateCompensation, type CompensationInput } from '@/lib/production/compensation'
import { productionPriceModelSchema } from '@/lib/production/priceModel'
import type { QuarterSharing } from '@/lib/production/sharedProduction'

function part(share: string, kwh: string, id='out') {
  return { caseId:'case', share, hold:null as string | null, outputs:[{pointId:id,reviewId:'review',valueId:'value',share,kwh}] }
}
function period(values: [string, QuarterSharing?][], compensateUnused=false, day='2027-01-02') {
  const at = (n:number) => new Date(Date.parse(day+'T00:00:00+01:00')+900000*n).toISOString()
  const model = productionPriceModelSchema.parse({name:'Prov',kind:'fixed',adjustmentOrePerKwh:'0',monthlyFeeSekExVat:'0',
    fixedOrePerKwh:'50',negativePrice:'floor_zero',sharedUnusedCompensated:compensateUnused})
  const input:CompensationInput = {
    firstDay:day,lastDay:day,models:[{id:'m',sequence:1,validFrom:'2026-01-01',model}],spotPrices:[],confirmedFeeVatPercent:null,
    vatStatuses:[{id:'vat',sequence:1,validFrom:'2026-01-01',status:'exempt',vatNumber:null,registeredForOtherBusiness:false,
      statedAt:'2026-01-01',statedBy:'Test',decisionDate:null,decisionRef:null,createdAt:''}],
    intervals:Array.from({length:96},(_,i)=>({start:at(i),end:at(i+1),kwh:values[i]?.[0]??'0',sharing:values[i]?.[1]})),
  }
  return input
}

it('stämmer av uppmätt, delad och köpt el i samma fakturarad',()=>{
  const result = calculateCompensation(period([['120',part('0.5','80')],['140']]))
  expect(result).toMatchObject({invoiceable:true,amountSekIncVat:100,lines:[{totalKwh:'260',sharedKwh:'60',kwh:'200'}]})
})

it('flyttar inget mellan kvartar och tillämpar kundens avtal vid oanvänd andel',()=>{
  const values: [string,QuarterSharing][] = [['2',part('0.5','0.25')],['2',part('0.5','4')]]
  expect(calculateCompensation(period(values))).toMatchObject({amountSekIncVat:1,lines:[{kwh:'2',sharedKwh:'2',unusedSharedKwh:'0.75'}]})
  expect(calculateCompensation(period(values,true))).toMatchObject({amountSekIncVat:1.38,lines:[{kwh:'2.75',sharedKwh:'1.25',unusedSharedKwh:'0.75'}]})
})

it('tillämpar taket per mottagare och kvart',()=>{
  const first=part('0.6','1'), second=part('0.4','10','other')
  const share={...first,share:'1',outputs:[...first.outputs,{...second.outputs[0],valueId:'other',reviewId:'other'}]}
  expect(calculateCompensation(period([['10',share]],true))).toMatchObject({amountSekIncVat:2.5,lines:[{kwh:'5',sharedKwh:'5'}]})
})

it('låter en hel delning ge noll med oförändrade mätvärden',()=>{
  const data = period([['2',part('1','2')]])
  expect(calculateCompensation(data)).toMatchObject({amountSekIncVat:0,invoiceable:true,lines:[{kwh:'0',sharedKwh:'2'}]})
  expect(data.intervals[0].kwh).toBe('2')
})
it('behåller delade kWh exakt tills beloppet avrundas',()=>{
  expect(calculateCompensation(period([['0.000001',part('0.000001','1')]])).lines[0]).toMatchObject({
    sharedKwh:'0.000000000001',kwh:'0.000000999999',
  })
})
it.each(['hold','missing','out-of-range','mismatch','duplicate','no-value','negative','early','incomplete','unreviewed'])('stoppar %s',scenario=>{
  const share=part('0.5','1')
  if(scenario==='hold') share.hold='missing'
  if(scenario==='missing') share.outputs[0].share=''
  if(scenario==='out-of-range') share.share=share.outputs[0].share='1.1'
  if(scenario==='mismatch') share.share='0.4'
  if(scenario==='duplicate') { share.outputs.push({...share.outputs[0]}); share.share='1' }
  if(scenario==='no-value') share.outputs[0].valueId=''
  if(scenario==='negative') share.outputs[0].kwh='-2'
  if(scenario==='unreviewed') share.outputs[0].reviewId=''
  if(scenario==='incomplete') share.outputs=[]
  expect(calculateCompensation(period([['2',share]],false,scenario==='early'?'2026-12-30':undefined)))
    .toMatchObject({invoiceable:false,amountSekIncVat:null,holds:[{code:'sharing_review'}]})
})

it('avrundar inte andelen per kvart vid olika spotpriser',()=>{
  const data = period([['2',part('0.5','2')],['2']])
  data.models = [{...data.models[0],model:productionPriceModelSchema.parse({name:'Kvart',kind:'quarter_hour',
    adjustmentOrePerKwh:'0',monthlyFeeSekExVat:'0',negativePrice:'floor_zero'})}]
  data.spotPrices = data.intervals.map((row,i)=>({start:row.start,orePerKwh:i?'10':'40'}))
  expect(calculateCompensation(data)).toMatchObject({amountSekIncVat:0.6,lines:[{averageOrePerKwh:'20',totalKwh:'4',sharedKwh:'1',kwh:'3'}]})
})

it('avvisar ett icke avslutande bråk i formatet för uppmätta kWh',async()=>{
  const { kwhText } = await import('@/lib/production/sharedProduction')
  expect(()=>kwhText({numerator:BigInt(1),denominator:BigInt(3)})).toThrow()
})

it('visar uppmätt och delad mängd på fakturan men lämnar mottagarens mätvärden utanför',async()=>{
  const React = await import('react')
  const {renderToStaticMarkup} = await import('react-dom/server')
  const {default:Document} = await import('@/components/admin/customers/SelfBillingDocument')
  const {vi} = await import('vitest')
  const result = calculateCompensation(period([['120',part('0.5','80')],['140']]))
  const party = {name:'Test',street:'Test',postalCode:'00000',city:'Test',country:'SE'}
  vi.stubGlobal('React',React)
  try {
    const html = renderToStaticMarkup(React.createElement(Document,{document:{
      ...result,id:'a',companyId:'c',customerId:'u',statementId:'s',supplyPeriodId:'p',number:'S-1',originalNumber:null,
      issuedOn:'2027-01-03',kind:'invoice',heading:'Elproduktion',firstDay:'2027-01-02',lastDay:'2027-01-02',electronic:false,
      objectionUntil:null,objectionInstructions:null,approvalMethod:'explicit',approvalInstructions:'Granska',
      seller:{...party,vatNumber:null},buyer:party,point:{facilityId:'point',gridArea:'grid',priceArea:'SE1'},
      totalKwh:'260',sharedKwh:'60',unusedSharedKwh:'0',amountOre:'10000',vatOre:'0',totalOre:'10000',kwh:'200',feeOre:'0',feeVatOre:'0',
    }}))
    expect(html).toContain('Inmatat 260 kWh')
    expect(html).toContain('Delad el utan ersättning 60 kWh')
    expect(html).toContain('200 kWh')
    expect(html).toContain('Totalt 260 kWh, varav 60 kWh utan ersättning')
    expect(html).not.toContain('80 kWh')
  } finally {vi.unstubAllGlobals()}
})

it('pekar ut den dag som saknar verifierad andel',()=>{
  const data = period([])
  data.lastDay = '2027-01-03'
  const shift = (timestamp:string) => new Date(Date.parse(timestamp)+86400000).toISOString()
  data.intervals = [...data.intervals,...data.intervals.map(value=>({
    ...value,start:shift(value.start),end:shift(value.end),sharing:{hold:'sharing_review'},
  }))]
  expect(calculateCompensation(data).holds).toEqual([{code:'sharing_review',day:'2027-01-03'}])
})

it('drar av anmäld andel för annan elhandlare utan att ange okänd förbrukning',()=>{
  const external:QuarterSharing = {caseId:'case',hold:null,share:'0.3',
    outputs:[{external:true,share:'0.3',reviewId:'r',pointId:'ext'}]}
  for(const rows of [[external,part('0.5','2')],[part('0.5','2'),external]]) {
    const data=rows.map(s=>['10',s] as [string,QuarterSharing])
    const result=calculateCompensation(period(data))
    expect(result).toMatchObject({invoiceable:true,amountSekIncVat:6,lines:[{kwh:'12',totalKwh:'20',sharedKwh:'8'}]})
    expect(result.lines[0]).not.toHaveProperty('unusedSharedKwh')
    expect(calculateCompensation(period(data,true))).toMatchObject({invoiceable:false,holds:[{code:'sharing_review'}]})
  }
})

it('kräver prövning, unika mottagare och entydigt underlag även för externa par',()=>{
  const out={external:true as const,share:'0.25',reviewId:'r',pointId:'ext'}
  for(const other of [{...out,pointId:'p'},{...out,reviewId:'r2'},{...out,pointId:'p',reviewId:''},
      {...out,pointId:'p',reviewId:'r2',kwh:'1'}]) {
    const share={caseId:'case',hold:null,share:'0.5',outputs:[out,other]}
    expect(calculateCompensation(period([['10',share as QuarterSharing]]))).toMatchObject({invoiceable:false,holds:[{code:'sharing_review'}]})
  }
})
