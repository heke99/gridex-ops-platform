import { readByIds } from '@/lib/db/completeRead'
import { tenantSelect } from '@/lib/supabase/tenantQuery'
import { isPublicReference, publicReference } from '@/lib/integrations/publicReferences'
import { portalAgreementFieldsEnabled } from './publicDto'

type Scope = { companyId: string; customerId: string }
type Row = Record<string, unknown>
const key = (value: unknown) => typeof value === 'string' && value.trim() ? value.trim() : null
const unambiguousId = (current: unknown, previous: unknown) => {
  const primary = key(current), legacy = key(previous)
  return primary && legacy && primary !== legacy ? null : primary ?? legacy
}

// Contract and site lists use stored public references. Never infer ownership from a document's foreign key.
export async function portalAgreementReferences(scope: Scope, rows: Row[], includeSites: boolean) {
  const ids = rows.map(row => unambiguousId(row.customer_contract_id, row.contract_id))
  const sites = rows.map(row => includeSites ? unambiguousId(row.customer_site_id, row.site_id) : null)
  const [contracts, facilities] = await Promise.all([
    readByIds<{ id: string; customer_contract_reference: string }>(ids.flatMap(id => id ?? []), (batch, from, to) =>
      tenantSelect(scope.companyId, 'customer_contracts', 'id,customer_contract_reference')
        .eq('customer_id', scope.customerId).in('id', batch).order('id').range(from, to)),
    readByIds<{ id: string; facility_reference: string }>(sites.flatMap(id => id ?? []), (batch, from, to) =>
      tenantSelect(scope.companyId, 'customer_sites', 'id,facility_reference')
        .eq('customer_id', scope.customerId).in('id', batch).order('id').range(from, to)),
  ])
  const contractRefs = new Map(contracts.filter(row => isPublicReference(row.customer_contract_reference)).map(row => [row.id, row.customer_contract_reference]))
  const siteRefs = new Map(facilities.filter(row => isPublicReference(row.facility_reference)).map(row => [row.id, row.facility_reference]))
  return ids.map((id, i) => ({
    contract_reference: contractRefs.get(id ?? '') ?? null,
    facility_reference: siteRefs.get(sites[i] ?? '') ?? null,
  }))
}

// Pagination and alias RPCs return only the winning document. Resolve links for that exact physical source.
export async function withDocumentContractReferences(scope: Scope, rows: Row[], reference?: string): Promise<Row[]> {
  if (!portalAgreementFieldsEnabled()) return rows
  // legacy_reference returns the physical ID without source_table, unlike a POA alias.
  // Match that exact public reference and require a unique visible source across both tables.
  const legacy = rows.filter(row => reference !== undefined && !row.source_table
    && publicReference('document', scope.companyId, row.id) === reference)
  const links = new Map<string, Row>()
  for (const table of ['customer_documents', 'customer_authorization_documents'] as const) {
    const ids = rows.filter(row => row.source_table === table || legacy.includes(row)).flatMap(row => key(row.id) ?? [])
    const records = await readByIds<Row>(ids, (batch, from, to) => {
      const query = table === 'customer_documents'
        ? tenantSelect(scope.companyId, 'customer_documents', 'id,customer_contract_id,contract_id')
        : tenantSelect(scope.companyId, 'customer_authorization_documents', 'id,customer_contract_id').neq('status', 'archived')
      return query.eq('customer_id', scope.customerId).in('id', batch).order('id').range(from, to)
    })
    for (const record of records) links.set(table + ':' + record.id, record)
  }
  const sources = rows.map(row => {
    if (row.source_table) return links.get(row.source_table + ':' + row.id) ?? {}
    if (reference === undefined) return row // Portal bundle already includes the contract IDs.
    if (!legacy.includes(row)) return {}
    const primary = links.get('customer_documents:' + row.id)
    const authorization = links.get('customer_authorization_documents:' + row.id)
    if (primary && authorization) return {}
    // Only the authorization branch of the legacy RPC includes uploaded_at.
    return ('uploaded_at' in row ? authorization : primary) ?? {}
  })
  const refs = await portalAgreementReferences(scope, sources, false)
  return rows.map((row, i) => ({ ...row, contract_reference: refs[i].contract_reference }))
}
