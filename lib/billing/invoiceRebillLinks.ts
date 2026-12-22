import { supabaseService } from '@/lib/supabase/service'

// The link between a fully credited invoice and the new invoice for the same period
// (20261224999100_invoice_rebill_after_full_credit.sql). Read within the company; the database is the authority.

export type RebilledInvoice = { underlayId: string; month: string; invoiceId: string | null; invoiceNumber: string | null; status: string | null }
export type InvoiceRebillLink = {
  /** The credited invoice this one replaces. */
  replaces: { invoiceId: string; invoiceNumber: string } | null
  /** The new underlays, and their invoices once they exist, for this credited invoice. */
  replacedBy: RebilledInvoice[] | null
  rebilled: { at: string; reason: string } | null
}

type RpcError = { code?: string; message?: string }
type Rpc = (name: string, args: Record<string, unknown>) => PromiseLike<{ data: unknown; error: RpcError | null }>
const CHUNK = 500

/** Until the migration runs nothing has been replaced. */
const isMissing = (error: RpcError) => error.code === 'PGRST202' || error.code === '42883'

async function inChunks<T>(ids: readonly string[], read: (chunk: string[]) => Promise<T | null>): Promise<T[]> {
  const unique = [...new Set(ids)]
  const found: T[] = []
  for (let offset = 0; offset < unique.length; offset += CHUNK) {
    const part = await read(unique.slice(offset, offset + CHUNK))
    if (part) found.push(part)
  }
  return found
}

async function call<T>(name: string, args: Record<string, unknown>): Promise<T | null> {
  const { data, error } = await (supabaseService.rpc.bind(supabaseService) as unknown as Rpc)(name, args)
  if (error && !isMissing(error)) throw error
  return error ? null : data as T
}

/** The underlays that a new one has replaced. They are kept as evidence and never invoiced. */
export async function readRebilledUnderlayIds(companyId: string, underlayIds: readonly string[]): Promise<Set<string>> {
  const parts = await inChunks(underlayIds, chunk => call<string[]>('gridex_rebilled_underlay_ids_v1', { p_company_id: companyId, p_underlay_ids: chunk }))
  return new Set(parts.flat())
}

/** Only invoices that replace or have been replaced are in the map. */
export async function readInvoiceRebillLinks(companyId: string, invoiceIds: readonly string[]): Promise<Map<string, InvoiceRebillLink>> {
  const parts = await inChunks(invoiceIds, chunk => call<Record<string, InvoiceRebillLink>>('gridex_invoice_rebill_links_v1', { p_company_id: companyId, p_invoice_ids: chunk }))
  return new Map(parts.flatMap(part => Object.entries(part)))
}
