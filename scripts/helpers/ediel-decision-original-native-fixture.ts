import {execFileSync,spawn} from 'node:child_process'
import {createHash,createHmac,randomUUID} from 'node:crypto'
import {createClient} from '@supabase/supabase-js'
import {expect} from 'vitest'
import {supabaseService} from '@/lib/supabase/service'
import {closureFixture} from '../../__tests__/helpers/closureWireFixtures'
// Explicit private-owner scope for synthetic setup/readback only; product JWT calls retain their actors.
const retentionSql=<T>(query:string)=>decisionNativeSql<T>(`BEGIN;SET LOCAL ROLE gridex_ediel_retention_owner;${query};COMMIT;`)


export const literal=(v:unknown)=>v===null?'NULL':"'"+String(typeof v==='object'?JSON.stringify(v):v).replaceAll("'","''")+"'"
export function decisionNativeSql<T>(input:string):T{
 if(process.env.NEXT_PUBLIC_SUPABASE_URL!=='http://127.0.0.1:54321')throw Error('decision_original_owned_local_only')
 const out=execFileSync('psql',['postgresql://postgres:postgres@127.0.0.1:54322/postgres','-XAtq','-v','ON_ERROR_STOP=1'],{input,encoding:'utf8',timeout:15000,maxBuffer:64_000_000}).trim();return out?JSON.parse(out) as T:undefined as T
}
export const hash=(bytes:Buffer)=>createHash('sha256').update(bytes).digest('hex')
export const syntheticDecisionIssuerKey=Buffer.from('SYNTHETIC ONLY decision original HMAC 01234567890123456789')
export const syntheticDecisionIssuerReference='SYNTHETIC ORIGINAL COMPETENCE ONLY'
export async function decisionUser(company:string,permissions:string[],password:string){
 const email=randomUUID()+'@example.invalid',created=await supabaseService.auth.admin.createUser({email,password,email_confirm:true});expect(created.error).toBeNull();const id=created.data.user!.id
 decisionNativeSql(`INSERT INTO public.company_memberships(company_id,user_id,membership_role,status,accepted_at,metadata,role,is_active,joined_at,role_key) VALUES(${literal(company)},${literal(id)},'member','active',now(),'{}','member',true,now(),'member');INSERT INTO public.user_profiles(id,email,full_name,user_status) VALUES(${literal(id)},${literal(email)},'Synthetic decision actor','active') ON CONFLICT(id) DO UPDATE SET user_status='active';INSERT INTO public.user_permissions(user_id,company_id,permission_id,permission_key,is_active,status,effect) SELECT ${literal(id)},${literal(company)},id,key,true,'active','allow' FROM public.permissions WHERE key=ANY(ARRAY[${permissions.map(literal).join(',')}]::text[])`)
 const client=createClient('http://127.0.0.1:54321',process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY!,{auth:{persistSession:false}});expect((await client.auth.signInWithPassword({email,password})).error).toBeNull();expect((await client.auth.getUser()).data.user?.id).toBe(id)
 expect(decisionNativeSql(`SELECT to_jsonb(EXISTS(SELECT FROM public.admin_users WHERE user_id=${literal(id)} AND is_active))`)).toBe(false);return{id,email,client}
}
export function signSyntheticDecisionOriginalPolicy(companyId:string,issuerId:string,basis:{retentionClass:string;targetId:string;sourceHash:string;targetMetadataHash:string},document:Buffer,extra:Record<string,unknown>={}){
 const payload=Buffer.from(JSON.stringify({format:'ediel_retention_decision_original_policy_v1',operation:'erase_retention_decision_original_bytes',companyId,...basis,documentHash:hash(document),issuerLegalReference:syntheticDecisionIssuerReference,legalBasisReference:'SYNTHETIC exact original class/hash/purpose/deadline',journalPurposeReference:'SYNTHETIC limited hash witness',issuedAt:new Date(Date.now()-60000).toISOString(),expiresAt:new Date(Date.now()+86400000).toISOString(),retainUntil:new Date(Date.now()-1000).toISOString(),journalRetainUntil:new Date(Date.now()+172800000).toISOString(),...extra}));return{issuerId,payloadBase64:payload.toString('base64'),signatureHex:createHmac('sha256',syntheticDecisionIssuerKey).update(payload).digest('hex')}
}
/** Capture truthful unqualified raw received source, then actual authenticated
 * archive intake of an unapproved old blob decision. No source validation,
 * business acceptance, readiness, supply or private approved row is seeded.
 * Auth users/memberships are actual local GoTrue/JWT fixture actors. Only legal
 * issuer competence is synthetic; it never proves a real retention deadline. */
