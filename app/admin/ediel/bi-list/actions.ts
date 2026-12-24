'use server'

import { requireCompanyOperationalActionAccess } from '@/lib/admin/guards'
import { reviewRpc } from '@/lib/ediel/reviews/ruleReviewStore'
import { BI_REVIEW_ROWS, previewBiList, type BiPartyLookup, type BiPreview } from '@/lib/ediel/biListPreview'

export type BiState = { error: string } | { result: BiPreview } | null

export async function inspectBi(company: string, _state: BiState, form: FormData): Promise<BiState> {
  const allOf = ['communication.read', 'customers.read']
  const guard = await requireCompanyOperationalActionAccess(company, { allOf })
  if (!company || guard.companyId !== company || !allOf.every(p => guard.permissions.includes(p))) {
    return { error: 'Välj ett bolag där du har läsrätt för kunder och kommunikation.' }
  }
  const file = form.get('file')
  if (!file || typeof file === 'string' || !file.size || file.size > 10485760) {
    return { error: 'Välj en BI-fil på högst 10 MiB.' }
  }
  let checkingParties = false
  const lookup: BiPartyLookup = async key => {
    checkingParties = true
    const { data, error } = await reviewRpc('gridex_bi_reconciliation_role_v2', {
      p_role: key.role, p_points: key.points,
      p_company_id: company, p_actor_user_id: guard.userId, p_environment: key.environment,
      p_recipient_ediel_id: key.recipient, p_network_ediel_id: key.network, p_valid_at: key.validAt,
    })
    if (error || !data) return null
    checkingParties = false
    return data as Awaited<ReturnType<BiPartyLookup>>
  }
  try {
    const bytes = await file.arrayBuffer()
    let payload: string
    try {
      payload = new TextDecoder('utf-8', { fatal: true }).decode(bytes)
    } catch {
      payload = new TextDecoder('iso-8859-1').decode(bytes)
    }
    const result = await previewBiList({
      companyId: company, environment: String(form.get('environment')), role: String(form.get('role')),
      day: String(form.get('day')), payload,
    }, lookup)
    return { result }
  } catch (error) {
    if (error instanceof Error && error.message === 'BI row limit') {
      return { error: `Förhandsgranskningen klarar högst ${BI_REVIEW_ROWS} detaljrader. Inga rader har prövats.` }
    }
    if (checkingParties || (error instanceof Error && error.message === 'BI party')) {
      return { error: 'Underlaget kunde inte styrkas. Inga rader visas. Be en handläggare kontrollera nätföretaget, bolagets Ediel-id, roll och rätt till anläggningarna i vald miljö på ändringsdagen.' }
    }
    return { error: 'Kontrollera datum, filformat och om samma anläggning förekommer flera gånger.' }
  }
}
