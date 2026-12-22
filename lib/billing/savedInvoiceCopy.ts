import { createHash } from 'node:crypto'
import { supabaseService } from '@/lib/supabase/service'

/**
 * FK-06: the stored copy of an issued invoice or credit note (20261222891200). The first document made is saved in the
 * database and the same bytes are given out from then on, whatever happens to the company's details or our layout.
 */
export type SavedCopyKind = 'invoice' | 'credit_note'
export type MissingInvoiceCopy = { kind: SavedCopyKind; documentId: string; invoiceId: string; customerId: string }

// Not in the generated types yet.
type CopyRpc = (name: string, args: Record<string, unknown>) => PromiseLike<{ data: unknown; error: { code?: string; message?: string } | null }>
const call = async (name: string, args: Record<string, unknown>) => {
  const { data, error } = await (supabaseService.rpc.bind(supabaseService) as unknown as CopyRpc)(name, args)
  if (error) throw error
  return data
}

function decode(value: unknown): Buffer | null {
  if (value === null || value === undefined) return null
  const { bodyBase64, sha256 } = value as { bodyBase64?: unknown; sha256?: unknown }
  const body = typeof bodyBase64 === 'string' ? Buffer.from(bodyBase64, 'base64') : null
  if (!body?.length || createHash('sha256').update(body).digest('hex') !== sha256) throw new Error('invoice_copy_unverified')
  return body
}

export async function readSavedInvoiceCopy(companyId: string, kind: SavedCopyKind, documentId: string): Promise<Buffer | null> {
  return decode(await call('gridex_read_invoice_copy_v1', { p_company_id: companyId, p_document_kind: kind, p_document_id: documentId }))
}

/** Saves the document unless one is already saved, and returns the saved one: two simultaneous readers get the same bytes. */
export async function saveInvoiceCopy(companyId: string, kind: SavedCopyKind, documentId: string, pdf: Buffer): Promise<Buffer> {
  const saved = decode(await call('gridex_save_invoice_copy_v1', {
    p_company_id: companyId, p_document_kind: kind, p_document_id: documentId, p_body_base64: pdf.toString('base64') }))
  if (!saved) throw new Error('invoice_copy_not_saved')
  return saved
}

export async function listMissingInvoiceCopies(companyId: string, issuedAfter: Date, limit = 200): Promise<MissingInvoiceCopy[]> {
  const data = await call('gridex_list_missing_invoice_copies_v1', { p_company_id: companyId, p_issued_after: issuedAfter.toISOString(), p_limit: limit })
  return (data ?? []) as MissingInvoiceCopy[]
}
