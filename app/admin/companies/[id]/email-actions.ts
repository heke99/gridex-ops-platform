'use server'

import { redirect } from 'next/navigation'
import { revalidatePath } from 'next/cache'
import { requirePlatformAdminActionAccess } from '@/lib/admin/guards'
import { seedDefaultCompanyEmailConfiguration } from '@/lib/email/bootstrap'
import { CompanySenderSettingsError, getEffectiveSender, parseCompanySenderForm, saveCompanySenderSettings } from '@/lib/email/companyEmailSettings'
import { createCommunicationLog, markCommunicationFailed } from '@/lib/email/communicationLogs'
import { checkDomainVerification, startDomainVerification } from '@/lib/email/domainVerification'
import { updateEmailEventRule } from '@/lib/email/emailEvents'
import { DEFAULT_EMAIL_TEMPLATES, resetEmailTemplateToDefault, upsertCompanyEmailTemplate } from '@/lib/email/emailTemplates'
import { enqueueTenantEmail, sendTenantEmailNow } from '@/lib/email/emailOutbox'
import { supabaseService } from '@/lib/supabase/service'
import { isVerifiedSenderRequiredError } from '@/lib/email/verifiedSenderRule'
import { userFacingMessage } from '@/lib/http/userMessage'

function text(value: FormDataEntryValue | null) {
  return String(value ?? '').trim()
}

function email(value: FormDataEntryValue | null) {
  return text(value).toLowerCase()
}

function redirectBack(companyId: string, params: { success?: string; error?: string }) {
  const key = params.success ? 'success' : 'error'
  const message = params.success ?? params.error ?? ''
  redirect(`/admin/companies/${companyId}?${key}=${encodeURIComponent(message)}#email`)
}

function isValidEmail(value: string) {
  return /^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(value)
}

/** The sender rules carry their own Swedish explanations; other coded errors are hidden. */
function emailErrorMessage(error: unknown, options: Parameters<typeof userFacingMessage>[1]) {
  const own = error instanceof CompanySenderSettingsError || isVerifiedSenderRequiredError(error)
  return own && error.message ? error.message : userFacingMessage(error, options)
}

function isRedirectError(error: unknown) {
  return Boolean(
    error &&
    typeof error === 'object' &&
    'digest' in error &&
    String((error as { digest?: unknown }).digest).startsWith('NEXT_REDIRECT')
  )
}

function actionErrorMessage(error: unknown, fallback: string) {
  if (error instanceof Error && error.message) return error.message
  if (typeof error === 'string' && error.trim()) return error
  return fallback
}

const SENDER_SETTINGS_PATH = '/admin/company-settings/avsandare-och-f-skatt'

function assertTemplateKey(value: string) {
  if (!DEFAULT_EMAIL_TEMPLATES.some((template) => template.template_key === value)) {
    throw new Error('Okänd e-postmall.')
  }
}

/**
 * QB7 (owner decision 2026-12-19): the company card no longer sets an arbitrary sender. It runs the
 * same validated logic as /admin/company-settings/avsandare-och-f-skatt (parseCompanySenderForm +
 * saveCompanySenderSettings), scoped to the posted company and only for platform admins: the
 * sender address must lie on the domain, another company's domain is refused, a changed domain
 * restarts the verification and nothing here can mark a domain verified. Until the domain is
 * verified, mail goes from the platform sender with the company's reply-to.
 */
export async function saveCompanyEmailSettingsAction(formData: FormData) {
  const admin = await requirePlatformAdminActionAccess()
  const companyId = text(formData.get('company_id'))

  try {
    if (!companyId) throw new Error('Bolag saknas.')

    const input = parseCompanySenderForm(formData)
    const { before, after, verificationReset } = await saveCompanySenderSettings(companyId, input)

    await supabaseService.from('audit_logs').insert({
      company_id: companyId,
      actor_user_id: admin.userId,
      action: 'SUPERADMIN_COMPANY_EMAIL_SETTINGS_SAVED',
      entity_type: 'company_email_settings',
      entity_id: companyId,
      old_values: before ? { senderEmail: before.sender_email, replyToEmail: before.reply_to_email, supportEmail: before.support_email,
        domain: before.domain, verificationStatus: before.verification_status } : null,
      new_values: { senderEmail: after.sender_email, replyToEmail: after.reply_to_email, supportEmail: after.support_email,
        domain: after.domain, verificationStatus: after.verification_status },
    }).then(() => null)

    revalidatePath(`/admin/companies/${companyId}`)
    revalidatePath(SENDER_SETTINGS_PATH)
    redirectBack(companyId, { success: verificationReset
      ? 'Avsändaren sparades. Verifiera domänen; tills dess väntar kundmejlen och skickas när domänen är verifierad.'
      : 'Avsändaren sparades. Domänen är fortsatt verifierad.' })
  } catch (error) {
    if (isRedirectError(error)) throw error
    redirectBack(companyId || 'unknown', { error: emailErrorMessage(error, { fallback: 'E-postinställningarna kunde inte sparas.', context: 'admin-company-email' }) })
  }
}

