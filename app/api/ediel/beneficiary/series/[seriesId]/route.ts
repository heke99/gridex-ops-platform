import { NextRequest, NextResponse } from 'next/server'
import { requireAdminApiAccess } from '@/lib/admin/apiGuards'
import { accessDenialReason, logAccessDenied } from '@/lib/audit/accessDenial'
import { projectEdielSeriesToBeneficiary } from '@/lib/ediel/services/projection'
import { createEdielProjectionCursor, EdielProjectionQueryError, parseEdielProjectionRequest } from '@/lib/ediel/services/projectionRequest'

export const runtime = 'nodejs'
export const dynamic = 'force-dynamic'
const headers = { 'Cache-Control': 'private, no-store' }

export async function GET(request: NextRequest, context: { params: Promise<{ seriesId: string }> }) {
  const resource = async () => ({ resourceType: 'ediel_meter_reading_series', resourceId: (await context.params).seriesId, operation: 'read' }) as const
  const access = await requireAdminApiAccess(['metering.read'], { denialAudit: resource })
  if (access.response) return access.response
  const actor = { actorUserId: access.guard.userId, companyId: access.guard.companyId }
  if (!access.guard.companyId) {
    await logAccessDenied({ ...await resource(), ...actor, reason: 'company_not_selected' })
    return NextResponse.json({ error: 'Välj ett behörigt bolag.' }, { status: 403, headers })
  }
  try {
    const { seriesId } = await context.params
    const input = parseEdielProjectionRequest({ query: request.nextUrl.searchParams, seriesId,
      companyId: access.guard.companyId, actorUserId: access.guard.userId })
    // SQL rechecks active tenant membership, current versioned grant, owner
    // authority, source permission, purpose, fields and exact time window.
    const page = await projectEdielSeriesToBeneficiary(input)
    if (page.grantId !== input.grantId || page.grantVersion !== input.expectedGrantVersion || page.seriesId !== input.seriesId) throw new Error('ediel_projection_scope_mismatch')
    return NextResponse.json({ ...page, next: createEdielProjectionCursor(input, page.next) }, { headers })
  } catch (error) {
    if (error instanceof EdielProjectionQueryError) return NextResponse.json({ error: error.message }, { status: 400, headers })
    // No owner/source/raw diagnostic data escapes a rejected scoped read.
    await logAccessDenied({ ...await resource(), ...actor, reason: accessDenialReason(error) })
    return NextResponse.json({ error: 'Projekteringen kunde inte auktoriseras eller läsas.' }, { status: 403, headers })
  }
}
