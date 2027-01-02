import { adminProblem } from '@/lib/admin/adminProblem'
import Link from 'next/link'
import { Publication } from './publication'
import { Evidence } from './evidence'
import { HandoverFollowup } from './HandoverFollowup'
import AdminHeader from '@/components/admin/AdminHeader'
import { requirePlatformAdminAccess } from '@/lib/admin/guards'
import { EDIEL_TRANSPORT_AGENT_RELATION } from '@/lib/ediel/tenant/transportAgentAgreement'
import { supabaseService } from '@/lib/supabase/service'
import { tenantDb } from '@/lib/supabase/tenantDb'
import { addCalendarDays, currentStockholmCalendarDate, stockholmDateForInstant } from '@/lib/time/stockholm'
import { getCompanyStatusCopy } from '@/lib/tenant/governance'
import { COMPANY_LIFECYCLE_TRANSITIONS } from '@/lib/tenant/lifecycle'
import { isUuid } from '@/lib/validation/uuid'
import { closeAgentMandateAction, createTransportAgentAction, saveAgentMandateAction, saveTransportAgentAgreementAction, setTransportAgentStatusAction } from './actions'

export const dynamic = 'force-dynamic'

type Relation = {
  id: string
  environment: string
  counterparty_actor_id: string
  is_enabled: boolean
  valid_from: string
  valid_to: string | null
  agent_notice_on: string | null
  agent_handover: string | null
  processing_reference: string | null
  mandate_functions: string | null
  edi_agreement_reference: string | null
  edi_agreement_signed_on: string | null
  mandate_roles: string[] | null
  mandate_scope: string | null
  svk_approved_on: string | null
  svk_approval_reference: string | null
}

const input = 'mt-1 block w-full rounded border border-slate-400 p-2'

function CompanyDecision({ status }: { status?: string | null }) {
  if (!status || !Object.hasOwn(COMPANY_LIFECYCLE_TRANSITIONS, status)) {
    return <p role="alert">{adminProblem('GX-EDIEL-OMBUD-01', 'Bolagets status kunde inte läsas. Ladda om sidan.')}</p>
  }
  const closed = status === 'closed'
  return (
    <section className="space-y-1 rounded border border-slate-300 p-4 text-sm">
      <h2 className="font-semibold">
        {closed ? 'Bolaget är stängt' : status === 'active' ? 'Bolaget är aktivt' : `Bolagets status · ${getCompanyStatusCopy(status).label}`}
      </h2>
      {closed
        ? <p>En separat stängning är registrerad. Nya kundärenden kan inte öppnas. Historiken finns kvar.</p>
        : <p>En superadministratör beslutar separat om stängning av bolaget. Ett avslutat ombudsuppdrag stänger inte bolaget.</p>}
      {closed && <p>Kontrollera vem som kan slutföra sena mätvärden. Ett tidigare läsbeslut för mätvärdesarkivet räcker inte när bolaget är stängt.</p>}
      {status === 'active' && <p>Bolaget kan skapa egna ärenden också efter att uppdraget har upphört.</p>}
    </section>
  )
}

type ScopedSelect = ReturnType<ReturnType<typeof supabaseService.from>['select']>