export async function startCompanyDomainVerificationAction(formData: FormData) {
  await requirePlatformAdminActionAccess()
  const companyId = text(formData.get('company_id'))
  try {
    if (!companyId) throw new Error('Bolag saknas.')
    await startDomainVerification(companyId)
    revalidatePath(`/admin/companies/${companyId}`)
    redirectBack(companyId, { success: 'Domänverifiering startades. Lägg in DNS-posterna hos domänleverantören.' })
  } catch (error) {
    if (isRedirectError(error)) throw error
    redirectBack(companyId || 'unknown', { error: emailErrorMessage(error, { fallback: 'Domänverifiering kunde inte startas.', context: 'admin-company-email' }) })
  }
}

export async function checkCompanyDomainVerificationAction(formData: FormData) {
  await requirePlatformAdminActionAccess()
  const companyId = text(formData.get('company_id'))
  try {
    if (!companyId) throw new Error('Bolag saknas.')
    await checkDomainVerification(companyId)
    revalidatePath(`/admin/companies/${companyId}`)
    redirectBack(companyId, { success: 'DNS-status kontrollerades. Om Resend visar sändning som verifierad används bolagets avsändare automatiskt.' })
  } catch (error) {
    if (isRedirectError(error)) throw error
    redirectBack(companyId || 'unknown', { error: emailErrorMessage(error, { fallback: 'Domänen kunde inte verifieras ännu. Kontrollera att DNS-posterna är korrekt inlagda.', context: 'admin-company-email' }) })
  }
}

export async function sendCompanyTestEmailAction(formData: FormData) {
  const admin = await requirePlatformAdminActionAccess()
  const companyId = text(formData.get('company_id'))
  const to = email(formData.get('to'))

  try {
    if (!companyId) throw new Error('Bolag saknas.')
    if (!isValidEmail(to)) throw new Error('Ange en giltig mottagaradress.')

    const { data: company, error } = await supabaseService
      .from('companies')
      .select('name, support_email, primary_contact_email')
      .eq('id', companyId)
      .maybeSingle()
    if (error) throw error
    if (!company) throw new Error('Bolaget hittades inte.')

    // Staff test mail to an address the platform admin enters: internal mail (owner decision
    // 2026-12-20), so it may still go from the platform sender while the domain is unverified.
    const sender = await getEffectiveSender(companyId, { audience: 'internal', requireSendReady: true })
    const subject = `Testmail från ${String(company.name ?? 'bolaget')}`
    const html = '<p>Detta är ett testutskick för bolagets e-postkonfiguration. Om du har fått detta fungerar avsändaren för icke-kritiska testutskick.</p>'
    const log = await createCommunicationLog({
      companyId,
      recipientEmail: to,
      eventKey: 'test_email',
      templateKey: 'test_email',
      senderEmail: sender.senderEmail,
      replyToEmail: sender.replyTo ?? null,
      subject,
      senderMode: sender.mode,
      fromName: sender.fromName ?? null,
      domainVerifiedAt: sender.domainVerifiedAt ?? null,
      provider: 'resend',
      createdBy: admin.userId,
    })

    try {
      const outbox = await enqueueTenantEmail({
        companyId,
        communicationLogId: log.id,
        emailType: 'test_email',
        to,
        from: sender.from,
        replyTo: sender.replyTo ?? null,
        subject,
        html,
        text: 'Detta är ett testutskick för bolagets e-postkonfiguration. Om du har fått detta fungerar avsändaren för icke-kritiska testutskick.',
        brandingSnapshot: {
          sender_mode: sender.mode,
          sender_email: sender.senderEmail,
          from_name: sender.fromName ?? null,
        },
        audience: 'internal',
      })
      const result = await sendTenantEmailNow(outbox.id)
      if (!result.ok) throw new Error(result.error ?? 'Utskicket kunde inte skickas.')
    } catch (error) {
      console.warn('[email] test email failed', error)
      const message = actionErrorMessage(error, 'Utskicket kunde inte skickas. Kontrollera e-postinställningarna och försök igen.')
      await markCommunicationFailed(log.id, message)
      throw new Error(message)
    }

    revalidatePath(`/admin/companies/${companyId}`)
    redirectBack(companyId, { success: sender.mode === 'verified_domain' ? 'Testmail skickades från bolagets verifierade avsändare.' : 'Testmail skickades via plattformens fallback-avsändare. Kundmejl väntar tills domänen är verifierad.' })
  } catch (error) {
    if (isRedirectError(error)) throw error
    redirectBack(companyId || 'unknown', { error: emailErrorMessage(error, { fallback: 'Utskicket kunde inte skickas. Kontrollera e-postinställningarna och försök igen.', context: 'admin-company-email' }) })
  }
}

