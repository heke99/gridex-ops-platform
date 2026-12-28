// ediel-rule: TR-09
// Fel-ID: G2-TLS-KLARTEXT (ägarbeslut 2026-12-10; T 24.A r7 Bil. A.3.2.1).
// Native: the replayed database carries the exact post-image of
// gridex_transport_exception.stage_v1 after 20261208830000, 20270120679097 and 20270120679142.
// The PRODAT predicate decides
// over a genuine company, route and route profile from the normal-switch
// producer. The probed message is a production PRODAT image of that route; it is
// never stored and nothing is sent. Stored-row stage behaviour is proven in
// __tests__/ediel-s4-prodat-plaintext-stage-sql.test.ts.
import {createHash,randomUUID} from 'node:crypto'
import {readFileSync} from 'node:fs'
import {expect,it,vi} from 'vitest'
vi.mock('server-only',()=>({}))
vi.mock('@/lib/customer-notifications/notificationOrchestrator',()=>({enqueueCustomerLifecycleNotification:async()=>null}))
vi.mock('@/lib/website/customerApplicationWorkflowBridge',()=>({transitionCorrelatedCustomerApplicationWorkflow:async()=>null}))
import {seedNormalSwitchNativeFixture,nativeSql as sql,literal} from './helpers/ediel-normal-switch-native-fixture'

const stage="'gridex_transport_exception.stage_v1(jsonb,jsonb)'::regprocedure"
const predicate="'gridex_transport_exception.prodat_plaintext_without_certificate_v1(uuid, public.ediel_messages)'::regprocedure"

it('the installed stage is the exact reviewed post-image with unchanged attributes, and the predicate is closed to every API role',()=>{
 const installed=sql<{body:string;sha:string;stageAccess:boolean[];definer:boolean;config:string[];language:string;returns:string;acl:string;predicate:boolean[]}>(`SELECT jsonb_build_object(
  'body',p.prosrc,'sha',encode(sha256(convert_to(p.prosrc,'UTF8')),'hex'),'definer',p.prosecdef,'config',to_jsonb(p.proconfig),
  'language',(SELECT lanname FROM pg_language l WHERE l.oid=p.prolang),'returns',p.prorettype::regtype::text,'acl',p.proacl::text,
  'stageAccess',(SELECT jsonb_agg(has_function_privilege(r,${stage},'EXECUTE') ORDER BY r) FROM unnest(ARRAY['anon','authenticated','service_role'])r),
  'predicate',(SELECT jsonb_agg(has_function_privilege(r,${predicate},'EXECUTE') ORDER BY r) FROM unnest(ARRAY['anon','authenticated','service_role'])r))
  FROM pg_proc p WHERE p.oid=${stage}`)
 // The grid-owner migration inserts one block after the message lock. Removing
 // exactly that block must recover every byte of the reviewed PRODAT stage.
 const migration=readFileSync('supabase/migrations/20270120679097_grid_owner_stage.sql','utf8').split('$checks$')
 expect(migration).toHaveLength(3)
 const lock='  SELECT * INTO STRICT m FROM public.ediel_messages WHERE id=mid AND company_id=c FOR SHARE;'
 const insertion=lock+migration[1]
 const agreement=readFileSync('supabase/migrations/20270120679142_grid_owner_utilts_agreement.sql','utf8')
 const blocks=agreement.split("('gridex_transport_exception.stage_v1(jsonb,jsonb)',")
 expect(blocks).toHaveLength(2)
 const delta=blocks[1].split(']),')[0]
 const before=delta.split('$old$'),after=delta.split('$new$')
 expect(before).toHaveLength(3)
 expect(after).toHaveLength(3)
 expect(installed.sha).toBe('cfdb3a841a6da01cbc4535567336ab30dbcfd4e4e3ea1cafb5699e693170b73d')
 expect(installed.body.split(after[1])).toHaveLength(2)
 const owner=installed.body.replace(after[1],before[1])
 expect(createHash('sha256').update(owner,'utf8').digest('hex')).toBe('976c1573cc0053dc1e2ea4c6a822555fa92e491249db2f7deadca370e8e285bc')
 expect(owner.split(insertion)).toHaveLength(2)
 const prodat=owner.replace(insertion,lock)
 expect(createHash('sha256').update(prodat,'utf8').digest('hex')).toBe('0ec5d9a3e219112c90a8e1c3167398c1a86fd251154f7df8326441ee274e8e24')
 expect(installed).toMatchObject({definer:true,config:['search_path=pg_catalog'],language:'plpgsql',returns:'void',stageAccess:[false,false,false],predicate:[false,false,false]})
 for(const role of ['anon','authenticated','service_role'])expect(installed.acl).not.toContain(`${role}=`)
},30000)

