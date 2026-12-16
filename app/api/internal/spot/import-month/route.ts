import { NextResponse } from 'next/server'
import { billingMonthAliasConflictMessage, hasConflictingBillingMonthAliases } from '@/lib/billing/billingMonthInput'
import { internalApiError } from '@/lib/http/apiError'
import { requireAdminApiAccess } from '@/lib/admin/apiGuards'
import { importSpotPricesForMonth } from '@/lib/pricing/spot/spotPriceImporter'
import { isPriceArea, type PriceArea } from '@/lib/pricing/types'
import { parseBillingMonth } from '@/lib/time/stockholm'

export const runtime = 'nodejs'
export const dynamic = 'force-dynamic'

export async function POST(request: Request) {
  const access = await requireAdminApiAccess(['pricing.write'])
  if (access.response) return access.response
  // Spot prices are market data shared by every company, so a company role
  // with pricing.write must not start a global import (F004).
  if (!access.guard.isPlatformAdmin) {
    return NextResponse.json({ error: 'Spotpriset gäller alla bolag. Bara Gridex kan importera eller låsa en månad.', error_code: 'platform_admin_required' }, { status: 403 })
  }

  try {
    const body = (await request.json().catch(() => null) ?? {}) as Record<string, unknown>
    if (hasConflictingBillingMonthAliases(body)) {
      return NextResponse.json({ error: billingMonthAliasConflictMessage }, { status: 400 })
    }
    const billingMonth = typeof body.billing_month === 'string' ? body.billing_month : typeof body.billingMonth === 'string' ? body.billingMonth : ''
    try {
      parseBillingMonth(billingMonth)
    } catch {
      return NextResponse.json({ error: 'billing_month måste anges som YYYY-MM.' }, { status: 400 })
    }

    const priceAreas: unknown[] | undefined = Array.isArray(body.price_areas) ? body.price_areas : Array.isArray(body.priceAreas) ? body.priceAreas : undefined
    if (priceAreas === undefined && (body.price_areas ?? body.priceAreas ?? undefined) !== undefined) {
      return NextResponse.json({ error: 'price_areas måste vara en lista.' }, { status: 400 })
    }

    if (priceAreas && !priceAreas.every((value): value is PriceArea => typeof value === 'string' && isPriceArea(value))) {
      return NextResponse.json({ error: 'price_areas får endast innehålla SE1, SE2, SE3 eller SE4.' }, { status: 400 })
    }

    const result = await importSpotPricesForMonth({ billingMonth, priceAreas, createdBy: access.guard.userId })
    return NextResponse.json({ data: result })
  } catch (error) {
    return internalApiError({ context: 'spot_import_failed', error, code: 'spot_import_failed', message: 'Spotprisimporten kunde inte slutföras.' })
  }
}
