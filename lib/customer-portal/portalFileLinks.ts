import 'server-only'
import { readRetiredInvoiceDocuments } from './invoiceFileAvailability'
import { readByIds } from '@/lib/db/completeRead'
import { requireContractRecordsAvailable } from '@/lib/ediel/retention/customerRecordClasses'
import { serverErrorCode } from '@/lib/logging/serverErrorCode'
import { mapWithConcurrency } from '@/lib/performance/mapWithConcurrency'
import { supabaseService } from '@/lib/supabase/service'
import { tenantSelect } from '@/lib/supabase/tenantQuery'
import { normalizedStorageObjectName } from '@/lib/tenant/storageObjectScope'

type Scope = { companyId: string; customerId: string }
type Row = Record<string, unknown>
const uuid = /^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/i
const lifetime = 60

// Only a row read under the authenticated company AND customer can select a
// file. Public URLs, display names and customer-provided references cannot.
function ownedFile(scope: Scope, row: Row, invoice?: string) {
  const { companyId, customerId } = scope
  if (!uuid.test(companyId) || !uuid.test(customerId) || companyId !== row.company_id || customerId !== row.customer_id) return null
  const bucket = row.storage_bucket ?? 'customer-documents'
  if (bucket !== 'customer-documents' && bucket !== 'contract-pdfs') return null
  const raw = normalizedStorageObjectName(row.file_path)
  if (!raw) return null
  const path = raw.startsWith(bucket + '/') ? raw.slice(bucket.length + 1) : raw
  const root = 'companies/' + companyId + '/customers/' + customerId + '/'
  if (invoice !== undefined) {
    if (!uuid.test(invoice) || row.invoice_id !== invoice || !path.startsWith(root)) return null
  } else if (!path.startsWith(root) && !(bucket === 'customer-documents' && path.startsWith(customerId + '/'))) return null
  const captured = invoice !== undefined && !path.startsWith(root + 'invoices/' + invoice + '/')
  return { bucket, path, captured }
}

export async function freshPortalLink(scope: Scope, row: Row, invoice?: string, onRetired?: () => void): Promise<string | null> {
  if (row.company_id !== scope.companyId || row.customer_id !== scope.customerId) return null
  if (invoice === undefined && !['available', 'active', 'uploaded', 'signed'].includes(String(row.status))) return null
  if (row.customer_contract_id && row.contract_id && row.contract_id !== row.customer_contract_id) return null
  try {
    const contract = row.customer_contract_id ?? row.contract_id
    if (row.document_type === 'complete_agreement' && !contract) return null
    if (contract != null && (typeof contract !== 'string' || !uuid.test(contract))) return null
    const check = () => typeof contract === 'string'
      ? requireContractRecordsAvailable({ companyId: scope.companyId, contractId: contract }) : undefined
    if (invoice === undefined && !row.file_path) {
      await check()
      return externalPortalLink(row.public_url)
    }
    const file = ownedFile(scope, row, invoice)
    if (!file) return null
    // Older PDFs live below the customer root without an invoice folder.
    // The retention ledger must bind that exact object to this invoice row.
    if (file.captured) {
      if (row.document_type !== 'invoice_pdf' || file.bucket !== 'customer-documents' ||
        typeof row.id !== 'string' || !uuid.test(row.id)) return null
      const { data: proof, error } = await supabaseService.rpc('gridex_read_portal_captured_invoice_pdf_v1', {
        p_company_id: scope.companyId, p_customer_id: scope.customerId, p_invoice_id: invoice!,
        p_document_ids: [row.id], p_include_invoice_pdf: false,
      })
      if (error || !proof || typeof proof !== 'object' || Array.isArray(proof) ||
        proof.retentionClass !== 'customer_invoice_document_pdf_bytes' || proof.targetId !== row.id ||
        proof.path !== file.path || proof.bucket !== file.bucket) return null
    }
    await check()
    const { data, error } = await supabaseService.storage.from(file.bucket).createSignedUrl(file.path, lifetime)
    if (error || !data?.signedUrl) return null
    const url = new URL(data.signedUrl)
    const project = new URL(process.env.NEXT_PUBLIC_SUPABASE_URL ?? '')
    if (url.protocol !== 'https:' || url.origin !== project.origin || url.username || url.password || url.hash
      || url.pathname !== '/storage/v1/object/sign/' + file.bucket + '/' + file.path
      || url.searchParams.getAll('token').length !== 1 || !url.searchParams.get('token')?.trim()) return null
    await check()
    if (invoice !== undefined) {
      if (typeof row.id !== 'string') return null
      if ((await readRetiredInvoiceDocuments(scope.companyId, invoice, [row.id])).has(row.id)) {
        onRetired?.()
        return null
      }
    }
    return url.href
  } catch {
    // Metadata remains readable during an outage. Never reuse an earlier signature.
    return null
  }
}

// Old external partner documents have no Storage object. Keep their HTTPS
// transport separate from project URLs, which must always be freshly signed.
export function externalPortalLink(value: unknown): string | null {
  if (typeof value !== 'string') return null
  try {
    const url = new URL(value)
    if (url.protocol !== 'https:' || url.username || url.password || url.hash
      || url.hostname.endsWith('.supabase.co') || url.pathname.startsWith('/storage/v1/')
      || url.origin === new URL(process.env.NEXT_PUBLIC_SUPABASE_URL ?? '').origin) return null
    return value
  } catch { return null }
}

export async function refreshPortalFiles(scope: Scope, rows: Row[]) {
  const candidates = rows.filter(row => typeof row.id === 'string' && uuid.test(row.id)
    && (!row.public_reference_source || row.public_reference_source === row.id))
  const files = new Map<string, Row>()
  for (const table of ['customer_documents', 'customer_authorization_documents'] as const) {
    const ids = candidates.filter(row => (row.source_table ?? ('uploaded_at' in row
      ? 'customer_authorization_documents' : 'customer_documents')) === table).map(row => String(row.id))
    let result: Row[]
    try {
      result = await readByIds<Row>(ids, (batch, from, to) =>
        tenantSelect(scope.companyId, table, 'id,company_id,customer_id,customer_contract_id,document_type,status,storage_bucket,file_path'
          + (table === 'customer_documents' ? ',contract_id,public_url' : ''))
          .eq('customer_id', scope.customerId).in('id', batch).order('id').range(from, to))
    } catch (error) {
      // Kunden ska kunna läsa dokumentlistan även när filuppgifterna inte går att läsa.
      // Utan en läst rad skapas ingen länk.
      console.error('[portal-file-links] file lookup failed', { table, code: serverErrorCode(error) })
      continue
    }
    for (const row of result) files.set(table + ':' + row.id, row)
  }
  return mapWithConcurrency(rows, 4, async (row): Promise<Row> => {
    const table = row.source_table ?? ('uploaded_at' in row ? 'customer_authorization_documents' : 'customer_documents')
    const file = files.get(table + ':' + row.id)
    const download = file && (file.file_path || (row.public_url && file.public_url === row.public_url))
      ? await freshPortalLink(scope, file) : null
    return { ...row, portal_download_url: download }
  })
}
