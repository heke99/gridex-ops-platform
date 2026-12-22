'use server'

import { databaseRefusal } from '@/lib/errors/databaseRefusals'
import { revalidatePath } from 'next/cache'
import { unstable_rethrow } from 'next/navigation'
import { isPlatformAdminContext, requireCompanyScopedActionAccess } from '@/lib/admin/guards'
import { logAdminActionAndUsage } from '@/lib/audit/actionLogger'
import { CompanyFTaxError, parseCompanyFTaxForm, saveCompanyFTax } from '@/lib/tenant/companyFTax'
import { CompanySenderSettingsError, parseCompanySenderForm, saveCompanySenderSettings } from '@/lib/email/companyEmailSettings'
import { checkDomainVerification, startDomainVerification } from '@/lib/email/domainVerification'

export type CompanySenderTaxActionState = { ok: boolean; message: string }

const PAGE_PATH = '/admin/company-settings/avsandare-och-f-skatt'

function companyIdFrom(formData: FormData) {
  return String(formData.get('company_id') ?? '').trim()
}

/**
 * Company settings rights (the same requirement as /admin/company-settings): platform admin, or an
 * admin membership in this company with tenants.invite or users.write. F-1: a company user's
 * permissions were resolved for the selected company only, so the posted company must be that one.
 */
async function requireCompanySettingsWrite(companyId: string) {
  const admin = await requireCompanyScopedActionAccess(companyId, { anyOf: ['tenants.invite', 'users.write'] })
  if (!isPlatformAdminContext(admin) && admin.companyId !== companyId) {
    throw new Error('Du saknar aktiv ändringsbehörighet för valt bolag.')
  }
  return admin
}

function failure(error: unknown, fallback: string): CompanySenderTaxActionState {
  unstable_rethrow(error)
  if (error instanceof CompanyFTaxError || error instanceof CompanySenderSettingsError) return { ok: false, message: error.message }
  if (error instanceof Error && /behörighet|Forbidden|Unauthorized|pausat/.test(error.message)) {
    return { ok: false, message: 'Du saknar behörighet att ändra bolagets inställningar.' }
  }
  return { ok: false, message: databaseRefusal(error)?.message ?? fallback }
}

export async function saveCompanyFTaxAction(
  _state: CompanySenderTaxActionState,
  formData: FormData,
): Promise<CompanySenderTaxActionState> {
  const companyId = companyIdFrom(formData)
  try {
    if (!companyId) return { ok: false, message: 'Bolag saknas.' }
    const admin = await requireCompanySettingsWrite(companyId)
    const input = parseCompanyFTaxForm(formData)
    const { before, after } = await saveCompanyFTax(companyId, input)
    await logAdminActionAndUsage({
      companyId,
      actorUserId: admin.userId,
      entityType: 'company',
      entityId: companyId,
      action: 'company_f_tax_updated',
      label: 'F-skatt uppdaterad',
      oldValues: { f_tax_approved: before.approved, f_tax_approved_on: before.approvedOn, f_tax_verification_note: before.note },
      newValues: { f_tax_approved: after.approved, f_tax_approved_on: after.approvedOn, f_tax_verification_note: after.note },
      source: 'company_settings',
    }).catch(() => undefined)
    revalidatePath(PAGE_PATH)
    return {
      ok: true,
      message: after.approved === true ? 'Bolaget är markerat som godkänt för F-skatt.'
        : after.approved === false ? 'Bolaget är markerat som inte godkänt för F-skatt.'
          : 'F-skatt är inte angiven. Capway-anslutningens tidigare inställning används tills vidare.',
    }
  } catch (error) {
    return failure(error, 'F-skatteuppgiften kunde inte sparas.')
  }
}

