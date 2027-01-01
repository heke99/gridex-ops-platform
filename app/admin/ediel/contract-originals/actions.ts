'use server'
import {revalidatePath} from 'next/cache'
import {redirect} from 'next/navigation'
import {registerContractSource,RegisteredContractError,withContractErrors,type RegisteredContractSourceInput} from '@/lib/ediel/production/registeredContractSource'
import {archiveContractOriginalSource,CONTRACT_ORIGINAL_KINDS,CONTRACT_ORIGINAL_MAX_BYTES,prepareContractOriginalSource,reviewContractOriginalSource,revokeCustomerMasterdataSource,type ContractOriginalKind} from '@/lib/ediel/production/contractOriginalSourceIntake'
const text=(f:FormData,k:string)=>{const all=f.getAll(k);if(all.length!==1||typeof all[0]!=='string')throw Error('contract_original_form_invalid');return all[0]}
const optional=(f:FormData,k:string)=>{const v=text(f,k);return v===''?null:v}
const file=async(form:FormData,k:string)=>{const all=form.getAll(k);if(all.length!==1||!(all[0] instanceof File)||all[0].size<1||all[0].size>CONTRACT_ORIGINAL_MAX_BYTES)throw Error('contract_original_file_required');return Buffer.from(await all[0].arrayBuffer()).toString('base64')}
/** Ett sparat underlag utan kontroll får inte användas. */
export async function registerContractSourceAction(form:FormData){
 const kind=text(form,'kind'),fields=kind==='contract_requested_method'?['requestedMethod']:['identityType','identity','name','street',...['firstName','box','careOf'].filter(k=>form.has(k)),'postalCode','city','country','validFrom']
 let target:string
 try{const result=await registerContractSource({kind,contractId:text(form,'contractId').trim(),environment:text(form,'environment'),agreementBase64:await file(form,'agreement'),sourceReference:text(form,'sourceReference'),sourceVersion:text(form,'sourceVersion'),...Object.fromEntries(fields.map(k=>[k,text(form,k)]))} as RegisteredContractSourceInput);target='artifactId='+encodeURIComponent(result.artifactId)}
 catch(error){if(!(error instanceof RegisteredContractError))throw error;target='error='+encodeURIComponent(error.code)+'&contractId='+encodeURIComponent(text(form,'contractId').trim())}
 revalidatePath('/admin/ediel/contract-originals');redirect('/admin/ediel/contract-originals?'+target)
}
export async function archiveContractOriginalAction(form:FormData){
 const kind=text(form,'kind') as ContractOriginalKind,environment=text(form,'environment');if(!CONTRACT_ORIGINAL_KINDS.includes(kind)||!['test','production'].includes(environment))throw Error('contract_original_form_invalid')
 const result=await archiveContractOriginalSource({contractId:text(form,'contractId'),kind,environment:environment as 'test'|'production',agreementBase64:await file(form,'agreement'),sourceBase64:await file(form,'source'),issuerKeyId:optional(form,'issuerKeyId'),representationId:optional(form,'representationId'),signatureHex:optional(form,'signatureHex')})
 revalidatePath('/admin/ediel/contract-originals');redirect('/admin/ediel/contract-originals?artifactId='+encodeURIComponent(result.artifactId))
}
export async function reviewContractOriginalAction(form:FormData){const decision=text(form,'decision');if(!['approve','hold','reject'].includes(decision))throw Error('contract_original_review_invalid')
 const artifactId=text(form,'artifactId');let target='artifactId='+encodeURIComponent(artifactId)
 const prefix='Kontrollerat mot signerat original. '
 const reason=text(form,'reason').trim()
 const attest=form.has('attest')
 if(!reason||reason.startsWith(prefix)||(attest&&(decision!=='approve'||text(form,'attest')!=='checked'||prefix.length+reason.length>4000)))throw Error('contract_original_review_invalid')
 try{await withContractErrors(()=>reviewContractOriginalSource({artifactId,sourceHash:text(form,'sourceHash'),agreementHash:text(form,'agreementHash'),claimsHash:text(form,'claimsHash'),decision:decision as 'approve'|'hold'|'reject',reason:attest?prefix+reason:reason}))}
 catch(error){if(!(error instanceof RegisteredContractError))throw error;target+='&error='+encodeURIComponent(error.code)}
 revalidatePath('/admin/ediel/contract-originals');redirect('/admin/ediel/contract-originals?'+target)
}
export async function revokeCustomerMasterdataAction(form:FormData){const artifactId=text(form,'artifactId');let target='artifactId='+encodeURIComponent(artifactId)
 try{await withContractErrors(()=>revokeCustomerMasterdataSource({artifactId,reason:text(form,'reason').trim()}))}
 catch(error){if(!(error instanceof RegisteredContractError))throw error;target+='&error='+encodeURIComponent(error.code)}
 revalidatePath('/admin/ediel/contract-originals');redirect('/admin/ediel/contract-originals?'+target)
}
export async function prepareContractOriginalAction(form:FormData){const id=text(form,'artifactId');await prepareContractOriginalSource(id);revalidatePath('/admin/ediel');revalidatePath('/admin/ediel/contract-originals');redirect('/admin/ediel/contract-originals?artifactId='+encodeURIComponent(id))}
