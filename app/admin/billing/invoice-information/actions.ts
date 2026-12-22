'use server'

import { revalidatePath } from 'next/cache'
import { requireAdminActionAccess } from '@/lib/admin/guards'
import { BILLING_SETTINGS_PERMISSION } from '@/lib/billing/billingSettingsModel'
import { energyMixIsComplete, type CompanyEnergyMix } from '@/lib/billing/invoiceLegalInformation'
import {
  InvoiceInformationSaveError, INVOICE_INFORMATION_SAVE_ERRORS, saveCompanyEnergyMix, saveCompanyInvoiceInformation,
} from '@/lib/billing/invoiceInformationStore'
import { resolveAdminSelectedCompanyReadScope } from '@/lib/tenant/adminScope'
import { requireCompanyOperationalForWrites } from '@/lib/tenant/governance'
import { stockholmDateForInstant } from '@/lib/time/stockholm'

export type InvoiceInformationActionState = { status: 'idle' | 'saved' | 'error'; message: string }

const PATH = '/admin/billing/invoice-information'
const failed = (message: string): InvoiceInformationActionState => ({ status: 'error', message })

function field(formData: FormData, name: string): string {
  const value = formData.get(name)
  return typeof value === 'string' ? value.trim() : ''
}

/** Swedish decimal; null when empty, NaN when it is not a number with at most three decimals. */
function decimal(formData: FormData, name: string): number | null {
  const raw = field(formData, name).replace(/\s/g, '').replace(',', '.')
  if (!raw) return null
  return /^\d{1,7}(\.\d{1,3})?$/.test(raw) ? Number(raw) : Number.NaN
}

/** The company comes from the server-validated selection only; the form just proves the page showed the same one. */
async function scope(formData: FormData): Promise<{ companyId: string; actorUserId: string; expectedRevision: number } | InvoiceInformationActionState> {
  let actor: Awaited<ReturnType<typeof requireAdminActionAccess>>
  try {
    actor = await requireAdminActionAccess([BILLING_SETTINGS_PERMISSION])
  } catch {
    return failed(INVOICE_INFORMATION_SAVE_ERRORS.invoice_information_permission_denied)
  }
  const { companyId } = await resolveAdminSelectedCompanyReadScope(actor, { allowMissing: true })
  if (!companyId) return failed('Välj ett bolag först.')
  const shown = formData.getAll('expected_company_id')
  if (shown.length !== 1 || shown[0] !== companyId) return failed('Bolagsvalet har ändrats sedan sidan visades. Ladda om sidan och försök igen.')
  const revision = field(formData, 'expected_revision')
  if (!/^\d{1,9}$/.test(revision)) return failed(INVOICE_INFORMATION_SAVE_ERRORS.invoice_information_revision_conflict)
  try {
    await requireCompanyOperationalForWrites(companyId)
  } catch (error) {
    return failed(error instanceof Error ? error.message : INVOICE_INFORMATION_SAVE_ERRORS.invoice_information_company_not_operational)
  }
  return { companyId, actorUserId: actor.userId, expectedRevision: Number(revision) }
}

async function run(save: () => Promise<{ changed: boolean }>, message: string): Promise<InvoiceInformationActionState> {
  try {
    const receipt = await save()
    revalidatePath(PATH)
    return { status: 'saved', message: receipt.changed ? message : 'Inga ändringar att spara.' }
  } catch (error) {
    return failed(error instanceof InvoiceInformationSaveError ? error.message : INVOICE_INFORMATION_SAVE_ERRORS.invoice_information_save_failed)
  }
}

export async function saveEnergyMixAction(_previous: InvoiceInformationActionState, formData: FormData): Promise<InvoiceInformationActionState> {
  const target = await scope(formData)
  if ('status' in target) return target
  const year = Number(field(formData, 'energy_year'))
  const noSales = formData.get('no_sales') === 'on'
  const source = field(formData, 'source')
  const choice = field(formData, 'disclosure_basis')
  const basis = noSales ? null : choice === 'guarantees_of_origin' || choice === 'residual_mix' ? choice : null
  if (!noSales && !basis) return failed('Välj om elen redovisas med bolagets egna ursprungsgarantier eller med Energimarknadsinspektionens residualmix.')
  const guarantees = decimal(formData, 'guarantees_of_origin_percent')
  if (basis === 'residual_mix' && guarantees !== null && guarantees !== 0) return failed('Du har valt residualmixen. Lämna andelen med ursprungsgarantier tom, eller välj egna ursprungsgarantier.')
  if (basis === 'guarantees_of_origin' && !(guarantees && guarantees > 0)) return failed('Du har valt egna ursprungsgarantier. Ange hur stor andel av elen de täcker.')
  const mix: CompanyEnergyMix = {
    year, noSales, source, basis,
    renewablePercent: noSales ? null : decimal(formData, 'renewable_percent'),
    nuclearPercent: noSales ? null : decimal(formData, 'nuclear_percent'),
    fossilPercent: noSales ? null : decimal(formData, 'fossil_percent'),
    co2GramsPerKwh: noSales ? null : decimal(formData, 'co2_g_per_kwh'),
    nuclearWasteGramsPerKwh: noSales ? null : decimal(formData, 'nuclear_waste_g_per_kwh'),
    guaranteesOfOriginPercent: noSales ? null : basis === 'residual_mix' ? 0 : guarantees,
  }
  const currentYear = Number(stockholmDateForInstant(new Date().toISOString()).slice(0, 4))
  if (!Number.isInteger(year) || year < 2020 || year >= currentYear) return failed('Ange ett avslutat kalenderår.')
  if (source.length < 3) return failed('Ange var uppgifterna kommer ifrån, till exempel annullerade ursprungsgarantier eller residualmix.')
  if (!energyMixIsComplete(mix)) return failed('Fyll i alla värden. Förnybart, kärnkraft och fossilt ska tillsammans bli 100 %.')
  return run(() => saveCompanyEnergyMix({ ...target, mix }), `Energikällor för ${year} är sparade och visas på fakturor och på den publika sidan.`)
}

export async function saveInvoiceInformationAction(_previous: InvoiceInformationActionState, formData: FormData): Promise<InvoiceInformationActionState> {
  const target = await scope(formData)
  if ('status' in target) return target
  const averageConsumerKwhPerYear = decimal(formData, 'average_consumer_kwh')
  const averageBusinessKwhPerYear = decimal(formData, 'average_business_kwh')
  const averageUserBasis = field(formData, 'average_user_basis') || null
  const averages = [averageConsumerKwhPerYear, averageBusinessKwhPerYear].filter(value => value !== null)
  if (averages.some(value => !Number.isInteger(value) || value < 1)) return failed('Ange genomsnittlig förbrukning som hela kWh per år.')
  if (averages.length > 0 && !averageUserBasis) return failed('Ange hur den genomsnittliga förbrukningen är beräknad och för vilken kundgrupp.')
  return run(() => saveCompanyInvoiceInformation({ ...target, values: {
    otherServices: field(formData, 'other_services') || null, compensationTerms: field(formData, 'compensation_terms') || null,
    averageConsumerKwhPerYear, averageBusinessKwhPerYear, averageUserBasis,
  } }), 'Fakturainformationen är sparad. Den gäller fakturor som godkänns från och med nu.')
}
