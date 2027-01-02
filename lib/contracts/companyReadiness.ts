import 'server-only'
import { tenantSelect } from '@/lib/supabase/tenantQuery'

/** De fem bolagsvillkor som databasen kräver innan ett avtal får tas i bruk (gridex_validate_contract_readiness_v2). */
export type CompanyGoLiveRow = Record<'has_actor_setting' | 'has_brp' | 'has_prodat_route' | 'has_utilts_route' | 'has_sender_identity', boolean | null>
export type CompanyGap = { key: string; text: string; wait?: true; link?: { href: string; label: string } }

const SUPPORT = 'Plattformens support gör det här. Hör av dig dit.'

/** Länkarna går till sidor som bara plattformens administratörer kan öppna. Bolagets personal får i stället veta vem som gör det. */
export function companyGoLiveGaps(companyId: string, row: CompanyGoLiveRow | null, platformAdmin: boolean): CompanyGap[] {
  const gap = (key: string, text: string, href: string, label: string): CompanyGap =>
    platformAdmin ? { key, text, link: { href, label } } : { key, text: `${text} ${SUPPORT}` }
  const approval = `/admin/platform/go-live/${companyId}#godkann-for-produktion-rubrik`
  const company = `/admin/companies/${companyId}`
  const gaps: CompanyGap[] = []
  if (!row?.has_actor_setting) gaps.push(gap('actor', 'Bolagets uppgifter för produktion är inte registrerade.', `${company}#ediel-actor`, 'Fyll i bolagets uppgifter'))
  if (!row?.has_brp) gaps.push(gap('balance', 'Balansansvarig för produktion saknas.', `${company}#brp`, 'Ange balansansvarig'))
  if (!row?.has_prodat_route) gaps.push(gap('approval', 'Bolaget behöver godkännas för produktion först.', approval, 'Godkänn bolaget för produktion'))
  // Bolaget är godkänt, men vägen för mätvärden är inte öppnad ännu. Systemet öppnar den.
  else if (!row.has_utilts_route) {
    gaps.push({ key: 'metering', wait: true, text: `Vägarna för mätvärden öppnas just nu. Vänta några minuter och läs om sidan. ${platformAdmin ? 'Öppnas de inte, kontrollera bolagets godkännande.' : 'Hör av dig till plattformens support om det inte ändras.'}`,
      ...(platformAdmin ? { link: { href: approval, label: 'Visa bolagets godkännande' } } : {}) })
  }
  if (!row?.has_sender_identity) gaps.push(gap('sender', 'Bolagets avsändare för e-post är inte bekräftad.', `${company}#email-domänverifiering`, 'Bekräfta avsändaren'))
  return gaps
}

/** null betyder att läget inte gick att läsa. Då stoppas inget här, eftersom databasen kontrollerar samma sak vid trycket. */
export async function readCompanyGoLiveGaps(companyId: string, platformAdmin: boolean): Promise<CompanyGap[] | null> {
  const { data, error } = await tenantSelect(companyId, 'platform_go_live_readiness_v',
    'has_actor_setting,has_brp,has_prodat_route,has_utilts_route,has_sender_identity').maybeSingle()
  return error ? null : companyGoLiveGaps(companyId, data as unknown as CompanyGoLiveRow | null, platformAdmin)
}