it('a production PRODAT of a genuine route is admitted in plaintext only with the alarm written, a known receiver and no recipient certificate',async()=>{
 const f=await seedNormalSwitchNativeFixture({deferOriginal:true}),messageId=randomUUID(),address=`${randomUUID()}@example.invalid`
 const image=(patch:Record<string,unknown>={})=>({id:messageId,company_id:f.companyId,direction:'outbound',environment:'production',message_standard:'edifact',
  message_family:'PRODAT',message_code:'Z03',communication_route_id:f.routeId,receiver_ediel_id:f.receiver,receiver_email:address,...patch})
 const admitted=(patch:Record<string,unknown>={},companyId=f.companyId)=>sql<boolean>(`SELECT to_jsonb(gridex_transport_exception.prodat_plaintext_without_certificate_v1(
  ${literal(companyId)},jsonb_populate_record(NULL::public.ediel_messages,${literal(image(patch))}::jsonb)))`)
 // The fixture profile requires TLS, needs no verification, names no certificate and names the receiver.
 expect(sql(`SELECT jsonb_build_object('tls',tls_required,'mode',transport_security_mode,'receiverCertificate',receiver_certificate_id,'certificate',certificate_id,'receiver',receiver_ediel_id)
  FROM public.ediel_route_profiles WHERE id=${literal(f.routeProfileId)} AND company_id=${literal(f.companyId)}`))
  .toEqual({tls:true,mode:'unencrypted',receiverCertificate:null,certificate:null,receiver:f.receiver})
 expect(sql(`SELECT to_jsonb(count(*)) FROM public.ediel_certificates WHERE usage='outbound_recipient' AND owner_ediel_id=${literal(f.receiver)}`)).toBe(0)
 // Without the alarm nothing is admitted.
 expect(admitted()).toBe(false)
 const alarm=sql<string>(`SELECT to_jsonb(gridex_certificate_trust.plaintext_alarm_record_v1(${literal(f.companyId)},'production',${literal(messageId)},${literal(f.receiver)}))`)
 expect(alarm).toMatch(/^[0-9a-f-]{36}$/)
 // Without the directory's answer that there is no certificate nothing is admitted either.
 expect(admitted()).toBe(false)
 const search=sql<{searchId:string}>(`SELECT gridex_certificate_trust.directory_search_claim_v1(${literal(address)},'missing',${literal(f.companyId)})`)
 sql(`SELECT to_jsonb(gridex_certificate_trust.directory_search_complete_v1(${literal(search.searchId)},'not_found','[]'::jsonb)::text)`)
 expect(admitted()).toBe(true)
 // The alarm is for this message, this company and this receiver only.
 expect(admitted({id:randomUUID()})).toBe(false)
 expect(admitted({},randomUUID())).toBe(false)
 expect(admitted({company_id:randomUUID()})).toBe(false)
 // Only a production, outbound PRODAT on a route of the company.
 for(const patch of [{message_family:'UTILTS',message_code:'E66'},{message_family:'MSCONS'},{message_family:'CONTRL',message_code:'CONTRL'},
  {environment:'test'},{direction:'inbound'},{communication_route_id:null},{communication_route_id:randomUUID()}])expect(admitted(patch)).toBe(false)
 // A second alarm call is idempotent and changes nothing.
 expect(sql<string>(`SELECT to_jsonb(gridex_certificate_trust.plaintext_alarm_record_v1(${literal(f.companyId)},'production',${literal(messageId)},${literal(f.receiver)}))`)).toBe(alarm)
 expect(sql(`SELECT to_jsonb(count(*)) FROM gridex_certificate_trust.plaintext_no_certificate_alarms WHERE company_id=${literal(f.companyId)}`)).toBe(1)
 expect(admitted()).toBe(true)
},240000)
