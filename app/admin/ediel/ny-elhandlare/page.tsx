import AdminHeader from '@/components/admin/AdminHeader'
import { requirePlatformAdminAccess } from '@/lib/admin/guards'
import { EDIEL_TRANSPORT_AGENT_RELATION } from '@/lib/ediel/tenant/transportAgentAgreement'
import { onboardingChecklist, onboardingNextStep, type OnboardingState } from '@/lib/ediel/tenant/supplierOnboarding'
import { supabaseService } from '@/lib/supabase/service'
import { tenantDb } from '@/lib/supabase/tenantDb'
import { isUuid } from '@/lib/validation/uuid'
import { onboardSupplierAction } from './actions'

export const dynamic = 'force-dynamic'

const input = 'mt-1 block w-full rounded border border-slate-400 p-2'
const ROLES = ['electricity_supplier', 'energy_service_company']

type Env = 'test' | 'production'

async function loadState(companyId: string, environment: Env): Promise<{ state: OnboardingState; readError: boolean }> {
  const db = tenantDb(companyId)
  // tenantDb applies company_id = companyId to every read below.
  const scoped = (table: string, columns: string) =>
    db.from(table).select(columns) as ReturnType<ReturnType<typeof supabaseService.from>['select']>
  const [profile, identifiers, roles, relation, brp, agt] = await Promise.all([
    scoped('tenant_ediel_profiles', 'is_enabled').eq('environment', environment).is('valid_to', null).maybeSingle(),
    scoped('tenant_actor_identifiers', 'identifier_type,identifier_value').eq('environment', environment).is('valid_to', null),
    scoped('tenant_actor_roles', 'role_code').eq('environment', environment).is('valid_to', null),
    scoped('tenant_counterparty_relations', 'counterparty_actor_id,is_enabled,edi_agreement_reference,mandate_roles,svk_approved_on,svk_approval_reference')
      .eq('environment', environment).eq('relation_type', EDIEL_TRANSPORT_AGENT_RELATION).is('valid_to', null)
      .order('valid_from', { ascending: false }).limit(1).maybeSingle(),
    scoped('ediel_brp_settings', 'brp_ediel_id').eq('environment', environment).eq('is_active', true).limit(1).maybeSingle(),
    scoped('ediel_agt_readiness', 'readiness_status,needs_retest'),
  ])
  const agentId = (relation.data as { counterparty_actor_id?: string } | null)?.counterparty_actor_id ?? null
  const [routes, certificates, peers] = agentId
    ? await Promise.all([
        supabaseService.from('platform_actor_routes').select('id').eq('actor_id', agentId).eq('environment', environment).eq('is_verified', true),
        supabaseService.from('platform_actor_certificates').select('status').eq('actor_id', agentId).in('status', ['valid', 'expires_soon']).limit(1),
        supabaseService.from('tenant_counterparty_relations').select('company_id').eq('counterparty_actor_id', agentId).eq('environment', environment)
          .eq('relation_type', EDIEL_TRANSPORT_AGENT_RELATION).is('valid_to', null).limit(500),
      ])
    : [null, null, null]
  const peerIds = [...new Set(((peers?.data ?? []) as Array<{ company_id: string }>).map((row) => row.company_id))]
  const peerAgt = peerIds.length
    ? await supabaseService.from('ediel_agt_readiness').select('company_id,readiness_status,needs_retest').in('company_id', peerIds)
    : null
  const passedPeers = new Set<string>()
  const failedPeers = new Set<string>()
  for (const row of (peerAgt?.data ?? []) as Array<{ company_id: string; readiness_status: string; needs_retest: boolean }>) {
    if (!row.needs_retest && ['approved', 'passed', 'ready'].includes(row.readiness_status)) passedPeers.add(row.company_id)
    else failedPeers.add(row.company_id)
  }
  const readError = Boolean(profile.error || identifiers.error || roles.error || relation.error || brp.error || agt.error
    || routes?.error || certificates?.error || peers?.error || peerAgt?.error)
  return {
    readError,
    state: {
      profile: (profile.data as { is_enabled: boolean } | null) ?? null,
      identifiers: (identifiers.data ?? []) as OnboardingState['identifiers'],
      roles: ((roles.data ?? []) as Array<{ role_code: string }>).map((row) => row.role_code),
      relation: (relation.data as OnboardingState['relation']) ?? null,
      brp: (brp.data as { brp_ediel_id: string } | null) ?? null,
      agentVerifiedRoutes: (routes?.data ?? []).length,
      agentTrusted: (certificates?.data ?? []).length > 0,
      agt: (agt.data ?? []) as OnboardingState['agt'],
      trialRunCompanies: [...passedPeers].filter((id) => !failedPeers.has(id)).length,
    },
  }
}

