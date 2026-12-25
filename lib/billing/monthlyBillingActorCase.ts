import { createDashboardAlert, resolveDashboardAlert } from '@/lib/analytics/alerts'
import { tenantDb } from '@/lib/supabase/tenantDb'

// Ärendet när automationskontot nekas månadskörningen för ett bolag. Det visas på bolagets
// fakturasida, finns högst en gång per bolag och stängs när körningen får starta igen.

const SOURCE = 'monthly_billing'
const ALERT_TYPE = 'monthly_billing_actor_forbidden'

export const ACTOR_FORBIDDEN_MESSAGE = 'Automationskontot saknar behörighet till bolaget. Ett ärende finns på fakturasidan.'

type Row = { id: string; title: string; message: string | null }
type Rows = PromiseLike<{ data: Row[] | null; error: unknown }>
type Query = { eq: (column: string, value: string) => Query } & Rows

export function isMonthlyBillingActorForbidden(error: unknown): boolean {
  return (error as { message?: unknown } | null)?.message === ALERT_TYPE
}

async function openCases(companyId: string): Promise<Row[]> {
  const query = tenantDb(companyId).from('dashboard_alerts').select('id,title,message') as Query
  const { data, error } = await query.eq('source', SOURCE).eq('alert_type', ALERT_TYPE).eq('status', 'open')
  if (error || !data) throw error ?? new Error('monthly_billing_case_unavailable')
  return data
}

export async function readMonthlyBillingActorCase(companyId: string): Promise<{ title: string; message: string } | null> {
  const row = (await openCases(companyId))[0]
  return row ? { title: row.title, message: row.message ?? '' } : null
}

/** Ett fel här får aldrig stoppa månadskörningen för de andra bolagen. */
export async function openMonthlyBillingActorCase(companyId: string, periodMonth: string): Promise<boolean> {
  try {
    await createDashboardAlert({
      companyId, alertType: ALERT_TYPE, severity: 'critical', source: SOURCE,
      title: 'Månadskörningen stoppades: automationskontot saknar behörighet',
      message: `Fakturorna för ${periodMonth} har inte förberetts, eftersom kontot som kör automatiken inte får arbeta för bolaget. `
        + 'Be plattformsadministratören göra automationskontot till plattformsadministratör eller aktiv medlem i bolaget. '
        + 'Körningen försöker igen av sig själv inom sex timmar. Då stängs ärendet.',
    })
    return true
  } catch {
    console.error('[monthly-billing] actor_case_failed', { companyId, periodMonth })
    return false
  }
}

export async function closeMonthlyBillingActorCase(companyId: string): Promise<void> {
  try {
    for (const row of await openCases(companyId)) await resolveDashboardAlert(row.id, companyId)
  } catch {
    console.error('[monthly-billing] actor_case_close_failed', { companyId })
  }
}
