// masterplan: TEN-07, AT-TEN-07, ESCO-10, AT-ESCO-10, ESCO-11, AT-ESCO-11, SC-004
// Real scoped projection/grant/receipt consumers over the existing explicitly
// finite source, accepted-storage and legal-review dependency fixture. This
// proves consumer effects; it is not native replay or market/legal activation.
import { readFileSync, writeFileSync, unlinkSync } from 'node:fs'
import { spawnSync } from 'node:child_process'
import { fileURLToPath } from 'node:url'
import assert from 'node:assert/strict'

const base = readFileSync(new URL('./ediel-beneficiary-projection-provenance-sql-regression.mjs', import.meta.url), 'utf8')
const marker = " console.log('Projection provenance SQL:"
assert.equal(base.split(marker).length, 2)
const extension = String.raw`
 await db.exec(readFileSync(new URL('../supabase/migrations/20261001035402_ediel_beneficiary_receipt_read_before_write_replay.sql',import.meta.url),'utf8'))
 // G03 (20261221300000): the final filtered_v2 body also fences reads after the
 // Z15 permission end day boundary. Install that column, the committed helper and
 // the forward migration so the consumer below is the final committed body.
 await db.exec('ALTER TABLE public.metering_permission_sites ADD COLUMN IF NOT EXISTS permission_end_at timestamptz')
 const helperSchema=readFileSync(new URL('../supabase/schema.sql',import.meta.url),'utf8')
 const helperStart=helperSchema.indexOf('CREATE FUNCTION public.gridex_stockholm_next_day_boundary_v1(')
 assert.ok(helperStart>=0)
 await db.exec(helperSchema.slice(helperStart,helperSchema.indexOf('$$;',helperSchema.indexOf('AS $$',helperStart)+5)+3))
 await db.exec(readFileSync(new URL('../supabase/migrations/20261221300000_ediel_g03_permission_end_read_fence.sql',import.meta.url),'utf8'))
 // NY.42 (20270120170000-20270120180001): the read also requires an unlocked
 // site, and completed VH history stays readable after its Z15. Install the real
 // lock tables, lock owner and history rule. Only columns missing from this
 // finite fixture are added; the production triggers are not installed, so each
 // case below asks the real lock owner for the current state itself.
 const schemaTable=name=>{const at=helperSchema.indexOf('CREATE TABLE '+name+' (');assert.ok(at>=0,name);return helperSchema.slice(at,helperSchema.indexOf('\n);',at)+3)}
 const schemaFunction=name=>{const at=helperSchema.indexOf('CREATE FUNCTION '+name+'(');assert.ok(at>=0,name);return helperSchema.slice(at,helperSchema.indexOf('$$;',helperSchema.indexOf('AS $$',at)+5)+3)}
 const migrationText=name=>readFileSync(new URL('../supabase/migrations/'+name+'.sql',import.meta.url),'utf8')
 const cutText=(source,from,to)=>{assert.equal(source.split(from).length,2,from);const at=source.indexOf(from),end=source.indexOf(to,at);assert.ok(end>at,to);return source.slice(at,end+to.length)}
 const lockMigration=migrationText('20270120170000_metering_permission_locks')
 await db.exec(cutText(lockMigration,'CREATE TABLE gridex_ediel_ack_replay.metering_permission_limits(','\n);'))
 await db.exec(cutText(lockMigration,'CREATE TABLE gridex_ediel_ack_replay.metering_permission_data_locks(','\n);'))
 await db.exec(cutText(lockMigration,'CREATE UNIQUE INDEX metering_permission_locked_once','WHERE unlocked_at IS NULL;'))
 // Monthly totals are outside this consumer: the migration's own empty first version.
 await db.exec(cutText(lockMigration,'CREATE FUNCTION gridex_ediel_ack_replay.refresh_locked_metering_months_v1(','END $$;'))
 await db.exec('ALTER TABLE public.ediel_messages ADD COLUMN IF NOT EXISTS status text,ADD COLUMN IF NOT EXISTS message_received_at timestamptz')
 await db.exec('ALTER TABLE public.metering_permissions ADD COLUMN IF NOT EXISTS outbound_z18_message_id uuid,ADD COLUMN IF NOT EXISTS data_erase_at timestamptz,ADD COLUMN IF NOT EXISTS data_erased_at timestamptz,ADD COLUMN IF NOT EXISTS market_state_version bigint')
 await db.exec('ALTER TABLE gridex_received_sources.permission_transitions ADD COLUMN previous_state jsonb,ADD COLUMN previous_sites jsonb,ADD COLUMN resulting_state jsonb,ADD COLUMN applied_at timestamptz,ADD COLUMN actor_user_id uuid,ADD COLUMN resulting_sites jsonb')
 await db.exec('CREATE SCHEMA gridex_vh_history')
 for(const name of ['gridex_received_sources.permission_effect_receipts','public.ediel_grant_revocation_bases','gridex_vh_history.deliveries','gridex_vh_history.objects','gridex_vh_history.closures','gridex_vh_history.restorations'])await db.exec(schemaTable(name))
 await db.exec(cutText(helperSchema,'CREATE VIEW gridex_received_sources.permission_effect_transitions_v1 AS',';\n'))
 for(const name of ['gridex_received_sources.z15c_agreed_erase_at_v1','gridex_received_sources.z15c_keep_closed_reason_v1','gridex_ediel_services.vh_history_usable_v1','gridex_ediel_ack_replay.permission_site_locked_v1','gridex_ediel_ack_replay.refresh_permission_site_v1'])await db.exec(schemaFunction(name))
 await db.exec(cutText(migrationText('20270120170001_metering_locked_reads'),'DO $beneficiary$','END $beneficiary$;'))
 await db.exec(migrationText('20270120180001_metering_vh_history_reads'))
 // A S17 permission is locked on its own end date. Keep the shared fixture site
 // current whatever today's date is; it is restored after these cases.
 const siteEnds=(await db.query('SELECT id,end_at::text end_at FROM metering_permission_sites ORDER BY id')).rows
 assert.equal(siteEnds.length,1)
 await db.exec("UPDATE metering_permission_sites SET end_at='2100-01-01'")
 const refreshSite=async site=>(await db.query('SELECT gridex_ediel_ack_replay.refresh_permission_site_v1($1,$2) changed',[uid(1),site])).rows[0].changed
 const siteLocked=async site=>(await db.query('SELECT gridex_ediel_ack_replay.permission_site_locked_v1($1,$2) locked',[uid(1),site])).rows[0].locked
 const siteLocks=async site=>(await db.query('SELECT reason,unlocked_at IS NULL open,unlock_reason FROM gridex_ediel_ack_replay.metering_permission_data_locks WHERE permission_site_id=$1 ORDER BY recorded_at',[site])).rows
 assert.equal(await siteLocked(siteEnds[0].id),true,'a site that nobody has assessed is locked')
 assert.equal(await refreshSite(siteEnds[0].id),false)
 assert.equal(await siteLocked(siteEnds[0].id),false)
 // Use the final committed graph lock too. Its extra permission-override table
 // is an empty finite schema port; the existing actor-permission function is
 // still explicitly substituted by the parent fixture, not native RBAC.
 await db.exec('CREATE TABLE public.user_permission_overrides(id uuid)')
 const currentLock=readFileSync(new URL('../supabase/migrations/20261001004953_ediel_current_company_permission_denies.sql',import.meta.url),'utf8')
 const lockStart=currentLock.indexOf('CREATE OR REPLACE FUNCTION gridex_ediel_ack_replay.lock_current_graph_v2()')
 assert.ok(lockStart>=0)
 await db.exec(currentLock.slice(lockStart,currentLock.indexOf('END $$;',lockStart)+7))
 const finalSchema=readFileSync(new URL('../supabase/schema.sql',import.meta.url),'utf8')
 for(const name of ['public.ediel_beneficiary_series_page_v1','gridex_ediel_ack_replay.beneficiary_series_page_filtered_v2','gridex_ediel_ack_replay.require_current_source_role_v2','gridex_ediel_ack_replay.lock_current_graph_v2']){
  const start=finalSchema.indexOf('CREATE FUNCTION '+name+'(')
  const bodyStart=finalSchema.indexOf('AS $$',start)+5
  const bodyEnd=finalSchema.indexOf('$$;',bodyStart)
  assert.ok(start>=0&&bodyStart>start&&bodyEnd>bodyStart,name+' final schema body exists')
  const installed=(await db.query("SELECT p.prosrc FROM pg_proc p JOIN pg_namespace n ON n.oid=p.pronamespace WHERE n.nspname=$1 AND p.proname=$2",name.split('.'))).rows
  assert.equal(installed.length,1,name+' has one installed overload')
  assert.equal(installed[0].prosrc.trim(),finalSchema.slice(bodyStart,bodyEnd).trim(),name+' uses the final committed consumer body')
 }
 // TEN-07: two accepted-storage fixture transactions share one owner source;
 // the beneficiary has a grant for point-a only. No parser/acceptance authority
 // is invented here: the upstream contract port remains explicitly synthetic.
 await db.query("INSERT INTO companies VALUES($1,'active')",[uid(4)])
 await db.query("INSERT INTO company_memberships VALUES($1,$2,'active',true,now())",[uid(4),uid(20)])
 await db.query('INSERT INTO metering_points(id,company_id,ediel_metering_point_id) VALUES($1,$2,$3)',[uid(700),uid(4),'point-a'])
 await db.query("INSERT INTO meter_reading_series SELECT (jsonb_populate_record(NULL::meter_reading_series,to_jsonb(s)||jsonb_build_object('id',$1::text,'external_metering_point_id','point-b'))).* FROM meter_reading_series s WHERE id=$2",[uid(701),uid(211)])
 await db.query("INSERT INTO gridex_utilts_binding.contracts SELECT (jsonb_populate_record(NULL::gridex_utilts_binding.contracts,to_jsonb(c)||jsonb_build_object('series_id',$1::text,'transaction_id','tx-b','contract',jsonb_set(c.contract,'{observations,0,externalPoint}','\"point-b\"')))).* FROM gridex_utilts_binding.contracts c WHERE series_id=$2",[uid(701),uid(211)])
 await db.query("UPDATE gridex_utilts_binding.contracts SET contract_hash=encode(sha256(convert_to(contract::text,'UTF8')),'hex') WHERE series_id=$1",[uid(701)])
 await db.query("INSERT INTO meter_reading_values VALUES($1,$2,$3,'2025-12-31',1.000,'KWH','56','220'),($4,$2,$3,'2026-01-15',20.000,'KWH','56','220'),($5,$2,$3,'2026-02-01',30.000,'KWH','56','220'),($6,$2,$7,'2026-01-02',99.000,'KWH','56','220')",[uid(710),uid(1),uid(211),uid(711),uid(712),uid(713),uid(701)])
 const ownerState=async()=>(await db.query("SELECT jsonb_build_object('sources',(SELECT jsonb_agg(to_jsonb(m) ORDER BY m.id) FROM ediel_messages m),'series',(SELECT jsonb_agg(to_jsonb(s) ORDER BY s.id) FROM meter_reading_series s),'values',(SELECT jsonb_agg(to_jsonb(v) ORDER BY v.id) FROM meter_reading_values v),'acks',(SELECT jsonb_agg(to_jsonb(a) ORDER BY a.source_message_id,a.source_transaction_id) FROM ediel_ack_transaction_results a),'marketReceipts',(SELECT jsonb_agg(to_jsonb(r) ORDER BY r.source_message_id,r.ack_raw_hash) FROM gridex_ediel_ack_replay.positive_service_scope_receipts r)) state")).rows[0].state
 const originalState=await ownerState()
 const source=originalState.sources.find(row=>row.id===uid(210))
 assert.equal(source.company_id,uid(1));assert.ok(source.raw_payload)
 let ten07Checks=0
 const effect=async fn=>{await fn();assert.deepEqual(await ownerState(),originalState);ten07Checks++}
 const scopedPage=async({beneficiary=uid(2),grantId=grant.grantId,purpose='analysis',seriesId=uid(211),fields=['quantity'],start='2026-01-01',end='2026-02-01'}={})=>(await db.query('SELECT ediel_beneficiary_series_page_v1($1,$2,$3,2,$4,$5,$6,$7,$8) page',[beneficiary,uid(20),grantId,purpose,seriesId,fields,start,end])).rows[0].page
 // SC004: SaaS customers use explicit grants without their own Ediel profile,
 // identifier or market role. Snapshot every identity row, including provider
 // identities, so a successful actual read cannot silently manufacture one.
 const identityState=async()=>(await db.query("SELECT jsonb_build_object('profiles',(SELECT coalesce(jsonb_agg(to_jsonb(p) ORDER BY p.id),'[]'::jsonb) FROM tenant_ediel_profiles p),'identifiers',(SELECT coalesce(jsonb_agg(to_jsonb(i) ORDER BY i.id),'[]'::jsonb) FROM tenant_actor_identifiers i),'roles',(SELECT coalesce(jsonb_agg(to_jsonb(r) ORDER BY r.id),'[]'::jsonb) FROM tenant_actor_roles r)) state")).rows[0].state
 const identityBefore=await identityState()
 for(const rows of Object.values(identityBefore)){
  assert.equal(rows.filter(row=>[uid(2),uid(3)].includes(row.company_id)).length,0)
  assert.ok(rows.some(row=>row.company_id===uid(1)))
 }
 await effect(async()=>{
  const page=await scopedPage()
  assert.deepEqual(page.rows,[{quantity:'17.250'},{quantity:'20.000'}])
  assert.equal(page.provenance.sourceMessageId,uid(210));assert.equal(page.provenance.purpose,'analysis')
  assert.deepEqual(page.provenance.fields,['quantity'])
  assert.equal(page.grantId,grant.grantId)
  assert.equal(page.grantVersion,2)
  assert.deepEqual(await identityState(),identityBefore)
  assert.equal(JSON.stringify(page).includes(source.raw_payload),false)
  for(const forbidden of ['raw_payload','observations','company_id','point-b','99.000','quality":"56'])assert.equal(JSON.stringify(page).includes(forbidden),false)
 })
 await effect(async()=>{await assert.rejects(scopedPage({seriesId:uid(701)}),/series_outside_grant/)})
 await effect(async()=>{await assert.rejects(scopedPage({fields:['quantity','quality']}),/projection_outside_grant/);await assert.rejects(scopedPage({fields:['raw_payload']}),/projection_outside_grant/)})
 await effect(async()=>{await assert.rejects(scopedPage({purpose:'billing'}),/projection_outside_grant/)})
 await effect(async()=>{await assert.rejects(scopedPage({start:'2025-12-31'}),/projection_outside_grant/);await assert.rejects(scopedPage({end:'2027-01-02'}),/projection_outside_grant/)})
 const changedOwner=async(sql,pattern)=>{await db.exec('BEGIN');try{await db.exec(sql);await assert.rejects(scopedPage(),pattern)}finally{await db.exec('ROLLBACK')}}
 await effect(()=>changedOwner("UPDATE meter_reading_series SET product_id='other-product' WHERE id='"+uid(211)+"'",/series_outside_grant/))
 await effect(()=>changedOwner("UPDATE metering_permission_sites SET end_at='2026-01-15'",/permission_object_not_approved/))
 await effect(()=>changedOwner("UPDATE metering_permission_sites SET metadata=jsonb_set(metadata,'{product}','\"other-product\"')",/permission_object_not_approved/))
 await effect(()=>changedOwner("UPDATE source_authority_fixture SET allowed=false",/permission_source_not_current/))
 await effect(()=>changedOwner("UPDATE meter_reading_series SET series_kind='estimated' WHERE id='"+uid(211)+"'",/series_outside_grant/))
 await effect(()=>changedOwner("UPDATE ediel_messages SET message_code='E31' WHERE id='"+uid(210)+"'",/source_unqualified|source_actor_not_qualified|captured_role/))
 await effect(()=>changedOwner("UPDATE gridex_ediel_inbound_context.fixture SET basis=jsonb_set(basis,'{canonicalProjection,receiverRoles}','[\"electricity_supplier\"]') WHERE message_id='"+uid(210)+"'",/source_unqualified|captured_role/))
 await effect(()=>changedOwner("UPDATE ediel_messages SET raw_payload=replace(raw_payload,'NAD+MS+54321','NAD+MS+99999') WHERE id='"+uid(210)+"'",/source_dso_not_qualified/))
 await effect(()=>changedOwner("UPDATE metering_permissions SET metadata=jsonb_set(metadata,'{marketPermission,legalActor}','\"99999\"')",/permission_legal_actor_mismatch/))
 await effect(()=>changedOwner("UPDATE metering_permissions SET metadata=jsonb_set(metadata,'{marketPermission,dsoActor}','\"99999\"')",/permission_legal_actor_mismatch/))
 // An active beneficiary with the same GSRN but no grant cannot use another
 // beneficiary's capability. The existing unregistered-actor test is separate.
 await effect(async()=>{await assert.rejects(scopedPage({beneficiary:uid(4)}),/no rows|query returned no rows/)})
 await effect(async()=>{
  const quality=await scopedPage({beneficiary:uid(3),grantId:grant2.grantId,purpose:'quality-monitoring',fields:['quality']})
  assert.deepEqual(quality.rows,[{quality:'56'},{quality:'56'}])
  assert.equal(quality.provenance.sourceMessageId,uid(210))
  assert.notEqual(quality.consumerReceiptId,(await scopedPage()).consumerReceiptId)
 })
 assert.deepEqual(await identityState(),identityBefore)
 console.log('PASS SC-004 explicit granted reads with zero beneficiary Ediel profiles/identifiers/market roles before and after; four installed current bodies qualified')
 console.log('PASS '+ten07Checks+' TEN-07 scoped-object/window/field/raw-owner effects; real SQL consumer, finite synthetic upstream dependencies')
 // NY.42: the lock and the VH history exception, each in its own rolled-back transaction.
 let lockChecks=0
 const lockEffect=async fn=>{await db.exec('BEGIN');try{await fn()}finally{await db.exec('ROLLBACK')}assert.deepEqual(await ownerState(),originalState);lockChecks++}
 const refused=async(options,pattern)=>{await db.exec('SAVEPOINT refused_read');await assert.rejects(scopedPage(options),pattern);await db.exec('ROLLBACK TO SAVEPOINT refused_read;RELEASE SAVEPOINT refused_read')}
 const januaryRows=[{quantity:'17.250'},{quantity:'20.000'}],shared=siteEnds[0].id
 await lockEffect(async()=>{
  // Permission, site, grant and series are all still approved; only the lock differs.
  await db.exec("UPDATE metering_permissions SET data_erase_at=now()-interval '1 day'")
  assert.equal(await refreshSite(shared),true)
  assert.deepEqual(await siteLocks(shared),[{reason:'time_limit_reached',open:true,unlock_reason:null}])
  await refused({},/permission_object_not_approved/)
  await refused({beneficiary:uid(3),grantId:grant2.grantId,purpose:'quality-monitoring',fields:['quality']},/permission_object_not_approved/)
  await db.exec('UPDATE metering_permissions SET data_erase_at=NULL')
  assert.equal(await refreshSite(shared),true)
  assert.deepEqual(await siteLocks(shared),[{reason:'time_limit_reached',open:false,unlock_reason:'scope_restored'}])
  assert.deepEqual((await scopedPage()).rows,januaryRows)
 })
 await lockEffect(async()=>{
  await db.exec('DELETE FROM gridex_ediel_ack_replay.metering_permission_limits')
  await refused({},/permission_object_not_approved/)
 })
 await lockEffect(async()=>{
  await db.exec("UPDATE metering_permissions SET status='ended'")
  await refused({},/market_permission_not_approved/)
 })
 // A VH assignment and grant through the real administration commands. Contract
 // review, Z14/Z15 reception and the delivery receipt are declared fixture rows;
 // the usable rule, the lock and the read are the installed production bodies.
 const history=async()=>{
  const permission=uid(720),site=uid(721),link=uid(722),opening=uid(723),closing=uid(724)
  const created=await command({action:'create_assignment',commandId:uid(730),fields:{...fields,mode:'VH',purpose:'history'}})
  const assignment=created.assignmentId
  for(const [i,kind] of ['end_user_contract','dso_contract','service_contract','downstream_use','privacy_roles'].entries()){
   const staged=await command({action:'stage_evidence',commandId:uid(731+i),assignmentId:assignment,expectedVersion:1,fields:{kind,source_reference:'DECLARED SYNTHETIC DEPENDENCY '+kind,source_sha256:'e'.repeat(64),source_version:'vh-history-fixture',valid_from:'2000-01-01',valid_to:null,...(kind==='end_user_contract'?{permission_agreement_reference:'SOURCE-DECLARED-ANJ'}:{})}})
   await db.query("UPDATE ediel_service_evidence SET status='verified',approved_by=$1,approved_at='2000-01-01',approved_assignment_version=1 WHERE id=$2",[uid(20),staged.evidenceId])
  }
  assert.equal((await command({action:'approve_assignment',commandId:uid(740),assignmentId:assignment,expectedVersion:1})).status,'approved_waiting_permission')
  for(const [message,code] of [[opening,'Z14'],[closing,'Z15']])await db.query("INSERT INTO ediel_messages(id,company_id,environment,direction,message_family,message_code,raw_payload,message_received_at) VALUES($1,$2,'test','inbound','PRODAT',$3,$4,now()-interval '1 hour')",[message,uid(1),code,'DECLARED VH '+code])
  await db.query("INSERT INTO metering_permissions(id,company_id,customer_id,status,source_z14_message_id,grid_owner_ediel_id,market_state_version,metadata) VALUES($1,$2,$3,'active',$4,'54321',1,$5)",[permission,uid(1),uid(10),opening,{marketPermission:{mode:'VH',dsoActor:'54321',legalActor:'21660'}}])
  await db.query("INSERT INTO metering_permission_sites(id,company_id,metering_permission_id,customer_id,facility_id,status,start_at,end_at,metadata) VALUES($1,$2,$3,$4,'point-a','approved','2026-01-01','2026-02-01',$5)",[site,uid(1),permission,uid(10),{mode:'S18',source:'inbound_prodat_z14',product:'8716867000030',edielMessageId:opening,permissionId:'VH-PERM'}])
  await db.query('INSERT INTO ediel_assignment_permission_links(id,company_id,assignment_id,permission_id) VALUES($1,$2,$3,$4)',[link,uid(1),assignment,permission])
  const own=await command({action:'create_grant',commandId:uid(741),assignmentId:assignment,expectedVersion:2,fields:{permission_link_id:link,object_ids:['point-a'],product_ids:['8716867000030'],fields:['quantity'],data_start:'2026-01-01',data_end:'2026-02-01',valid_from:'2000-01-01',valid_to:null}})
  assert.equal((await command({action:'publish_grant',commandId:uid(742),assignmentId:assignment,expectedVersion:2,grantId:own.grantId,expectedGrantVersion:1})).status,'active')
  await db.query("INSERT INTO gridex_vh_history.deliveries VALUES($1,$2,'test',$3,$4,$4,$5,$5,'21660','54321')",[uid(1),permission,uid(10),opening,'a'.repeat(64)])
  await db.query("INSERT INTO gridex_vh_history.objects VALUES($1,$2,$3,'point-a','8716867000030','VH-PERM','2026-01-01','2026-02-01',$4,'{}',$5)",[uid(1),permission,site,{status:'approved'},'b'.repeat(64)])
  // The grid owner's Z15 with B77 ends the permission: the history is delivered.
  await db.query("UPDATE metering_permissions SET status='ended',market_state_version=2 WHERE id=$1",[permission])
  await db.query("UPDATE metering_permission_sites SET status='ended',permission_end_at=now()-interval '2 days' WHERE id=$1",[site])
  const z15=async(message,version,endReason)=>db.query("INSERT INTO gridex_received_sources.permission_effect_receipts(source_message_id,company_id,permission_id,payload_hash,canonical_assessment_id,object_scopes,previous_state,previous_sites,resulting_state,resulting_sites,qualified_original_message_id,qualified_expected_message_code,actor_user_id) SELECT m.id,$2,$3,encode(sha256(convert_to(m.raw_payload,'UTF8')),'hex'),$4,'[{}]','{}','[]',$5,'[]',$6,'Z15',$7 FROM ediel_messages m WHERE m.id=$1",[message,uid(1),permission,uid(725),{market_state_version:version,status:'ended',metadata:{z15:{objects:[{point:'point-a',reason:'S18',endReason,permissionId:'VH-PERM'}]}}},opening,uid(20)])
  await z15(closing,2,'B77')
  await db.query("INSERT INTO gridex_vh_history.closures SELECT $2,$3,$4,m.id,encode(sha256(convert_to(m.raw_payload,'UTF8')),'hex'),$5,'[{}]',$6,'complete','{}',$7 FROM ediel_messages m WHERE m.id=$1",[closing,uid(1),permission,site,uid(725),uid(20),'c'.repeat(64)])
  const usable=async()=>(await db.query('SELECT gridex_ediel_services.vh_history_usable_v1($1,$2,$3) usable',[uid(1),permission,site])).rows[0].usable
  return {permission,site,opening,closing,z15,usable,request:{grantId:own.grantId,purpose:'history'}}
 }
 await lockEffect(async()=>{
  const vh=await history()
  // Nobody has assessed the lock yet, so even usable history is refused.
  assert.equal(await vh.usable(),true);assert.equal(await siteLocked(vh.site),true)
  await refused(vh.request,/permission_object_not_approved/)
  await refreshSite(vh.site)
  assert.equal(await siteLocked(vh.site),false);assert.deepEqual(await siteLocks(vh.site),[])
  const page=await scopedPage(vh.request)
  assert.deepEqual(page.rows,januaryRows);assert.equal(page.provenance.purpose,'history');assert.equal(page.grantId,vh.request.grantId)
  // The exception never widens the delivered period or the granted fields.
  await refused({...vh.request,end:'2026-02-02'},/projection_outside_grant/)
  await refused({...vh.request,fields:['quality']},/projection_outside_grant/)
 })
 await lockEffect(async()=>{
  const vh=await history();await refreshSite(vh.site)
  assert.deepEqual((await scopedPage(vh.request)).rows,januaryRows)
  await db.query("INSERT INTO gridex_ediel_ack_replay.metering_permission_data_locks(company_id,permission_id,permission_site_id,facility_id,reason,locked_from) VALUES($1,$2,$3,'point-a','time_limit_reached',now())",[uid(1),vh.permission,vh.site])
  assert.equal(await vh.usable(),true);assert.equal(await siteLocked(vh.site),true)
  await refused(vh.request,/permission_object_not_approved/)
 })
 // Without current delivery proof the ended permission gives nothing. The lock is
 // first left open, so the read's own history rule refuses; then the real owner locks it.
 for(const change of [
  vh=>db.query('DELETE FROM gridex_vh_history.closures WHERE permission_id=$1',[vh.permission]),
  vh=>db.query("INSERT INTO gridex_vh_history.restorations VALUES($1,$2,$3,$4,$5,$6,$7)",[uid(1),vh.permission,vh.site,vh.closing,uid(726),'d'.repeat(64),uid(20)]),
  async vh=>{await db.query("INSERT INTO ediel_messages(id,company_id,environment,direction,message_family,message_code,raw_payload,message_received_at) VALUES($1,$2,'test','inbound','PRODAT','Z15','DECLARED LATER VH Z15',now())",[uid(727),uid(1)]);await vh.z15(uid(727),3,'B79')},
 ])await lockEffect(async()=>{
  const vh=await history();await refreshSite(vh.site)
  assert.deepEqual((await scopedPage(vh.request)).rows,januaryRows)
  await change(vh)
  assert.equal(await vh.usable(),false);assert.equal(await siteLocked(vh.site),false)
  await refused(vh.request,/permission_object_not_approved/)
  await refreshSite(vh.site)
  assert.equal(await siteLocked(vh.site),true);assert.deepEqual(await siteLocks(vh.site),[{reason:'z15v',open:true,unlock_reason:null}])
  await refused(vh.request,/permission_object_not_approved/)
 })
 assert.deepEqual((await scopedPage()).rows,januaryRows)
 console.log('PASS '+lockChecks+' TEN-07 locked-site and completed VH-history effects; installed usable, lock and read bodies, declared contract/reception/delivery rows')
 await db.query('UPDATE metering_permission_sites SET end_at=$2 WHERE id=$1',[siteEnds[0].id,siteEnds[0].end_at])
 // Restore only added fixture rows for the unchanged parent administration
 // assertions. The production consumer and original source bytes stay intact.
 await db.query('DELETE FROM meter_reading_values WHERE id=ANY($1::uuid[])',[[uid(710),uid(711),uid(712),uid(713)]])
 await db.query('DELETE FROM meter_reading_series WHERE id=$1',[uid(701)])
 await db.query('DELETE FROM gridex_utilts_binding.contracts WHERE series_id=$1',[uid(701)])
`
const source = base.replace(marker, () => extension + marker)
  .replaceAll('.ediel-projection-provenance', '.ediel-ten07-projection')
const temporary = fileURLToPath(new URL('./.ediel-ten07-scoped-outer.tmp.mjs', import.meta.url))
writeFileSync(temporary, source)
try {
  const run = spawnSync(process.execPath, [temporary], { stdio: 'inherit', env: process.env })
  if (run.error) throw run.error
  process.exitCode = run.status ?? 1
} finally {
  unlinkSync(temporary)
}
