'use server'

import { createHash } from 'node:crypto'
import { revalidatePath } from 'next/cache'
import { requireCompanyOperationalActionAccess } from '@/lib/admin/guards'
import { archiveImportedContractPdf } from '@/lib/customer-contracts/importedContractArchive'
import { importSignedAgreementForContract } from '@/lib/customer-contracts/importSignedAgreement'
import { resolveContractSigningChoice } from '@/lib/customer-contracts/signingMethod'
import { tenantSelect } from '@/lib/supabase/tenantQuery'
import { supabaseService } from '@/lib/supabase/service'
import { assertContractTenant, loadCustomerTenantContext } from '@/lib/tenant/entityGuards'
import { requireCompanyOperationalForWrites } from '@/lib/tenant/governance'
import { isEvidenceRecord } from '@/lib/ediel/utilts/durableSourceDiscovery'

export async function reviewCatalogReceipt(companyId: string, customerId: string, contractId: string, snapshotId: string, form: FormData) {
  const guard = await requireCompanyOperationalActionAccess(companyId, { allOf: ['contracts.write', 'contracts.create', 'pricing.write'] })
  if (guard.companyId !== companyId || (await loadCustomerTenantContext(customerId, guard)).companyId !== companyId) throw Error('Forbidden')
  await assertContractTenant({ companyId, customerId, contractId })
  await requireCompanyOperationalForWrites(companyId)
  const file = form.get('agreement')
  const decision = form.get('decision')
  const signedDate = form.get('signedDate')
  if (!(file instanceof File) || !signedDate || !['review','match'].includes(String(decision))) return 'Välj original, datum och bedömning.'
  const choice = resolveContractSigningChoice({ method: 'uploaded_signed', file, signedDate })
  if (!choice.ok) return Object.values(choice.errors).join(' ')
  const { data: contract, error } = await tenantSelect(companyId, 'customer_contracts',
    'id,customer_id,customer_site_id,site_id,metering_point_id,contract_type').eq('id', contractId).eq('customer_id', customerId).single()
  if (error || !isEvidenceRecord(contract) || contract.customer_id !== customerId || contract.id !== contractId) throw Error('Forbidden')
  const fixed = String(form.get('fixedOre') ?? '').trim().replace(',', '.')
  if (decision === 'match' && contract.contract_type === 'fixed' && !/^-?\d{1,8}(\.\d{1,8})?$/.test(fixed)) return 'Ange priset från originalet i öre/kWh.'
  const consent = form.get('consent') === 'on'
  if (decision === 'match' && ['variable_hourly','variable_quarterly'].includes(String(contract.contract_type)) && !consent) {
    return 'Samtycket i originalet behöver kontrolleras.'
  }
  const scope = { companyId, customerId, contractId, actorUserId: guard.userId }
  const digest = createHash('sha256').update(Buffer.from(await file.arrayBuffer())).digest('hex')
  try {
    const { data, error: resultError } = await supabaseService.rpc('gridex_review_catalog_price_receipt_v1', {
      p_company_id: companyId, p_customer_id: customerId, p_contract_id: contractId, p_actor_user_id: guard.userId,
      p_snapshot_id: snapshotId, p_document_sha256: digest, p_matches: decision === 'match',
      p_fixed_ore: contract.contract_type === 'fixed' && decision === 'match' ? Number(fixed) : null,
    })
    if (resultError || !isEvidenceRecord(data)) throw Error('catalog_review_failed')
    if (data.status === 'review') return 'Priset behöver utredas. Följ ärendet under Händelser.'
    if (decision !== 'match' || (data.status !== 'ready' && data.status !== 'signed')) throw Error('catalog_review_unknown')
    if (data.status === 'ready') {
      const site = contract.customer_site_id ?? contract.site_id
      await importSignedAgreementForContract({ ...scope, file, declaredSignedDate: choice.signedDate,
        siteId: typeof site === 'string' ? site : null, dynamicPriceConsentConfirmed: consent,
        meteringPointId: typeof contract.metering_point_id === 'string' ? contract.metering_point_id : null })
    }
    try { await archiveImportedContractPdf(scope) } catch {
      return 'Avtalet är signerat. Kontrollera arkivkopian på kundkortet.'
    }
    return 'Det nya priskvittot och det signerade avtalet är registrerade.'
  } catch {
    return 'Resultatet kunde inte bekräftas. Ladda om kundkortet. Om avtalet ännu inte är signerat, kontrollera samma original och pris igen.'
  } finally {
    revalidatePath('/admin/customers/' + customerId)
  }
}
