import 'server-only'
import { z } from 'zod'
import { supabaseService } from '@/lib/supabase/service'
import { settleRegistryGridOwners } from './settleRegistryGridOwners'
import { recheckRegistryGridOwners } from './recheckRegistryGridOwners'
import { prepareElectricityChanges } from './previewElectricityChanges'

export async function confirmElectricityChanges(userId:string,previewId:string,reference:string) {
  const {preview,input}=await prepareElectricityChanges(userId,previewId)
  if (!preview.approval || preview.previewId!==previewId || preview.approval.reference!==reference) {
    throw Error('registry_comparison_changed')
  }
  const args={...input,p_binding:preview.bindingSha256}
  const decision=await supabaseService.rpc('ediel_confirm_registry_changes_v1',args)
  if (decision.error) throw Error('registry_confirmation_unconfirmed')
  const confirmed=z.strictObject({
    previewId:z.literal(previewId),bindingSha256:z.literal(preview.bindingSha256),
    decisionId:z.uuid(),published:z.literal(false),
  }).parse(decision.data)
  // Separate transaction. The database checks the current administrator, the
  // committed decision and all effects again while holding the import locks.
  const write=await supabaseService.rpc('ediel_commit_registry_changes_v1',args)
  if (write.error) throw Error('registry_commit_unconfirmed')
  const receipt=z.strictObject({
    decisionId:z.literal(confirmed.decisionId),bindingSha256:z.literal(preview.bindingSha256),
    receiptId:z.uuid(),uiRunId:z.uuid(),planId:z.uuid(),published:z.literal(true),
  }).parse(write.data).receiptId
  // The file is already published. If these steps fail, the schedule does them within minutes.
  await settleRegistryGridOwners(userId).catch(()=>console.error('[ediel-settle-registry-grid-owners] failed after publication'))
  await recheckRegistryGridOwners(userId).catch(()=>console.error('[ediel-recheck-registry-grid-owners] failed after publication'))
  return receipt
}
