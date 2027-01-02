import { adminProblem } from '@/lib/admin/adminProblem'
import { selfBillingRpc, type Configuration } from '@/lib/production/selfBilling'
import SelfBillingFields, { selfBillingFormClass } from '@/components/admin/production/company/SelfBillingFields'
import { stockholmDateForInstant } from '@/lib/time/stockholm'
import { saveSelfBillingSettingsAction } from './self-billing-actions'

export default async function SelfBillingSettings({companyId,actorUserId}:{companyId:string;actorUserId:string}) {
  const config = await selfBillingRpc<Configuration>('ediel_read_self_billing_v1',{p_company_id:companyId,p_actor_user_id:actorUserId}).catch(()=>null)
  if (!config) return <p role="alert">{adminProblem('GX-COMPANIES-D32', 'Villkoren för självfakturering kunde inte läsas.')}</p>
  const s = config.settings
  return <section id="self-billing" className="space-y-3 rounded-3xl border border-slate-200 bg-white p-6 text-sm shadow-sm">
    <h2 className="text-lg font-bold">Självfakturering av elproduktion</h2>
    <p>Texten gäller både mottagningsvillkoren och produktionsavtalet. Kundens medgivande och nummerserie registreras på kundkortet.</p>
    <form action={saveSelfBillingSettingsAction} className={selfBillingFormClass}>
      <input type="hidden" name="company_id" value={companyId}/>
      <SelfBillingFields settings={s} today={stockholmDateForInstant(new Date())}/>
      <button className="rounded-xl bg-emerald-700 px-4 py-2 font-semibold text-white">Spara ny version</button>
    </form>
  </section>
}
