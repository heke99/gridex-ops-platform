'use server'

import { revalidatePath } from 'next/cache'
import { protectedCustomerAccess, RESTRICTED_CUSTOMER_MESSAGE } from '@/lib/customers/protectedIdentity'
import { assertUserCanOperateCompany } from '@/lib/tenant/scope'
import { positiveInteger, selfBillingRpc, selfBillingError, type Document } from '@/lib/production/selfBilling'
import type { CustomerActionState } from './customer-action-state'
import { CustomerActionError, getActorUserId, runCustomerCardAction } from './profile-actions.part-1'

const text = (form: FormData,key: string) => String(form.get(key) ?? '').trim()

async function customerScope(form: FormData) {
  const actorUserId = await getActorUserId(), customerId = text(form,'customer_id'), expected = text(form,'expected_company_id')
  if (!customerId || !expected) throw new CustomerActionError('self_billing_scope','Kund eller bolag saknas.')
  const companyId = await assertUserCanOperateCompany(actorUserId,expected)
  if (expected !== companyId || await protectedCustomerAccess({companyId,actorUserId,customerId}) === 'denied')
    throw new CustomerActionError('customer_restricted',RESTRICTED_CUSTOMER_MESSAGE)
  return {p_company_id:companyId,p_actor_user_id:actorUserId,p_customer_id:customerId}
}

export async function recordSelfBillingAgreementAction(_previous: CustomerActionState, form: FormData): Promise<CustomerActionState> {
  return runCustomerCardAction(async () => {
    const scope = await customerScope(form)
    const field = (key:string) => text(form,key)
    const choice = field('choice'), agreedOn = field('agreedOn'), evidenceReference = field('evidenceReference')
    const settingsId = field('settingsId'), consent = field('electronicConsent'), prefix = field('prefix'), firstNumber = positiveInteger(field('firstNumber'))
    if (!['accepted','own_invoice','revoked'].includes(choice) || !agreedOn || !evidenceReference ||
      (choice === 'accepted' && (!settingsId || !['yes','no'].includes(consent) || !prefix || !firstNumber)))
      throw new CustomerActionError('self_billing_agreement_invalid','Ange datum och bevis. För självfakturering behövs också villkor, nummerserie och besked om elektronisk faktura.')
    try {
      await selfBillingRpc('ediel_record_self_billing_agreement_v1',{...scope,p_agreement:{
        choice,agreedOn,evidenceReference,...(choice === 'accepted' ? {settingsId,electronicConsent:consent==='yes',prefix,firstNumber} : {}),
      }})
    } catch (error) { throw new CustomerActionError('self_billing_agreement',selfBillingError(error)) }
    revalidatePath('/admin/customers/'+scope.p_customer_id)
    return {status:'success',message:'Kundens val är registrerat.'}
  })
}

export async function issueSelfBillingAction(_previous: CustomerActionState, form: FormData): Promise<CustomerActionState> {
  return runCustomerCardAction(async () => {
    const scope = await customerScope(form)
    const statementId = text(form,'statement_id'), medium = text(form,'medium')
    const manual = text(form,'manual_correction') === 'yes'
    const reason = text(form,'correction_reason')
    if (manual && !reason) throw new CustomerActionError('self_billing_correction_reason_required','Ange skälet till rättelsen.')
    if (!statementId || !['electronic','paper'].includes(medium))
      throw new CustomerActionError('self_billing_choice','Välj underlag och fakturaform.')
    try {
      const result = await selfBillingRpc<{documents:Document[];replayed:boolean}>(manual ? 'ediel_correct_production_self_billing_v1' : 'ediel_issue_production_self_billing_v1',{
        ...scope,p_statement_id:statementId,p_electronic:medium==='electronic',...(manual ? {p_reason:reason} : {}),
      })
      if (!result.documents.length || result.documents.some(d => !d.number || d.statementId !== statementId ||
          d.companyId !== scope.p_company_id || d.customerId !== scope.p_customer_id)) throw new Error('self_billing_scope_invalid')
      revalidatePath('/admin/customers/'+scope.p_customer_id)
      return {status:'success',message:(result.replayed ? 'Redan registrerad. ' : 'Sparad. ')+result.documents.map(d=>d.number).join(', ')+'. Inget har skickats.'}
    } catch (error) { throw new CustomerActionError('self_billing_issue',selfBillingError(error)) }
  })
}

export async function recordSelfBillingResponseAction(_previous: CustomerActionState,form: FormData): Promise<CustomerActionState> {
  return runCustomerCardAction(async () => {
    const scope = await customerScope(form)
    const documentId = text(form,'document_id'), response = text(form,'response')
    const received = text(form,'received_on'), reference = text(form,'evidence_reference')
    if (!documentId || !['accepted','objected'].includes(response) || !received || !reference)
      throw new CustomerActionError('response_invalid','Ange kundens besked, datum och referens.')
    try {
      await selfBillingRpc('ediel_record_self_billing_response_v1',{...scope,p_document_id:documentId,p_response:response,
        p_received_on:received,p_evidence_reference:reference})
    } catch (error) { throw new CustomerActionError('self_billing_response',selfBillingError(error)) }
    revalidatePath('/admin/customers/'+scope.p_customer_id)
    return {status:'success',message:'Kundens besked är registrerat.'}
  })
}
