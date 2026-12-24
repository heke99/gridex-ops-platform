'use server'

import { supabaseService } from '@/lib/supabase/service'
import { createHash } from 'node:crypto'
import { requireCompanyOperationalActionAccess } from '@/lib/admin/guards'
import { requireOperationalCompanyId } from '@/lib/tenant/scope'
import { createSupabaseServerClient } from '@/lib/supabase/server'
import { isUuid } from '@/lib/validation/uuid'
import { propose, type Facts, type Proposal, type Selection } from '@/lib/production/proposals'
import { createProposalDraft, draftHindrance } from '@/lib/production/proposalDraft'

export type Target={companyId:string;customerId:string;pointId:string;caseId?:string}
export type State={
  options?:Pick<Facts,'events'|'consumption'|'messages'|'point'>
  proposal?:Proposal; selection?:Selection; fingerprint?:string; digest?:string; status?:string
  /** Det sparade förslag som visas. Finns bara när det kan bli ett utkast. */
  draftable?:string
  messageId?:string
}
const stale='Underlaget har ändrats. Gör om förslaget.'
const taken='Händelsen har redan ett påbörjat meddelande.'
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
    if(action==='open'||action==='draft'){
      if(!previous) return {...state,status:'Välj den händelse du har kontrollerat.'}
      // Utkastet gäller det förslag som visades, inte ett som någon annan har sparat efteråt.
      if(action==='draft'&&form.get('fingerprint')!==previous.fingerprint) return {...state,status:stale}
      selection=previous.selection
    }
    const facts=await load(selection)
    if(facts.reserved?.messageId) return {...state,messageId:facts.reserved.messageId,status:taken+' Öppna det.'}
    if(facts.reserved&&action!=='open'&&action!=='draft') return {...state,status:taken+' Visa det sparade förslaget och slutför utkastet.'}
    const proposal=propose(facts,selection)
    const digest=createHash('sha256').update(JSON.stringify(proposal)).digest('hex')
    const fingerprint=facts.fingerprint
    const hindrance=draftHindrance(facts,selection,proposal)
    if(action==='open'||action==='draft'){
      if(previous?.fingerprint!==fingerprint||previous.digest!==digest) return {...state,status:stale}
      if(action==='open') return {...state,proposal,...(hindrance?{}:{draftable:fingerprint}),status:'Senast granskade förslag'}
      const draft=await createProposalDraft(facts,selection,proposal,user.id)
      if('stop' in draft) return draft.changed?{...state,status:stale}:{...state,proposal,status:draft.stop}
      return {...state,messageId:draft.messageId,status:draft.created?'Utkastet är skapat. Inget har skickats. Öppna det och granska.':taken+' Öppna det.'}
    }
    if(action==='save'){
      if(form.get('confirm')!=='yes'||form.get('fingerprint')!==fingerprint||form.get('digest')!==digest)
        return {...state,status:stale}
      await load(selection,fingerprint,digest)
      return {...state,proposal,...(hindrance?{}:{draftable:fingerprint}),status:'Förslaget är sparat. Inget har skickats.'}
    }
    return {...state,selection,proposal,digest,fingerprint,status:'Granska förslaget och underlaget.'}
  } catch(error) {
    const message=error instanceof Error?error.message:''
    if(message.includes('production_event_already_reserved')) return {...state,status:taken+' Visa det sparade förslaget eller meddelandet i Ediel.'}
    if(action==='draft') return {...state,status:message.startsWith('Underlag saknas.')?message:
      'Utkastet kunde inte skapas. Inget har skickats. Kontrollera händelsens underlag och sändningsvägen till nätägaren, och försök igen.'}
    return {...state,status:action==='save'||(action==='open'&&state.options)?stale:message.startsWith('Underlag saknas.')?message:
      'Kontrollera behörighet, produktionspunkt, händelse och datum. Inget förslag sparades.'}
  }
}
