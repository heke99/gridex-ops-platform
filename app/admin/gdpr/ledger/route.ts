// Export of the GDPR erasure ledger for the selected company
// (docs/gdpr/erasure-flow.md, "Full återställning"). The document holds ids,
// case references, categories and timestamps only — no personal data.
import { requireAdminActionAccess } from '@/lib/admin/guards'
import { CUSTOMER_ERASURE_PERMISSION, ErasureCommandError, callErasureCommand } from '@/lib/gdpr/erasure'
import { assertUserCanOperateCompany } from '@/lib/tenant/scope'

export const dynamic = 'force-dynamic'

export async function GET(): Promise<Response> {
  let actorUserId: string
  let companyId: string
  try {
    const access = await requireAdminActionAccess({ allOf: [CUSTOMER_ERASURE_PERMISSION] })
    if (!access.companyId) return Response.json({ error: 'customer_erasure_company_required' }, { status: 400 })
    actorUserId = access.userId
    companyId = await assertUserCanOperateCompany(access.userId, access.companyId)
  } catch {
    return Response.json({ error: 'forbidden' }, { status: 403 })
  }
  try {
    const document = await callErasureCommand<Record<string, unknown>>('gridex_customer_erasure_ledger_export_v1', {
      p_company_id: companyId,
      p_actor_user_id: actorUserId,
    })
    const day = new Date().toISOString().slice(0, 10)
    return new Response(`${JSON.stringify(document, null, 2)}\n`, {
      status: 200,
      headers: {
        'content-type': 'application/json; charset=utf-8',
        'content-disposition': `attachment; filename="raderingslogg-${companyId}-${day}.json"`,
        'cache-control': 'no-store',
      },
    })
  } catch (error) {
    const code = error instanceof ErasureCommandError ? error.code : 'unknown'
    return Response.json({ error: code }, { status: code === 'customer_erasure_permission_required' ? 403 : 500 })
  }
}
