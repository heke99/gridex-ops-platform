'use server'

// QB23 (owner request 2026-12-20): staff actions on the page Förlängningar. Every action checks
// the actor for the company it changes; the database functions check the scope again and the
// settings owner on every write.
import { redirect } from 'next/navigation'
import { requireCompanyOperationalActionAccess, requireCompanyScopedActionAccess } from '@/lib/admin/guards'
import { updateContractRenewalSettings } from '@/lib/contract-renewals/db'
import { ContractNoticeStaffError, registerContractNoticeSentByPost, sendContractNoticeNow, sendFixedTermEndNoticeFromTask } from '@/lib/contract-renewals/staff'
import { isContractNoticeKind, RENEWING_NOTICE_KINDS } from '@/lib/contract-renewals/types'
import { userFacingMessage } from '@/lib/http/userMessage'
import { currentStockholmCalendarDate } from '@/lib/time/stockholm'
import { isUuid } from '@/lib/validation/uuid'

const PAGE = '/admin/contracts/forlangningar'
/** Sending or registering a customer notice: read the contract and send communication. */
const NOTICE_PERMISSION = { allOf: ['contracts.read', 'communication.send'] }

const text = (formData: FormData, key: string) => {
  const value = formData.get(key)
  return typeof value === 'string' ? value.trim() : ''
}
const checked = (formData: FormData, key: string) => formData.get(key) === 'yes'
/** Operator task ids are deterministic UUIDv8 (lib/customer-legal/contractEndNotices.ts), which isUuid refuses. */
const isTaskId = (value: string) => /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(value)

function target(companyId: string, status: 'ok' | 'error', message: string, anchor = '') {
  const company = isUuid(companyId) ? `company=${companyId}&` : ''
  return `${PAGE}?${company}status=${status}&message=${encodeURIComponent(message)}${anchor}`
}

const KNOWN_DB_ERRORS: Record<string, string> = {
  contract_renewal_settings_owner_required: 'Bara bolagets ägare kan ändra inställningarna för förlängningar.',
  contract_renewal_settings_lead_days_invalid: 'Informationen skickas 65–90 dagar före bindningstidens slut.',
  contract_renewal_settings_reminder_days_invalid: 'Påminnelsen skickas 7–59 dagar före slutet.',
  contract_renewal_settings_follow_on_incomplete: 'Ange både produktnamn och prisreferens för produkten efter slutet; beskrivning och uppsägningstid kräver en produkt.',
  contract_renewal_settings_notice_months_invalid: 'Uppsägningstiden efter slutet anges i 0–12 månader.',
  contract_renewal_settings_company_not_operational: 'Bolaget är inte aktivt.',
  contract_renewal_notice_contract_not_found: 'Avtalet finns inte i valt bolag.',
}

function failureMessage(error: unknown, fallback: string): string {
  if (error instanceof ContractNoticeStaffError) return error.message
  return userFacingMessage(error, { context: 'contract_renewal_action', fallback, known: KNOWN_DB_ERRORS })
}

export async function sendContractNoticeNowAction(formData: FormData): Promise<void> {
  const companyId = text(formData, 'company_id')
  let destination: string
  try {
    if (!isUuid(companyId)) throw new ContractNoticeStaffError('company_required', 'Välj bolag.')
    const actor = await requireCompanyOperationalActionAccess(companyId, NOTICE_PERMISSION)
    const contractId = text(formData, 'contract_id')
    const kind = text(formData, 'kind')
    if (!isUuid(contractId) || !isContractNoticeKind(kind) || !RENEWING_NOTICE_KINDS.includes(kind)) {
      throw new ContractNoticeStaffError('invalid', 'Välj avtal och besked.')
    }
    const result = await sendContractNoticeNow({
      companyId, contractId, kind, actorUserId: actor.userId, today: currentStockholmCalendarDate(),
      channelConfirmed: checked(formData, 'channel_confirmed'), renewalTermConfirmed: checked(formData, 'renewal_term_confirmed'),
    })
    destination = result.status === 'sent'
      ? target(companyId, 'ok', 'Beskedet är skickat från bolagets verifierade avsändare.')
      : target(companyId, 'error', 'Väntar på verifierad avsändare. Beskedet skickas när domänen är verifierad.')
  } catch (error) {
    destination = target(companyId, 'error', failureMessage(error, 'Beskedet kunde inte skickas.'))
  }
  redirect(destination)
}

