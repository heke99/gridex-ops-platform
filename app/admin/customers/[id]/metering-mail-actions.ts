'use server'
import { adminProblem } from '@/lib/admin/adminProblem'

import { revalidatePath } from 'next/cache'
import { requireAdminActionAccess } from '@/lib/admin/guards'
import { protectedCustomerAccess, RESTRICTED_CUSTOMER_MESSAGE } from '@/lib/customers/protectedIdentity'
import { assertUserCanOperateCompany } from '@/lib/tenant/scope'
import { tenantSelect } from '@/lib/supabase/tenantQuery'
import { requestMeteringValuesByMail, closeCaseMail } from '@/lib/metering/mailRequest/worker'
import { canHandleMeteringCases, meteringMailRpc, readCase } from '@/lib/metering/mailRequest/store'
import type { CustomerActionState } from './customer-action-state'
import { CustomerActionError, runCustomerCardAction } from './profile-actions.part-1'

type Scope = { companyId: string; customerId: string; actorUserId: string }
const text = (form: FormData, key: string) => String(form.get(key) ?? '').trim()
const problem = (message: string) => new CustomerActionError('metering_case', message)
const MESSAGES: Record<string, string> = {
  metering_mail_forbidden: 'Du kan läsa ärendet men inte ändra det.',
  metering_mail_supplement_unavailable: 'Det går inte att be om mer just nu. Läs in sidan igen.',
  metering_mail_internal_drafts: 'Bolaget gör bara interna utkast till fakturor. Inget mejl skickas till nätägaren.',
  metering_mail_case_changed: 'Ärendet ändrades samtidigt. Läs in sidan igen.',
  metering_mail_note_required: 'Skriv kort varför, minst tre tecken.',
  metering_mail_proposal_not_approvable: 'Värdena kan inte godkännas. De har ändrats eller har ett fel som måste rättas i filen.',
  metering_mail_proposal_not_open: 'Värdena är redan godkända eller avvisade.',
  metering_mail_supply_missing: 'Vi har ingen leverans till kunden för hela perioden. Värdena kan inte sparas.',
  metering_mail_overlap: 'Det finns redan godkända mejlvärden som delvis gäller samma tid. Inget har sparats.',
}

/** Bolag, kund och roll prövas här på servern. Databasen prövar rollen en gång till vid varje ändring. */
function change(form: FormData, run: (scope: Scope) => Promise<string>): Promise<CustomerActionState> {
  return runCustomerCardAction(async () => {
    const { userId: actorUserId } = await requireAdminActionAccess(['metering.write'])
    const customerId = text(form, 'customer_id'), expected = text(form, 'expected_company_id')
    if (!customerId || !expected) throw problem('Kund eller bolag saknas.')
    const companyId = await assertUserCanOperateCompany(actorUserId, expected)
    if (companyId !== expected) throw problem('Kunden hör till ett annat bolag.')
    if (await protectedCustomerAccess({ companyId, actorUserId, customerId }) === 'denied') throw problem(RESTRICTED_CUSTOMER_MESSAGE)
    const scope = { companyId, customerId, actorUserId }
    if (!await canHandleMeteringCases(scope.actorUserId, scope.companyId)) throw problem(MESSAGES.metering_mail_forbidden)
    let message: string
    try { message = await run(scope) } catch (error) {
      if (error instanceof CustomerActionError) throw error
      const known = MESSAGES[error instanceof Error ? error.message : '']
      if (!known) console.error('[metering-cases] action failed', { code: (error as { code?: string }).code ?? null })
      throw problem(adminProblem('GX-METERING-CASE', known ?? 'Det gick inte att spara.', 'verify'))
    }
    revalidatePath(`/admin/customers/${scope.customerId}`)
    return { status: 'success', message }
  })
}
async function ownCase(scope: Scope, form: FormData) {
  const id = text(form, 'case_id'), row = /^[0-9a-f-]{36}$/i.test(id) ? await readCase(scope.companyId, id) : null
  if (!row || row.customer_id !== scope.customerId) throw problem('Ärendet hittades inte.')
  return row
}

