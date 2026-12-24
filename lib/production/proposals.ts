import { addCalendarDays, strictIsoDate } from '@/lib/time/stockholm'
import { stockholmDatum } from '@/lib/ediel/rules/tid'
import type { ProductionContractBasis } from '@/lib/ediel/production/contractSource'
import type { BrpChangeBasis } from '@/lib/ediel/production/brpChangeSource'
import { planProductionNotice } from './noticePlan'
import { planRecipientChange } from './recipientChange'
import { planZ09D } from './z09dPlan'
import { planProductionBrp } from './z09bPlan'

export type Selection = Record<string,string>
export type Facts = {
  companyId:string; customerId:string; siteId:string; pointId:string; point:string; now:string; fingerprint:string
  snapshot?:{periodId?:string;sourceObjects?:{reason?:string;start?:string}[]; marketStartAt?:string}
  reportedBrp?:string; receivedAt?:string; switchStart?:boolean
  events:{id:string; kind:string; day:string}[]; basis?:Record<string,unknown>; brp:string|null
  messages:{id:string; code:string; reference:string; point:string; day:string; supply:string}[]; consumption:string[]
  previous:{selection:Selection; fingerprint:string; digest:string}|null
  /** Händelsen har ett påbörjat meddelande. Finns bara när just det sparade valet läses. */
  reserved?:{messageId:string|null}
}
export type Proposal = {code:string; date:string; reason:string; deadline?:string; brp?:string; task?:string}
function need(text:string):never { throw new Error('Underlag saknas. '+text) }
function day(stamp:string) {return strictIsoDate(stamp.slice(0,4)+'-'+stamp.slice(4,6)+'-'+stamp.slice(6,8))}
export function propose(f:Facts, s:Selection):Proposal {
  const scope={companyId:f.companyId,customerId:f.customerId,productionId:f.point}
  const today=stockholmDatum(f.now)
  if (['other','move','connection','obligation'].includes(s.kind)) {
    const source=s.kind as 'other'|'move'|'connection'|'obligation'
    if (!f.brp || !/^\d{5}$/.test(f.brp)) need('Kontrollera godkänd balansansvarig för området på startdagen.')
    const [n]=planProductionNotice(scope,{...scope,kind:'start',source,date:s.date,productionBrp:f.brp})
    if (n.code==='Z03C') need('Kontrollera startorsaken.')
    if (s.date<today || ('deadline' in n && n.deadline<today)) need('Startdatum eller anmälningsfrist har passerat.')
    const reason={other:'Byte från annan mottagare',move:'Inflyttning',connection:'Ny anslutning',obligation:'Mottagningsplikt'}[source]
    return {code:n.code,date:s.date,reason,brp:n.brp,...('deadline' in n?{deadline:n.deadline}:{})}
  }
  if (s.kind==='cancel') {
    const find=(id:string,code:string,point:string)=>f.messages.find(m=>m.id===id&&m.code===code&&m.point===point)
    const supply=find(s.supply,'Z05L',s.consumption), end=find(s.end,'Z05L',f.point), cancel=find(s.cancel,'Z05C',f.point)
    if (!supply || !end || !cancel || end.supply!==supply.id || cancel.supply!==supply.id || supply.day!==s.date || end.day!==s.date || cancel.day!==s.date || !f.consumption.includes(s.consumption) || !end.reference || end.reference!==cancel.reference)
      need('Kontrollera uttag, båda avsluten och återtagets originalreferens.')
    const date=strictIsoDate(s.date)
    const result=planRecipientChange({...scope,consumptionId:s.consumption},{source:'obligation',keepProduction:true,
      consumption:{...scope,code:'Z05L',date,point:s.consumption,reference:supply.reference},
      production:{...scope,code:'Z05L',date,point:f.point,reference:end.reference},
      cancellation:{...scope,code:'Z05C',date,point:f.point,reference:cancel.reference}})
    if (result.production!=='review' || !('contactCustomer' in result) || !result.contactCustomer)
      need('Kontrollera åtagandet och det nya avtalet.')
    return {code:'Inget meddelande',date,reason:'Avslutet återtogs men åtagandet upphör utan nytt avtal.',task:'Kontakta kunden om fortsatt mottagning.'}
  }
  const b=f.basis
  if (!b || b.status!=='authorized' || b.environment!=='production' || b.companyId!==f.companyId || b.customerId!==f.customerId ||
      b.meteringPointId!==f.pointId || b.pointId!==f.point || b.siteId!==f.siteId || b.eventId!==s.kind)
    need('Kontrollera händelsens original, anläggning och balansansvarig.')
  if (!b.eventKind) {
    const basis=b as unknown as BrpChangeBasis
    const event={...scope,eventId:s.kind,environment:'production' as const}
    const line=f.snapshot?.sourceObjects?.[0]
    const initial=line?.reason==='Z70' && Date.parse(f.snapshot?.marketStartAt??'')===Date.parse(basis.effectiveAt)
    const result=planProductionBrp(event,basis,initial
      ? {...event,kind:'Z04D',snapshot:f.snapshot,messageId:basis.supplySourceMessageId,
        reportedBrp:f.reportedBrp??'',start:line.start??'',receivedAt:f.receivedAt??''}
      : f.switchStart?{...event,kind:'supplier_switch',snapshot:f.snapshot}:{...event,kind:'ordinary'},f.now)
    if(result.status==='unchanged') return {code:'Inget meddelande',date:day(line!.start!),reason:'Samma balansansvarig i Z04D och registret.'}
    if (result.status!=='proposed') need('Kontrollera tidsfristen och eventuellt undantag för bytet.')
    return {code:result.code,date:day(result.fields['216']),brp:basis.brpEdielId,reason:initial?'Avvikande balansansvarig i Z04D':f.switchStart?'Byte vid leveransstart':'Ordinarie byte av balansansvarig',
      ...(initial?{task:'Granska bytet omgående.'}:{}),
      ...('deadline' in result?{deadline:result.deadline}:{})}
  }
  const basis=b as unknown as ProductionContractBasis
  const boundary=new Date(Date.parse(basis.boundaryAt)+3600000).toISOString().slice(0,10)
  const origin=s.origin as 'Z03L'|'Z03LK'|'Z09D'|'obligation'|'resumed_obligation'
  if (basis.eventKind==='ceased' && (origin==='obligation'||origin==='resumed_obligation'||!['yes','no'].includes(s.z05l)||!['yes','no'].includes(s.supplies)))
    need('Kontrollera tidigare anmälan, Z05L och fortsatt uttagsleverans.')
  const result=planZ09D({...scope,contractId:basis.contractId},basis.eventKind==='signed'
    ? {basis,kind:'start',date:boundary,origin}
    : {basis,kind:'end',lastDay:addCalendarDays(boundary,-1),origin:origin as 'Z03L'|'Z03LK'|'Z09D',receivedZ05L:s.z05l==='yes',suppliesConsumption:s.supplies==='yes'},today)
  if(result.status==='wait') need('Pröva avslutet från '+result.until+'.')
  if(result.status==='review') need('Fristen har passerat. Utred datumet.')
  if(result.status==='omit') return {code:'Inget meddelande',date:boundary,reason:result.reason==='z05l'?'Z05L har tagits emot.':'Starten är redan anmäld.'}
  return {code:'Z09D',date:boundary,deadline:result.deadline,brp:result.fields['262'],reason:basis.eventKind==='signed'?'Produktionsavtal börjar gälla':'Första dagen utan produktionsavtal'}
}
