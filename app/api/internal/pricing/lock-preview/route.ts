import { NextResponse } from 'next/server'
import { internalApiError } from '@/lib/http/apiError'
import { requireAdminApiAccess, requireAdminOperationalCompany } from '@/lib/admin/apiGuards'
import { lockFreshPricingPreview } from '@/lib/pricing/lockFreshPreview'

export const runtime = 'nodejs'
export const dynamic = 'force-dynamic'

export async function POST(request: Request) {
  const access = await requireAdminApiAccess(['pricing.write'])
  if (access.response) return access.response

  try {
    const companyId = await requireAdminOperationalCompany(access.guard)
    const body = (await request.json().catch(() => null) ?? {}) as Record<string, unknown>
    const pricingRunId = typeof body.pricing_run_id === 'string' ? body.pricing_run_id : typeof body.pricingRunId === 'string' ? body.pricingRunId : ''
    if (!pricingRunId) return NextResponse.json({ error: 'pricing_run_id krävs.' }, { status: 400 })

    const locked = await lockFreshPricingPreview({ companyId, pricingRunId, actorUserId: access.guard.userId })
    if (!locked.ok) return NextResponse.json({ error: locked.message }, { status: 409 })
    return NextResponse.json({ data: { status: 'locked', pricing_run_id: locked.pricingRunId, ...(locked.warnings ? { warnings: locked.warnings } : {}) } })
  } catch (error) {
    return internalApiError({ context: 'pricing_preview_lock_failed', error, code: 'pricing_preview_lock_failed', message: 'Prispreview kunde inte låsas.' })
  }
}
