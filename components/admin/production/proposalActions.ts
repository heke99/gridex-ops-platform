'use server'

import { supabaseService } from '@/lib/supabase/service'
import { createHash } from 'node:crypto'
import { requireCompanyOperationalActionAccess } from '@/lib/admin/guards'
import { requireOperationalCompanyId } from '@/lib/tenant/scope'
import { createSupabaseServerClient } from '@/lib/supabase/server'
import { isUuid } from '@/lib/validation/uuid'
import { propose, type Facts, type Proposal, type Selection } from '@/lib/production/proposals'

export type Target={companyId:string;customerId:string;pointId:string;caseId?:string}
export type State={
  options?:Pick<Facts,'events'|'consumption'|'messages'|'point'>
  proposal?:Proposal; selection?:Selection; fingerprint?:string; digest?:string; status?:string
}
const stale='Underlaget har ändrats. Gör om förslaget.'
export async function reviewProductionProposal(t:Target,_previous:State,form:FormData):Promise<State> {
  const {companyId,customerId,pointId,caseId}=t
  if (![companyId,customerId,pointId].every(isUuid) || (caseId!==undefined&&!isUuid(caseId))) throw Error('production_scope_invalid')
  const access=await requireCompanyOperationalActionAccess(companyId,{allOf:['customers.read','communication.write','cases.write']})
  if (access.companyId!==companyId || await requireOperationalCompanyId(access.userId)!==companyId) throw Error('production_scope_invalid')
  const client=await createSupabaseServerClient()
  const {data:{user}}=await client.auth.getUser()
  if (!user || user.id!==access.userId) throw Error('production_operator_required')
  const load=async(selection:Selection,expected?:string,digest?:string)=>{
    const trusted=Boolean(expected || isUuid(selection.kind))
    const rpcClient=trusted?supabaseService:client
    const {data,error}=await rpcClient.rpc('gridex_production_proposal_v1' as never,{p_company:companyId,p_customer:customerId,p_point:pointId,
      p_writer:trusted?user.id:null,p_case:caseId??null,p_choice:selection,p_expected:expected??null,p_digest:digest??null} as never)
    if(error || !data) throw Error(error?.message??'production_source_missing')
    return data as Facts
  }
  const action=form.get('action')
  const state:State={}
  try {
    let selection:Selection={}
    for(const key of ['kind','origin','supplies','z05l','date','consumption','supply','end','cancel']){
      const value=form.get(key)
      if (typeof value==='string' && value) selection[key]=value
    }
    const original=await load({})
    const {events,messages,consumption,point,previous}=original
    state.options={events,messages,consumption,point}
    if(action==='open'){
      if(!previous) return {...state,status:'Välj den händelse du har kontrollerat.'}
      selection=previous.selection
    }
    const facts=await load(selection)
    const proposal=propose(facts,selection)
    const digest=createHash('sha256').update(JSON.stringify(proposal)).digest('hex')
    const fingerprint=facts.fingerprint
    if(action==='open'){
      return previous?.fingerprint===fingerprint && previous.digest===digest
        ? {...state,proposal,status:'Senast granskade förslag'} : {...state,status:stale}
    }
    if(action==='save'){
      if(form.get('confirm')!=='yes'||form.get('fingerprint')!==fingerprint||form.get('digest')!==digest)
        return {...state,status:stale}
      await load(selection,fingerprint,digest)
      return {...state,proposal,status:'Förslaget är sparat. Inget har skickats.'}
    }
    return {...state,selection,proposal,digest,fingerprint,status:'Granska förslaget och underlaget.'}
  } catch(error) {
    const message=error instanceof Error?error.message:''
    return {...state,status:action==='save'||(action==='open'&&state.options)?stale:message.startsWith('Underlag saknas.')?message:
      'Kontrollera behörighet, produktionspunkt, händelse och datum. Inget förslag sparades.'}
  }
}
