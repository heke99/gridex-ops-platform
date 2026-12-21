import { requirePlatformAdminAccess } from '@/lib/admin/guards'
import { buildActorTestingEvidencePackage, renderActorTestingEvidenceCsv } from '@/lib/ediel/actorTestingEngine'
import { currentStockholmCalendarDate } from '@/lib/time/stockholm'

export const dynamic = 'force-dynamic'

function evidenceSlug(name: string | null | undefined, fallback: string) {
  return (name?.trim() || fallback).replace(/[^a-z0-9]+/gi, '-').toLowerCase()
}

export async function GET(_request: Request, context: { params: Promise<{ companyId: string }> }) {
  await requirePlatformAdminAccess()
  const { companyId } = await context.params
  const pkg = await buildActorTestingEvidencePackage(companyId)
  const csv = renderActorTestingEvidenceCsv(pkg)
  const filename = `actor-testing-evidence-${evidenceSlug(pkg.company.name, companyId)}-${currentStockholmCalendarDate()}.csv`
  return new Response(csv, {
    headers: {
      'content-type': 'text/csv; charset=utf-8',
      'content-disposition': `attachment; filename="${filename}"`,
    },
  })
}
