'use server'

import { protectedCustomerAccess, RESTRICTED_CUSTOMER_MESSAGE } from '@/lib/customers/protectedIdentity'
import { SEND_CONTRACT_SIGNATURE_REQUIREMENT, SIGNATURE_COMPANY_NOT_OPERATIONAL } from './policy'
import { canSendSignatureForCompany } from '@/lib/tenant/governance'
import { redirect, unstable_rethrow } from 'next/navigation'
import { revalidatePath } from 'next/cache'
import { requireAdminActionAccess } from '@/lib/admin/guards'
import { sendOnlineContractSignatureRequest } from '@/lib/customer-contracts/onlineSigning'
import { SIGNATURE_INVITATION_HELD_WARNING } from '@/lib/customer-contracts/contractTemplateStaff'
import { contractFacilityWriteBackNotice, registerContractSendFacility, type ContractFacilityWriteBack } from '@/lib/customer-contracts/contractFacilityWriteBack'
import { parseContractSendFacilityForm, type ContractSendFacility } from '@/lib/customer-contracts/contractSendFacility'
import { poaValidityInputFromForm } from '@/lib/customers/poaValidity'
import { contractHasValidSigningSite, SIGNING_LINK_SITE_REQUIRED_MESSAGE } from '@/lib/customer-contracts/autoSendSigningLink'
import { registerSalesChannelFromForm } from '@/lib/customer-contracts/salesChannelStore'
import { SalesChannelError } from '@/lib/customer-contracts/salesChannel'
import { stockholmDateForInstant } from '@/lib/time/stockholm'
import { supabaseService } from '@/lib/supabase/service'
import { isUuid } from '@/lib/validation/uuid'
import { ELECTRICITY_INVOICE_FEE_FORBIDDEN, ELECTRICITY_INVOICE_FEE_INVALID } from '@/lib/pricing/electricityInvoiceFee'
import { getCustomerContractById } from '@/lib/customer-contracts/db'
import type { CustomerContractRow } from '@/lib/customer-contracts/types'
import { databaseRefusal, DatabaseRefusalError } from '@/lib/errors/databaseRefusals'
import { updateContractAction } from '@/components/admin/customers/contracts/actions'
import {prepareUnsignedContractEdit, usesAtomicUnsignedEdit} from '@/lib/customer-contracts/revision'
import {CONTRACT_ENDED_BY_REQUIRED_MESSAGE, SUPPLIER_END_REQUIRES_TERMINATION_MESSAGE} from '@/lib/customer-contracts/endedBy'
import {
  assertContractTenant,
  loadCustomerTenantContext,
} from '@/lib/tenant/entityGuards'
import { userFacingMessage } from '@/lib/http/userMessage'

function text(value: FormDataEntryValue | null) {
  return String(value ?? '').trim()
}

export type ContractEditSaveResult = {status: 'saved'; signingLinkNeedsRenewal?: boolean; pricingRevised?: boolean}
  | {status: 'invalid'; message: string; field?: string}
  | {status: 'unconfirmed'; message: string}

/** Price versions used by signing and invoicing cannot be rewritten by an
 * edit of the customer-card scalars. Keep the existing command and its gates. */
