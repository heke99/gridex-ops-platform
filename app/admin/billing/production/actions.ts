'use server'
import { adminProblem } from '@/lib/admin/adminProblem'

import { revalidatePath } from 'next/cache'
import { requireAdminActionAccess } from '@/lib/admin/guards'
import type { SettingsFormState } from '@/components/admin/production/company/SettingsForm'
import { UUID_PATTERN } from '@/lib/ediel/matching/postgrestFilter'
import { productionSettingsErrorText } from '@/lib/production/companySettings'
import { kronorFromOre } from '@/lib/production/oreText'
import { moneyErrorText } from '@/lib/production/payouts'
import { selfBillingError, selfBillingRpc } from '@/lib/production/selfBilling'
import { markSpecificationPosted, sendSpecification, specificationErrorText } from '@/lib/production/specification'
import { saveCompensationSettings, saveProductionTerms, saveSelfBillingTerms, saveSettlementSettings, type SettingsActor } from '@/lib/production/settingsCommands'
import { resolveAdminSelectedCompanyReadScope } from '@/lib/tenant/adminScope'
import { requireCompanyOperationalForWrites } from '@/lib/tenant/governance'

const PAGE = '/admin/billing/production'
const refused = (message: string): SettingsFormState => ({ status: 'error', message })

/** Bolaget kommer bara från serverns val. Formulärets bolag visar att sidan gällde samma bolag. */
async function forCompany(form: FormData, permission: string, run: (actor: SettingsActor) => Promise<SettingsFormState>): Promise<SettingsFormState> {
  let admin: Awaited<ReturnType<typeof requireAdminActionAccess>>
  try { admin = await requireAdminActionAccess([permission]) } catch { return refused('Du saknar behörighet att ändra detta för bolaget.') }
  const { companyId } = await resolveAdminSelectedCompanyReadScope(admin, { allowMissing: true })
  if (!companyId) return refused('Välj ett bolag först.')
  const shown = form.getAll('expected_company_id')
  if (shown.length !== 1 || shown[0] !== companyId) return refused(adminProblem('GX-BILLING-F15', 'Bolagsvalet har ändrats sedan sidan visades. Läs in sidan igen.', 'access'))
  try { await requireCompanyOperationalForWrites(companyId) } catch (error) { return refused(error instanceof Error ? error.message : 'Bolaget är inte i drift.') }
  return run({ companyId, actorUserId: admin.userId })
}
const settings = (form: FormData, saved: string, write: (actor: SettingsActor) => Promise<string | null>, explain: (error: unknown) => string = productionSettingsErrorText) =>
  forCompany(form, 'billing.settings.manage', async actor => {
    const problem = await write(actor).catch(explain)
    if (problem) return refused(problem)
    revalidatePath(PAGE)
    return { status: 'saved', message: saved }
  })

export async function saveSettlementSettingsAction(_previous: SettingsFormState, form: FormData): Promise<SettingsFormState> {
  return settings(form, 'Valen är sparade. De gäller fakturor som inte är godkända ännu.', actor => saveSettlementSettings(actor, form))
}
export async function saveCompanyTermsAction(_previous: SettingsFormState, form: FormData): Promise<SettingsFormState> {
  return settings(form, 'En ny version av pris och villkor är sparad.', actor => saveProductionTerms(actor, form, false))
}
export async function saveCompanyCompensationAction(_previous: SettingsFormState, form: FormData): Promise<SettingsFormState> {
  return settings(form, 'Moms och varning är sparade.', actor => saveCompensationSettings(actor, form))
}
export async function saveCompanySelfBillingAction(_previous: SettingsFormState, form: FormData): Promise<SettingsFormState> {
  return settings(form, 'Villkoren för självfakturering är sparade.', actor => saveSelfBillingTerms(actor, form), selfBillingError)
}
/** Skapar förslag för alla kunder som bolagets val gäller. Inga pengar flyttas och inget godkänns. */
export async function proposePayoutsAction(_previous: SettingsFormState, form: FormData): Promise<SettingsFormState> {
  return forCompany(form, 'billing_underlay.export', async actor => {
    try {
      const { created, amountOre } = await selfBillingRpc<{ created: number; amountOre: string }>('ediel_propose_production_payouts_v1', { p_company_id: actor.companyId, p_actor_user_id: actor.actorUserId })
      revalidatePath(PAGE)
      return { status: 'saved', message: created ? `${created} förslag, sammanlagt ${kronorFromOre(amountOre)} kr. Godkänn dem i listan.` : 'Det finns inget nytt att betala ut.' }
    } catch (error) { return refused(moneyErrorText(error)) }
  })
}
/** Ett tryck av en person. Specifikationen läggs i bolagets vanliga utskick, eller markeras som skickad med post. */
export async function sendSpecificationAction(_previous: SettingsFormState, form: FormData): Promise<SettingsFormState> {
  return forCompany(form, 'billing_underlay.export', async actor => {
    const itemId = String(form.get('item_id') ?? ''), method = form.get('method')
    if (!UUID_PATTERN.test(itemId) || (method !== 'email' && method !== 'paper')) return refused(adminProblem('GX-BILLING-F16', 'Uppgiften hittades inte. Läs in sidan igen.'))
    try {
      const result = method === 'email' ? await sendSpecification(actor, itemId) : { sent: true, message: await markSpecificationPosted(actor, itemId) }
      revalidatePath(PAGE)
      return { status: result.sent ? 'saved' : 'error', message: result.message }
    } catch (error) { return refused(specificationErrorText(error)) }
  })
}
