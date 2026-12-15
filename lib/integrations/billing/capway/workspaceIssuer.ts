import { supabaseService } from '@/lib/supabase/service'
import type { CapwayConnectionConfig } from './types'

type Row = Record<string, unknown>
const clean = (value: unknown) => typeof value === 'string' ? value.trim() : ''

function block(reason: string): never {
  throw new Error('Capway-export blockerad: ' + reason)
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

  const { data, error } = await supabaseService.from('companies')
    .select('id,legal_company_id,legal_name,normalized_org_number,status,is_active,is_paused,customer_number_prefix')
    .eq('normalized_org_number', org)
  if (error || !data) block('kunde inte verifiera fakturautställaren.')
  const family = data as Row[]
  const owner = family.find(row => row.id === ownerId)
  const workspace = family.find(row => row.id === company.id)
  if (!owner || owner.legal_company_id !== null || owner.normalized_org_number !== org ||
      workspace?.legal_company_id !== ownerId || workspace.normalized_org_number !== org ||
      !clean(owner.legal_name) || [owner, workspace].some(row =>
        row.status !== 'active' || row.is_active !== true || row.is_paused !== false)) {
    block('juridisk ägare eller arbetsyta saknas eller är inaktiv.')
  }

  const prefix = clean(workspace.customer_number_prefix).toUpperCase()
  const number = clean(customer.customer_number)
  if (!/^[A-Z0-9]{2,12}$/.test(prefix) || !number.startsWith(prefix + '-') ||
      !/^[0-9]+$/.test(number.slice(prefix.length + 1)) ||
      family.some(row => {
        if (row.id === workspace.id) return false
        const other = clean(row.customer_number_prefix).toUpperCase()
        return !other || other === prefix
      })) block('kundnummer saknar entydigt arbetsyteprefix.')

  const reference = config.rawSettings?.creditor_reference
  if (reference != null && clean(reference).replace(/[- ]/g, '') !== org) {
    block('fordringsägarreferensen måste verifieras mot juridisk ägare.')
  }
  return { ...company, name: clean(owner.legal_name), org_number: org }
}