export async function saveContractWithFeedbackAction(formData: FormData): Promise<ContractEditSaveResult> {
  const customerId = text(formData.get('customer_id'))
  const contractId = text(formData.get('customer_contract_id'))
  const guard = await requireAdminActionAccess(['contracts.write'])
  const {companyId} = await loadCustomerTenantContext(customerId, guard)
  await assertContractTenant({companyId, customerId, contractId})
  if (!companyId) throw new Error('Bolag krävs för kundavtalet.')
  const before = await getCustomerContractById(contractId, {companyId}) as (CustomerContractRow & {contract_price_snapshot_id?: string | null}) | null
  if (!before || before.customer_id !== customerId || before.company_id !== companyId) throw new Error('Kundavtalet kunde inte hittas')
  if (usesAtomicUnsignedEdit(before) || formData.has('edit_request_id')) {
    const prepared = prepareUnsignedContractEdit(before, formData)
    if (!prepared.ok) return {status:'invalid', message:prepared.message, ...(prepared.field ? {field:prepared.field} : {})}
    const {data, error} = await supabaseService.rpc('gridex_edit_unsigned_customer_contract_v1', {
      p_company_id:companyId, p_customer_id:customerId, p_contract_id:contractId,
      p_actor_user_id:guard.userId, p_edit_id:prepared.editId,
      p_expected_updated_at:prepared.expectedUpdatedAt, p_patch:prepared.patch,
      p_acknowledge_current_terms:prepared.acknowledgeCurrentTerms,
    })
    if (error) {
      if (error.code === '42501') return {status:'invalid', message:'Du saknar behörighet för den här avtalsändringen. En ny prisversion kräver även behörighet att skapa avtal och ändra priser.'}
      if (['22023','23514','55000','PT409'].includes(error.code) && error.message.startsWith('unsigned_contract_edit_') && !databaseRefusal(error)) {
        return {status:'invalid', message:'Avtalet kunde inte ändras med detta underlag. Kontrollera att det fortfarande är osignerat och att priser, villkor och anläggning stämmer. Ladda om om någon annan har ändrat avtalet.'}
      }
      const refusal = databaseRefusal(error)
      if (refusal) return {status:'invalid', message:refusal.message}
      // Do not claim rollback or retry an unknown network/provider outcome.
      return {status:'unconfirmed', message:'Sparningen kunde inte bekräftas. Ladda om kundkortet och kontrollera de sparade uppgifterna innan du försöker igen.'}
    }
    if (!data || data.ok !== true || data.contract_id !== contractId) {
      return {status:'unconfirmed', message:'Sparningen kunde inte bekräftas. Ladda om kundkortet och kontrollera de sparade uppgifterna innan du försöker igen.'}
    }
    revalidatePath(`/admin/customers/${customerId}`)
    revalidatePath(`/admin/customers/${customerId}/contracts/${contractId}/signature`)
    return {status:'saved', signingLinkNeedsRenewal:Number(data.links_revoked ?? 0) > 0, pricingRevised:data.pricing_revised === true}
  }
  const bound = Boolean(['signed', 'active', 'terminated', 'cancelled', 'expired'].includes(before.status) || before.locked_at || before.signed_at || before.price_plan_version_id || before.contract_price_snapshot_id || before.contract_offer_id || before.public_contract_offer_id || before.contract_publication_version_id)
  // The original authoring helper preserves historic VAT for non-drafts and
  // offer-bound rows, but cannot preserve a legacy snapshot-only draft.
  // Hold that case rather than claiming a successful, lossless ordinary save.
  if (before.energy_direction !== 'production' && before.status === 'draft' && !before.locked_at && !before.signed_at && !before.contract_offer_id &&
    !before.public_contract_offer_id && !before.contract_publication_version_id &&
    (before.contract_price_snapshot_id || before.price_plan_version_id) && before.vat_rate !== 0.25) {
    return {status: 'invalid', field: 'vat_rate', message: 'Avtalet har äldre låsta momsuppgifter som inte kan bevaras av detta redigeringsflöde. Hantera priset genom en ny avtalsversion. Inga ändringar har sparats.'}
  }
  const numeric = ['fixed_price_ore_per_kwh','spot_markup_ore_per_kwh','variable_fee_ore_per_kwh','monthly_fee_sek','invoice_fee_sek','green_fee_value','discount_value','start_fee_sek','admin_fee_sek','break_fee_sek','vat_rate'] as const
  // The delegated command is a full update, so an omitted fee must never
  // become a new null/default and bypass the commercial change check.
  const commandData = new FormData()
  for (const [key, value] of formData) commandData.append(key, value)
  for (const field of numeric) {
    if (!commandData.has(field)) {
      const current = before[field]
      commandData.set(field, current === null || current === undefined ? '' : String(field === 'vat_rate' ? current * 100 : current))
    }
    const raw = text(commandData.get(field)).replace(',', '.')
    const parsed = raw === '' ? null : Number(raw)
    if (parsed !== null && !Number.isFinite(parsed)) return {status: 'invalid', field, message: 'Ange ett giltigt belopp. Använd exempelvis 12,50 eller 0.'}
    // Owner decision 2026-12-19: no invoice fee (9 kap. 27 § ellagen). An
    // unchanged stored value from before the removal is left as it is.
    if (field === 'invoice_fee_sek' && parsed !== null && parsed !== 0 && (before.invoice_fee_sek === null || before.invoice_fee_sek === undefined || Math.abs(parsed - before.invoice_fee_sek) > 1e-9)) {
      return {status: 'invalid', field, message: parsed > 0 ? ELECTRICITY_INVOICE_FEE_FORBIDDEN : ELECTRICITY_INVOICE_FEE_INVALID}
    }
    const next = field === 'vat_rate' && parsed !== null ? parsed / 100 : parsed
    const current = before[field] ?? null
    if (bound && (next === null || current === null ? next !== current : Math.abs(next - current) > 1e-9)) {
      return {status: 'invalid', field, message: 'Priset hör till en låst avtalsversion som används vid signering och fakturering. Skapa en ny avtalsversion för att ändra priser eller avgifter; den här ändringen har inte sparats.'}
    }
  }
  for (const field of ['green_fee_mode', 'discount_unit'] as const) {
    const current = before[field] || (field === 'green_fee_mode' ? 'none' : '')
    if (!commandData.has(field)) commandData.set(field, current)
    if (bound && text(commandData.get(field)) !== current) {
      return {status: 'invalid', field, message: 'Tillägg och rabatter hör till avtalets prisversion. Skapa en ny avtalsversion för att ändra dem; den här ändringen har inte sparats.'}
    }
  }
  try {
    await updateContractWithSigningFeedbackAction(commandData)
    return {status: 'saved'}
  } catch (error) {
    unstable_rethrow(error)
    if (error instanceof Error && ['Ange orsak när pris eller villkor ändras.', 'Ange orsak när pris eller villkor ändras. Slutdatum kan inte vara före startdatum.'].includes(error.message)) {
      return {status: 'invalid', field: 'override_reason', message: error.message}
    }
    if (error instanceof Error && ['Moms måste ligga mellan 0 och 100 procent.', 'Moms för nya konsumtionspriser måste vara 25 procent.'].includes(error.message)) {
      return {status: 'invalid', field: 'vat_rate', message: error.message}
    }
    if (error instanceof Error && error.message === 'Slutdatum kan inte vara före startdatum.') {
      return {status: 'invalid', field: 'ends_at', message: error.message}
    }
    if (error instanceof Error && ['Signerat avtal kan inte ändras – använd avtalsåtgärder.', 'Statusbytet är inte tillåtet för ett signerat avtal – använd avtalsåtgärder.', 'Avtalet kan bara aktiveras när leveransstarten är registrerad – använd avtalsåtgärder.', 'Avslut kräver slutdatum och orsakskod – använd avtalsåtgärder.', 'Kundavtalet hittades inte för valt bolag eller har ändrats. Ladda om sidan.'].includes(error.message)) {
      return {status: 'invalid', message: error.message}
    }
    if (error instanceof Error && [CONTRACT_ENDED_BY_REQUIRED_MESSAGE, SUPPLIER_END_REQUIRES_TERMINATION_MESSAGE].includes(error.message)) {
      return {status: 'invalid', field: 'ended_by', message: error.message}
    }
    if (error instanceof Error && ['Uppsägningsdatum är redan registrerat och kan inte ändras här – använd avtalsåtgärder.', 'Uppsägningsdatum kan inte vara före avtalets startdatum.'].includes(error.message)) {
      return {status: 'invalid', field: 'termination_notice_date', message: error.message}
    }
    if (error instanceof DatabaseRefusalError) return {status: 'invalid', message: error.message}
    const problem = error && typeof error === 'object' ? error as {code?: unknown; message?: unknown} : null
    if (problem?.code === '55000' && typeof problem.message === 'string' && /^signed_customer_contract_immutable:[a-z_]+$/.test(problem.message)) {
      return {status: 'invalid', message: 'Avtalet är signerat och dess priser och signeringsunderlag är låsta. Skapa en ny avtalsversion för att ändra villkoren.'}
    }
    throw error
  }
}

