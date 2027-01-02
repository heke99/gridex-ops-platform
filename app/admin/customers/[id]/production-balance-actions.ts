'use server'
import { adminProblem } from '@/lib/admin/adminProblem'

import { revalidatePath } from 'next/cache'
import { kronorFromOre, oreFromKronor } from '@/lib/production/oreText'
import { moneyErrorText, type PayoutReason } from '@/lib/production/payouts'
import { selfBillingRpc } from '@/lib/production/selfBilling'
import type { CustomerActionState } from './customer-action-state'
import { CustomerActionError, runCustomerCardAction } from './profile-actions.part-1'
import { customerScope, formText as text } from './productionCustomerScope'

type Scope = Awaited<ReturnType<typeof customerScope>>
/** Databasen prövar bolag, behörighet, saldo och dubbelklick. Här läses bara formuläret. */
function change(form: FormData, run: (scope: Scope) => Promise<string>): Promise<CustomerActionState> {
  return runCustomerCardAction(async () => {
    const scope = await customerScope(form)
    let message: string
    try { message = await run(scope) } catch (error) {
      if (error instanceof CustomerActionError) throw error
      throw new CustomerActionError('production_balance', moneyErrorText(error))
    }
    revalidatePath('/admin/customers/' + scope.p_customer_id)
    revalidatePath('/admin/billing/production')
    return { status: 'success', message }
  })
}
const invalid = (message: string) => new CustomerActionError('production_balance_invalid', message)

export async function bookProductionBalanceAction(_previous: CustomerActionState, form: FormData): Promise<CustomerActionState> {
  return change(form, async scope => {
    const amount = oreFromKronor(text(form, 'amount')), kind = text(form, 'kind'), direction = text(form, 'direction')
    if (amount === null || BigInt(amount) <= BigInt(0) || !['add', 'remove'].includes(direction)) throw invalid('Skriv beloppet i kronor utan minustecken och välj om det ska läggas till eller dras av.')
    const result = await selfBillingRpc<{ balanceOre: string }>('ediel_book_production_balance_v1', { ...scope, p_request_id: text(form, 'request_id') || null, p_kind: kind,
      p_amount_ore: direction === 'remove' ? `-${amount}` : amount, p_reason: text(form, 'reason') })
    return `Sparat. Kundens saldo är ${kronorFromOre(result.balanceOre)} kr.`
  })
}
export async function proposeProductionPayoutAction(_previous: CustomerActionState, form: FormData): Promise<CustomerActionState> {
  return change(form, async scope => {
    const reason = text(form, 'reason') as PayoutReason, amount = reason === 'manual' ? oreFromKronor(text(form, 'amount')) : null
    if (reason === 'manual' && amount === null) throw invalid('Skriv beloppet i kronor.')
    const result = await selfBillingRpc<{ amountOre: string }>('ediel_propose_production_payout_v1', { ...scope, p_request_id: text(form, 'request_id') || null, p_reason: reason, p_amount_ore: amount })
    return `Förslag på ${kronorFromOre(result.amountOre)} kr är skapat. Det väntar på godkännande.`
  })
}
export async function approveProductionPayoutAction(_previous: CustomerActionState, form: FormData): Promise<CustomerActionState> {
  return change(form, async scope => {
    if (text(form, 'account_checked') !== 'yes') throw invalid('Kontrollera kundens konto och kryssa i rutan.')
    await selfBillingRpc('ediel_approve_production_payout_v1', { p_company_id: scope.p_company_id, p_actor_user_id: scope.p_actor_user_id, p_payout_id: text(form, 'payout_id') || null, p_account_last_digits: text(form, 'account_last_digits') })
    return 'Godkänd. Betala i er bank och markera sedan utbetalningen som betald.'
  })
}
export async function completeProductionPayoutAction(_previous: CustomerActionState, form: FormData): Promise<CustomerActionState> {
  return change(form, async scope => {
    const outcome = text(form, 'outcome'), reference = text(form, 'reference')
    // En referens ska aldrig bli en plats för hela kontonummer.
    if (/(?:\d[\s-]?){9,}/.test(reference)) throw invalid('Skriv inte kontonummer här. Använd ett verifikatnummer eller ett kort skäl.')
    await selfBillingRpc('ediel_complete_production_payout_v1', { p_company_id: scope.p_company_id, p_actor_user_id: scope.p_actor_user_id, p_payout_id: text(form, 'payout_id') || null, p_outcome: outcome, p_reference: reference })
    return outcome === 'confirmed' ? 'Utbetalningen är markerad som betald.' : outcome === 'failed' ? 'Beloppet är tillbaka på kundens saldo.' : 'Förslaget är tillbakadraget.'
  })
}
/** Månader med produktion men utan elfaktura. Beloppet sparas på kundens saldo. */
export async function approveProductionWithoutInvoiceAction(_previous: CustomerActionState, form: FormData): Promise<CustomerActionState> {
  return change(form, async scope => {
    const month = text(form, 'billing_month'), sha256 = text(form, 'sha256')
    if (!/^[0-9a-f]{64}$/.test(sha256)) throw invalid(adminProblem('GX-CUSTOMERS-F63', 'Beloppet saknar kontrollsumma. Läs in sidan igen.'))
    const rows = await selfBillingRpc<Array<{ companyId: string; customerId: string; approved: boolean; balanceOre: string }>>('ediel_production_without_invoice_v1', { ...scope, p_billing_month: month, p_approve_sha256: sha256 })
    if (rows.length !== 1 || !rows[0].approved || rows[0].companyId !== scope.p_company_id || rows[0].customerId !== scope.p_customer_id) throw new Error('production_offset_changed')
    return `Godkänt och bokat. Kundens saldo är ${kronorFromOre(rows[0].balanceOre)} kr.`
  })
}
