import Link from 'next/link'
import { notFound } from 'next/navigation'
import { z } from 'zod'
import { requirePlatformAdminAccess } from '@/lib/admin/guards'
import { createSupabaseServerClient } from '@/lib/supabase/server'
import { supabaseService } from '@/lib/supabase/service'
import { getCompanyStatusCopy } from '@/lib/tenant/governance'
import { canTransitionCompanyStatus } from '@/lib/tenant/lifecycle'

export const dynamic = 'force-dynamic'

const companySchema = z.object({
  id: z.uuid(),
  name: z.string(),
  status: z.enum(['onboarding', 'active', 'paused', 'suspended', 'archived', 'pending_deletion', 'closed', 'deleted_test_only']),
})

const readinessSchema = z.object({
  tenant_id: z.uuid(),
  status: companySchema.shape.status,
  ready: z.boolean(),
  evaluated_at: z.iso.datetime({ offset: true }),
  source: z.literal('canonical_runtime_v2'),
  blocking_reasons: z.array(z.object({ code: z.string() })),
})

// Only fixed messages from the activation gate are suitable for this page.
const blockerMessages = new Map<string, string>([
  ['tenant_lifecycle_not_active', 'Bolagets lifecycle-status tillåter inte aktivering.'],
  ['tenant_missing_legal_entity', 'Juridiskt namn eller organisationsnummer saknas.'],
  ['tenant_missing_admin', 'Aktiv bolagsadministratör saknas.'],
  ['tenant_missing_external_reference', 'Extern tenantreferens saknas.'],
  ['tenant_missing_required_scopes', 'Aktiv API-klient med obligatoriska website_sales-scopes saknas.'],
  ['tenant_missing_contract_channel', 'Försäljningskanal för hemsida/API saknas.'],
  ['tenant_missing_customer_communication', 'Kund- eller supportadress saknas.'],
  ['tenant_website_not_ready', 'Publicerade avtal kan inte visas för tenantens webbflöde.'],
  ['tenant_applications_not_ready', 'Tenantens ansökningsflöde kan inte ta emot nya avtal.'],
  ['tenant_legal_profile_not_ready', 'Juridisk profil är inte komplett.'],
  ['tenant_documents_not_ready', 'Dokumentflödet är inte production-ready.'],
  ['tenant_customer_operations_not_ready', 'Kundoperationsflödet är inte production-ready.'],
  ['tenant_ediel_go_live_not_ready', 'Ediel go-live readiness är inte klar.'],
])

const evaluatedAtFormat = new Intl.DateTimeFormat('sv-SE', {
  dateStyle: 'medium',
  timeStyle: 'medium',
  timeZone: 'Europe/Stockholm',
})

async function readActivation(company: z.infer<typeof companySchema>) {
  try {
    const { data, error } = await supabaseService.rpc('gridex_tenant_activation_readiness', { p_company_id: company.id })
    if (error) return null

    const result = readinessSchema.safeParse(data)
    if (!result.success) return null
    const readiness = result.data
    if (readiness.tenant_id !== company.id || readiness.status !== company.status ||
        readiness.ready !== (readiness.blocking_reasons.length === 0) ||
        !Number.isFinite(Date.parse(readiness.evaluated_at))) return null

    return readiness
  } catch {
    return null
  }
}

function ActivationUnavailable() {
  return (
    <div className="rounded-2xl border border-amber-200 bg-amber-50 p-4 text-sm text-amber-950">
      <h2 className="font-semibold">Aktiveringsberedskapen kunde inte verifieras</h2>
      <p className="mt-1">Ladda om sidan för att försöka igen.</p>
    </div>
  )
}

function ActivationAssessment({ readiness }: { readiness: z.infer<typeof readinessSchema> }) {
  const blockers = [...new Set(readiness.blocking_reasons.map(({ code }) =>
    blockerMessages.get(code) ?? 'Ytterligare aktiveringskrav behöver granskas.',
  ))]
  return (
    <section className="space-y-3 rounded-2xl border border-slate-200 bg-white p-5" aria-labelledby="activation-result">
      <h2 id="activation-result" className="font-semibold text-slate-950">
        {readiness.ready ? 'Aktiveringskraven är uppfyllda' : 'Aktivering är blockerad'}
      </h2>
      {blockers.length ? (
        <ul className="list-disc space-y-1 pl-5 text-sm text-slate-800">
          {blockers.map(message => <li key={message}>{message}</li>)}
        </ul>
      ) : null}
      <p className="text-sm text-slate-700">
        Bedömd <time dateTime={readiness.evaluated_at}>{evaluatedAtFormat.format(new Date(readiness.evaluated_at))}</time> (svensk tid).
        {' '}Aktiveringen gör en ny bedömning när du skickar åtgärden.
      </p>
    </section>
  )
}

export default async function CompanyActivationPage({ params }: { params: Promise<{ companyId: string }> }) {
  await requirePlatformAdminAccess()
  const { companyId } = await params
  if (!z.uuid().safeParse(companyId).success) notFound()
  const id = companyId.toLowerCase()
  const supabase = await createSupabaseServerClient()
  const { data, error } = await supabase.from('companies').select('id,name,status').eq('id', id).maybeSingle()
  if (!error && data === null) notFound()

  const result = companySchema.safeParse(data)
  const company = !error && result.success && result.data.id === id ? result.data : null
  const terminal = company?.status === 'closed' || company?.status === 'deleted_test_only'
  const eligible = company && company.status !== 'active' && canTransitionCompanyStatus(company.status, 'active')
  const readiness = eligible ? await readActivation(company) : null

  return (
    <div className="mx-auto max-w-3xl space-y-5 p-4 sm:p-6">
      <Link href="/admin/companies" className="text-sm font-semibold text-emerald-800 underline">Till bolagslistan</Link>
      <header>
        <h1 className="text-2xl font-semibold text-slate-950">Aktiveringsberedskap</h1>
        {company ? <p className="mt-1 text-sm text-slate-700">{company.name} · {getCompanyStatusCopy(company.status).label}</p> : null}
      </header>
      {readiness ? <ActivationAssessment readiness={readiness} /> : company && !eligible ? (
        <p className="rounded-2xl border border-slate-200 bg-white p-4 text-sm text-slate-800">
          {terminal ? 'Bolaget är terminalt stängt.' : 'Aktivering är inte aktuell för bolagets status.'}
        </p>
      ) : <ActivationUnavailable />}
    </div>
  )
}
