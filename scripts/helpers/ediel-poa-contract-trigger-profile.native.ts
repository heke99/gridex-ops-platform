// Test-only actual-catalog overlay on the existing owned disposable native
// stack. It never connects to a hosted project. Metadata is an input to an
// actual run, and does not qualify a future result.
import {readFileSync} from 'node:fs'
import {createHash} from 'node:crypto'
import {dirname,isAbsolute,join} from 'node:path'
import {nativeSql as sql,literal} from './ediel-normal-switch-native-fixture'

type FunctionImage={identity:string;ddl:string;owner:string|null;acl:string|null;bodyMD5:string}
type TriggerImage={name:string;ddl:string;enabled:'O'|'A';function:string;bodyMD5:string}
type Profile={functions:FunctionImage[];triggers:TriggerImage[];candidateSQLSHA256:string;candidateGuardBodyMD5:string}
type ExistingFunction={identity:string;ddl:string;owner:string;acl:string|null}
type Baseline={functions:ExistingFunction[];triggers:{name:string;ddl:string;enabled:'O'|'A';function:string}[]}
const profile=JSON.parse(readFileSync(new URL('./ediel-poa-contract-trigger-profile.native.json',import.meta.url),'utf8')) as Profile
// Keep the historical 36-trigger capture byte-identical. The current native
// test additionally requires the real first-Z03 guard from 20270120679209.
// No fixture may create, replace, disable or restore this private trigger.
const firstZ03:TriggerImage={
 name:'first_z03_before_contract',enabled:'O',function:'gridex_first_z03.before_contract_v1()',
 ddl:'CREATE TRIGGER first_z03_before_contract BEFORE INSERT OR UPDATE ON customer_contracts FOR EACH ROW EXECUTE FUNCTION gridex_first_z03.before_contract_v1()',
 bodyMD5:'ad7e62e99a77cb0453e1901f21586b4b',
}
// 20270120679703 releases a signed switch once the contract PDF is stored.
export const signedPdf:TriggerImage={
 name:'release_signed_switch_after_contract_pdf',enabled:'O',function:'public.gridex_release_signed_switch_after_contract_pdf_v1()',
 ddl:"CREATE TRIGGER release_signed_switch_after_contract_pdf AFTER UPDATE OF document_sha256 ON customer_contracts FOR EACH ROW WHEN (new.status = 'signed'::text AND new.document_sha256 IS NOT NULL AND old.document_sha256 IS DISTINCT FROM new.document_sha256) EXECUTE FUNCTION gridex_release_signed_switch_after_contract_pdf_v1()",
 bodyMD5:'02928984a74a65e719ef4d31e3148ed5',
}
// 680511 ändrar förnyelsen och inför en spärr för uppsägningstiden. De hör
// alltid ihop. Varken spärren eller förnyelsen får återskapas av provet.
export const noticeDays:TriggerImage={
 name:'lock_signed_contract_notice_days',enabled:'O',function:'public.gridex_lock_signed_contract_notice_days()',
 ddl:'CREATE TRIGGER lock_signed_contract_notice_days BEFORE UPDATE ON customer_contracts FOR EACH ROW WHEN (old.notice_days IS DISTINCT FROM new.notice_days) EXECUTE FUNCTION gridex_lock_signed_contract_notice_days()',
 bodyMD5:'1b9337580e25b11473a53bb8820e40bc',
}
const autoRenew=profile.triggers.find(t=>t.function==='public.gridex_customer_contracts_auto_renew_guard()')!
const noticeRenew:TriggerImage={...autoRenew,bodyMD5:'47b99ae950306902501d747ad927397e'}
const laterGuards=[firstZ03,signedPdf]
function requiredTriggers(requireFirstZ03:boolean,withNotice:boolean) {
 if(withNotice)return [...profile.triggers.map(t=>t===autoRenew?noticeRenew:t),...laterGuards,noticeDays]
 return requireFirstZ03?[...profile.triggers,...laterGuards]:profile.triggers
}
function verifyNoticeDays(){
 // pg_get_functiondef låser även språk, SECURITY INVOKER och sökväg.
 // Jämför båda riktningarna så att även extra rättigheter fäller provet.
 for(const [guard,definitionSHA256,acl] of [
  [noticeDays,'bbfe8287286abcf93f4d030ec23a3058f8e7b8d95faa793e5cb0ea75b9c1f551','{postgres=X/postgres}'],
  [noticeRenew,'dda40ce52658c07a78af56ff191ac1f459517ae96959fdf13429174c4ea74eab','{=X/postgres,postgres=X/postgres,service_role=X/postgres}'],
 ] as const){
  const ok=sql<boolean>(`SELECT to_jsonb(count(*)=1 AND bool_and(
   t.tgenabled='O' AND pg_get_triggerdef(t.oid,true)=${literal(guard.ddl)}
   AND NOT p.prosecdef AND pg_get_userbyid(p.proowner)='postgres' AND md5(p.prosrc)=${literal(guard.bodyMD5)}
   AND encode(sha256(convert_to(pg_get_functiondef(p.oid),'UTF8')),'hex')=${literal(definitionSHA256)}
   AND p.proacl @> ${literal(acl)}::aclitem[] AND p.proacl <@ ${literal(acl)}::aclitem[]
  )) FROM pg_trigger t JOIN pg_proc p ON p.oid=t.tgfoid
  WHERE t.tgrelid='public.customer_contracts'::regclass AND NOT t.tgisinternal
  AND t.tgname=${literal(guard.name)} AND p.oid=${literal(guard.function)}::regprocedure`)
  if(ok!==true)throw Error(guard===noticeDays?'poa_profile_notice_days_guard_changed':'poa_profile_notice_renew_guard_changed')
 }
}
function verifyFirstZ03(){for(const guard of laterGuards)verifyGuard(guard)}
function verifyGuard(guard:TriggerImage){
 const ok=sql<boolean>(`SELECT to_jsonb(count(*)=1 AND bool_and(
   t.tgenabled='O' AND pg_get_triggerdef(t.oid,true)=${literal(guard.ddl)}
   AND p.prosecdef AND p.proconfig=ARRAY['search_path=pg_catalog']::text[]
   AND pg_get_userbyid(p.proowner)='postgres' AND md5(p.prosrc)=${literal(guard.bodyMD5)}
 )) FROM pg_trigger t JOIN pg_proc p ON p.oid=t.tgfoid
 WHERE t.tgrelid='public.customer_contracts'::regclass AND NOT t.tgisinternal
 AND t.tgname=${literal(guard.name)} AND p.oid=${literal(guard.function)}::regprocedure`)
 if(ok!==true)throw Error(guard===firstZ03?'poa_profile_first_z03_guard_changed':'poa_profile_signed_pdf_guard_changed')
}
const ident=(v:string)=>'"'+v.replaceAll('"','""')+'"'
const functionNames=[...profile.functions.map(f=>f.identity),'public.gridex_customer_contracts_auto_renew_guard()']
const functionSelector=`p.oid=ANY(ARRAY[${functionNames.map(f=>`to_regprocedure(${literal(f)})::oid`).join(',')}])`
const aclExpression=`(SELECT jsonb_agg(jsonb_build_object('grantor',pg_get_userbyid(a.grantor),'grantee',CASE WHEN a.grantee=0 THEN 'PUBLIC' ELSE pg_get_userbyid(a.grantee) END,'privilege',a.privilege_type,'grantable',a.is_grantable) ORDER BY a.grantee,a.privilege_type,a.is_grantable) FROM aclexplode(coalesce(p.proacl,acldefault('f',p.proowner))) a)`
function snapshot():Baseline {
 return sql(`SELECT jsonb_build_object('functions',(SELECT coalesce(jsonb_agg(jsonb_build_object(
  'identity',n.nspname||'.'||p.proname||'('||oidvectortypes(p.proargtypes)||')',
  'ddl',pg_get_functiondef(p.oid),'owner',pg_get_userbyid(p.proowner),'acl',p.proacl::text,'effectiveACL',${aclExpression}
 ) ORDER BY n.nspname,p.proname,p.proargtypes),'[]'::jsonb) FROM pg_proc p JOIN pg_namespace n ON n.oid=p.pronamespace WHERE ${functionSelector}),
 'triggers',(SELECT coalesce(jsonb_agg(jsonb_build_object('name',t.tgname,'ddl',pg_get_triggerdef(t.oid,true),'enabled',t.tgenabled,
 'function',(SELECT n.nspname||'.'||p.proname||'('||oidvectortypes(p.proargtypes)||')' FROM pg_proc p JOIN pg_namespace n ON n.oid=p.pronamespace WHERE p.oid=t.tgfoid)) ORDER BY t.tgname),'[]'::jsonb) FROM pg_trigger t WHERE t.tgrelid='public.customer_contracts'::regclass AND NOT t.tgisinternal))`)
}
function aclDDL(f:ExistingFunction):string {
 // Revoke only for the function being restored. Current grantees may differ
 // from the saved list; normalize effective grants, not ACL array ordering.
 const grants=sql<{grantee:string;grantable:boolean}[]>(`SELECT coalesce(jsonb_agg(jsonb_build_object('grantee',CASE WHEN a.grantee=0 THEN 'PUBLIC' ELSE pg_get_userbyid(a.grantee) END,'grantable',a.is_grantable)),'[]') FROM aclexplode(coalesce(${literal(f.acl)}::aclitem[],acldefault('f',(SELECT oid FROM pg_roles WHERE rolname=${literal(f.owner)})))) a WHERE a.privilege_type='EXECUTE'`)
 const existing=sql<string[]>(`SELECT coalesce(jsonb_agg(DISTINCT CASE WHEN a.grantee=0 THEN 'PUBLIC' ELSE pg_get_userbyid(a.grantee) END),'[]') FROM pg_proc p CROSS JOIN LATERAL aclexplode(coalesce(p.proacl,acldefault('f',p.proowner))) a WHERE p.oid=to_regprocedure(${literal(f.identity)})`)
 return `ALTER FUNCTION ${f.identity} OWNER TO ${ident(f.owner)};`+
  [...new Set(['PUBLIC',...existing])].map(r=>`REVOKE ALL ON FUNCTION ${f.identity} FROM ${r==='PUBLIC'?'PUBLIC':ident(r)};`).join('\n')+
  grants.map(g=>`GRANT EXECUTE ON FUNCTION ${f.identity} TO ${g.grantee==='PUBLIC'?'PUBLIC':ident(g.grantee)}${g.grantable?' WITH GRANT OPTION':''};`).join('\n')
}
function triggerDDL(triggers:Baseline['triggers']):string {
 return triggers.map(t=>`${t.ddl};ALTER TABLE public.customer_contracts ${t.enabled==='A'?'ENABLE ALWAYS':'ENABLE'} TRIGGER ${ident(t.name)};`).join('\n')
}
const dropTriggers=(ts:Baseline['triggers'])=>ts.map(t=>`DROP TRIGGER ${ident(t.name)} ON public.customer_contracts;`).join('\n')
/** Retain existing private objects under their real owners. This disposable
 * overlay may change only public objects owned by its existing postgres role. */