export default async function NyElhandlarePage({ searchParams }: { searchParams: Promise<{ company?: string; environment?: string; status?: string; message?: string }> }) {
  await requirePlatformAdminAccess()
  const params = await searchParams
  const companyId = typeof params.company === 'string' && isUuid(params.company) ? params.company : null
  const environment: Env = params.environment === 'production' ? 'production' : 'test'

  const [companies, actors] = await Promise.all([
    supabaseService.from('companies').select('id,name').order('name', { ascending: true }).limit(500),
    supabaseService.from('platform_actor_identifiers').select('actor_id,identifier_value').eq('identifier_type', 'EdielId').order('identifier_value').limit(2000),
  ])
  const actorOptions = (actors.data ?? []) as Array<{ actor_id: string; identifier_value: string }>
  const loaded = companyId ? await loadState(companyId, environment) : null
  const items = loaded ? onboardingChecklist(loaded.state) : []
  const next = onboardingNextStep(items)
  const onboarded = Boolean(loaded?.state.profile)

  return (
    <main className="mx-auto max-w-5xl space-y-6 p-4 sm:p-6">
      <AdminHeader title="Ny elhandlare bakom ombud" subtitle="Registrera identitet, roller, ombudsrelation, BRP och förmågor i ett steg. Allt skapas avstängt; go-live sker per bolag via grindarna." />
      {params.message && (
        <p role={params.status === 'error' ? 'alert' : 'status'} className={params.status === 'error' ? 'rounded bg-red-50 p-3 text-red-800' : 'rounded bg-emerald-50 p-3 text-emerald-800'}>{params.message}</p>
      )}
      <form method="get" action="/admin/ediel/ny-elhandlare" className="flex flex-wrap items-end gap-3">
        <label className="min-w-0 grow text-sm">Bolag
          <select name="company" defaultValue={companyId ?? ''} className={input}>
            <option value="">Välj bolag</option>
            {((companies.data ?? []) as Array<{ id: string; name: string | null }>).map((c) => <option key={c.id} value={c.id}>{c.name ?? c.id}</option>)}
          </select>
        </label>
        <label className="text-sm">Miljö
          <select name="environment" defaultValue={environment} className={input}><option value="test">Test</option><option value="production">Produktion</option></select>
        </label>
        <button type="submit" className="rounded bg-slate-900 px-4 py-2 text-white">Visa</button>
      </form>
      {!companyId && <p>Välj ett bolag.</p>}
      {loaded?.readError && <p role="alert">Bolagets Ediel-uppgifter kunde inte läsas helt; checklistan kan visa punkter som ej klara.</p>}

      {companyId && (
        <section aria-labelledby="checklista" className="space-y-2 rounded border border-slate-300 p-4">
          <h2 id="checklista" className="font-semibold">Checklista</h2>
          <ol className="list-decimal space-y-1 pl-6 text-sm">
            {items.map((item) => (
              <li key={item.key}>
                <span className={item.done ? 'text-emerald-800' : 'text-slate-900'}>{item.done ? 'Klar' : 'Ej klar'}: {item.label}</span>
                {item.detail ? <span className="text-slate-600"> ({item.detail})</span> : null}
              </li>
            ))}
          </ol>
          {next && <p className="text-sm">Nästa steg: {next.label}. AGT och ombudets aktivering görs på sidorna AGT och Ediel-ombud.</p>}
        </section>
      )}

      {companyId && !onboarded && (
        <section aria-labelledby="registrera" className="space-y-3 rounded border border-dashed border-slate-400 p-4">
          <h2 id="registrera" className="font-semibold">Registrera elhandlaren</h2>
          <form action={onboardSupplierAction} className="grid gap-3 sm:grid-cols-2">
            <input type="hidden" name="company_id" value={companyId} />
            <input type="hidden" name="environment" value={environment} />
            <label className="text-sm">Giltig från<input required type="date" name="valid_from" className={input} /></label>
            <label className="text-sm">Elhandlarens aktör (Ediel-id)
              <select required name="actor_id" defaultValue="" className={input}>
                <option value="">Välj aktör</option>
                {actorOptions.map((a) => <option key={a.actor_id} value={a.actor_id}>{a.identifier_value}</option>)}
              </select>
            </label>
            <fieldset className="text-sm sm:col-span-2"><legend>Roller (blir också ombudets mandat)</legend>
              {ROLES.map((role) => <label key={role} className="mr-4 inline-flex items-center gap-1"><input type="checkbox" name="roles" value={role} defaultChecked={role === 'electricity_supplier'} />{role}</label>)}
            </fieldset>
            <label className="text-sm">Ombud (Ediel-id)
              <select required name="agent_actor_id" defaultValue="" className={input}>
                <option value="">Välj ombud</option>
                {actorOptions.map((a) => <option key={a.actor_id} value={a.actor_id}>{a.identifier_value}</option>)}
              </select>
            </label>
            <label className="text-sm">EDI-avtal (referens)<input required name="edi_agreement_reference" maxLength={200} className={input} /></label>
            <label className="text-sm">EDI-avtal undertecknat<input required type="date" name="edi_agreement_signed_on" className={input} /></label>
            <label className="text-sm">Mandatets omfattning<input name="mandate_scope" maxLength={1000} className={input} /></label>
            <label className="text-sm">Svk-anmälan godkänd<input required type="date" name="svk_approved_on" className={input} /></label>
            <label className="text-sm">Svk-kvitto (referens)<input required name="svk_approval_reference" maxLength={200} className={input} /></label>
            <label className="text-sm">BRP Ediel-id<input required name="brp_ediel_id" pattern="[0-9]{5}" className={input} /></label>
            <label className="text-sm">BRP namn<input required name="brp_name" className={input} /></label>
            <label className="text-sm">BRP e-post<input type="email" name="brp_email" className={input} /></label>
            <label className="text-sm">Bolagsadministratör att bjuda in (e-post, valfritt)<input type="email" name="member_email" className={input} /></label>
            <div className="sm:col-span-2"><button type="submit" className="rounded bg-slate-900 px-4 py-2 text-white">Registrera (avstängt)</button></div>
          </form>
        </section>
      )}
    </main>
  )
}
