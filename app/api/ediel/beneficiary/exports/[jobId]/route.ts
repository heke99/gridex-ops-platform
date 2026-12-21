import { NextRequest, NextResponse } from 'next/server'
import { requireAdminApiAccess } from '@/lib/admin/apiGuards'
import { accessDenialReason, logAccessDenied } from '@/lib/audit/accessDenial'
import { readBeneficiaryExport } from '@/lib/ediel/services/beneficiaryExport'

export const runtime = 'nodejs'
export const dynamic = 'force-dynamic'
const headers = { 'Cache-Control': 'private, no-store' }

export async function GET(_request: NextRequest, context: { params: Promise<{ jobId: string }> }) {
  const resource = async () => ({ resourceType: 'ediel_beneficiary_export', resourceId: (await context.params).jobId, operation: 'read' }) as const
  const access = await requireAdminApiAccess(['metering.read'], { denialAudit: resource })
  if (access.response) return access.response
  const actor = { actorUserId: access.guard.userId, companyId: access.guard.companyId }
  if (!access.guard.companyId) {
    await logAccessDenied({ ...await resource(), ...actor, reason: 'company_not_selected' })
    return NextResponse.json({ error: 'Välj ett behörigt bolag.' }, { status: 403, headers })
  }
  try {
    const { jobId } = await context.params
    if (!/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(jobId)) return NextResponse.json({ error: 'Ogiltigt export-ID.' }, { status: 400, headers })
    return NextResponse.json(await readBeneficiaryExport({ beneficiaryCompanyId: access.guard.companyId, actorUserId: access.guard.userId, jobId }), { headers })
  } catch (error) {
    await logAccessDenied({ ...await resource(), ...actor, reason: accessDenialReason(error) })
    return NextResponse.json({ error: 'Exporten kunde inte auktoriseras eller läsas.' }, { status: 403, headers })
  }
}