export async function requestMeteringByMailAction(_previous: CustomerActionState, form: FormData): Promise<CustomerActionState> {
  return change(form, async scope => {
    if (text(form, 'case_id')) return (await requestMeteringValuesByMail({ ...scope, caseId: (await ownCase(scope, form)).id, ...(text(form, 'supplement') === 'yes' ? { supplement: true } : {}) })).message
    const id = text(form, 'data_request_id')
    const request = /^[0-9a-f-]{36}$/i.test(id) ? await tenantSelect(scope.companyId, 'grid_owner_data_requests', 'id').eq('id', id).eq('customer_id', scope.customerId).maybeSingle() : null
    if (request?.error) throw request.error
    if (!request?.data) throw problem('Välj vilken begäran det gäller.')
    return (await requestMeteringValuesByMail({ ...scope, dataRequestId: id })).message
  })
}
export async function approveMeteringProposalAction(_previous: CustomerActionState, form: FormData): Promise<CustomerActionState> {
  return change(form, async scope => {
    const row = await ownCase(scope, form), id = text(form, 'proposal_id')
    const own = await tenantSelect(scope.companyId, 'metering_mail_proposals', 'id').eq('id', id).eq('case_id', row.id).maybeSingle()
    if (own.error || !own.data) throw problem('Värdena hittades inte.')
    if (text(form, 'checked') !== 'yes') throw problem('Kontrollera värdena och kryssa i rutan.')
    const result = await meteringMailRpc<{ saved: number; skipped?: number; already?: boolean }>('gridex_approve_metering_mail_proposal_v1', { p_company_id: scope.companyId, p_proposal_id: id, p_actor_user_id: scope.actorUserId, p_rows_hash: text(form, 'rows_hash') })
    if (result.already) return 'Värdena är redan godkända.'
    return `${result.saved} värden är sparade med källan mejl.${result.skipped ? ` ${result.skipped} hoppades över eftersom nätägarens egna värden redan finns.` : ''}`
  })
}
export async function decideMeteringCaseAction(_previous: CustomerActionState, form: FormData): Promise<CustomerActionState> {
  return change(form, async scope => {
    const row = await ownCase(scope, form), decision = text(form, 'decision')
    if (!['los', 'oppna', 'avvisa'].includes(decision)) throw problem('Välj vad som ska göras.')
    await meteringMailRpc('gridex_metering_mail_decide_v1', { p_company_id: scope.companyId, p_case_id: row.id, p_actor_user_id: scope.actorUserId, p_decision: decision, p_note: text(form, 'note') || null, p_proposal_id: text(form, 'proposal_id') || null })
    if (decision === 'los') await closeCaseMail(row, 'cancelled')
    return decision === 'los' ? 'Ärendet är löst och arkiverat.' : decision === 'oppna' ? 'Ärendet är öppet igen.' : 'Värdena är avvisade. Inget har sparats.'
  })
}
/** Första gången riktiga mejl slås på för bolaget. Databasen kräver superadmin. */
export async function setMeteringMailSendingAction(_previous: CustomerActionState, form: FormData): Promise<CustomerActionState> {
  return change(form, async scope => {
    const enabled = text(form, 'enabled')
    if (!['on', 'off'].includes(enabled)) throw problem('Välj på eller av.')
    await meteringMailRpc('gridex_metering_mail_set_sending_v1', { p_company_id: scope.companyId, p_actor_user_id: scope.actorUserId, p_enabled: enabled === 'on' })
    return enabled === 'on' ? 'Mejl till nätägaren är på. Väntande mejl skickas vid nästa körning.' : 'Mejl till nätägaren är av. Inga fler mejl om mätvärden skickas.'
  })
}
