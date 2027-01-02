'use server'
import { adminProblem } from '@/lib/admin/adminProblem'

import { revalidatePath } from 'next/cache'
import { requireAdminActionAccess } from '@/lib/admin/guards'
import { resolveAdminSelectedCompanyReadScope } from '@/lib/tenant/adminScope'
import { requireCompanyOperationalForWrites } from '@/lib/tenant/governance'
import { saveAnnualConsumption, saveEstimateSettings } from '@/lib/billing/estimateOverview'
import { isUuid } from '@/lib/validation/uuid'

export type EstimateActionState = { status: 'idle' | 'saved' | 'error'; message?: string; revision?: number }

const saveFailed = () => adminProblem('GX-BILLING-ESTIMATE', 'Uppgifterna kunde inte sparas.', 'verify')

function whole(formData: FormData, name: string, min: number, max: number): number | null {
  const raw = String(formData.get(name) ?? '').replace(/[\s\u00a0]/g, '')
  const value = /^\d{1,9}$/.test(raw) ? Number(raw) : Number.NaN
  return value >= min && value <= max ? value : null
}

/** Behörighet och bolag prövas på servern. Formuläret visar bara vilket bolag sidan gällde. */
async function scope(formData: FormData, permission: 'billing.settings.manage' | 'billing_underlay.write') {
  let actor: Awaited<ReturnType<typeof requireAdminActionAccess>>
  try { actor = await requireAdminActionAccess([permission]) } catch { return { refusal: 'Du får inte ändra uppgiften. Be en behörig kollega göra ändringen.' } }
  const { companyId } = await resolveAdminSelectedCompanyReadScope(actor, { allowMissing: true })
  if (!companyId || formData.get('expected_company_id') !== companyId) {
    return { refusal: adminProblem('GX-BILLING-D25', 'Bolagsvalet har ändrats sedan sidan visades. Ladda om sidan och försök igen.', 'access') }
  }
  try { await requireCompanyOperationalForWrites(companyId) } catch {
    return { refusal: adminProblem('GX-BILLING-D26', 'Det går inte att spara för det här bolaget just nu. Kontrollera bolagets status och försök igen.', 'access') }
  }
  return { actorUserId: actor.userId, companyId }
}

export async function saveEstimateSettingsAction(_previous: EstimateActionState, formData: FormData): Promise<EstimateActionState> {
  const allowed = await scope(formData, 'billing.settings.manage')
  if ('refusal' in allowed) return { status: 'error', message: allowed.refusal }
  const expectedRevision = whole(formData, 'expected_revision', 0, 999_999_999)
  const privateAnnualKwh = whole(formData, 'private_annual_kwh', 1, 1_000_000)
  const privateApartmentAnnualKwh = whole(formData, 'private_apartment_annual_kwh', 1, 1_000_000)
  const businessAnnualKwh = whole(formData, 'business_annual_kwh', 1, 100_000_000)
  const maxConsecutiveMonths = whole(formData, 'max_consecutive_months', 1, 2)
  const waitDays = whole(formData, 'wait_days', 1, 60)
  if (expectedRevision === null || privateAnnualKwh === null || privateApartmentAnnualKwh === null || businessAnnualKwh === null || maxConsecutiveMonths === null || waitDays === null) {
    return { status: 'error', message: 'Ange hela tal. Välj 1–2 månader och 1–60 dagars väntetid. Ange 1–1 000 000 kWh för privatpersoner och 1–100 000 000 kWh för företag.' }
  }
  try {
    const saved = await saveEstimateSettings({ ...allowed, expectedRevision,
      settings: { privateAnnualKwh, privateApartmentAnnualKwh, businessAnnualKwh, maxConsecutiveMonths, waitDays } })
    revalidatePath('/admin/billing/settings')
    return { status: 'saved', message: 'Inställningarna är sparade. De gäller uppskattningar som görs efteråt.', revision: saved.revision }
  } catch (error) {
    const message = (error as { message?: unknown } | null)?.message
    return { status: 'error', message: message === 'estimate_settings_revision_conflict'
      ? 'Inställningarna har ändrats av någon annan sedan sidan visades. Ladda om sidan och gör ändringen igen.' : saveFailed() }
  }
}

export async function saveAnnualConsumptionAction(_previous: EstimateActionState, formData: FormData): Promise<EstimateActionState> {
  const allowed = await scope(formData, 'billing_underlay.write')
  if ('refusal' in allowed) return { status: 'error', message: allowed.refusal }
  const customerId = String(formData.get('customer_id') ?? ''), meteringPointId = String(formData.get('metering_point_id') ?? '')
  const source = String(formData.get('source') ?? '')
  const annualKwh = whole(formData, 'annual_kwh', 1, 100_000_000)
  const note = String(formData.get('note') ?? '').trim()
  if (!isUuid(customerId) || !isUuid(meteringPointId)) return { status: 'error', message: saveFailed() }
  if (source !== 'grid_owner' && source !== 'contract' && source !== 'customer' && source !== 'template') return { status: 'error', message: 'Välj varifrån uppgiften kommer.' }
  if (annualKwh === null) return { status: 'error', message: 'Ange årsförbrukningen i hela kWh, från 1 till 100 000 000.' }
  if (note.length > 500) return { status: 'error', message: 'Korta ned anteckningen till högst 500 tecken.' }
  try {
    await saveAnnualConsumption({ ...allowed, customerId, meteringPointId, source, annualKwh, note: note || null })
    revalidatePath('/admin/billing/settings')
    return { status: 'saved', message: 'Årsförbrukningen är sparad och används nästa gång fakturorna förbereds.' }
  } catch (error) {
    return { status: 'error', message: (error as { message?: unknown } | null)?.message === 'estimate_templates_unapproved' ? 'Det finns ingen godkänd schablon att bekräfta. Spara egna schablonvärden först.' : saveFailed() }
  }
}
