import { adminProblem } from '@/lib/admin/adminProblem'
import {supabaseService} from '@/lib/supabase/service'
import { agentMandateCurrent, agentMandateGaps, type AgentMandate } from '@/lib/ediel/tenant/transportAgentAgreement'
import {completeHandoverAction,saveEvidenceAction,saveStartNoticeAction,setTransportAgentStatusAction} from './actions'

const shared = {
  agent_edi_reference:'Ombudets EDI-avtal',agent_edi_signed_on:'Avtalsdatum',
  svk_approval_reference:'Svenska kraftnäts godkännande',svk_approved_on:'Godkänt den',
}
const local = {
  notice_reference:'Anmälan av ombud och ansvarsområde',assignment_reference:'Uppdragsavtal',
  assignment_signed_on:'Uppdragsavtal undertecknat',processing_signed_on:'Biträdesavtal undertecknat',
}
const input = 'mt-1 block w-full rounded border p-2'
type Props = {
  company: string
  relation: string
  start: string
  enabled: boolean
  mandate: AgentMandate & { valid_from: string; valid_to: string | null }
  allowed: boolean | null
}

export async function Evidence({company,relation,start,enabled,mandate,allowed}: Props) {
  const {data,error} = await supabaseService.rpc('gridex_admin_agent_evidence_v1',{p_company_id:company,p_relation_id:relation})
  if (error || !Array.isArray(data?.gaps)) return <p role="alert">Det gick inte att läsa bevisen för uppdraget.</p>
  // Före aktiveringen finns Svk-beslutet på det gemensamma beviset.
  const gaps = data.gaps.length ? data.gaps : agentMandateGaps({
    ...mandate, svk_approved_on: data.svk_approved_on, svk_approval_reference: data.svk_approval_reference,
  })
  const valid = agentMandateCurrent(mandate)
  const task = await supabaseService.rpc('gridex_current_agent_handover_v1',{p_company_id:company,p_relation_id:relation})
  const keys = <><input type="hidden" name="company_id" value={company}/><input type="hidden" name="relation_id" value={relation}/></>
  return <>
    {task.error && <p role="alert">{adminProblem('GX-EDIEL-D102', 'Överlämningsuppgiften kunde inte läsas.')}</p>}
    {task.data && <form action={completeHandoverAction} className="space-y-2 rounded border p-3">
      {keys}<h3>Överlämning · öppna ärenden</h3>
      <ul>{task.data.open_case_ids.map((id:string)=><li key={id}><input type="hidden" name="case_id" value={id}/>{id}</li>)}</ul>
      {!task.data.open_case_ids.length && <p>Inga öppna ärenden.</p>}
      {task.data.can_complete ? <button className="rounded border p-2">Bekräfta genomförd överlämning</button>
        : <p>Kontrollera listan på nytt när uppdraget har upphört. Då kan du kvittera överlämningen.</p>}
    </form>}
    <p>{gaps.length ? 'Saknas för uppdraget · '+gaps.join(', ') : 'Bevisen är registrerade.'}</p>
    <p>Kontrollera även bolagets eget aktörstest för varje meddelandetyp.</p>
    {!enabled && !gaps.length && (allowed === null
      ? <p role="alert">Det gick inte att kontrollera behörigheten för aktivering.</p>
      : !allowed ? <p>Bara en superadmin får aktivera ombudet.</p>
      : !valid ? <p>Ombudet kan bara aktiveras under uppdragets giltighetstid.</p>
      : <form action={setTransportAgentStatusAction} className="flex flex-wrap items-end gap-3">
          {keys}
          <input type="hidden" name="enabled" value="true" />
          <label className="min-w-0 grow text-sm">Skäl för aktivering<input required name="reason" maxLength={1000} className={input}/></label>
          <button type="submit" className="rounded border border-slate-900 px-4 py-2">Aktivera ombudet (kräver ny AGT)</button>
        </form>
    )}
    <form action={saveStartNoticeAction} className="grid gap-3 sm:grid-cols-2">
      {keys}
      <label>Start anmäld den<input required className={input} name="notice_on" type="date" defaultValue={data.notice_on??''}/></label>
      <label>Bytesdag<input disabled={enabled} className={input} name="start_on" type="date" defaultValue={start}/></label>
      <button className="rounded border p-2">Spara startanmälan</button>
    </form>
    {[shared,local].map(fields=><details key={fields===shared?'agent':'company'}>
      <summary>{fields===shared?'Gemensamma bevis för ombudet · gäller alla dess uppdrag':'Bolagets egna bevis'}</summary>
      <form action={saveEvidenceAction} className="grid gap-3 p-3 sm:grid-cols-2">
        {keys}
        <input type="hidden" name="scope" value={fields===shared?'agent':'company'}/>
        {Object.entries(fields).map(([field,label])=><label key={field}>{label}
          <input name={field} type={field.endsWith('_on')?'date':'text'} className={input} defaultValue={data[field]??''}/>
        </label>)}
        <button className="rounded border p-2">{fields===shared?'Spara för alla ombudets uppdrag':'Spara för bolaget'}</button>
      </form>
    </details>)}
  </>
}
