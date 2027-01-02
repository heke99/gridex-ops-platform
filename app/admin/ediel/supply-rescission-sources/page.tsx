import { adminProblem } from '@/lib/admin/adminProblem'
import {requireAdminPageAccess} from '@/lib/admin/guards'
import {createSupabaseServerClient} from '@/lib/supabase/server'
import {listWaitingSupplyRescissions} from '@/lib/ediel/production/supplyRescissionOperation'
import {prodatRulePackEdition} from '@/lib/ediel/rulebook/prodatRulePackEdition'
import SupplyRescissionWorkspace,{type RescissionChoice} from './workspace'
import DisconnectionAssessmentForms,{type DisconnectionChoice} from './disconnection-form'
export const dynamic='force-dynamic'
export default async function SupplyRescissionSourcesPage({searchParams}:{searchParams:Promise<{artifactId?:string}>}){
 const readPermissions=['communication.read','contracts.read','metering.read'],access=await requireAdminPageAccess({allOf:readPermissions})
 if(!access.companyId||!readPermissions.every(p=>access.permissions.includes(p)))return <main className="p-6"><h1 className="text-xl font-semibold">Hävningsunderlag</h1><p>Välj ett bolag där du får läsa kommunikation, avtal och anläggningar.</p></main>
 const db=await createSupabaseServerClient(),companyId=access.companyId,edition=prodatRulePackEdition()
 const [periods,packs]=await Promise.all([
  db.from('customer_supply_periods').select('id,customer_id,contract_id,customer_contract_id,metering_point_id,source_message_id,start_date').eq('company_id',companyId).in('status',['active','confirmed_by_grid_owner']).is('market_end_at',null).is('source_end_message_id',null).order('start_date',{ascending:false}).limit(100),
  db.from('ediel_rule_packs').select('id').eq('family','PRODAT').eq('market','electricity').eq('status','active').eq('guide_version',edition.guideVersion).eq('guide_revision',edition.guideRevision),
 ])
 const pointIds=[...new Set((periods.data??[]).map(p=>p.metering_point_id).filter((id):id is string=>Boolean(id)))],sourceIds=[...new Set((periods.data??[]).map(p=>p.source_message_id).filter((id):id is string=>Boolean(id)))]
 const [points,sources]=await Promise.all([
  pointIds.length?db.from('metering_points').select('id,ediel_metering_point_id').eq('company_id',companyId).in('id',pointIds):Promise.resolve({data:[],error:null}),
  sourceIds.length?db.from('ediel_messages').select('id,environment').eq('company_id',companyId).in('id',sourceIds):Promise.resolve({data:[],error:null}),
 ])
 if(periods.error||packs.error||points.error||sources.error)return <main className="p-6"><h1 className="text-xl font-semibold">Hävningsunderlag</h1><p role="alert">{adminProblem('GX-EDIEL-SUPPLY-RESCISSION-SOURCES-01', 'Bolagets leveransperioder och aktuella källprofiler kunde inte läsas.')}</p></main>
 // Sista leveransdag i en redan registrerad hävning föreslås i prövningen.
 const contractIds=[...new Set((periods.data??[]).map(p=>p.contract_id??p.customer_contract_id).filter((id):id is string=>Boolean(id)))]
 const [terminations,waiting]=await Promise.all([
  contractIds.length?db.from('customer_contract_events').select('customer_contract_id,metadata').eq('company_id',companyId).eq('event_type','supplier_termination_withdrawal').in('customer_contract_id',contractIds):Promise.resolve({data:[]}),
  listWaitingSupplyRescissions({companyId,actorUserId:access.userId}).catch(()=>null),
 ])
 const supplyEndOn=(contractId:string)=>{const facts=(terminations.data??[]).find(e=>e.customer_contract_id===contractId)?.metadata as Record<string,unknown>|null|undefined;return facts?.termination_kind==='rescission'&&typeof facts.supplyEndOn==='string'?facts.supplyEndOn:null}
 const choices:RescissionChoice[]=[],disconnectionChoices:DisconnectionChoice[]=[]
 for(const p of periods.data??[]){const point=points.data?.find(mp=>mp.id===p.metering_point_id),source=sources.data?.find(m=>m.id===p.source_message_id);if(!point?.ediel_metering_point_id||!source||!['test','production'].includes(source.environment))continue
  for(const pack of packs.data??[])choices.push({periodId:p.id,rulePackId:pack.id,environment:source.environment as 'test'|'production',label:`${point.ediel_metering_point_id} · ${p.start_date} · ${source.environment==='production'?'produktion':'test'}`})
  // C01–C08: prövningen gäller samma kund, avtal och anläggning som hävningens mandat.
  const contractId=p.contract_id??p.customer_contract_id
  if(contractId&&p.customer_id&&!disconnectionChoices.some(c=>c.key===`${p.customer_id}:${contractId}:${point.id}`))disconnectionChoices.push({key:`${p.customer_id}:${contractId}:${point.id}`,customerId:p.customer_id,contractId,meteringPointId:point.id,label:`${point.ediel_metering_point_id} · ${p.start_date}`,supplyEndOn:supplyEndOn(contractId)})
 }
 const params=await searchParams,writePermissions=['communication.write','contracts.read','metering.write']
 return <main className="mx-auto max-w-4xl p-4 sm:p-6"><h1 className="mb-2 text-2xl font-semibold">Hävningsunderlag</h1><p className="mb-6">Arkivera ett rättsligt original för hävning av bolagets egen leverans. En annan behörig granskare måste styrka det. Från den 1 januari 2027 ska det ske samma dag som avtalet hävs. När underlaget godkänns anmäls hävningen direkt. Leveransen avslutas först av ett svar från nätägaren.</p><SupplyRescissionWorkspace waiting={waiting} choices={choices} initialArtifactId={params.artifactId??''} userId={access.userId} canArchive={writePermissions.every(p=>access.permissions.includes(p))} canReview={[...writePermissions,'ediel.supply_rescission.review'].every(p=>access.permissions.includes(p))} canQueue={writePermissions.every(p=>access.permissions.includes(p))} canSendLate={writePermissions.every(p=>access.permissions.includes(p))&&['communication.send','ediel.send'].some(p=>access.permissions.includes(p))}/>{['contracts.write','customers.read'].every(p=>access.permissions.includes(p))&&<div className="mt-10"><DisconnectionAssessmentForms choices={disconnectionChoices}/></div>}</main>
}
