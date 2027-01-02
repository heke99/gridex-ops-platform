import { adminProblem } from '@/lib/admin/adminProblem'
import { edielMessageTypeLabel } from '@/lib/ediel/businessLabels'
import { mapWithConcurrency } from '@/lib/performance/mapWithConcurrency'
import Link from 'next/link'
import { requireAdminPageAccess } from '@/lib/admin/guards'
import { supplierTestStatus, agtRowApproved, withAttestedTests, type AgtApprovalRow } from '@/lib/ediel/tenant/supplierOnboarding'
import { readAttestedActorTests } from '@/lib/ediel/productionAttestation'
import { EDIEL_TRANSPORT_AGENT_RELATION } from '@/lib/ediel/tenant/transportAgentAgreement'
import { supabaseService } from '@/lib/supabase/service'
import { getOperationalCompanyScope } from '@/lib/tenant/scope'
import { stockholmDateForInstant } from '@/lib/time/stockholm'

export const dynamic = 'force-dynamic'

const pageSize = 25
const path = '/admin/ediel/anslutningsstatus'
const unavailable = () => <p role="alert">{adminProblem('GX-EDIEL-ANSLUTNINGSSTATUS-01', 'Det gick inte att läsa hela anslutningsstatusen. Försök igen.')}</p>

function testStatus(row: AgtApprovalRow) {
  if (row.attested) return 'Intygat av superadmin utan bilaga'
  if (row.needs_retest) return 'Nytt test krävs'
  if (agtRowApproved(row)) return 'Godkänt'
  if (row.portal_status === 'approved') return 'Inväntar godkännande av bevis'
  if (row.portal_status === 'under_test') return 'Test pågår'
  if (row.portal_status === 'not_approved') return 'Ej godkänt'
  return 'Status saknas'
}

async function readStatus(ids: string[]) {
  // Dessa tabeller kan bara läsas med tjänstebehörighet. Begränsa urvalet till
  // sidans behöriga bolag och lämna bevis, kontaktuppgifter och kunddata utanför.
  const [relations, tests] = await Promise.all([
    supabaseService.from('tenant_counterparty_relations')
      .select('id,company_id,environment,is_enabled,valid_from,valid_to', { count: 'exact' })
      .in('company_id', ids).eq('relation_type', EDIEL_TRANSPORT_AGENT_RELATION).order('valid_from', { ascending: false }),
    supabaseService.from('ediel_agt_readiness')
      .select('company_id,actor_role,message_family,portal_status,evidence_approved_at,needs_retest', { count: 'exact' })
      .in('company_id', ids).order('actor_role').order('message_family'),
  ])
  return { relations, tests, now: Date.now() }
}

function Notice({children}: {children: React.ReactNode}) {
  return <section className="mx-auto max-w-3xl space-y-4 p-6">
    <h1 className="text-2xl font-semibold">Anslutningsstatus för Ediel</h1>
    {children}
  </section>
}