export async function createDecisionOriginalNativeFixture(password:string){
 const companyId=randomUUID(),foreignCompanyId=randomUUID(),sourceMessageId=randomUUID(),issuerId=randomUUID(),raw=closureFixture({reason:'Z24'}).wire.replace(/UNB[^']*'/,segment=>{const parts=segment.slice(0,-1).split('+');while(parts.length<12)parts.push('');parts[9]='1';parts[11]='1';return parts.join('+')+"'"})
 decisionNativeSql(`INSERT INTO public.companies(id,name,status) VALUES(${literal(companyId)},'Synthetic own decision-original tenant','active'),(${literal(foreignCompanyId)},'Synthetic foreign decision-original tenant','archived');INSERT INTO public.ediel_messages(id,company_id,environment,direction,message_standard,message_family,message_code,status,raw_payload,message_received_at,sender_ediel_id,receiver_ediel_id,interchange_reference,canonical_rule_pack_id,rule_profile_key,rule_profile_version_id,rule_profile_version,rule_pack_checksum,rule_pack_snapshot) SELECT ${literal(sourceMessageId)},${literal(companyId)},'test','inbound','edifact','PRODAT','Z05','received',${literal(raw)},clock_timestamp(),'12345','54321','I',pack.id,profile.profile_key,profile.id,pack.guide_version||':r'||pack.guide_revision,pack.source_hash,profile.profile FROM public.ediel_message_profiles profile JOIN public.ediel_rule_packs pack ON pack.id=profile.rule_pack_id WHERE profile.profile_key='PRODAT:Z05:L:26.A:r3' AND profile.is_enabled;UPDATE public.companies SET status='archived' WHERE id=${literal(companyId)}`)
 expect(decisionNativeSql(`SELECT jsonb_build_object('source',count(*),'hash',min(payload_hash)) FROM gridex_received_sources.sources WHERE company_id=${literal(companyId)} AND source_message_id=${literal(sourceMessageId)}`)).toEqual({source:1,hash:hash(Buffer.from(raw))})
 const classes=['ediel.retention.blob_decision_evidence','ediel.retention.decision_policy_evidence'],actor=await decisionUser(companyId,['ediel.retention.submit','ediel.retention.purge','ediel.retention.original_bytes',...classes],password),reviewer=await decisionUser(companyId,['ediel.retention.review',...classes],password),readonly=await decisionUser(companyId,['ediel.retention.read',...classes],password),foreign=await decisionUser(foreignCompanyId,['ediel.retention.read',...classes],password)
 const sourceDocument=Buffer.from('SYNTHETIC unapproved received-original retention decision'),archived=await actor.client.rpc('ediel_submit_blob_retention_v1',{p_company_id:companyId,p_actor_user_id:actor.id,p_retention_class:'received_ediel_message_content',p_target_id:sourceMessageId,p_document_base64:sourceDocument.toString('base64'),p_issuer_receipt:null});expect(archived.error).toBeNull();expect(archived.data.issuerQualified).toBe(false);const targetId=archived.data.decisionId as string
 const legal=Buffer.from('SYNTHETIC decision-original legal competence boundary, not real issuer')
 retentionSql(`INSERT INTO gridex_ediel_retention.issuers(id,company_id,legal_reference,legal_evidence,legal_hash,signing_key,valid_from,valid_to) VALUES(${literal(issuerId)},${literal(companyId)},${literal(syntheticDecisionIssuerReference)},decode('${legal.toString('hex')}','hex'),${literal(hash(legal))},decode('${syntheticDecisionIssuerKey.toString('hex')}','hex'),'2020-01-01','2099-01-01')`)
 const read=await reviewer.client.rpc('ediel_read_retention_decision_original_v1',{p_company_id:companyId,p_actor_user_id:reviewer.id,p_retention_class:'blob_retention_decision_original_bytes',p_target_id:targetId,p_include_document:false});expect(read.error).toBeNull();expect(read.data).toMatchObject({companyId,targetId,documentHash:hash(sourceDocument),bytesAvailable:true,documentBase64:null,authority:'none'})
 expect({...decisionNativeSql<Record<string,unknown>>(`SELECT jsonb_build_object('assessments',(SELECT count(*) FROM gridex_received_sources.validation_assessments WHERE source_message_id=${literal(sourceMessageId)}),'attempts',(SELECT count(*) FROM gridex_ediel_transport.attempts WHERE company_id=${literal(companyId)}))`),...retentionSql<Record<string,unknown>>(`SELECT jsonb_build_object('reviews',count(*)) FROM gridex_ediel_retention.blob_reviews WHERE decision_id=${literal(targetId)}`)}).toEqual({assessments:0,attempts:0,reviews:0})
 return{companyId,foreignCompanyId,sourceMessageId,issuerId,targetId,sourceDocument,sourceHash:hash(sourceDocument),basis:{retentionClass:'blob_retention_decision_original_bytes',targetId,sourceHash:read.data.documentHash,targetMetadataHash:read.data.targetMetadataHash},actor,reviewer,readonly,foreign}
}

// These are explicit SYNTHETIC mechanism-purpose facts, never production
// periods or authority. No source narrative is embedded in any new receipt.
export const completedReviewReasonWitnessFields=['review.id','review.policy_id','review.actor_user_id','review.outcome','review.created_at','policy_evidence','retirement_review','retirement_revocation','retirement_tombstone','retirement_audit'] as const
export const completedReviewReasonClass='completed_decision_review_reason' as const
export const completedReviewReasonPermission='ediel.retention.completed_review_reason'
export const completedReviewReasonMarker='[Retired retention review reason]'
export function signSyntheticCompletedReviewReasonPolicy(companyId:string,issuerId:string,basis:Parameters<typeof signSyntheticDecisionOriginalPolicy>[2],document:Buffer,extra:Record<string,unknown>){
 return signSyntheticDecisionOriginalPolicy(companyId,issuerId,basis,document,{
  format:'ediel_retention_completed_review_reason_policy_v1',operation:'retire_completed_decision_review_reason',
  legalBasisReference:'SYNTHETIC selected completed review narrative retirement only',
  journalPurposeReference:'SYNTHETIC separately finite selected metadata witnesses only',
  witnessFields:completedReviewReasonWitnessFields,...extra,
 })
}
export async function createCompletedReviewReasonNativeFixture(password:string,leadSeconds=10,expiresAfterBoundarySeconds=120,witnessAfterBoundarySeconds=180){
 if(!Number.isInteger(leadSeconds)||leadSeconds<3||leadSeconds>12||expiresAfterBoundarySeconds<2||!Number.isInteger(witnessAfterBoundarySeconds)||witnessAfterBoundarySeconds<1||witnessAfterBoundarySeconds>180)throw Error('synthetic_prospective_review_boundary_required')
 const f=await createDecisionOriginalNativeFixture(password)
 for(const [company,user]of [[f.companyId,f.actor.id],[f.companyId,f.reviewer.id],[f.companyId,f.readonly.id],[f.foreignCompanyId,f.foreign.id]]){
  decisionNativeSql(`INSERT INTO public.user_permissions(user_id,company_id,permission_id,permission_key,is_active,status,effect) SELECT ${literal(user)},${literal(company)},id,key,true,'active','allow' FROM public.permissions WHERE key=${literal(completedReviewReasonPermission)}`)
 }
 const clock=decisionNativeSql<{issuedAt:string;boundary:string;expiresAt:string;witnessUntil:string}>(`SELECT jsonb_build_object('issuedAt',clock_timestamp()-interval '1 second','boundary',clock_timestamp()+make_interval(secs=>${leadSeconds}),'expiresAt',clock_timestamp()+make_interval(secs=>${leadSeconds+expiresAfterBoundarySeconds}),'witnessUntil',clock_timestamp()+make_interval(secs=>${leadSeconds+witnessAfterBoundarySeconds}))`)
 const sourceDocument=Buffer.from('SYNTHETIC separately approved original-byte policy'),sourceReason='SYNTHETIC_RETIRE_REASON_'+randomUUID()
 const original=await f.actor.client.rpc('ediel_submit_decision_evidence_retention_v1',{p_company_id:f.companyId,p_actor_user_id:f.actor.id,p_retention_class:f.basis.retentionClass,p_target_id:f.targetId,p_document_base64:sourceDocument.toString('base64'),p_issuer_receipt:signSyntheticDecisionOriginalPolicy(f.companyId,f.issuerId,f.basis,sourceDocument,{issuedAt:clock.issuedAt,journalRetainUntil:clock.boundary})})
 expect(original.error).toBeNull();expect(original.data.issuerQualified).toBe(true)
 const sourcePolicyId=original.data.policyId as string,sourceParameters={p_company_id:f.companyId,p_policy_id:sourcePolicyId}
 const sibling=await f.reviewer.client.rpc('ediel_review_decision_evidence_retention_v1',{...sourceParameters,p_actor_user_id:f.reviewer.id,p_outcome:'hold',p_reason:'SYNTHETIC sibling narrative retained independently'})
 expect(sibling.error).toBeNull();expect(sibling.data.status).toBe('held')
 const review=await f.reviewer.client.rpc('ediel_review_decision_evidence_retention_v1',{...sourceParameters,p_actor_user_id:f.reviewer.id,p_outcome:'approve',p_reason:sourceReason})
 expect(review.error).toBeNull();expect(review.data.status).toBe('approved')
 const sourceReviewId=review.data.reviewId as string
 const originalPurge=await f.actor.client.rpc('ediel_purge_decision_evidence_retention_v1',{...sourceParameters,p_actor_user_id:f.actor.id})
 expect(originalPurge.error).toBeNull();expect(originalPurge.data).toMatchObject({status:'purged',replay:false})
 const selected=await f.readonly.client.rpc('ediel_read_retention_decision_original_v1',{p_company_id:f.companyId,p_actor_user_id:f.readonly.id,p_retention_class:completedReviewReasonClass,p_target_id:sourceReviewId,p_include_document:false})
 expect(selected.error).toBeNull();expect(selected.data).toMatchObject({retentionClass:completedReviewReasonClass,targetId:sourceReviewId,documentHash:hash(Buffer.from(sourceReason)),bytesAvailable:true,documentBase64:null,authority:'none'})
 const basis={retentionClass:completedReviewReasonClass,targetId:sourceReviewId,sourceHash:selected.data.documentHash as string,targetMetadataHash:selected.data.targetMetadataHash as string}
 const document=Buffer.from('SYNTHETIC independent metadata legal underlay '+randomUUID()),receipt=signSyntheticCompletedReviewReasonPolicy(f.companyId,f.issuerId,basis,document,{issuedAt:clock.issuedAt,expiresAt:clock.expiresAt,retainUntil:clock.boundary,journalRetainUntil:clock.witnessUntil})
 const metadata=await f.actor.client.rpc('ediel_submit_decision_evidence_retention_v1',{p_company_id:f.companyId,p_actor_user_id:f.actor.id,p_retention_class:completedReviewReasonClass,p_target_id:sourceReviewId,p_document_base64:document.toString('base64'),p_issuer_receipt:receipt})
 expect(metadata.error).toBeNull();expect(metadata.data.issuerQualified).toBe(true)
 const policyId=metadata.data.policyId as string,parameters={p_company_id:f.companyId,p_policy_id:policyId}
 const approved=await f.reviewer.client.rpc('ediel_review_decision_evidence_retention_v1',{...parameters,p_actor_user_id:f.reviewer.id,p_outcome:'approve',p_reason:'SYNTHETIC separate current metadata review; source text not copied'})
 expect(approved.error).toBeNull();expect(approved.data.status).toBe('approved')
 return{...f,clock,sourcePolicyId,sourceReviewId,sourceReason,siblingReviewId:sibling.data.reviewId as string,metadataBasis:basis,metadataDocument:document,policyId,parameters}
}
export function waitForReviewReasonBoundary(boundary:string){
 // Actual PG clock wait, bounded to this prospective fixture. It never updates
 // a protected source timestamp or changes a SQL time/authority gate.
 const observation=decisionNativeSql<{remaining:number}>(`SELECT jsonb_build_object('remaining',greatest(0,extract(epoch FROM ${literal(boundary)}::timestamptz-clock_timestamp())))`)
 if(observation.remaining>13)throw Error('review_boundary_outside_owned_fixture')
 decisionNativeSql(`SELECT to_jsonb(true) FROM (SELECT pg_sleep(greatest(0,extract(epoch FROM ${literal(boundary)}::timestamptz-clock_timestamp()))+0.02)) own_wait`)
 expect(decisionNativeSql(`SELECT to_jsonb(clock_timestamp()>=${literal(boundary)}::timestamptz)`)).toBe(true)
}
export async function withObservedReviewReasonLock<T>(target:string,operation:()=>Promise<T>,afterObserved?:()=>void):Promise<T>{
 if(process.env.NEXT_PUBLIC_SUPABASE_URL!=='http://127.0.0.1:54321')throw Error('review_reason_owned_local_only')
 const name='db05-review-reason-'+randomUUID(),blocker=spawn('psql',['postgresql://postgres:postgres@127.0.0.1:54322/postgres','-XAtq','-v','ON_ERROR_STOP=1'],{env:{...process.env,PGAPPNAME:name},stdio:['pipe','pipe','pipe']})
 let stderr='';blocker.stderr.on('data',chunk=>{stderr+=String(chunk)});blocker.stdout.resume()
 const closed=new Promise<number|null>((resolve,reject)=>{blocker.once('error',reject);blocker.once('exit',code=>resolve(code))})
 blocker.stdin.end(`BEGIN;SET LOCAL ROLE gridex_ediel_retention_owner;SELECT id FROM gridex_ediel_retention.decision_evidence_reviews WHERE id=${literal(target)} FOR UPDATE;SELECT pg_sleep(4);COMMIT;`)
 const poll=async(check:()=>boolean)=>{const deadline=Date.now()+8000;while(!check()){if(Date.now()>deadline||blocker.exitCode!==null)throw Error('actual_review_reason_lock_not_observed:'+stderr);await new Promise(resolve=>setTimeout(resolve,20))}}
 let pending:Promise<T>|undefined
 try{
  await poll(()=>decisionNativeSql<boolean>(`SELECT to_jsonb(EXISTS(SELECT FROM pg_stat_activity WHERE application_name=${literal(name)} AND wait_event='PgSleep'))`))
  const pid=decisionNativeSql<number>(`SELECT to_jsonb(pid) FROM pg_stat_activity WHERE application_name=${literal(name)}`)
  pending=operation()
  // A real pending Data API backend must be blocked by our exact owned PID.
  await poll(()=>decisionNativeSql<boolean>(`SELECT to_jsonb(EXISTS(SELECT FROM pg_stat_activity WHERE wait_event_type='Lock' AND ${pid}=ANY(pg_blocking_pids(pid))))`))
  afterObserved?.()
  const response=await pending;expect(await closed,stderr).toBe(0);return response
 }finally{
  if(blocker.exitCode===null)blocker.kill('SIGTERM')
  await closed.catch(()=>null);await pending?.catch(()=>undefined)
 }
}

/** NEW physical-disposition admission fixture only. All legal field terms are
 * declared synthetic and stay separate from actual GoTrue/JWT/SQL behavior. */
export function signSyntheticCompletedWitnessDisposition(f:Awaited<ReturnType<typeof createCompletedReviewReasonNativeFixture>>,change:(payload:Record<string,unknown>)=>void=()=>{}){
 const facts=retentionSql<{source:string;customers:string;fields:string[];W:string}>(`SELECT jsonb_build_object('source',gridex_ediel_retention.completed_witness_graph_v1(${literal(f.companyId)},${literal(f.policyId)}),'customers',gridex_ediel_retention.completed_witness_holds_v1(${literal(f.companyId)}),'fields',gridex_ediel_retention.completed_witness_fields_v1(${literal(f.companyId)},${literal(f.policyId)}),'W',(SELECT journal_retain_until FROM gridex_ediel_retention.decision_evidence_tombstones WHERE policy_id=${literal(f.policyId)}))`)
 const R=new Date(new Date(facts.W).getTime()+10000).toISOString(),A=new Date(new Date(R).getTime()+60000).toISOString()
 const term=(field:string,action:string,max:string)=>({field,purposeReference:'SYNTHETIC finite physical component purpose',basisReference:'SYNTHETIC qualified per-field authority GIVEN',min:new Date(new Date(facts.W).getTime()-60000).toISOString(),max,reviewBy:A,action})
 const replay=['replay.company_id','replay.policy_id','replay.replay_until','replay.source_commitment']
 const payload:Record<string,unknown>={format:'ediel_completed_witness_disposition_bundle_v1',replayScope:'committed_leaf_disposition_only',companyId:f.companyId,policyId:f.policyId,sourceCommitment:facts.source,customerScopeHash:facts.customers,issuerLegalReference:syntheticDecisionIssuerReference,issuedAt:new Date(Date.now()-1000).toISOString(),expiresAt:new Date(new Date(A).getTime()+60000).toISOString(),approvalUntil:A,executionMode:'interactive',executionActorId:f.actor.id,reviewerId:f.reviewer.id,W:facts.W,R,fields:facts.fields.map(field=>term(field,'erase',facts.W)),replayFields:replay.map(field=>term(field,'retain_until_R',R)),terminalFields:replay.map(field=>term(field,'erase',R)),approvalFields:['approved_at','company_id','expires_at','policy_id','receipt','receipt_hash','reviewer_user_id','source_commitment','stage'].map(field=>term('approval.'+field,'consume_or_expire',A))}
 change(payload);const bytes=Buffer.from(JSON.stringify(payload));return{issuerId:f.issuerId,payloadBase64:bytes.toString('base64'),signatureHex:createHmac('sha256',syntheticDecisionIssuerKey).update(bytes).digest('hex')}
}
export async function createCompletedWitnessDispositionNativeFixture(password:string){
 const f=await createCompletedReviewReasonNativeFixture(password,10,120,8);waitForReviewReasonBoundary(f.clock.boundary)
 const retirement=await f.actor.client.rpc('ediel_purge_decision_evidence_retention_v1',{...f.parameters,p_actor_user_id:f.actor.id});expect(retirement.error).toBeNull();expect(retirement.data).toMatchObject({status:'purged',replay:false})
 const receipt=signSyntheticCompletedWitnessDisposition(f),approval=await f.reviewer.client.rpc('ediel_review_completed_witness_disposition_v1',{...f.parameters,p_actor_user_id:f.reviewer.id,p_outcome:'approve',p_receipt:receipt});expect(approval.error).toBeNull();expect(approval.data).toEqual({status:'approved',authority:'none'})
 return{...f,dispositionReceipt:receipt}
}
