'use server'

// R04 / AV10. The company is the selected operational company. The database
// checks the permission, the terms and the DGI grant again and writes the audit log.
import { revalidatePath } from 'next/cache'
import { redirect } from 'next/navigation'
import { requireAdminActionAccess, requireCompanyOperationalActionAccess } from '@/lib/admin/guards'
import {
  av10Period, decideE66Peak, E66PeakReviewError, registerE66Av10Terms, revokeE66Av10Terms, type PeakScope,
} from '@/lib/ediel/utilts/e66PeakReview'
import { tenantSelect } from '@/lib/supabase/tenantQuery'
import { isUuid } from '@/lib/validation/uuid'
import { peakErrorCode } from './feedback'

const PATH = '/admin/ediel/e66-peak-reviews'
const WRITE = { allOf: ['metering.write'] }

function text(form: FormData, key: string): string {
  const value = form.get(key)
  return typeof value === 'string' ? value.trim() : ''
}

async function scope(form: FormData): Promise<PeakScope> {
  const selected = await requireAdminActionAccess(WRITE)
  if (!selected.companyId) throw new E66PeakReviewError('e66_peak_operator_required')
  const access = await requireCompanyOperationalActionAccess(selected.companyId, WRITE)
  return { companyId: selected.companyId, actorUserId: access.userId, environment: text(form, 'environment') === 'production' ? 'production' : 'test' }
}

async function run(form: FormData, result: string, work: (scope: PeakScope) => Promise<void>): Promise<never> {
  let query: string
  try {
    await work(await scope(form))
    query = `ok=${result}`
  } catch (error) { query = `error=${peakErrorCode(error)}` }
  revalidatePath(PATH)
  redirect(`${PATH}?environment=${text(form, 'environment') === 'production' ? 'production' : 'test'}&${query}`)
}

export async function decideE66PeakAction(form: FormData): Promise<void> {
  const decision = text(form, 'decision') === 'approved' ? 'approved' : text(form, 'decision') === 'rejected' ? 'rejected' : null
  await run(form, decision ?? '', async own => {
    const sourceId = text(form, 'source_id'), previousId = text(form, 'previous_id')
    if (!decision || !isUuid(sourceId) || (previousId && !isUuid(previousId))) throw new E66PeakReviewError('e66_peak_decision_invalid')
    await decideE66Peak(own, { sourceId, decision, reason: text(form, 'reason'), previousId: previousId || null })
  })
}

export async function registerE66Av10TermsAction(form: FormData): Promise<void> {
  await run(form, 'registered', async own => {
    const point = text(form, 'object_id'), role = text(form, 'role'), product = text(form, 'product')
    if (!/^\d{18}$/.test(point) || (role !== 'DDQ' && role !== 'DGI') || (product !== 'E66-peak' && product !== 'E66-timed-peak')) {
      throw new E66PeakReviewError('e66_av10_terms_invalid')
    }
    const { data, error } = await tenantSelect(own.companyId, 'metering_points', 'id').eq('normalized_metering_point_id', point).limit(2)
    if (error) throw error
    const rows = (data ?? []) as unknown as { id: string }[]
    if (rows.length !== 1) throw new E66PeakReviewError('e66_av10_point_required')
    await registerE66Av10Terms(own, {
      meteringPointId: rows[0].id, role, product, sourceReference: text(form, 'source_reference'),
      ...av10Period(text(form, 'valid_from'), text(form, 'valid_through') || null),
    })
  })
}

export async function revokeE66Av10TermsAction(form: FormData): Promise<void> {
  await run(form, 'revoked', async own => {
    const agreementId = text(form, 'agreement_id')
    if (!isUuid(agreementId)) throw new E66PeakReviewError('e66_av10_terms_not_found')
    await revokeE66Av10Terms(own, agreementId, text(form, 'reason'))
  })
}
