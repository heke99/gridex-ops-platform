import { NextResponse } from 'next/server'
import { internalApiError } from '@/lib/http/apiError'
import { requirePlatformAdminActionAccess } from '@/lib/admin/guards'
import { importSpotPricesForMonth } from '@/lib/pricing/spot/spotPriceImporter'
import { PRICE_AREAS, isPriceArea, type PriceArea } from '@/lib/pricing/types'
import { parseBillingMonth } from '@/lib/time/stockholm'

export const runtime = 'nodejs'
export const dynamic = 'force-dynamic'

const invalidAreasMessage = 'price_areas får endast innehålla SE1, SE2, SE3 eller SE4.'

function normaliseAreas(value: unknown): PriceArea[] | null {
  if (value === undefined || value === null || value === '') return PRICE_AREAS
  if (typeof value !== 'string' && !Array.isArray(value)) return null
  const parts: unknown[] = Array.isArray(value) ? value : value.split(',')
  if (!parts.every((part) => typeof part === 'string')) return null
  const areas = (parts as string[]).map((part) => part.trim().toUpperCase()).filter(Boolean)
  if (areas.length === 0) return PRICE_AREAS
  return areas.every(isPriceArea) ? areas as PriceArea[] : null
}

export async function POST(request: Request) {
  try {
    const admin = await requirePlatformAdminActionAccess()
    const body = (await request.json().catch(() => null) ?? {}) as Record<string, unknown>
    const rawMonth = body.billing_month ?? body.billingMonth
    let billingMonth: string
    try {
      billingMonth = parseBillingMonth(typeof rawMonth === 'string' ? rawMonth : '').value
    } catch {
      return NextResponse.json({ error: 'billing_month måste anges som YYYY-MM.' }, { status: 400 })
    }
    const priceAreas = normaliseAreas(body.price_areas ?? body.priceAreas)
    if (!priceAreas) return NextResponse.json({ error: invalidAreasMessage }, { status: 400 })
    const result = await importSpotPricesForMonth({ billingMonth, priceAreas, createdBy: admin.userId, triggerSource: 'manual' })
    return NextResponse.json({ ok: true, result })
  } catch (error) {
    return internalApiError({ context: 'platform_spot_import_failed', error, code: 'platform_spot_import_failed', message: 'Spotprisimporten kunde inte slutföras.' })
  }
}