export async function sendFixedTermEndNoticeAction(formData: FormData): Promise<void> {
  const companyId = text(formData, 'company_id')
  let destination: string
  try {
    if (!isUuid(companyId)) throw new ContractNoticeStaffError('company_required', 'Välj bolag.')
    const actor = await requireCompanyOperationalActionAccess(companyId, NOTICE_PERMISSION)
    const taskId = text(formData, 'task_id')
    if (!isTaskId(taskId)) throw new ContractNoticeStaffError('invalid', 'Uppgiften saknas.')
    const result = await sendFixedTermEndNoticeFromTask({
      companyId, taskId, actorUserId: actor.userId, today: currentStockholmCalendarDate(), channelConfirmed: checked(formData, 'channel_confirmed'),
    })
    destination = result.status === 'sent'
      ? target(companyId, 'ok', result.legalRecordId
        ? 'Beskedet är skickat och registrerat. Uppgiften är klar.'
        : 'Beskedet är skickat. Registreringen enligt 12 kap. 11 § görs vid nästa körning. Uppgiften är klar.')
      : target(companyId, 'error', 'Väntar på verifierad avsändare. Skicka per brev eller försök igen när domänen är verifierad.')
  } catch (error) {
    destination = target(companyId, 'error', failureMessage(error, 'Beskedet kunde inte skickas.'))
  }
  redirect(destination)
}

export async function registerNoticeSentByPostAction(formData: FormData): Promise<void> {
  const companyId = text(formData, 'company_id')
  let destination: string
  try {
    if (!isUuid(companyId)) throw new ContractNoticeStaffError('company_required', 'Välj bolag.')
    const actor = await requireCompanyOperationalActionAccess(companyId, NOTICE_PERMISSION)
    const taskId = text(formData, 'task_id')
    const contractId = text(formData, 'contract_id')
    const kind = text(formData, 'kind')
    const postedOn = text(formData, 'posted_on')
    const priceStated = text(formData, 'price_stated')
    if (!/^\d{4}-\d{2}-\d{2}$/.test(postedOn)) throw new ContractNoticeStaffError('posted_on_invalid', 'Ange dagen brevet skickades.')
    if (taskId) {
      if (!isTaskId(taskId)) throw new ContractNoticeStaffError('invalid', 'Uppgiften saknas.')
      await registerContractNoticeSentByPost({ companyId, actorUserId: actor.userId, today: currentStockholmCalendarDate(), postedOn, taskId })
    } else {
      if (!isUuid(contractId) || !isContractNoticeKind(kind)) throw new ContractNoticeStaffError('invalid', 'Välj avtal och besked.')
      await registerContractNoticeSentByPost({ companyId, actorUserId: actor.userId, today: currentStockholmCalendarDate(), postedOn, contractId, kind,
        statesRenewalPrice: priceStated === 'yes' ? true : priceStated === 'no' ? false : null })
    }
    destination = target(companyId, 'ok', 'Brevet är registrerat som skickat.')
  } catch (error) {
    destination = target(companyId, 'error', failureMessage(error, 'Registreringen misslyckades.'))
  }
  redirect(destination)
}

function wholeNumber(value: string): number | null {
  return /^\d{1,3}$/.test(value) ? Number(value) : null
}

export async function updateContractRenewalSettingsAction(formData: FormData): Promise<void> {
  const companyId = text(formData, 'company_id')
  let destination: string
  try {
    if (!isUuid(companyId)) throw new ContractNoticeStaffError('company_required', 'Välj bolag.')
    // Company settings: an admin membership here, and the database requires the owner.
    const actor = await requireCompanyScopedActionAccess(companyId)
    const leadDays = wholeNumber(text(formData, 'notice_lead_days'))
    const reminderDays = wholeNumber(text(formData, 'reminder_days_before_end'))
    const noticeMonthsText = text(formData, 'follow_on_notice_months')
    const noticeMonths = noticeMonthsText === '' ? null : wholeNumber(noticeMonthsText)
    if (leadDays === null || reminderDays === null || (noticeMonthsText !== '' && noticeMonths === null)) {
      throw new ContractNoticeStaffError('invalid', 'Ange dagar och månader som heltal.')
    }
    await updateContractRenewalSettings({
      companyId, actorUserId: actor.userId,
      reminderEnabled: checked(formData, 'reminder_enabled'), reminderDaysBeforeEnd: reminderDays, noticeLeadDays: leadDays,
      followOnProductName: text(formData, 'follow_on_product_name') || null,
      followOnPriceReference: text(formData, 'follow_on_price_reference') || null,
      followOnDescription: text(formData, 'follow_on_description') || null,
      followOnNoticeMonths: noticeMonths,
    })
    destination = target(companyId, 'ok', 'Inställningarna är sparade.', '#installningar')
  } catch (error) {
    destination = target(companyId, 'error', failureMessage(error, 'Inställningarna kunde inte sparas.'), '#installningar')
  }
  redirect(destination)
}
