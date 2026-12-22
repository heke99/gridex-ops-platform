import { NextResponse, type NextRequest } from 'next/server'
import { z } from 'zod'
import { requireAdminApiAccess, requireAdminOperationalCompany } from '@/lib/admin/apiGuards'
import { ApiInputError, readJsonObject } from '@/lib/api/strictRequest'
import { UUID_PATTERN } from '@/lib/ediel/matching/postgrestFilter'
import { internalApiError } from '@/lib/http/apiError'
import { supabaseService } from '@/lib/supabase/service'

export const runtime = 'nodejs'
export const dynamic = 'force-dynamic'

const headers = { 'Cache-Control': 'no-store' }
const uuid = z.string().regex(UUID_PATTERN)
const sha256 = z.string().regex(/^[a-f0-9]{64}$/)
const inputSchema = z.object({ decision_id: uuid, intent_sha256: sha256 }).strict()
const receiptSchema = z.object({
  creditId: uuid, creditNumber: z.string().min(1), bodySha256: sha256, originalInvoiceId: uuid, issuedAt: z.string().min(1),
  environment: z.literal('test'), status: z.literal('internal_test_credit_issued'), existing: z.boolean(),
}).strict()
const faults = new Map([
  ['42501:invoice_group_full_credit_test_issue_forbidden', [403, 'Testkrediten får inte utfärdas: du saknar behörighet eller bolaget är inte inställt på test med fakturafil.']],
  ['P0002:invoice_group_full_credit_test_intent_missing', [404, 'Begäran om helkredit i test hittades inte.']],
  ['40001:invoice_group_full_credit_original_changed', [409, 'Originalunderlaget har ändrats. Läs om ärendet.']],
  ['23514:invoice_group_full_credit_finance_approval_required', [409, 'Ett godkännande från ekonomi krävs först.']],
  ['23514:invoice_group_issue_issuer_required', [409, 'En godkänd utfärdare och nummerserie saknas för test.']],
  ['23505:invoice_group_full_credit_test_issue_conflict', [409, 'Testkrediten är redan utfärdad av en annan handläggare.']],
] as const)

/** Issues the credit of a whole consolidated invoice in TEST, after the recorded finance decision. Never in production. */
export async function POST(request: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  try {
    const access = await requireAdminApiAccess(['billing_underlay.export'])
    if (access.response) {
      access.response.headers.set('Cache-Control', 'no-store')
      return access.response
    }
    const { id } = await params
    const input = inputSchema.safeParse(await readJsonObject(request, 4_096))
    if (!UUID_PATTERN.test(id) || !input.success) throw new ApiInputError('Ange ärendets beslut och kontrollsumma.', 'group_test_credit_input_invalid', 400)
    const companyId = await requireAdminOperationalCompany(access.guard)
    const { data, error } = await supabaseService.rpc('gridex_issue_group_full_credit_test_v1', {
      p_company_id: companyId, p_intent_id: id.toLowerCase(), p_finance_decision_id: input.data.decision_id,
      p_intent_sha256: input.data.intent_sha256, p_actor_user_id: access.guard.userId,
    })
    if (error) {
      const fault = faults.get(`${error.code}:${error.message}` as Parameters<typeof faults.get>[0])
      if (fault) return NextResponse.json({ error: fault[1] }, { status: fault[0], headers })
      throw error
    }
    const receipt = receiptSchema.parse(data)
    return NextResponse.json({ credit_number: receipt.creditNumber, original_invoice_id: receipt.originalInvoiceId, issued_at: receipt.issuedAt, environment: 'test', replayed: receipt.existing },
      { status: receipt.existing ? 200 : 201, headers })
  } catch (error) {
    if (error instanceof ApiInputError) return NextResponse.json({ error: error.message, code: error.code }, { status: error.status, headers })
    const response = internalApiError({ context: 'group_full_credit_test_issue', error, code: 'group_full_credit_test_issue_failed', message: 'Testkrediten kunde inte utfärdas.' })
    response.headers.set('Cache-Control', 'no-store')
    return response
  }
}
