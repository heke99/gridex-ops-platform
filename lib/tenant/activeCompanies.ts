import { supabaseService } from '@/lib/supabase/service'

export type ActiveCompanyOption = {
  id: string
  name: string | null
}

function companyDirectory() {
  return supabaseService.from('companies')
}

// The platform overview includes inactive companies and requires an exact remaining count.
export function platformCompanyPage(after?: string) {
  let query = companyDirectory()
    .select('id,name,status,created_at', { count: 'exact' })
    .order('id', { ascending: true })
    .limit(250)
  if (after !== undefined) query = query.gt('id', after)
  return query
}

export function activeCompaniesQuery() {
  return companyDirectory()
    .select('id,name')
    .eq('status', 'active')
    .eq('lifecycle_status', 'active')
    .eq('is_active', true)
    .is('archived_at', null)
}

/** Utan gräns läses alla aktiva bolag. Svep får inte tyst stanna vid ett visst antal bolag. */
export async function listActiveCompanies(limit?: number): Promise<ActiveCompanyOption[]> {
  if (limit === undefined) {
    const all: ActiveCompanyOption[] = []
    let after: string | null = null
    for (;;) {
      let query = activeCompaniesQuery()
      if (after !== null) query = query.gt('id', after)
      const { data, error } = await query.order('id', { ascending: true }).limit(1000)
      if (error) throw error
      const page = (data ?? []) as ActiveCompanyOption[]
      if (page.length === 0) return all.sort((a, b) => (a.name ?? '').localeCompare(b.name ?? '', 'sv'))
      const last = page[page.length - 1].id
      if (after !== null && last <= after) throw new Error('active_company_page_not_advancing')
      all.push(...page)
      after = last
    }
  }
  const { data, error } = await activeCompaniesQuery()
    .order('name', { ascending: true })
    .limit(limit)

  if (error) throw error
  return (data ?? []) as ActiveCompanyOption[]
}

export async function getActiveCompany(companyId: string): Promise<ActiveCompanyOption | null> {
  const { data, error } = await activeCompaniesQuery()
    .eq('id', companyId)
    .maybeSingle()

  if (error) throw error
  return (data ?? null) as ActiveCompanyOption | null
}
