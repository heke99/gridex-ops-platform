import { supabaseService } from '@/lib/supabase/service'

export type InvoiceFileHandoff = {
  fileId: string
  fetched: boolean
  confirmable: boolean
  confirmedAt: string | null
  undoUntil: string | null
  undoOpen: boolean
}

const MESSAGES: Record<string, string> = {
  invoice_file_not_fetched: 'Hämta filen och lämna den till fakturapartnern innan du bekräftar.',
  invoice_file_handoff_not_possible: 'Filen är stoppad eller av äldre typ och kan inte bekräftas.',
  invoice_file_handoff_only_groups: 'Filen innehåller bara samlingsfakturor. De utfärdas var för sig.',
  invoice_file_handoff_undo_closed: 'Bekräftelsen kan inte ångras längre. Tiden har gått ut eller så har något annat redan hänt med en faktura i filen.',
  invoice_file_handoff_month_locked: 'Månaden är låst. Bekräftelsen kan därför inte ångras. Lås upp månaden först om den ska ändras.',
  invoice_file_receipt_missing: 'Filens kvitto saknas i arkivet. Det går därför inte att bekräfta här att filen är lämnad, och fakturorna är oförändrade.',
  invoice_file_items_changed: 'Fakturorna i filen har ändrats. Ladda om sidan och kontrollera dem.',
  invoice_file_dates_missing: 'Filen saknar utfärdandedag och förfallodag för en faktura. Den kan därför inte räknas som skickad.',
  invoice_file_handoff_company_not_operational: 'Bolaget är inte aktivt. Filen kan inte bekräftas eller ångras nu.',
  invoice_file_not_found: 'Fakturafilen hittades inte.',
}
export const invoiceFileHandoffMessage = (code: string) => (Object.hasOwn(MESSAGES, code) ? MESSAGES[code] : 'Ändringen kunde inte sparas. Försök igen.')

// Added by 20270120664001; not yet in the generated Database types.
type RpcName = 'gridex_read_invoice_file_handoffs_v1' | 'gridex_confirm_invoice_file_handoff_v1' | 'gridex_undo_invoice_file_handoff_v1'
async function call(name: RpcName, args: Record<string, unknown>): Promise<unknown> {
  const client = supabaseService as unknown as {
    rpc(name: RpcName, args: Record<string, unknown>): PromiseLike<{ data: unknown; error: { message?: string } | null }>
  }
  const { data, error } = await client.rpc(name, args)
  if (error) throw new Error(error.message ?? 'invoice_file_handoff_failed')
  return data
}

function decode(value: unknown): InvoiceFileHandoff {
  const row = (value ?? {}) as Record<string, unknown>
  if (typeof row.fileId !== 'string' || typeof row.fetched !== 'boolean' || typeof row.confirmable !== 'boolean' || typeof row.undoOpen !== 'boolean') {
    throw new Error('invoice_file_handoff_invalid')
  }
  const date = (entry: unknown) => (typeof entry === 'string' ? entry : null)
  return { fileId: row.fileId, fetched: row.fetched, confirmable: row.confirmable, confirmedAt: date(row.confirmedAt), undoUntil: date(row.undoUntil), undoOpen: row.undoOpen }
}

export async function listInvoiceFileHandoffs(companyId: string, fileIds: string[]): Promise<Map<string, InvoiceFileHandoff>> {
  const ids = [...new Set(fileIds)]
  const result = new Map<string, InvoiceFileHandoff>()
  for (let at = 0; at < ids.length; at += 200) {
    const data = await call('gridex_read_invoice_file_handoffs_v1', { p_company_id: companyId, p_file_ids: ids.slice(at, at + 200) })
    if (!Array.isArray(data)) throw new Error('invoice_file_handoff_invalid')
    for (const row of data.map(decode)) result.set(row.fileId, row)
  }
  return result
}

export async function changeInvoiceFileHandoff(input: { companyId: string; fileId: string; actorUserId: string; undo: boolean }) {
  return decode(await call(input.undo ? 'gridex_undo_invoice_file_handoff_v1' : 'gridex_confirm_invoice_file_handoff_v1',
    { p_company_id: input.companyId, p_file_id: input.fileId, p_actor_user_id: input.actorUserId }))
}
