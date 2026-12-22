// Native SQL proof for two forward database hardenings:
//  F-DB1 gridex_read_facility_request_diagnostics_v1 requires an allowed current session.
//  F-DB2 gridex_finalize_utilts_transaction_ack_v1 binds p_response_message_id to an
//        outbound ediel_messages row in the same company and environment.
// Every case runs in one psql transaction that is always rolled back.
import {execFileSync} from 'node:child_process'
import {randomUUID} from 'node:crypto'
import {describe,expect,it} from 'vitest'

const url=process.env.GRIDEX_NATIVE_DB_URL??'postgresql://postgres:postgres@127.0.0.1:54322/postgres'
const literal=(value:string)=>"'"+value.replaceAll("'","''")+"'"

type Outcome={ok:true,rows:string[]}|{ok:false,sqlstate:string,message:string}
function run(body:string):Outcome {
 try {
  const out=execFileSync('psql',[url,'-XAtq','-v','ON_ERROR_STOP=1','-v','VERBOSITY=verbose'],{
   input:`BEGIN;\n${body}\nROLLBACK;\n`,encoding:'utf8',timeout:30000,stdio:['pipe','pipe','pipe'],
  })
  return {ok:true,rows:out.split('\n').filter(Boolean)}
 } catch(error) {
  const stderr=String((error as {stderr?:string}).stderr??'')
  const match=/ERROR:\s+([0-9A-Z]{5}):\s+(.*)/.exec(stderr)
  if(!match)throw Error('native_sql_unexpected_failure:'+stderr)
  return {ok:false,sqlstate:match[1],message:match[2].trim()}
 }
}

describe('F-DB1 facility request diagnostics reader session guard',()=>{
 function asPlatformAdmin(session:'missing_claim'|'live'|'revoked'|'unknown') {
  const user=randomUUID(),sid=randomUUID()
  const claims:Record<string,string>={sub:user,role:'authenticated'}
  if(session!=='missing_claim')claims.session_id=sid
  const sessionRow=session==='live'?`INSERT INTO auth.sessions(id,user_id,not_after) VALUES(${literal(sid)},${literal(user)},now()+interval '1 hour');`
   :session==='revoked'?`INSERT INTO auth.sessions(id,user_id,not_after) VALUES(${literal(sid)},${literal(user)},now()-interval '1 minute');`:''
  return run(`
   INSERT INTO auth.users(id,email,email_confirmed_at) VALUES(${literal(user)},${literal(user+'@example.invalid')},now());
   INSERT INTO public.user_profiles(id,email,full_name,user_status) VALUES(${literal(user)},${literal(user+'@example.invalid')},'Synthetic platform admin','active');
   INSERT INTO public.admin_users(user_id,role,is_active) VALUES(${literal(user)},'platform_admin',true);
   ${sessionRow}
   SET LOCAL request.jwt.claims TO ${literal(JSON.stringify(claims))};
   SET LOCAL ROLE authenticated;
   SELECT count(*) FROM public.gridex_read_facility_request_diagnostics_v1(ARRAY[${literal(randomUUID())}]::uuid[]);`)
 }
 it('rejects a platform admin whose session claim names an unknown session',()=>{
  expect(asPlatformAdmin('unknown')).toEqual({ok:false,sqlstate:'42501',message:'facility_request_diagnostics_session_required'})
 })
 it('rejects a platform admin whose session has expired',()=>{
  expect(asPlatformAdmin('revoked')).toEqual({ok:false,sqlstate:'42501',message:'facility_request_diagnostics_session_required'})
 })
 it('still serves a platform admin with a live session or a legacy token without session claim',()=>{
  expect(asPlatformAdmin('live')).toEqual({ok:true,rows:['0']})
  expect(asPlatformAdmin('missing_claim')).toEqual({ok:true,rows:['0']})
 })
 it('still rejects an authenticated non-admin with the platform error',()=>{
  const user=randomUUID()
  expect(run(`
   INSERT INTO auth.users(id,email,email_confirmed_at) VALUES(${literal(user)},${literal(user+'@example.invalid')},now());
   INSERT INTO public.user_profiles(id,email,full_name,user_status) VALUES(${literal(user)},${literal(user+'@example.invalid')},'Synthetic staff','active');
   SET LOCAL request.jwt.claims TO ${literal(JSON.stringify({sub:user,role:'authenticated'}))};
   SET LOCAL ROLE authenticated;
   SELECT count(*) FROM public.gridex_read_facility_request_diagnostics_v1(ARRAY[]::uuid[]);`))
   .toEqual({ok:false,sqlstate:'42501',message:'facility_request_diagnostics_platform_required'})
 })
})

describe('F-DB2 UTILTS transaction-result finalizer response binding',()=>{
 const company=randomUUID(),other=randomUUID(),source=randomUUID()
 const good=randomUUID(),good2=randomUUID(),foreign=randomUUID(),production=randomUUID(),inbound=randomUUID()
 const fixture=`
  -- Synthetic graph only: unrelated intake/legal-profile triggers are out of scope.
  SET LOCAL session_replication_role = replica;
  INSERT INTO public.companies(id,name,status) VALUES(${literal(company)},'Synthetic finalizer','active'),(${literal(other)},'Synthetic other','active');
  INSERT INTO public.ediel_messages(id,company_id,environment,direction,message_family,message_code) VALUES
   (${literal(source)},${literal(company)},'test','inbound','UTILTS','E66'),
   (${literal(good)},${literal(company)},'test','outbound','APERAK','APERAK'),
   (${literal(good2)},${literal(company)},'test','outbound','APERAK','APERAK'),
   (${literal(foreign)},${literal(other)},'test','outbound','APERAK','APERAK'),
   (${literal(production)},${literal(company)},'production','outbound','APERAK','APERAK'),
   (${literal(inbound)},${literal(company)},'test','inbound','APERAK','APERAK');
  INSERT INTO public.ediel_ack_transaction_results(company_id,environment,source_message_id,source_transaction_id,
   syntax_result,guide_validation_result,processability_result)
  VALUES(${literal(company)},'test',${literal(source)},'TX-1','positive','positive','positive');
  SET LOCAL session_replication_role = origin;
  SET LOCAL ROLE service_role;`
 const finalize=(response:string,type='positive_aperak')=>`SELECT public.gridex_finalize_utilts_transaction_ack_v1(
  ${literal(company)},'test',${literal(source)},'TX-1',${literal(type)},${literal(response)})->>'status';`
 const rejected={ok:false,sqlstate:'22023',message:'utilts_transaction_ack_finalizer_response_invalid'}

 it('rejects a response message owned by another company',()=>{
  expect(run(fixture+finalize(foreign))).toEqual(rejected)
 })
 it('rejects a response message from another environment',()=>{
  expect(run(fixture+finalize(production))).toEqual(rejected)
 })
 it('rejects an inbound message as response',()=>{
  expect(run(fixture+finalize(inbound))).toEqual(rejected)
 })
 it('rejects an unknown response message id',()=>{
  expect(run(fixture+finalize(randomUUID()))).toEqual(rejected)
 })
 it('keeps finalized, already_finalized and conflict idempotency for valid responses',()=>{
  expect(run(fixture+finalize(good)+finalize(good)+finalize(good2)+finalize(good,'negative_aperak')))
   .toEqual({ok:true,rows:['finalized','already_finalized','conflict','conflict']})
 })
 it('still requires service_role',()=>{
  expect(run(fixture+'RESET ROLE;SET LOCAL ROLE authenticated;'+finalize(good)))
   .toMatchObject({ok:false,sqlstate:'42501'})
 })
})
