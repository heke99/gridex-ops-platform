import { supabaseService } from '@/lib/supabase/service'
import { tenantDb } from '@/lib/supabase/tenantDb'
import { normalizeUuidOrNull } from '@/lib/validation/uuid'

// Samlad åtgärdsplan 2026-12-19, avsnitt 13 delspår 7 (uppföljning): a caller
// may hand the facility gate a contract only when the contract is tied to the
// same company, customer and site. These checks read inside the company
// (tenantDb) and return null for anything else, so the caller keeps the old,
// contract-less behaviour instead of judging another contract's metering point.

type JsonRecord = Record<string, unknown>
type ScopedSelect = ReturnType<ReturnType<typeof supabaseService.from>['select']>

const SITE_CONTRACT_ROW_CAP = 20

function clean(value: unknown): string | null {
  return typeof value === 'string' && value.trim() ? value.trim() : null
}

function uuidOrNull(value: unknown, field: string): string | null {
  try {
    return normalizeUuidOrNull(clean(value), field)
  } catch {
    return null
  }
}

function missingSchema(error: unknown): boolean {
  const code = String((error as { code?: unknown } | null)?.code ?? '')
  const message = String((error as { message?: unknown } | null)?.message ?? '')
  return ['42P01', '42703', 'PGRST204', 'PGRST205'].includes(code) || /schema cache|does not exist|column .* does not exist/i.test(message)
}

/** Both site columns that are set name exactly this site (the gate's own rule). */
function boundToSite(row: JsonRecord, customerId: string, siteId: string): boolean {
  if (clean(row.customer_id)?.toLowerCase() !== customerId) return false
  const sites = [clean(row.customer_site_id), clean(row.site_id)]
    .filter((value): value is string => value !== null)
    .map((value) => value.toLowerCase())
  return sites.length > 0 && sites.every((value) => value === siteId)
}

type Scope = { companyId: string; customerId: string; siteId: string }

function scope(input: { companyId: string; customerId: string; siteId: string }): Scope | null {
  const companyId = clean(input.companyId)
  const customerId = uuidOrNull(input.customerId, 'customer_id')
  const siteId = uuidOrNull(input.siteId, 'customer_site_id')
  return companyId && customerId && siteId ? { companyId, customerId, siteId } : null
}

/**
 * The contract id when that contract belongs to this company, customer and
 * exactly this site; otherwise null.
 */
export async function siteBoundContractId(input: {
  companyId: string
  customerId: string
  siteId: string
  contractId?: string | null
}): Promise<string | null> {
  const bound = scope(input)
  const contractId = uuidOrNull(input.contractId, 'customer_contract_id')
  if (!bound || !contractId) return null
  const { data, error } = await (tenantDb(bound.companyId)
    .from('customer_contracts')
    .select('id,customer_id,customer_site_id,site_id') as ScopedSelect)
    .eq('customer_id', bound.customerId)
    .eq('id', contractId)
    .maybeSingle()
  if (error) {
    if (missingSchema(error)) return null
    throw error
  }
  const row = (data as JsonRecord | null) ?? null
  if (!row || clean(row.id)?.toLowerCase() !== contractId) return null
  return boundToSite(row, bound.customerId, bound.siteId) ? contractId : null
}

/**
 * The expected contract when it is the customer's only contract on exactly this
 * site (any status). A second contract on the site, a contract on another site
 * or a full row cap gives null: the caller does not know which contract is
 * meant and keeps the old behaviour.
 */
export async function soleSiteContractId(input: {
  companyId: string
  customerId: string
  siteId: string
  expectedContractId?: string | null
}): Promise<string | null> {
  const bound = scope(input)
  const expected = uuidOrNull(input.expectedContractId, 'customer_contract_id')
  if (!bound || !expected) return null
  const { data, error } = await (tenantDb(bound.companyId)
    .from('customer_contracts')
    .select('id,customer_id,customer_site_id,site_id') as ScopedSelect)
    .eq('customer_id', bound.customerId)
    .or(`customer_site_id.eq.${bound.siteId},site_id.eq.${bound.siteId}`)
    .limit(SITE_CONTRACT_ROW_CAP)
  if (error) {
    if (missingSchema(error)) return null
    throw error
  }
  const rows = (data ?? []) as JsonRecord[]
  if (rows.length >= SITE_CONTRACT_ROW_CAP) return null
  // Any row that names this site counts as a contract on it, even one whose
  // other site column disagrees: such a row makes the choice ambiguous too.
  const onSite = rows.filter((row) => [clean(row.customer_site_id), clean(row.site_id)].some((value) => value?.toLowerCase() === bound.siteId))
  if (onSite.length !== 1) return null
  const [only] = onSite
  if (clean(only.id)?.toLowerCase() !== expected) return null
  return boundToSite(only, bound.customerId, bound.siteId) ? expected : null
}
