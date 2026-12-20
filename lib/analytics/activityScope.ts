import { requireAdminPageAccess, requireAdminPageKeyAccess, requirePlatformAdminAccess } from '@/lib/admin/guards'
import { getWhiteLabelPortfolioOverview } from '@/lib/analytics/customerPortfolio'
import { monthStart } from '@/lib/analytics/utils'
import { isPlatformSuperAdminRole } from '@/lib/rbac/roleKeys'
import { createSupabaseServerClient } from '@/lib/supabase/server'
import { getActiveCompany, platformCompanyPage } from '@/lib/tenant/activeCompanies'

export type ActivityMode = 'company' | 'whitelabel' | 'platform'
type Option = { id: string; name: string }
type Scope = { companies: Option[]; platforms: Option[]; platformId?: string }

function deny(): never {
  throw new Error('Statistikurvalet kunde inte verifieras.')
}

function uuid(value: unknown): string {
  if (
    typeof value !== 'string' ||
    value.length !== 36 ||
    !/^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i.test(value)
  )
    deny()
  return value.toLowerCase()
}

function selection(params: URLSearchParams, key: string): string | undefined {
  const values = params.getAll(key)
  if (values.length > 1) deny()
  if (!values.length || (key === 'company' && values[0] === '')) return undefined
  return uuid(values[0])
}

function options(rows: { id: string; name: string | null }[], selected?: string): Option[] {
  const seen = new Set<string>()
  const result = rows.map((row) => {
    const id = uuid(row.id)
    if (seen.has(id)) deny()
    seen.add(id)
    return { id, name: row.name?.trim() || 'Namn saknas' }
  })
  if (selected && !seen.has(selected)) deny()
  // Label collisions before filtering so a single-company export stays identifiable.
  const key = (name: string) => name.normalize('NFC').toLocaleLowerCase('sv-SE')
  const labels = new Map<string, number>([['samtliga valda bolag', 1]])
  for (const { name } of result) labels.set(key(name), (labels.get(key(name)) ?? 0) + 1)
  for (const row of result) {
    if (labels.get(key(row.name)) !== 1) row.name += ' · ' + row.id
  }
  // A registered name can itself contain a generated label. Unique final IDs
  // disambiguate even that case without dropping any authorized company.
  if (new Set(result.map((row) => key(row.name))).size !== result.length) {
    for (const row of result) row.name += ' · ' + row.id
  }
  return result
    .filter((row) => !selected || row.id === selected)
    .sort((a, b) => a.name.localeCompare(b.name, 'sv') || a.id.localeCompare(b.id))
}

async function platformCompanies() {
  const rows: { id: string; name: string | null; status?: string | null }[] = []
  let after: string | undefined
  let total: number | undefined
  for (;;) {
    const { data, count, error } = await platformCompanyPage(after)
    if (
      error ||
      !Array.isArray(data) ||
      typeof count !== 'number' ||
      !Number.isSafeInteger(count) ||
      count < data.length
    )
      deny()
    total ??= count
    if (rows.length + count !== total) deny()
    for (const row of data) {
      const id = uuid(row.id)
      if (after && id <= after) deny()
      after = id
      rows.push(row)
    }
    if (rows.length === total) return rows.filter((row) => row.status !== 'deleted_test_only')
    if (!data.length) deny()
  }
}

export async function resolveActivityScope(mode: ActivityMode, params: URLSearchParams): Promise<Scope> {
  if (mode === 'company') {
    const admin = await requireAdminPageKeyAccess('analytics.workspace')
    const id = uuid(admin.companyId)
    const expected = selection(params, 'expected_company_id')
    if (params.has('platform') || params.has('company') || (expected && expected !== id)) deny()
    const company = await getActiveCompany(id)
    if (!company || company.id !== id) deny()
    return { companies: options([company]), platforms: [] }
  }

  if (params.has('expected_company_id')) deny()
  const selected = selection(params, 'company')
  if (mode === 'platform') {
    const admin = await requirePlatformAdminAccess()
    if (!admin.isPlatformAdmin || !admin.roles.some(isPlatformSuperAdminRole) || params.has('platform')) deny()
    return { companies: options(await platformCompanies(), selected), platforms: [] }
  }

  if (mode !== 'whitelabel') deny()
  const admin = await requireAdminPageAccess({ anyOf: ['whitelabel.read'] })
  // Platform administrators bypass the partner membership check in the RPC.
  if (
    admin.isPlatformAdmin ||
    !admin.roles.includes('white_label_platform_admin') ||
    !admin.permissions.includes('whitelabel.read')
  )
    deny()
  const requested = selection(params, 'platform')
  const client = await createSupabaseServerClient()
  const { data, error, count } = await client.rpc(
    'gridex_list_readable_whitelabel_platforms',
    {},
    { count: 'exact' },
  )
  if (error || !Array.isArray(data) || data.length !== count || !data.length) deny()
  const platforms = options(data)
  const platformId = requested ?? platforms[0].id
  if (!platforms.some((row) => row.id === platformId)) deny()
  const children = await getWhiteLabelPortfolioOverview(platformId, monthStart())
  if (!children) deny()
  const companies = options(
    children.map((row) => ({ id: row.companyId, name: row.companyName })),
    selected,
  )
  return { companies, platforms, platformId }
}