/** Keep the existing authorized business command. Expected validation
 * gets a useful return path instead of crashing the entire admin view. */
export async function updateContractWithSigningFeedbackAction(formData: FormData) {
  try {
    await updateContractAction(formData)
  } catch (error) {
    unstable_rethrow(error)
    const problem = error && typeof error === 'object' ? error as { code?: unknown; message?: unknown } : null
    if (problem?.code === '23514' && problem.message === 'customer_contract_signature_evidence_incomplete') {
      const customerId = encodeURIComponent(text(formData.get('customer_id')))
      const contractId = encodeURIComponent(text(formData.get('customer_contract_id')))
      const message = 'Signeringen behöver registreras via kundens signeringslänk eller import av ett redan signerat PDF-avtal. Behåll Väntar signering när anläggningskopplingen sparas.'
      redirect(`/admin/customers/${customerId}/contracts/${contractId}/signature?error=${encodeURIComponent(message)}`)
    }
    throw error
  }
}

export async function sendContractSignatureLinkAction(formData: FormData) {
  const customerId = text(formData.get('customer_id'))
  const contractId = text(formData.get('contract_id'))
  const recipientEmail = text(formData.get('recipient_email')).toLowerCase()
  const commandId = text(formData.get('signature_command_id'))
  const expectedRequestId = text(formData.get('expected_signature_request_id'))
  let deliveryStatus = 'queued'
  let held = false
  let sentFacility: ContractSendFacility | null = null
  let sentCompanyId: string | null = null
  let sentActorUserId: string | null = null

  if (!customerId || !contractId) {
    throw new Error('customer_id och contract_id krävs')
  }

  try {
    const guard = await requireAdminActionAccess(SEND_CONTRACT_SIGNATURE_REQUIREMENT)
    const { companyId } = await loadCustomerTenantContext(customerId, guard)
    await assertContractTenant({ companyId, customerId, contractId })
    // R19. The link opens the whole agreement, and the address can be typed in the form.
    if (await protectedCustomerAccess({ companyId, actorUserId: guard.userId, customerId, subject: 'document' }) === 'denied') {
      throw new Error(RESTRICTED_CUSTOMER_MESSAGE)
    }
    if (!isUuid(commandId) || (expectedRequestId && !isUuid(expectedRequestId))) {
      throw new Error('Formuläret har ändrats. Ladda om sidan innan du skickar en signeringslänk.')
    }
    if (!await canSendSignatureForCompany(companyId)) {
      throw new Error(SIGNATURE_COMPANY_NOT_OPERATIONAL)
    }
    // Facility values staff entered or confirmed in the send form (plan §11 seam); refused values
    // come back as a Swedish message before anything is created.
    const facility = parseContractSendFacilityForm(formData)

    const { data: contract, error: contractError } = await supabaseService
      .from('customer_contracts')
      .select('id,status,signed_at')
      .eq('id', contractId)
      .eq('company_id', companyId)
      .eq('customer_id', customerId)
      .maybeSingle()
    if (contractError) throw contractError
    if (!contract) throw new Error('Kundavtalet hittades inte.')
    if (!['draft', 'pending_signature', 'signature_failed'].includes(contract.status)) {
      throw new Error('Avtalet kan inte skickas för signering i nuvarande status.')
    }
    if (contract.signed_at) throw new Error('Avtalet är redan signerat.')
    if (!await contractHasValidSigningSite({ companyId, customerId, contractId })) {
      throw new Error(SIGNING_LINK_SITE_REQUIRED_MESSAGE)
    }

    const { data: customer, error: customerError } = await supabaseService
      .from('customers')
      .select('email')
      .eq('id', customerId)
      .eq('company_id', companyId)
      .maybeSingle()
    if (customerError) throw customerError

    const email = recipientEmail || String(customer?.email ?? '').trim().toLowerCase()
    if (!email || !email.includes('@')) {
      throw new Error('Kunden måste ha en giltig e-postadress för online-signering.')
    }

    // N37: how the contract was sold is registered before the link exists; the database refuses a
    // staff link without it.
    const salesChannel = await registerSalesChannelFromForm(formData, {
      companyId, customerId, contractId, actorUserId: guard.userId, method: 'signing_link',
    })

    const result = await sendOnlineContractSignatureRequest({
      companyId,
      customerId,
      contractId,
      recipientEmail: email,
      actorUserId: guard.userId,
      channel: 'internal',
      command: { id: commandId, expectedRequestId: expectedRequestId || null },
      // Validated and frozen on the signing request by the server and the database.
      poaValidity: poaValidityInputFromForm(formData),
      facility,
      salesChannel,
    })
    deliveryStatus = result.deliveryStatus
    held = result.held === true
    // Plan §11: the facility values the frozen document prints (`values`) and what differs from
    // the site (`changes`, with `siteId`); written back below, once the link is sent.
    sentFacility = result.facility
    sentCompanyId = companyId
    sentActorUserId = guard.userId

    revalidatePath(`/admin/customers/${customerId}`)
    revalidatePath(`/admin/customers/${customerId}/contracts/${contractId}/signature`)
  } catch (error) {
    unstable_rethrow(error)
    const message = userFacingMessage(error, { fallback: 'Signeringslänken kunde inte skickas. Kontrollera om en länk redan finns innan du försöker igen.', context: 'contract-signing-link' })
    redirect(
      `/admin/customers/${customerId}/contracts/${contractId}/signature?error=${encodeURIComponent(message)}`,
    )
  }

  // Plan §11 phase 2: the values are written back to the contract's own site and metering point
  // (company-bound). The link is already sent, so a failure only becomes a notice; a stored value
  // that differs goes to the confirm page instead of being overwritten.
  let writeBack: ContractFacilityWriteBack = { status: 'skipped', reason: 'no_facility' }
  if (sentFacility && sentCompanyId && sentActorUserId) {
    writeBack = await registerContractSendFacility({
      companyId: sentCompanyId,
      customerId,
      contractId,
      actorUserId: sentActorUserId,
      facility: sentFacility,
    })
  }
  const facilityNotice = contractFacilityWriteBackNotice(writeBack)
  if (writeBack.status === 'done' && writeBack.conflicts.length && writeBack.issueId) {
    const params = new URLSearchParams({ issue: writeBack.issueId, delivery: held ? 'held' : deliveryStatus })
    if (facilityNotice) params.set('notice', facilityNotice)
    redirect(`/admin/customers/${customerId}/contracts/${contractId}/facility-values?${params.toString()}`)
  }
  // Customer mail only from the company's verified domain: a held invitation is not reported as sent.
  if (held) {
    const warning = [SIGNATURE_INVITATION_HELD_WARNING, facilityNotice].filter(Boolean).join(' ')
    redirect(`/admin/customers/${customerId}/contracts/${contractId}/signature?delivery=held&warning=${encodeURIComponent(warning)}`)
  }
  const sentWarning = facilityNotice ? `&warning=${encodeURIComponent(facilityNotice)}` : ''
  redirect(`/admin/customers/${customerId}/contracts/${contractId}/signature?sent=1&delivery=${encodeURIComponent(deliveryStatus)}${sentWarning}`)
}