export default async function OmbudPage({ searchParams }: { searchParams: Promise<{ company?: string; status?: string; message?: string }> }) {
  const context = await requirePlatformAdminAccess()
  const params = await searchParams
  const requested = typeof params.company === 'string' && isUuid(params.company) ? params.company : null
  const companyId = requested ?? context.companyId ?? null

  const companies = await supabaseService.from('companies').select('id,name,status').order('name', { ascending: true }).limit(500)
  const options = [...(companies.data ?? [])]
  if (companyId && !companies.error && !options.some(company => company.id === companyId)) {
    const selected = await tenantDb(companyId).unscoped().from('companies').select('id,name,status').eq('id', companyId).maybeSingle()
    if (selected.data) options.push(selected.data)
  }
  const companyStatus = options.find(company => company.id === companyId)?.status
  const [relations, roles, actors, activation] = companyId
    ? await Promise.all([
        supabaseService.from('tenant_counterparty_relations')
          .select('id,environment,counterparty_actor_id,is_enabled,valid_from,valid_to,agent_notice_on,agent_handover,processing_reference,mandate_functions,edi_agreement_reference,edi_agreement_signed_on,mandate_roles,mandate_scope,svk_approved_on,svk_approval_reference')
          .eq('company_id', companyId).eq('relation_type', EDIEL_TRANSPORT_AGENT_RELATION).order('valid_from', { ascending: false }),
        tenantDb(companyId).from('tenant_actor_roles').select('environment,role_code') as ScopedSelect,
        supabaseService.from('platform_actor_identifiers').select('actor_id,identifier_value').eq('identifier_type', 'EdielId').order('identifier_value').limit(2000),
        supabaseService.rpc('gridex_admin_agent_activation_actor_v1', { p_actor_user_id: context.userId }),
      ])
    : [null, null, null, null]
  const today = currentStockholmCalendarDate()
  const rows = (relations?.data ?? []) as Relation[]
  const rolesByEnv = new Map<string, string[]>()
  for (const row of (roles?.data ?? []) as Array<{ environment: string; role_code: string }>) {
    const list = rolesByEnv.get(row.environment) ?? []
    if (!list.includes(row.role_code.toUpperCase())) list.push(row.role_code.toUpperCase())
    rolesByEnv.set(row.environment, list)
  }
  const ediel = new Map(((actors?.data ?? []) as Array<{ actor_id: string; identifier_value: string }>).map((a) => [a.actor_id, a.identifier_value]))
  const readError = relations?.error || roles?.error || actors?.error

  return (
    <main className="mx-auto max-w-5xl space-y-6 p-4 sm:p-6">
      <AdminHeader workspaceMode="platform" title="Ediel-ombud och avtal" subtitle="Ombud får bara agera med EDI-avtal, mandat per roll och Svk-godkännande. Varje ändring av ombudsstatus kräver ny AGT." />
      {params.message && (
        <p role={params.status === 'error' ? 'alert' : 'status'} className={params.status === 'error' ? 'rounded bg-red-50 p-3 text-red-800' : 'rounded bg-emerald-50 p-3 text-emerald-800'}>{params.message}</p>
      )}
      <form method="get" action="/admin/ediel/ombud" className="flex flex-wrap items-end gap-3">
        <label className="min-w-0 grow text-sm">Bolag
          <select name="company" defaultValue={companyId ?? ''} className={input}>
            <option value="">Välj bolag</option>
            {options.map((c) => <option key={c.id} value={c.id}>{c.name ?? c.id}</option>)}
          </select>
        </label>
        <button type="submit" className="rounded bg-slate-900 px-4 py-2 text-white">Visa</button>
      </form>
      {!companyId && <p>Välj ett bolag.</p>}
      {companyId && <CompanyDecision status={companyStatus} />}
      {companyId && <Publication company={companyId}/>}
      {readError && <p role="alert">{adminProblem('GX-EDIEL-OMBUD-02', 'Ombudsuppgifterna kunde inte läsas.')}</p>}

      {companyId && rows.map((relation) => {
        const validTo = relation.valid_to ? stockholmDateForInstant(relation.valid_to) : ''
        const ended = !!validTo && validTo <= today
        const envRoles = rolesByEnv.get(relation.environment) ?? []
        return (
          <article key={relation.id} className="space-y-3 rounded border border-slate-300 p-4">
            <h2 className="font-semibold">Ombud {ediel.get(relation.counterparty_actor_id) ?? relation.counterparty_actor_id} · {relation.environment === 'production' ? 'produktion' : 'test'} · {ended ? 'avslutat' : !relation.is_enabled ? 'inaktivt' : companyStatus === 'active' ? 'aktivt' : 'registrerat'}</h2>
            <p className="text-sm">Start {stockholmDateForInstant(relation.valid_from)} · {validTo ? `Första dagen utan uppdrag ${validTo}` : 'Inget slut angivet'}</p>
            <Link className="block underline" href={'/admin/ediel/ny-elhandlare?'+new URLSearchParams({
              company:companyId, environment:relation.environment, step:'Uppdrag och bevis',
            })}>Tillbaka till anslutningsguiden</Link>
            <Evidence company={companyId} relation={relation.id} start={stockholmDateForInstant(relation.valid_from)} enabled={relation.is_enabled}
              mandate={relation} allowed={activation?.error ? null : activation?.data === true} />
            <form action={saveTransportAgentAgreementAction} className="grid gap-3 sm:grid-cols-2">
              <input type="hidden" name="company_id" value={companyId} />
              <input type="hidden" name="relation_id" value={relation.id} />
              <label className="text-sm">EDI-avtal (referens)<input name="edi_agreement_reference" defaultValue={relation.edi_agreement_reference ?? ''} maxLength={200} className={input} /></label>
              <label className="text-sm">EDI-avtal undertecknat<input type="date" name="edi_agreement_signed_on" defaultValue={relation.edi_agreement_signed_on ?? ''} className={input} /></label>
              <fieldset className="text-sm sm:col-span-2"><legend>Mandat per roll</legend>
                {envRoles.length ? envRoles.map((role) => (
                  <label key={role} className="mr-4 inline-flex items-center gap-1"><input type="checkbox" name="mandate_roles" value={role} defaultChecked={(relation.mandate_roles ?? []).includes(role)} />{role}</label>
                )) : <span>Bolaget har inga marknadsroller i miljön.</span>}
              </fieldset>
              <label className="text-sm sm:col-span-2">Mandatets omfattning<textarea name="mandate_scope" defaultValue={relation.mandate_scope ?? ''} maxLength={1000} className={input} /></label>
              <div className="sm:col-span-2"><button type="submit" className="rounded bg-slate-900 px-4 py-2 text-white">Spara avtal</button></div>
            </form>
            <form action={saveAgentMandateAction} className="grid gap-3 sm:grid-cols-2">
              <input type="hidden" name="company_id" value={companyId} />
              <input type="hidden" name="relation_id" value={relation.id} />
              <label className="text-sm">Biträdesavtal (referens)
                <input name="processing_reference" defaultValue={relation.processing_reference ?? ''} className={input} />
              </label>
              <input type="hidden" name="valid_to" value={validTo} />
              <label className="text-sm sm:col-span-2">Funktioner som ingår i uppdraget
                <textarea name="mandate_functions" defaultValue={relation.mandate_functions ?? ''} className={input} />
              </label>
              <div><button type="submit" className="rounded bg-slate-900 px-4 py-2 text-white">Spara uppdrag</button></div>
            </form>
            {relation.agent_notice_on ? (
              <section className="rounded bg-slate-50 p-3 text-sm">
                <h3 className="font-semibold">{ended ? 'Uppdraget har upphört' : `Uppdraget avslutas efter ${addCalendarDays(validTo, -1)}`}</h3>
                <p>Varsel lämnat {relation.agent_notice_on} · Sista uppdragsdag {addCalendarDays(validTo, -1)}</p>
                <p>Överlämning av öppna ärenden – {relation.agent_handover}</p>
                <HandoverFollowup company={companyId} relation={relation.id} actor={context.userId} />
              </section>
            ) : !ended && (
              <details className="rounded border border-slate-300 p-3">
                <summary className="cursor-pointer font-semibold">Avsluta uppdrag</summary>
                <form action={closeAgentMandateAction} className="mt-3 grid gap-3 text-sm sm:grid-cols-2">
                  <input type="hidden" name="company_id" value={companyId} />
                  <input type="hidden" name="relation_id" value={relation.id} />
                  <label>Varsel lämnat<input required type="date" name="agent_notice_on" className={input} /></label>
                  <label>Sista uppdragsdag (svensk tid)<input required type="date" name="last_day" className={input} /></label>
                  <label className="sm:col-span-2">Överlämning av öppna ärenden
                    <span className="block">Ange referens till överlämningen eller att öppna ärenden saknas. Undvik kunduppgifter.</span>
                    <textarea required name="agent_handover" className={input} />
                  </label>
                  <p className="sm:col-span-2">Detta avslutar bara ombudsuppdraget. Kontrollera uppgifterna innan du sparar. Avslutet kan inte ändras här. Inget varsel skickas.</p>
                  <div><button type="submit" className="rounded bg-red-800 px-4 py-2 text-white">Registrera avslut</button></div>
                </form>
              </details>
            )}
            {relation.is_enabled && (
              <form action={setTransportAgentStatusAction} className="flex flex-wrap items-end gap-3">
                <input type="hidden" name="company_id" value={companyId} />
                <input type="hidden" name="relation_id" value={relation.id} />
                <input type="hidden" name="enabled" value="false" />
                <label className="min-w-0 grow text-sm">Skäl<input required name="reason" maxLength={1000} className={input} /></label>
                <button type="submit" className="rounded border border-slate-900 px-4 py-2">Avaktivera ombudet (kräver ny AGT)</button>
              </form>
            )}
          </article>
        )
      })}

      {companyId && (
        <section aria-labelledby="nytt" className="space-y-3 rounded border border-dashed border-slate-400 p-4">
          <h2 id="nytt" className="font-semibold">Registrera ombud</h2>
          <form action={createTransportAgentAction} className="grid gap-3 sm:grid-cols-3">
            <input type="hidden" name="company_id" value={companyId} />
            <label className="text-sm">Miljö
              <select name="environment" defaultValue="test" className={input}><option value="test">Test</option><option value="production">Produktion</option></select>
            </label>
            <label className="text-sm">Ombud (Ediel-id)
              <select required name="counterparty_actor_id" className={input} defaultValue="">
                <option value="">Välj aktör</option>
                {[...ediel.entries()].map(([actorId, id]) => <option key={actorId} value={actorId}>{id}</option>)}
              </select>
            </label>
            <label className="text-sm">Giltig från<input required type="date" name="valid_from" className={input} /></label>
            <div className="sm:col-span-3"><button type="submit" className="rounded bg-slate-900 px-4 py-2 text-white">Registrera inaktivt ombud</button></div>
          </form>
        </section>
      )}
    </main>
  )
}
