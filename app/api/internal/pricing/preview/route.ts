import { billingMonthAliasConflictMessage, hasConflictingBillingMonthAliases } from '@/lib/billing/billingMonthInput'
import { NextResponse } from 'next/server'
import { internalApiError } from '@/lib/http/apiError'
import { requireAdminApiAccess, requireAdminOperationalCompany } from '@/lib/admin/apiGuards'
import { calculatePricingPreviewForBillingMonth, calculatePricingPreviewForUnderlay } from '@/lib/pricing/engine'
import { manualPricingError } from '@/lib/pricing/manualPricingError'
import { parseBillingMonth } from '@/lib/time/stockholm'

export const runtime = 'nodejs'
export const dynamic = 'force-dynamic'

function isBillingPeriodLockError(message: string): boolean {
  return /Fakturaperioden .* (är locked|är exported|är closed|är låst|låst för)/i.test(message)
}

export async function POST(request: Request) {
  const access = await requireAdminApiAccess(['pricing.write'])
  if (access.response) return access.response

  try {
    const companyId = await requireAdminOperationalCompany(access.guard)
    const body = (await request.json().catch(() => null) ?? {}) as Record<string, unknown>
    const billingUnderlayId = typeof body.billing_underlay_id === 'string' ? body.billing_underlay_id : typeof body.billingUnderlayId === 'string' ? body.billingUnderlayId : ''
    const billingMonth = typeof body.billing_month === 'string' ? body.billing_month : typeof body.billingMonth === 'string' ? body.billingMonth : ''
    const persist = body.persist !== false

    if (billingUnderlayId) {
      const result = await calculatePricingPreviewForUnderlay({ companyId, billingUnderlayId, persist })
      return NextResponse.json({ data: result })
    }

    if (hasConflictingBillingMonthAliases(body)) {
      return NextResponse.json({ error: billingMonthAliasConflictMessage }, { status: 400 })
    }

    try {
      parseBillingMonth(billingMonth)
    } catch {
      return NextResponse.json({ error: 'billing_underlay_id eller billing_month måste anges.' }, { status: 400 })
    }

    const result = await calculatePricingPreviewForBillingMonth({ companyId, billingMonth, persist })
    if (result.underlays === 0) return NextResponse.json({ error: result.errors[0], data: result }, { status: 400 })
    return NextResponse.json({ data: result })
  } catch (error) {
    const internalMessage = error instanceof Error ? error.message : ''
    return internalApiError({
      context: 'pricing-preview',
      error,
      code: 'pricing_preview_failed',
      message: 'Prispreview kunde inte skapas.',
      status: isBillingPeriodLockError(internalMessage) ? 409 : 500,
      ...manualPricingError(error),
    })
  }
}
