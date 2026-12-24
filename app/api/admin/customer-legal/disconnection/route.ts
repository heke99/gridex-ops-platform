import { NextRequest, NextResponse } from 'next/server'
import { z } from 'zod'
import { requestedChangeHttp, requestedChangeHeaders, readRequestedChangeJson } from '@/lib/ediel/production/requestedChangeHttp'
import { recordDisconnectionReview, recordPaymentDemand, recordPaymentDemandService } from '@/lib/customer-legal/disconnectionReview'
import { openNotice, paymentDemandEvidence } from '@/lib/customer-legal/gates'

export const runtime = 'nodejs'
export const dynamic = 'force-dynamic'

const uuid = z.string().uuid()
const day = z.string().regex(/^\d{4}-\d{2}-\d{2}$/)
const text = (max: number) => z.string().trim().min(1).max(max)
const scope = { customerId: uuid, contractId: uuid, meteringPointId: uuid }
const body = z.discriminatedUnion('kind', [
  z.object({ kind: z.literal('review'), ...scope, matter: text(64), municipalityCode: z.string().regex(/^\d{4}$/).optional(),
    actionOn: day, assessedOn: day, source: text(300), applicableLawReviewed: z.boolean(),
    complaint: z.enum(['none', 'answered', 'unanswered']), resolution: z.enum(['none', 'closed', 'pending']),
    complaintAbuseEstablished: z.boolean().optional(), resolutionAbuseEstablished: z.boolean().optional(),
    cause: z.enum(['payment', 'other']).optional(), material: z.boolean().optional(), requestedOn: day.optional(), remedyBy: day.optional(),
    individualPeriodVerified: z.boolean().optional(), remedied: z.boolean().optional(), seriousHarmRisk: z.boolean().optional(),
    harmExceptionEstablished: z.boolean().optional(), firstWarning: z.boolean().optional(), unpaid: z.boolean().optional(),
    disputed: z.boolean().optional(), lastDayRule: z.enum(['shift', 'unchanged', 'unknown']).optional(),
    municipalResponse: z.enum(['no_undertaking', 'no_response_in_time', 'written_undertaking', 'unknown']).optional(),
    municipalResponseOn: z.iso.date().optional(),
    decision: z.enum(['proceed', 'hold']).optional() }).strict().refine(review => {
      const known = review.municipalResponse === 'no_undertaking' || review.municipalResponse === 'written_undertaking'
      if (review.municipalResponse === 'no_response_in_time') return review.cause === 'payment' && review.municipalResponseOn === undefined
      return known
        ? review.cause === 'payment' && !!review.municipalResponseOn && review.municipalResponseOn <= review.assessedOn
        : review.municipalResponseOn === undefined
    }),
  // Utan noticeRecordId används kundens enda öppna underrättelse; databasen prövar att den gäller samma uppmaning.
  z.object({ kind: z.literal('payment_demand'), ...scope, demandReference: text(64), noticeRecordId: uuid.optional(), dispatchedOn: day,
    dispatchReference: text(200), includesDisconnectionInformation: z.boolean(), includesAlternativesInformation: z.boolean() }).strict(),
  // Delgivningen anges med uppmaningens id eller med samma kund, avtal, mätpunkt och referens.
  z.object({ kind: z.literal('payment_demand_service'), demandId: uuid.optional(), customerId: uuid.optional(), contractId: uuid.optional(),
    meteringPointId: uuid.optional(), demandReference: text(64).optional(), servedOn: day, serviceReference: text(200) }).strict()
    .refine(v => Boolean(v.demandId) !== Boolean(v.customerId && v.contractId && v.meteringPointId && v.demandReference)
      && (v.demandId ? !v.customerId && !v.contractId && !v.meteringPointId && !v.demandReference : true)),
])
const unresolved = (error: string) => NextResponse.json({ status: 'held', error }, { status: 409, headers: requestedChangeHeaders })

/**
 * C01–C08: an authorised user of the selected company records the documented disconnection
 * assessment, the payment demand with its joint dispatch, or its service. The company and the
 * recording user come only from the guard; the database checks the customer and the notice.
 */
export async function POST(request: NextRequest) {
  return requestedChangeHttp(['contracts.write', 'customers.read'], async guard => {
    const input = body.parse(await readRequestedChangeJson(request, 8192))
    const companyId = guard.companyId!, actorUserId = guard.userId
    let result: string | boolean
    if (input.kind === 'review') {
      const review: Omit<typeof input, 'kind'> & { kind?: string } = { ...input }
      delete review.kind
      try {
        result = await recordDisconnectionReview({ ...review, companyId, actorUserId })
      } catch (error) {
        if (error instanceof Error && error.message === 'disconnection_review_silence_unverified') {
          return unresolved('Kontrollera delgivningen, sista svarsdag och tidigare åtaganden. Uteblivet svar får registreras först när fristen har gått ut.')
        }
        throw error
      }
    } else if (input.kind === 'payment_demand') {
      const { noticeRecordId, ...rest } = input
      const demand: Omit<typeof rest, 'kind'> & { kind?: string } = { ...rest }
      delete demand.kind
      const notice = noticeRecordId ? null : await openNotice(companyId, demand.customerId)
      if (!noticeRecordId && (!notice || notice.reference !== demand.demandReference || notice.contractId !== demand.contractId
        || notice.pointId !== demand.meteringPointId)) return unresolved('Kunden har ingen entydig öppen underrättelse för samma betalningsuppmaning.')
      result = await recordPaymentDemand({ ...demand, noticeRecordId: noticeRecordId ?? notice!.id, companyId, actorUserId })
    } else {
      const evidence = input.demandId ? null : await paymentDemandEvidence(companyId, input.customerId!, {
        contractId: input.contractId!, pointId: input.meteringPointId!, reference: input.demandReference! })
      const demandId = input.demandId ?? evidence?.id
      if (!demandId) return unresolved('Betalningsuppmaningen är inte registrerad för kunden, avtalet och anläggningen.')
      result = await recordPaymentDemandService({ demandId, servedOn: input.servedOn, serviceReference: input.serviceReference, companyId, actorUserId })
    }
    return NextResponse.json({ status: 'recorded', kind: input.kind, result }, { status: 201, headers: requestedChangeHeaders })
  })
}
