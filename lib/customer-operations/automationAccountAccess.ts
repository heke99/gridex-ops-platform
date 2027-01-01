import { validateAutomationUserConfig, type AutomationUserConfigStatus } from '@/lib/customer-operations/automationConfig'
import { supabaseService } from '@/lib/supabase/service'

const PAGE = 500

export type AutomationAccountAccess = {
  /** null = kontot finns, är aktivt och har en aktiv personalprofil. */
  issue: AutomationUserConfigStatus['issue']
  /** null = kunde inte kontrolleras. */
  platformAdmin: boolean | null
  /** Aktiva bolag som automationskontot inte får köra för. null = kunde inte kontrolleras. */
  missingCompanies: { name: string; monthlyBilling: boolean }[] | null
  /** Kontot för Ediel-automatiken, EDIEL_AUTOMATION_ACTOR_USER_ID. null = kontot finns, är aktivt och har en aktiv personalprofil. */
  edielIssue: AutomationUserConfigStatus['issue']
}

type Page = PromiseLike<{ data: unknown[] | null; error: unknown }>

async function allRows<T>(page: (from: number, to: number) => Page): Promise<T[]> {
  const rows: T[] = []
  for (let from = 0; ; from += PAGE) {
    const { data, error } = await page(from, from + PAGE - 1)
    if (error || !data) throw error ?? new Error('automation_account_access_unavailable')
    rows.push(...data as T[])
    if (data.length < PAGE) return rows
  }
}

async function companiesWithoutAccess(userId: string | null) {
  const companies = await allRows<{ id: string; name: string | null; billing_automation_enabled: boolean | null }>((from, to) =>
    supabaseService.from('companies').select('id,name,billing_automation_enabled')
      .eq('is_active', true).eq('status', 'active').order('id', { ascending: true }).range(from, to))
  const memberships = userId ? await allRows<{ company_id: string }>((from, to) =>
    supabaseService.from('company_memberships').select('company_id')
      .eq('user_id', userId).eq('status', 'active').eq('is_active', true).order('id', { ascending: true }).range(from, to)) : []
  const allowed = new Set(memberships.map(row => row.company_id))
  return companies.filter(company => !allowed.has(company.id))
    .map(company => ({ name: company.name?.trim() || 'Bolag utan namn', monthlyBilling: company.billing_automation_enabled === true }))
    .sort((a, b) => Number(b.monthlyBilling) - Number(a.monthlyBilling) || a.name.localeCompare(b.name, 'sv'))
}

/**
 * Samma prövning som gridex_begin_monthly_billing_run_v1 gör för varje bolag: plattformsadministratör
 * eller aktivt medlemskap. Svaret innehåller aldrig kontots id eller e-post. Anroparen ska redan ha
 * kontrollerat att läsaren är plattformsadministratör.
 */
export async function readAutomationAccountAccess(): Promise<AutomationAccountAccess> {
  const [{ userId, issue }, { issue: edielIssue }] = await Promise.all([
    validateAutomationUserConfig(), validateAutomationUserConfig('EDIEL_AUTOMATION_ACTOR_USER_ID'),
  ])
  let platformAdmin: boolean | null = false
  if (userId) {
    try {
      const { data, error } = await supabaseService.rpc('canonical_actor_is_platform_admin', { p_user_id: userId })
      platformAdmin = error || typeof data !== 'boolean' ? null : data
    } catch { platformAdmin = null }
  }
  if (platformAdmin) return { issue, edielIssue, platformAdmin, missingCompanies: [] }
  return { issue, edielIssue, platformAdmin, missingCompanies: await companiesWithoutAccess(userId).catch(() => null) }
}

/**
 * Driftkontona blir medlem i varje aktivt bolag och varje bolag under uppstart. Körs vid varje
 * schemalagd körning, så nya bolag kommer med utan att någon lägger till kontot. Har kontot redan
 * en rad i bolaget, även en avstängd, ändrar databasen ingenting.
 */
export async function ensureAutomationAccess(automationUserId: string | null): Promise<{ added: number }> {
  const ediel = await validateAutomationUserConfig('EDIEL_AUTOMATION_ACTOR_USER_ID')
  const accounts = new Set([automationUserId, ediel.ok ? ediel.userId : null].filter((id): id is string => Boolean(id)))
  const rpc = supabaseService.rpc.bind(supabaseService) as unknown as (
    name: 'gridex_ensure_automation_access_v1', args: { p_user_id: string },
  ) => PromiseLike<{ data: { added?: unknown } | null; error: unknown }>
  let added = 0
  for (const id of accounts) {
    const { data, error } = await rpc('gridex_ensure_automation_access_v1', { p_user_id: id })
    if (error) throw error
    if (!Array.isArray(data?.added)) throw new Error('automation_access_unconfirmed')
    added += data.added.length
  }
  return { added }
}
