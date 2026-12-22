import 'server-only'

import { databaseRefusal } from '@/lib/errors/databaseRefusals'
import { supabaseService } from '@/lib/supabase/service'

/**
 * The company's own number series for invoices, in the invoice environment chosen under Fakturapartner. The database keeps
 * the numbers: they can be raised but never lowered, and a number that is already used never comes back.
 */
export type InvoiceSeries = { prefix: string; nextNumber: number; padding: number }
export type InvoiceNumberSeries = {
  provider: string | null
  environment: 'test' | 'production' | null
  /** The series in use for the chosen environment. */
  series: InvoiceSeries | null
  /** A saved series for this environment that is not in use, after a change of environment. */
  earlier: InvoiceSeries | null
  lowestNext: number
}

export class InvoiceNumberSeriesError extends Error {
  constructor(message: string) { super(message); this.name = 'InvoiceNumberSeriesError' }
}

type Row = Record<string, unknown>
// Added by 20261222998700; not yet in the generated Database types.
const seriesRpc = supabaseService as unknown as {
  rpc(name: string, args: Record<string, unknown>): PromiseLike<{ data: unknown; error: { code?: string; message?: string; details?: string | null } | null }>
}

function readSeries(value: unknown): InvoiceSeries | null {
  if (!value || typeof value !== 'object') return null
  const { prefix, nextNumber, padding } = value as Row
  if (typeof prefix !== 'string' || !Number.isSafeInteger(nextNumber) || !Number.isSafeInteger(padding)) throw new Error('invoice_number_series_unreadable')
  return { prefix, nextNumber: nextNumber as number, padding: padding as number }
}

export async function readInvoiceNumberSeries(companyId: string): Promise<InvoiceNumberSeries> {
  const { data, error } = await seriesRpc.rpc('gridex_read_invoice_number_series_v1', { p_company_id: companyId })
  if (error) throw error
  const row = (data ?? {}) as Row
  if (row.companyId !== companyId || !Number.isSafeInteger(row.lowestNext)) throw new Error('invoice_number_series_unreadable')
  return {
    provider: typeof row.provider === 'string' ? row.provider : null,
    environment: row.environment === 'test' || row.environment === 'production' ? row.environment : null,
    series: readSeries(row.series), earlier: readSeries(row.earlier), lowestNext: row.lowestNext as number,
  }
}

export const invoiceNumberExample = ({ prefix, nextNumber, padding }: InvoiceSeries) => `${prefix}-${String(nextNumber).padStart(padding, '0')}`

export async function saveInvoiceNumberSeries(input: {
  companyId: string; actorUserId: string; environment: string; prefix: string; nextNumber: number; expectedNext: number | null
}): Promise<{ changed: boolean }> {
  const { data, error } = await seriesRpc.rpc('gridex_save_invoice_number_series_v1', {
    p_company_id: input.companyId, p_actor_user_id: input.actorUserId, p_environment: input.environment,
    p_prefix: input.prefix, p_next_number: input.nextNumber, p_expected_next: input.expectedNext,
  })
  if (error) {
    const refusal = databaseRefusal(error)
    if (!refusal) throw error
    const lowest = typeof error.details === 'string' && /^[0-9]{1,12}$/.test(error.details) ? ` Lägsta möjliga nummer är ${error.details}.` : ''
    throw new InvoiceNumberSeriesError(`${refusal.message}${lowest}`)
  }
  const changed = (data as Row | null)?.changed
  if (typeof changed !== 'boolean') throw new Error('invoice_number_series_unverified')
  return { changed }
}
