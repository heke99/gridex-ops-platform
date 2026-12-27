import 'server-only'

import { createHash } from 'node:crypto'
import { quotePostgrestValue } from '@/lib/ediel/matching/postgrestFilter'
import { InvalidReadModelResponseError } from '@/lib/read-models/readResult'
import { supabaseService } from '@/lib/supabase/service'
import { isUuid } from '@/lib/validation/uuid'
import { PORTAL_PUBLISHED_INVOICE_STATUSES } from './format'
import { withInvoiceCreditTotals } from './invoiceCreditTotals'
import { decodePortalCursor, encodePortalCursor, PortalCursorError } from './keysetPagination'
import type { CustomerInvoiceRow, CustomerPortalContext } from './types'

const PAGE_SIZE = 100
const SELECT = 'id,company_id,customer_id,invoice_number,partner_invoice_reference,period_start,period_end,due_date,amount_inc_vat,amount_to_pay,currency,status,total_kwh,source_system,issued_at,created_at'
type InvoiceHistoryRow = Pick<CustomerInvoiceRow, 'id' | 'invoice_number' | 'partner_invoice_reference' | 'period_start' | 'period_end' | 'due_date'
  | 'amount_inc_vat' | 'amount_to_pay' | 'currency' | 'status' | 'total_kwh' | 'source_system' | 'issued_at' | 'created_at'>
type Position = Pick<InvoiceHistoryRow, 'id' | 'issued_at' | 'created_at'>
const isTimestamp = (value: unknown): value is string => typeof value === 'string' && Number.isFinite(Date.parse(value))

export async function listPortalInvoiceHistory(context: CustomerPortalContext, cursor?: string) {
  const { companyId, customerIds } = context
  const empty = { invoices: [] as InvoiceHistoryRow[], nextCursor: null as string | null, continued: false }
  if (!companyId || !customerIds.length) return empty

  const scope = {
    companyId,
    customerId: createHash('sha256').update([...customerIds].sort().join(',')).digest('hex'),
    resource: 'portal-invoice-history',
  }
  const tuple = decodePortalCursor({ ...scope, cursor })
  let position: Position | undefined
  if (tuple) {
    const [issued, created, extra] = tuple.orderValue.split('\n')
    if ((issued && !isTimestamp(issued)) || !isTimestamp(created) || extra !== undefined) throw new PortalCursorError()
    position = { id: tuple.id, issued_at: issued || null, created_at: created }
  }

  const baseQuery = (limit: number) => supabaseService.from('customer_invoices').select(SELECT)
    .eq('company_id', companyId)
    .in('customer_id', customerIds)
    .in('status', PORTAL_PUBLISHED_INVOICE_STATUSES)
    .order('issued_at', { ascending: false, nullsFirst: false })
    .order('created_at', { ascending: false })
    .order('id', { ascending: false })
    .limit(limit)

  const invoices: InvoiceHistoryRow[] = []
  const received = new Set<string>()
  while (invoices.length <= PAGE_SIZE) {
    const limit = PAGE_SIZE + 1 - invoices.length
    let query = baseQuery(limit)
    if (position) {
      const created = quotePostgrestValue(position.created_at)
      const laterInPage = `created_at.lt.${created},and(created_at.eq.${created},id.lt.${position.id})`
      if (position.issued_at === null) {
        query = query.is('issued_at', null).or(laterInPage)
      } else {
        const issued = quotePostgrestValue(position.issued_at)
        query = query.or(`issued_at.lt.${issued},and(issued_at.eq.${issued},or(${laterInPage})),issued_at.is.null`)
      }
    }
    const { data, error } = await query
    if (error) throw error
    if (data.length === 0) break
    if (data.length > limit) throw new InvalidReadModelResponseError()
    for (const row of data) {
      if (row.company_id !== companyId || !row.customer_id || !customerIds.includes(row.customer_id)
        || !PORTAL_PUBLISHED_INVOICE_STATUSES.some(status => status === row.status)
        || !isUuid(row.id) || !isTimestamp(row.created_at) || (row.issued_at !== null && !isTimestamp(row.issued_at))
        || row.id === position?.id || received.has(row.id)) throw new InvalidReadModelResponseError()
      received.add(row.id)
      invoices.push(row)
    }
    position = invoices.at(-1)
  }

  const last = invoices[PAGE_SIZE - 1]
  const nextCursor = invoices.length > PAGE_SIZE ? encodePortalCursor({
    ...scope, tuple: { id: last.id, orderValue: `${last.issued_at ?? ''}\n${last.created_at}` },
  }) : null
  return { invoices: await withInvoiceCreditTotals(companyId, invoices.slice(0, PAGE_SIZE)), nextCursor, continued: Boolean(tuple) }
}