export async function updateEmailEventRuleAction(formData: FormData) {
  await requirePlatformAdminActionAccess()
  const companyId = text(formData.get('company_id'))
  const eventKey = text(formData.get('event_key'))

  try {
    if (!companyId) throw new Error('Bolag saknas.')
    await updateEmailEventRule(companyId, eventKey, { enabled: formData.get('enabled') !== null })
    revalidatePath(`/admin/companies/${companyId}`)
    redirectBack(companyId, { success: 'Automatiskt utskick uppdaterades.' })
  } catch (error) {
    if (isRedirectError(error)) throw error
    redirectBack(companyId || 'unknown', { error: emailErrorMessage(error, { fallback: 'Regeln kunde inte sparas.', context: 'admin-company-email' }) })
  }
}

export async function updateEmailTemplateAction(formData: FormData) {
  await requirePlatformAdminActionAccess()
  const companyId = text(formData.get('company_id'))
  const templateKey = text(formData.get('template_key'))

  try {
    if (!companyId) throw new Error('Bolag saknas.')
    assertTemplateKey(templateKey)
    await upsertCompanyEmailTemplate(companyId, templateKey, {
      subject: text(formData.get('subject')),
      bodyHtml: text(formData.get('body_html')),
      bodyText: text(formData.get('body_text')),
      isActive: formData.get('is_active') !== null,
    })
    revalidatePath(`/admin/companies/${companyId}`)
    redirectBack(companyId, { success: 'Mailmallen sparades.' })
  } catch (error) {
    if (isRedirectError(error)) throw error
    redirectBack(companyId || 'unknown', { error: emailErrorMessage(error, { fallback: 'Mailmallen kunde inte sparas.', context: 'admin-company-email' }) })
  }
}

export async function resetEmailTemplateAction(formData: FormData) {
  await requirePlatformAdminActionAccess()
  const companyId = text(formData.get('company_id'))
  const templateKey = text(formData.get('template_key'))

  try {
    if (!companyId) throw new Error('Bolag saknas.')
    assertTemplateKey(templateKey)
    await resetEmailTemplateToDefault(companyId, templateKey)
    revalidatePath(`/admin/companies/${companyId}`)
    redirectBack(companyId, { success: 'Standardmallen återskapades.' })
  } catch (error) {
    if (isRedirectError(error)) throw error
    redirectBack(companyId || 'unknown', { error: emailErrorMessage(error, { fallback: 'Standardmallen kunde inte återskapas.', context: 'admin-company-email' }) })
  }
}

export async function seedDefaultCompanyEmailAction(formData: FormData) {
  await requirePlatformAdminActionAccess()
  const companyId = text(formData.get('company_id'))
  try {
    if (!companyId) throw new Error('Bolag saknas.')
    const report = await seedDefaultCompanyEmailConfiguration(companyId)
    revalidatePath(`/admin/companies/${companyId}`)
    redirectBack(companyId, { success: `${report.templates.checked} mallar och ${report.rules.checked} regler verifierades. Skapade: ${report.templates.created + report.rules.created}. Reparerade: ${report.templates.repaired + report.rules.repaired}.` })
  } catch (error) {
    if (isRedirectError(error)) throw error
    redirectBack(companyId || 'unknown', { error: emailErrorMessage(error, { fallback: 'Standardmallar kunde inte skapas.', context: 'admin-company-email' }) })
  }
}
