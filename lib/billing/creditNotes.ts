import { z } from 'zod'
import { UUID_PATTERN } from '@/lib/ediel/matching/postgrestFilter'
import { supabaseService } from '@/lib/supabase/service'
import { tenantSelect } from '@/lib/supabase/tenantQuery'

// N8: issued credit notes of one single invoice, read within one company. The database keeps the credit tables unreadable.

const uuid = z.string().regex(UUID_PATTERN)
const money = z.string().regex(/^-?[0-9]+\.[0-9]{2}$/)
export const creditNoteReceiptLinesSchema = z.array(z.object({
  // A line of a consolidated invoice has no stored invoice line; it carries the frozen description instead.
  originalLineId: uuid.nullable(), label: z.string().min(1).optional(),
  vatRate: z.string(), amountExVat: money, vatAmount: money, amountIncVat: money,
}).strict()).min(1)
const noteSchema = z.object({
  creditNoteId: uuid,
  creditNumber: z.string().regex(/^KR-[0-9]{6,}$/),
  originalInvoiceId: uuid,
  originalInvoiceNumber: z.string().min(1),
  mode: z.enum(['full', 'lines', 'amount']),
  currency: z.literal('SEK'),
  amountExVat: money, vatAmount: money, amountIncVat: money,
  issuedAt: z.string().refine(value => Number.isFinite(Date.parse(value))),
  reason: z.string().min(1),
  creditedAmountIncVat: money, remainingAmountIncVat: money,
  lines: creditNoteReceiptLinesSchema,
})
export type IssuedCreditNote = z.infer<typeof noteSchema>

type NotesRpc = (name: 'gridex_read_single_invoice_credit_notes_v1', args: { p_company_id: string; p_original_invoice_id: string }) =>
  PromiseLike<{ data: unknown; error: { code?: string; message?: string } | null }>

export async function readInvoiceCreditNotes(companyId: string, invoiceId: string): Promise<IssuedCreditNote[]> {
  const rpc = supabaseService.rpc.bind(supabaseService) as unknown as NotesRpc
  const { data, error } = await rpc('gridex_read_single_invoice_credit_notes_v1', { p_company_id: companyId, p_original_invoice_id: invoiceId })
  if (error) throw error
  const notes = z.array(noteSchema).parse(data)
  if (notes.some(note => note.originalInvoiceId.toLowerCase() !== invoiceId.toLowerCase())) throw new Error('credit_notes_invoice_mismatch')
  return notes
}

/** The invoice's stored lines in their order, with the description the customer saw. */
export async function readInvoiceLineLabels(companyId: string, invoiceId: string): Promise<Array<{ id: string; label: string }>> {
  const { data, error } = await tenantSelect(companyId, 'customer_invoice_lines', 'id,description,sort_order')
    .eq('invoice_id', invoiceId).order('sort_order', { ascending: true }).order('id', { ascending: true }).limit(500)
  if (error) throw error
  return ((data ?? []) as unknown as Array<{ id: string; description: string | null }>)
    .map(row => ({ id: row.id, label: row.description?.trim() || 'Fakturarad' }))
}
