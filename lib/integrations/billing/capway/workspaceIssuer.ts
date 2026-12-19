import { tenantDb, type TenantScopedDb } from '@/lib/supabase/tenantDb'
import type { Database } from '@/supabase/database.types'
import type { CapwayConnectionConfig } from './types'

type Row = Record<string, unknown>
type FamilyCompany = Pick<Database['public']['Tables']['companies']['Row'],
  'id' | 'legal_company_id' | 'legal_name' | 'normalized_org_number' | 'status' |
  'is_active' | 'is_paused' | 'customer_number_prefix' | 'vat_number' | 'address_line_1' | 'postal_code' | 'city' |
  'country_code' | 'billing_address_line_1' | 'billing_postal_code' | 'billing_city' | 'billing_country_code'>
type FamilyDb = ReturnType<TenantScopedDb['unscoped']>
const clean = (value: unknown) => typeof value === 'string' ? value.trim() : ''

function block(reason: string): never {
  throw new Error('Capway-export blockerad: ' + reason)
}

async function effectivePrefix(db: FamilyDb, row: FamilyCompany): Promise<string> {
  const configured = clean(row.customer_number_prefix).toUpperCase()
  if (/^[A-Z0-9]{2,12}$/.test(configured)) return configured
  // The sequence, metadata and slug fallback belong to the SQL number generator.
  const { data, error } = await db.rpc('gridex_default_customer_number_prefix', { p_company_id: row.id })
  if (error || typeof data !== 'string' || !/^[A-Z0-9]{2,12}$/.test(data)) {
    block('kunde inte verifiera kundnummerprefix.')
  }
  return data
}

// Only the payload issuer changes. The workspace owns the connection, ledger and references.
export async function resolveCapwayIssuer(
  company: Row | null, config: CapwayConnectionConfig, customer: Row,
): Promise<Row> {
  if (!company || !company.id || company.id !== config.companyId) block('fel arbetsyta.')
  if (company.legal_company_id === null) return company
  const ownerId = clean(company.legal_company_id)
  const org = clean(company.normalized_org_number)
  if (!ownerId || ownerId === company.id || !/^\d{10}$/.test(org)) block('ogiltig ägarkoppling.')

  // A workspace and its legal owner have distinct tenant IDs. Scope this read by
  // legal identity, then restrict number checks to the verified family IDs.
  const familyDb = tenantDb(config.companyId).unscoped()
  const { data, error, count } = await familyDb.from('companies')
    .select('id,legal_company_id,legal_name,normalized_org_number,status,is_active,is_paused,customer_number_prefix,vat_number,address_line_1,postal_code,city,country_code,billing_address_line_1,billing_postal_code,billing_city,billing_country_code', { count: 'exact' })
    .eq('normalized_org_number', org)
  if (error || !data || count !== data.length) block('kunde inte verifiera fakturautställaren.')
  const family: FamilyCompany[] = data
  const owner = family.find(row => row.id === ownerId)
  const workspace = family.find(row => row.id === company.id)
  if (!owner || owner.legal_company_id !== null || owner.normalized_org_number !== org ||
      workspace?.legal_company_id !== ownerId || workspace.normalized_org_number !== org ||
      !clean(owner.legal_name) || [owner, workspace].some(row =>
        row.status !== 'active' || row.is_active !== true || row.is_paused !== false)) {
    block('juridisk ägare eller arbetsyta saknas eller är inaktiv.')
  }

  const prefix = await effectivePrefix(familyDb, workspace)
  const number = clean(customer.customer_number)
  if (!number.startsWith(prefix + '-') || !/^[0-9]+$/.test(number.slice(prefix.length + 1))) {
    block('kundnummer saknar entydigt arbetsyteprefix.')
  }
  const otherIds: string[] = []
  for (const row of family) {
    if (row.id === workspace.id) continue
    if (!clean(row.id) || await effectivePrefix(familyDb, row) === prefix) {
      block('kundnummer saknar entydigt arbetsyteprefix.')
    }
    otherIds.push(clean(row.id))
  }
  // Old numbers survive prefix changes. Read only a count within this legal entity.
  const matches = await familyDb.from('customers')
    .select('id', { count: 'exact', head: true })
    .eq('customer_number', number).in('company_id', otherIds)
  if (matches.error || matches.count !== 0) block('kundnumret kan inte bekräftas som unikt hos utställaren.')

  const reference = config.rawSettings?.creditor_reference
  if (reference != null && clean(reference).replace(/[- ]/g, '') !== org) {
    block('fordringsägarreferensen måste verifieras mot juridisk ägare.')
  }
  // FK-11: the seller printed by Capway is the legal owner: its name, VAT number and address, never the workspace's.
  return { ...company, name: clean(owner.legal_name), legal_name: clean(owner.legal_name), org_number: org,
    normalized_org_number: org, vat_number: owner.vat_number,
    address_line_1: owner.address_line_1, postal_code: owner.postal_code, city: owner.city, country_code: owner.country_code,
    billing_address_line_1: owner.billing_address_line_1, billing_postal_code: owner.billing_postal_code,
    billing_city: owner.billing_city, billing_country_code: owner.billing_country_code }
}