export async function saveCompanySenderAction(
  _state: CompanySenderTaxActionState,
  formData: FormData,
): Promise<CompanySenderTaxActionState> {
  const companyId = companyIdFrom(formData)
  try {
    if (!companyId) return { ok: false, message: 'Bolag saknas.' }
    const admin = await requireCompanySettingsWrite(companyId)
    const input = parseCompanySenderForm(formData)
    const { before, after, verificationReset } = await saveCompanySenderSettings(companyId, input)
    await logAdminActionAndUsage({
      companyId,
      actorUserId: admin.userId,
      entityType: 'company_email_settings',
      entityId: companyId,
      action: 'company_email_sender_saved',
      label: 'Bolagets e-postavsändare sparad',
      oldValues: before ? { sender_name: before.sender_name, sender_email: before.sender_email, reply_to_email: before.reply_to_email,
        support_email: before.support_email, domain: before.domain, verification_status: before.verification_status } : null,
      newValues: { sender_name: after.sender_name, sender_email: after.sender_email, reply_to_email: after.reply_to_email,
        support_email: after.support_email, domain: after.domain, verification_status: after.verification_status },
      source: 'company_settings',
    }).catch(() => undefined)
    revalidatePath(PAGE_PATH)
    return {
      ok: true,
      message: verificationReset
        ? 'Avsändaren sparades. Verifiera domänen; tills dess väntar kundmejlen och skickas när domänen är verifierad.'
        : 'Avsändaren sparades. Domänen är fortsatt verifierad.',
    }
  } catch (error) {
    return failure(error, 'Avsändaren kunde inte sparas.')
  }
}

async function runVerification(formData: FormData, step: 'start' | 'check'): Promise<CompanySenderTaxActionState> {
  const companyId = companyIdFrom(formData)
  try {
    if (!companyId) return { ok: false, message: 'Bolag saknas.' }
    const admin = await requireCompanySettingsWrite(companyId)
    const result = step === 'start' ? await startDomainVerification(companyId) : await checkDomainVerification(companyId)
    await logAdminActionAndUsage({
      companyId,
      actorUserId: admin.userId,
      entityType: 'company_email_settings',
      entityId: companyId,
      action: step === 'start' ? 'company_email_domain_verification_started' : 'company_email_domain_verification_checked',
      label: step === 'start' ? 'Domänverifiering startad' : 'Domänverifiering kontrollerad',
      newValues: { status: result.status },
      source: 'company_settings',
    }).catch(() => undefined)
    revalidatePath(PAGE_PATH)
    if (result.status === 'verified') {
      const released = result.heldMailRelease?.released ?? 0
      return { ok: true, message: released > 0
        ? `Domänen är verifierad. Kundmejl skickas nu från bolagets avsändare. ${released} väntande mejl skickas.`
        : 'Domänen är verifierad. Kundmejl skickas nu från bolagets avsändare.' }
    }
    if (step === 'start') {
      return { ok: true, message: 'DNS-posterna visas i steg 2. Lägg in dem hos er domänleverantör och klicka sedan på Kontrollera. Tills dess väntar kundmejlen och skickas när domänen är verifierad.' }
    }
    if (result.status === 'failed') {
      return { ok: false, message: 'Verifieringen misslyckades. Orsaken står under Domänstatus. Rätta DNS-posterna och klicka på Kontrollera igen. Tills dess väntar kundmejlen och skickas när domänen är verifierad.' }
    }
    return { ok: true, message: 'DNS-posterna syns inte ännu. Det kan ta upp till ett dygn; klicka på Kontrollera igen senare. Tills dess väntar kundmejlen och skickas när domänen är verifierad.' }
  } catch (error) {
    if (error instanceof Error && /^(Ange en giltig domän|Avsändarmail måste|E-postinställningar saknas)/.test(error.message)) {
      return { ok: false, message: error.message }
    }
    return failure(error, 'Domänen kunde inte kontrolleras. Försök igen senare.')
  }
}

export async function startCompanySenderVerificationAction(
  _state: CompanySenderTaxActionState,
  formData: FormData,
): Promise<CompanySenderTaxActionState> {
  return runVerification(formData, 'start')
}

export async function checkCompanySenderVerificationAction(
  _state: CompanySenderTaxActionState,
  formData: FormData,
): Promise<CompanySenderTaxActionState> {
  return runVerification(formData, 'check')
}