export default async function ConnectionStatusPage({ searchParams }: { searchParams: Promise<{ sida?: string }> }) {
  const access = await requireAdminPageAccess({ allOf: ['communication.read'] })
  const platform = access.isPlatformAdmin === true
  const requested = Number((await searchParams).sida)
  const page = platform && Number.isSafeInteger(requested * pageSize) && Number.isInteger(requested) && requested > 0 ? requested : 1
  const start = (page - 1) * pageSize
  const query = () => supabaseService.from('companies').select('id,name', { count: 'exact' })
  async function companiesForReader() {
    if (platform) return query().order('name').order('id').range(start, start + pageSize - 1)
    const scope = await getOperationalCompanyScope(access.userId)
    if (!scope.companyId || access.companyId !== scope.companyId ||
      !scope.memberships.some(m => m.companyId === scope.companyId && m.status === 'active')) return null
    return query().eq('id', scope.companyId)
  }
  const companies = await companiesForReader()
  if (!companies) return <Notice><p>Välj ett bolag där du får läsa kommunikation.</p></Notice>
  if (companies.error || companies.count === null || !companies.data) return <Notice>{unavailable()}</Notice>
  const ids = companies.data.map(row => row.id)
  if (!ids.length) return <Notice><p>Inga bolag att visa. <Link href={path}>Till första sidan</Link></p></Notice>
  const { relations, tests, now } = await readStatus(ids)
  const attested = await readAttestedActorTests(ids).catch(() => null)
  const deadlines = new Map(await mapWithConcurrency(ids, 6, async id => {
    const { data, error } = await supabaseService.rpc('gridex_agent_publication_v1', { p_company_id: id })
    return [id, error ? undefined : data] as const
  }))
  if (!attested || relations.error || tests.error || relations.count !== relations.data.length || tests.count !== tests.data.length) return <Notice>{unavailable()}</Notice>
  return <section className="mx-auto max-w-4xl space-y-5 p-4 sm:p-6">
    <h1 className="text-2xl font-semibold">Anslutningsstatus för Ediel</h1>
    <p>Här visas uppdrag och aktörstest. Ett godkänt test innebär inte att bolaget har startat i produktion.</p>
    {companies.data.map(company => {
      const deadline = deadlines.get(company.id)
      const mandates = relations.data.filter(row => row.company_id === company.id)
      const approvals = withAttestedTests(tests.data.filter(row => row.company_id === company.id), attested.filter(row => row.company_id === company.id))
      return <section key={company.id} className="space-y-2 rounded-lg border p-4">
        <h2 className="text-lg font-semibold">{company.name || 'Bolag utan namn'}</h2>
        {deadline === undefined && <p role="alert">{adminProblem('GX-EDIEL-ANSLUTNINGSSTATUS-02', 'Publiceringsfristen kunde inte läsas.')}</p>}
        {deadline?.publishedOn && <p>Publicerat {deadline.publishedOn} · Sista dag {deadline.deadline} · {deadline.approved
          ? 'Godkänt' : deadline.daysLeft < 0 ? 'Tiden har gått ut' : deadline.daysLeft+' dagar kvar'}</p>}
        {platform && deadline?.taskOpen && <p><Link className="underline" href={'/admin/ediel/ombud?company='+company.id}>Följ upp bolagets aktörstest</Link></p>}
        <h3 className="font-medium">Ombudsuppdrag</h3>
        {!mandates.length && <p>Inget ombudsuppdrag registrerat.</p>}
        {mandates.map(row => {
          const status = row.valid_to && Date.parse(row.valid_to) <= now ? 'Avslutat'
            : !row.is_enabled ? 'Avstängt' : Date.parse(row.valid_from) > now ? 'Planerat' : 'Aktivt'
          return <p key={row.id}>{row.environment === 'production' ? 'Produktion' : 'Test'} · {status} · Start {stockholmDateForInstant(row.valid_from)}
            {row.valid_to && ` · Första dagen utan uppdrag ${stockholmDateForInstant(row.valid_to)}`}</p>
        })}
        <h3 className="font-medium">Aktörstest</h3>
        {supplierTestStatus(approvals).missing.map(family => <p key={family}>Elleverantör · {edielMessageTypeLabel(family)} · Teststatus saknas</p>)}
        {approvals.map(row => <p key={`${row.actor_role}-${row.message_family}`}>
          {row.actor_role === 'supplier' ? 'Elleverantör' : row.actor_role === 'esco' ? 'Energitjänsteföretag' : row.actor_role} · {edielMessageTypeLabel(row.message_family)} · {testStatus(row)}
        </p>)}
        {platform && <Link className="inline-block underline" href={`/admin/ediel/ny-elhandlare?company=${encodeURIComponent(company.id)}`}>Öppna anslutningsguiden</Link>}
      </section>
    })}
    {platform && <nav aria-label="Bolagslista" className="flex gap-4">
      {page > 1 && <Link className="underline" href={`${path}?sida=${page - 1}`}>Föregående sida</Link>}
      {start + pageSize < companies.count && <Link className="underline" href={`${path}?sida=${page + 1}`}>Nästa sida</Link>}
    </nav>}
  </section>
}
