import { NextResponse, type NextRequest } from 'next/server'
import { z } from 'zod'
import { requireAdminApiAccess, requireAdminOperationalCompany } from '@/lib/admin/apiGuards'
import { ApiInputError, readJsonObject } from '@/lib/api/strictRequest'
import { CREDIT_NOTE_EMAIL_STAFF_TEXT, sendCreditNoteEmail } from '@/lib/billing/creditNoteEmail'
import { UUID_PATTERN } from '@/lib/ediel/matching/postgrestFilter'
import { internalApiError } from '@/lib/http/apiError'
import { supabaseService } from '@/lib/supabase/service'

export const runtime = 'nodejs'
export const dynamic = 'force-dynamic'

const headers = { 'Cache-Control': 'no-store' }
const uuid = z.string().regex(UUID_PATTERN)
const inputSchema = z.object({ decision_id: uuid, intent_sha256: z.string().regex(/^[a-f0-9]{64}$/) }).strict()
const receiptSchema = z.object({
  creditNoteId: uuid, creditNumber: z.string().regex(/^KR-[0-9]{6,}$/), originalInvoiceId: uuid, originalStatus: z.literal('credited'),
  amountIncVat: z.string().regex(/^-[0-9]+\.[0-9]{2}$/), issuedAt: z.string().min(1), existing: z.boolean(),
})
const changed = [409, 'Originalunderlaget har ändrats. Läs om ärendet.'] as const
const faults = new Map<string, readonly [number, string]>([
  ['42501:invoice_group_credit_forbidden', [403, 'Kreditnotan får inte utfärdas: du saknar ekonomibehörigheten för krediter i bolaget, eller så är bolaget pausat.']],
  ['P0002:invoice_group_credit_request_missing', [404, 'Begäran om helkredit hittades inte i valt bolag.']],
  ['40001:invoice_group_credit_original_changed', changed],
  ['23514:invoice_group_file_source_invalid', changed],
  ['23514:invoice_group_credit_approval_required', [409, 'Ett godkännande från ekonomi krävs först.']],
  ['23505:invoice_group_credit_already_reconciled', [409, 'Fakturan är redan avstämd mot uppmätt förbrukning och krediteras i avstämningen. En kreditnota till skulle ge kunden pengarna två gånger.']],
  ['23505:invoice_group_credit_already_issued', [409, 'Samlingsfakturan är redan krediterad.']],
  ['23514:invoice_group_credit_nothing_charged', [409, 'Fakturan hade 0 kr att betala efter avdragna kreditnotor. Det finns inget att kreditera.']],
  ['23514:invoice_group_credit_rows_unusable', [409, 'Den utfärdade fakturans rader saknar momssats eller hela ören. Kontakta supporten.']],
  ['23514:finance_copy_retention_tombstoned', [410, 'Originalunderlaget får inte längre användas.']],
])

/** Issues the credit note of a whole consolidated production invoice, after the recorded finance decision, and mails it to the customer. */
export async function POST(request: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  try {
    const access = await requireAdminApiAccess(['billing_underlay.export'])
    if (access.response) {
      access.response.headers.set('Cache-Control', 'no-store')
      return access.response
    }
    const { id } = await params
    const input = inputSchema.safeParse(await readJsonObject(request, 4_096))
    if (!UUID_PATTERN.test(id) || !input.success) throw new ApiInputError('Ange ärendets beslut och kontrollsumma.', 'group_credit_input_invalid', 400)
    const companyId = await requireAdminOperationalCompany(access.guard)
    const rpc = supabaseService.rpc.bind(supabaseService) as unknown as (name: 'gridex_issue_group_invoice_credit_v1', args: Record<string, string>) =>
      PromiseLike<{ data: unknown; error: { code?: string; message?: string } | null }>
    const { data, error } = await rpc('gridex_issue_group_invoice_credit_v1', {
      p_company_id: companyId, p_intent_id: id.toLowerCase(), p_finance_decision_id: input.data.decision_id,
      p_intent_sha256: input.data.intent_sha256, p_actor_user_id: access.guard.userId,
    })
    if (error) {
      const fault = faults.get(`${error.code}:${error.message}`)
      if (fault) return NextResponse.json({ error: fault[1] }, { status: fault[0], headers })
      throw error
    }
    const receipt = receiptSchema.parse(data)
    const customerNotice = CREDIT_NOTE_EMAIL_STAFF_TEXT[await sendCreditNoteEmail({
      companyId, invoiceId: receipt.originalInvoiceId, creditNoteId: receipt.creditNoteId, actorUserId: access.guard.userId,
    })]
    return NextResponse.json({ credit_number: receipt.creditNumber, credit_note_id: receipt.creditNoteId, original_invoice_id: receipt.originalInvoiceId,
      amount_inc_vat: receipt.amountIncVat, issued_at: receipt.issuedAt, customer_notice: customerNotice, replayed: receipt.existing },
    { status: receipt.existing ? 200 : 201, headers })
  } catch (error) {
    if (error instanceof ApiInputError) return NextResponse.json({ error: error.message, code: error.code }, { status: error.status, headers })
    const response = internalApiError({ context: 'group_invoice_credit_issue', error, code: 'group_invoice_credit_failed', message: 'Kreditnotan kunde inte utfärdas.' })
    response.headers.set('Cache-Control', 'no-store')
    return response
  }
}
