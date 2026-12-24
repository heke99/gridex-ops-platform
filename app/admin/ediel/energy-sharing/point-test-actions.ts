'use server'

import { revalidatePath } from 'next/cache'
import { redirect } from 'next/navigation'
import { requireAdminActionAccess } from '@/lib/admin/guards'
import { createSupabaseServerClient } from '@/lib/supabase/server'
import { requireOperationalCompanyId } from '@/lib/tenant/scope'
import { ENERGY_SHARING_PERMISSION } from '@/lib/ediel/energySharing/manualCases'
import { registeredAssociation } from '@/lib/ediel/rulebook/registeredAssociation'
import { isUuid } from '@/lib/validation/uuid'

const route = '/admin/ediel/energy-sharing'
const invalid = route + '?error=sharing_test_invalid'
const forbidden = route + '?error=energy_sharing_forbidden'

export async function savePointTest(form: FormData) {
  function value(name: string) {
    const values = form.getAll(name)
    if (!values.length) return ''
    const [item] = values
    if (values.length !== 1 || typeof item !== 'string' || /\p{Cc}/u.test(item) || [...item.trim()].length > 256) redirect(invalid)
    return item.trim()
  }
  const access = await requireAdminActionAccess({ allOf: [ENERGY_SHARING_PERMISSION] })
  const companyId = await requireOperationalCompanyId(access.userId)
  if (access.companyId !== companyId || value('companyId') !== companyId) redirect(forbidden)
  const caseId = value('caseId'), pointId = value('pointId'), environment = value('environment')
  const mode = value('mode'), scopeDecision = value('scopeDecision')
  const pointFunction = value('pointFunction'), reference = value('reference'), decision = value('decision')
  if (!isUuid(caseId) || !isUuid(pointId) || !['test','production'].includes(environment) ||
      !['outside','watch','report'].includes(mode) || !scopeDecision) redirect(invalid)
  if (mode === 'report' ? (!reference || !decision || !['production','consumption'].includes(pointFunction))
    : Boolean(reference || decision || pointFunction)) redirect(invalid)
  // The explicit confirmation names the exact test scope. SQL also checks
  // the point function against the registered point in this company's case.
  const evidence = mode === 'report' ? {
    participant: true, scopeDecision, pointFunction, reference, decision,
    process: 'measurementAccess', role: 'DGI', purpose: 'S19', minutes: 15,
    prodat: registeredAssociation('PRODAT','27-A'), aperak: registeredAssociation('APERAK','27-A'),
  } : { participant: mode === 'watch', scopeDecision }
  const client = await createSupabaseServerClient()
  const { data: { user } } = await client.auth.getUser()
  if (!user || user.id !== access.userId) redirect(forbidden)
  const { data, error } = await client.rpc('gridex_sharing_point_test_v1' as never, {
    p_company_id: companyId, p_case_id: caseId, p_point_id: pointId, p_environment: environment, p_evidence: evidence,
  } as never)
  if (error?.message === 'sharing_test_invalid') redirect(invalid)
  if (error?.code === '42501') redirect(forbidden)
  const result = (data as { result?: string } | null)?.result
  if (error || (result !== 'recorded' && result !== 'unchanged')) redirect(route + '?error=energy_sharing_failed')
  revalidatePath(route)
  redirect(route + '?ok=1')
}
