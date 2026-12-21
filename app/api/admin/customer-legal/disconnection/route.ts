import { NextRequest, NextResponse } from 'next/server'
import { z } from 'zod'
import { requestedChangeHttp, requestedChangeHeaders, readRequestedChangeJson } from '@/lib/ediel/production/requestedChangeHttp'
import { recordDisconnectionReview, recordPaymentDemand, recordPaymentDemandService } from '@/lib/customer-legal/disconnectionReview'

export const runtime = 'nodejs'
export const dynamic = 'force-dynamic'

const uuid = z.string().uuid()
const day = z.string().regex(/^\d{4}-\d{2}-\d{2}$/)
const text = (max: number) => z.string().trim().min(1).max(max)
const scope = { customerId: uuid, contractId: uuid, meteringPointId: uuid }
const body = z.discriminatedUnion('kind', [
  z.object({ kind: z.literal('review'), ...scope, matter: text(64), municipalityCode: z.string().regex(/^\d{4}$/),
    actionOn: day, assessedOn: day, source: text(300), applicableLawReviewed: z.boolean(),
    complaint: z.enum(['none', 'answered', 'unanswered']), resolution: z.enum(['none', 'closed', 'pending']),
    complaintAbuseEstablished: z.boolean().optional(), resolutionAbuseEstablished: z.boolean().optional(),
    cause: z.enum(['payment', 'other']).optional(), material: z.boolean().optional(), requestedOn: day.optional(), remedyBy: day.optional(),
    individualPeriodVerified: z.boolean().optional(), remedied: z.boolean().optional(), seriousHarmRisk: z.boolean().optional(),
    harmExceptionEstablished: z.boolean().optional(), firstWarning: z.boolean().optional(), unpaid: z.boolean().optional(),
    disputed: z.boolean().optional(), lastDayRule: z.enum(['shift', 'unchanged', 'unknown']).optional(),
    municipalResponse: z.enum(['no_undertaking', 'written_undertaking', 'unknown']).optional(),
    decision: z.enum(['proceed', 'hold']).optional() }).strict(),
  z.object({ kind: z.literal('payment_demand'), ...scope, demandReference: text(64), noticeRecordId: uuid, dispatchedOn: day,
    dispatchReference: text(200), includesDisconnectionInformation: z.boolean(), includesAlternativesInformation: z.boolean() }).strict(),
  z.object({ kind: z.literal('payment_demand_service'), demandId: uuid, servedOn: day, serviceReference: text(200) }).strict(),
])

/**
 * C01–C08: an authorised user of the selected company records the documented disconnection
 * assessment, the payment demand with its joint dispatch, or its service. The company and the
 * recording user come only from the guard; the database checks the customer and the notice.
 */
export async function POST(request: NextRequest) {
  return requestedChangeHttp(['contracts.write', 'customers.read'], async guard => {
    const input = body.parse(await readRequestedChangeJson(request, 8192))
    const companyId = guard.companyId!, actorUserId = guard.userId
    const { kind, ...rest } = input
    const id = kind === 'review' ? await recordDisconnectionReview({ ...(rest as Omit<Extract<typeof input, { kind: 'review' }>, 'kind'>), companyId, actorUserId })
      : kind === 'payment_demand' ? await recordPaymentDemand({ ...(rest as Omit<Extract<typeof input, { kind: 'payment_demand' }>, 'kind'>), companyId, actorUserId })
      : await recordPaymentDemandService({ ...(rest as Omit<Extract<typeof input, { kind: 'payment_demand_service' }>, 'kind'>), companyId, actorUserId })
    return NextResponse.json({ status: 'recorded', kind, result: id }, { status: 201, headers: requestedChangeHeaders })
  })
}