/** N37: a contract signed before the rule gets the missing information, never another signature. */
export async function registerSalesChannelAfterwardsAction(formData: FormData) {
  const customerId = text(formData.get('customer_id'))
  const contractId = text(formData.get('contract_id'))
  if (!isUuid(customerId) || !isUuid(contractId)) throw new Error('customer_id och contract_id krävs')
  const guard = await requireAdminActionAccess(['contracts.write'])
  const { companyId } = await loadCustomerTenantContext(customerId, guard)
  await assertContractTenant({ companyId, customerId, contractId })
  if (!companyId) throw new Error('Bolag krävs för kundavtalet.')
  const page = `/admin/customers/${customerId}/contracts/${contractId}/signature`
  let query = `notice=${encodeURIComponent('Uppgiften om hur avtalet såldes är sparad.')}`
  try {
    const contract = await getCustomerContractById(contractId, { companyId })
    if (!contract || contract.customer_id !== customerId || contract.company_id !== companyId) throw new SalesChannelError('contract_not_found')
    if (!contract.signed_at) throw new SalesChannelError('contract_not_signed')
    await registerSalesChannelFromForm(formData, {
      companyId, customerId, contractId, actorUserId: guard.userId, method: 'recorded_afterwards',
      signedOn: stockholmDateForInstant(contract.signed_at),
    })
    revalidatePath(page)
    revalidatePath(`/admin/customers/${customerId}`)
  } catch (error) {
    unstable_rethrow(error)
    query = `error=${encodeURIComponent((error instanceof SalesChannelError ? error : new SalesChannelError('failed')).message)}`
  }
  redirect(`${page}?${query}`)
}