export function planPoaProfileDelta(baseline:Baseline,requireFirstZ03=false) {
 const withNotice=requireFirstZ03&&baseline.triggers.some(t=>t.name===noticeDays.name)
 const triggersRequired=requiredTriggers(requireFirstZ03,withNotice)
 if(baseline.triggers.some(t=>t.enabled!=='O'&&t.enabled!=='A'))throw Error('poa_profile_unsupported_baseline_trigger_mode')
 const functions=profile.functions.filter(f=>{
  const before=baseline.functions.find(b=>b.identity===f.identity)
  const changed=!before||before.ddl!==f.ddl||before.owner!==f.owner||before.acl!==f.acl
  if(!f.identity.startsWith('public.')||f.owner!=='postgres'||(before&&before.owner!=='postgres')) {
   if(changed)throw Error('poa_profile_protected_function_changed')
   return false
  }
  return changed
 })
 if(baseline.triggers.some(t=>!triggersRequired.some(p=>p.name===t.name)))throw Error('poa_profile_unrecognized_baseline_trigger')
 const triggers=triggersRequired.filter(t=>{
  const before=baseline.triggers.find(b=>b.name===t.name)
  if(before&&before.function!==t.function)throw Error('poa_profile_trigger_binding_changed')
  const changed=!before||before.ddl!==t.ddl||before.enabled!==t.enabled
  if(!t.function.startsWith('public.')||t===noticeDays||t===noticeRenew) {
   if(changed)throw Error('poa_profile_protected_trigger_changed')
   return false
  }
  return changed
 })
 return {functions,triggers}
}
export function readPoaCandidateMigration(input:{repositoryPath?:string;replayOriginalAnchor?:string}={}) {
 const name='20261028091248_allow_contract_signature_before_supply_start.sql'
 let migration:Buffer
 try { migration=readFileSync(input.repositoryPath??join('supabase','migrations',name)) }
 catch(error) {
  if((error as NodeJS.ErrnoException).code!=='ENOENT')throw error
  // The existing sourced replay holds originals until shell EXIT. Its already
  // exported case-restoration path identifies that same original directory.
  // No /tmp search, replacement SQL or new workflow/producer input is used.
  const anchor=input.replayOriginalAnchor??process.env.GRIDEX_EDIEL_CASE_RESTORATION_SQL
  if(!anchor||!isAbsolute(anchor))throw Error('poa_candidate_original_source_missing')
  migration=readFileSync(join(dirname(anchor),name))
 }
 if(createHash('sha256').update(migration).digest('hex')!==profile.candidateSQLSHA256)throw Error('poa_candidate_source_changed')
 return migration
}
export function installPoaContractTriggerProfile(requireFirstZ03=false) {
 if(process.env.NEXT_PUBLIC_SUPABASE_URL!=='http://127.0.0.1:54321')throw Error('owned_local_only')
 readPoaCandidateMigration()
 if(profile.triggers.length!==36||profile.triggers.filter(t=>t.enabled==='A').length!==3||profile.functions.some(f=>!f.owner))throw Error('actual_profile_metadata_incomplete')
 if(requireFirstZ03)verifyFirstZ03()
 const baseline=snapshot()
 const candidateBefore=sql<string>(`SELECT to_jsonb(md5(prosrc)) FROM pg_proc WHERE oid='public.gridex_customer_contracts_auto_renew_guard()'::regprocedure`)
 const withNotice=requireFirstZ03&&candidateBefore===noticeRenew.bodyMD5
 if(candidateBefore===autoRenew.bodyMD5||(!withNotice&&candidateBefore!==profile.candidateGuardBodyMD5))throw Error('candidate_guard_not_installed')
 if(withNotice!==baseline.triggers.some(t=>t.name===noticeDays.name))throw Error('poa_profile_notice_days_pair_mismatch')
 // Låt inte en äldre funktion och ett borttaget lås tillsammans efterlikna den äldre profilen.
 if(requireFirstZ03&&sql<boolean>(`SELECT to_jsonb(EXISTS(SELECT FROM pg_attribute
  WHERE attrelid='public.customer_contracts'::regclass AND attname='notice_days' AND NOT attisdropped))`)!==withNotice)
  throw Error('poa_profile_notice_days_schema_mismatch')
 if(withNotice)verifyNoticeDays()
 const targets=requiredTriggers(requireFirstZ03,withNotice)
 const delta=planPoaProfileDelta(baseline,requireFirstZ03)
 const changedTriggerNames=new Set(delta.triggers.map(t=>t.name))
 const changedFunctionNames=new Set(delta.functions.map(f=>f.identity))
 const previousTriggers=baseline.triggers.filter(t=>changedTriggerNames.has(t.name))
 const previousFunctions=baseline.functions.filter(f=>changedFunctionNames.has(f.identity))
 // Read ACL inputs before the write; definitions, final ACLs and triggers
 // commit together, without a default PUBLIC EXECUTE window.
 const installFunctions=delta.functions.map(f=>f.ddl+';'+aclDDL({...f,owner:f.owner!})).join('\n')
 // Atomic overlay; any dependency/ACL/role mismatch rolls back, never softened.
 sql(`BEGIN;SET LOCAL search_path=public,pg_catalog;
 ${installFunctions}
 ${dropTriggers(previousTriggers)}
 ${triggerDDL(delta.triggers)}
 COMMIT;`)
 let restored=false
 try {
  const functionReadback=sql<boolean>(`SELECT to_jsonb(count(*)=${profile.functions.length} AND bool_and(coalesce(
   md5(p.prosrc)=f.body_md5 AND pg_get_userbyid(p.proowner)=f.owner
   AND coalesce(p.proacl,acldefault('f',p.proowner)) @> coalesce(f.acl::aclitem[],acldefault('f',p.proowner))
   AND coalesce(p.proacl,acldefault('f',p.proowner)) <@ coalesce(f.acl::aclitem[],acldefault('f',p.proowner)),false)))
   FROM (VALUES ${profile.functions.map(f=>`(${literal(f.identity)},${literal(f.bodyMD5)},${literal(f.owner)},${literal(f.acl)}::text)`).join(',')}) f(identity,body_md5,owner,acl)
   LEFT JOIN pg_proc p ON p.oid=to_regprocedure(f.identity)`)
  if(!functionReadback)throw Error('actual_profile_function_owner_acl_body_mismatch')
  const observed=sql<{name:string;enabled:string;bodyMD5:string}[]>(`SELECT jsonb_agg(jsonb_build_object('name',t.tgname,'enabled',t.tgenabled,'bodyMD5',md5(p.prosrc)) ORDER BY t.tgname) FROM pg_trigger t JOIN pg_proc p ON p.oid=t.tgfoid WHERE t.tgrelid='public.customer_contracts'::regclass AND NOT t.tgisinternal`)
  if(requireFirstZ03)verifyFirstZ03()
  if(withNotice)verifyNoticeDays()
  const expected=targets.map(t=>({name:t.name,enabled:t.enabled,bodyMD5:t.function==='public.gridex_customer_contracts_auto_renew_guard()'?candidateBefore:t.bodyMD5})).sort((a,b)=>a.name<b.name?-1:a.name>b.name?1:0)
  if(observed.length!==expected.length||observed.some((t,i)=>t.name!==expected[i].name||t.enabled!==expected[i].enabled||t.bodyMD5!==expected[i].bodyMD5))throw Error('actual_26_trigger_profile_mismatch')
 }catch(error){restore();throw error}
 function restore(){
  const now=snapshot()
  // Retain original baseline until after restoration succeeds; repeated calls
  // are harmless only after exact readback. Never use CASCADE to hide residue.
  const restoreFunctions=previousFunctions.map(f=>f.ddl+';'+aclDDL(f)).join('\n')
  sql(`BEGIN;SET LOCAL search_path=public,pg_catalog;${dropTriggers(now.triggers.filter(t=>changedTriggerNames.has(t.name)))}
   ${restoreFunctions}
   ${delta.functions.filter(f=>!baseline.functions.some(b=>b.identity===f.identity)).map(f=>`DROP FUNCTION ${f.identity} RESTRICT;`).join('\n')}
   ${triggerDDL(previousTriggers)}COMMIT;`)
  const after=snapshot()
  // Effective ACL equality rather than textual ACL element order. DDL and
  // trigger mode/body/owner remain exact; no generated files are changed.
  const normalized=(b:Baseline)=>JSON.stringify({...b,functions:b.functions.map(f=>({...f,acl:undefined}))})
  if(normalized(after)!==normalized(baseline))throw Error('poa_profile_restore_mismatch')
  if(requireFirstZ03)verifyFirstZ03()
  if(withNotice)verifyNoticeDays()
  restored=true
 }
 return {restore:()=>{if(!restored)restore()},assertInstalled:()=>{
  if(requireFirstZ03)verifyFirstZ03()
  if(withNotice)verifyNoticeDays()
  if(restored)throw Error('poa_profile_already_restored')
  if(sql<number>(`SELECT to_jsonb(count(*)) FROM pg_trigger WHERE tgrelid='public.customer_contracts'::regclass AND NOT tgisinternal AND tgenabled IN ('O','A')`)!==targets.length)throw Error('actual_profile_changed')
 },candidateGuardMD5:candidateBefore}
}
