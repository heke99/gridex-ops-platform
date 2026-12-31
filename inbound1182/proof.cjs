const {PGlite}=require('../action879/node_modules/@electric-sql/pglite');
const read=f=>require('node:fs').readFileSync(f,'utf8');
const eq=require('node:assert/strict').deepStrictEqual;
const uid=n=>'e1840000-0000-4000-8000-'+String(n).padStart(12,'0');
const db =new PGlite();
const args=[uid(3),uid(1),'test'];
const both=[true,true], no=[false,false], gap=['production_route_missing'],empty=['message_code_missing',...gap];
let n=0;
async function test(name,setup,expect,details=()=>{},params=args){
 await db.exec('SAVEPOINT c;'+setup);
 const {rows}=await db.query(read('advisory2.sql'),params);
 eq(rows.map(r=>r.role),['esco','supplier']);
 eq(rows.map(r=>r.potential_inbound_only),expect,name);
 for (const {cap} of rows) eq(cap.ready,false);
 await details(...rows.map(r=>r.cap));
 await db.exec('ROLLBACK TO c; RELEASE c');
 console.log('PASS',++n,name);
}
const result=async()=> (await db.query("SELECT state FROM gridex_ediel_technical_ack.reply_route_targets_v1(uid(1)) WHERE reply_family='UTILTS'")).rows.map(r=>r.state);
(async()=>{
 await db.exec(read('fixture.sql'));
 await db.query("INSERT INTO gridex_ediel_readiness.source_editions VALUES($1::jsonb, now(),'16f75e87aa0e4d72799ec207da84f02d6198ba87937eae49ba1c4717f5f4127d')",[read('source.json')]);
 await db.exec(read('actual.sql'));
 await db.exec(read("extra.sql"));await db.exec(read("reference.sql"));
 await test('without outbound route or contract, both roles, reply target from PRODAT only','',both,async(...caps)=>{
  for (const c of caps) {eq(c.codes,['E73']);eq(c.missing,gap)}
  eq(await result(),['open'])
 });
 const noRequest="UPDATE tenant_message_capabilities SET is_enabled=false WHERE message_code='E73';";
 await test('no outbound code enabled, inbound only',noRequest,both,(...a)=>a.forEach(c=>{eq(c.codes,[]);eq(c.missing,empty)}));
 await test('inactive required profile but outbound configured',"UPDATE ediel_message_profiles SET is_enabled=false WHERE message_code='E73'",no,(...a)=>a.forEach(c=>eq(c.missing,empty)));
 const extra="INSERT INTO tenant_message_capabilities VALUES(uid(1),'production','UTILTS','S07','outbound',true,now(),null,'*');";
 await test('additional S07',extra,no,(e,s)=>{eq(e.codes,['E73']);eq(s.codes,['E73','S07'])});
 await test('additional S07 without a current profile',extra+"UPDATE ediel_message_profiles SET is_enabled=false WHERE message_code='S07'",no);
 await test('missing PRODAT supplier profile',"DELETE FROM ediel_route_profiles WHERE id=uid(22)",[true,false]);
 await test('no business linkage, no response target',"DELETE FROM ediel_route_profiles WHERE message_family='PRODAT'",no,async()=>eq(await result(),[]));
 await test('no valid mandate',"INSERT INTO tenant_counterparty_relations VALUES(uid(1),'production','ediel_transport_agent',true,now(),null,null,null,null,null)",no,(...a)=>a.forEach(c=>eq(c.missing.includes('transport_agent_agreement_missing'),true)));
 await test('actor decision absent for one role',"UPDATE fixture SET ok=false WHERE role='esco' AND family='UTILTS'",[false,true]);
 await test('sender ambiguous',"UPDATE fixture SET identity_value='33333' WHERE role='esco' AND family='UTILTS'",no);
 await test('no matching release','',no,()=>{},[uid(3),uid(1),'other']);
 await test('outdated reply',"UPDATE communication_routes SET target_email='wrong@example.invalid' WHERE id=uid(14)",no,async()=>eq(await result(),['outdated']));
 await test('closed reply',"UPDATE communication_routes SET is_active=false WHERE id=uid(14)",no,async()=>eq(await result(),['closed']));
 await test('missing reply',"DELETE FROM ediel_route_profiles WHERE id=uid(24)",no,async()=>eq(await result(),['missing']));
 await test('blocked recipient',"UPDATE platform_actor_routes SET auto_send_allowed=false WHERE id=uid(11)",no,async()=>eq(await result(),['unclear']));
 await test('subaddress uncertain',"UPDATE platform_actor_routes SET subaddress='SCH' WHERE id=uid(11)",no,async()=>eq(await result(),['unclear']));
 await test('pending profile',"INSERT INTO ediel_route_profiles(id,company_id,environment,message_family,is_enabled,production_mode) VALUES(uid(25),uid(1),'production','UTILTS',false,'shadow')",no);
 await test('already paused',"INSERT INTO ediel_production_state VALUES(uid(1),'paused',null)",no);
 await test('TLS missing despite open state',"UPDATE ediel_route_profiles SET tls_required=false WHERE id=uid(24)",no,async()=>eq(await result(),['open']));
 await test('no production readiness',"UPDATE ediel_route_profiles SET is_production_ready=false WHERE id=uid(24)",no);
 await test('not live',"UPDATE ediel_route_profiles SET production_mode='disabled' WHERE id=uid(24)",no);
 await test('wrong reply scope',"UPDATE communication_routes SET route_scope='other' WHERE id=uid(14)",no);
 await test('wrong reply sender',"UPDATE ediel_route_profiles SET sender_ediel_id='99998' WHERE id=uid(24)",no);
 await test('expired reply',"UPDATE ediel_route_profiles SET valid_to=now() WHERE id=uid(24)",no);
 await test('contradictory alias',"UPDATE ediel_route_profiles SET receiver_sub_address='SCH' WHERE id=uid(24)",no);
 await test('wrong profile mailbox',"UPDATE ediel_route_profiles SET receiver_email='other@example.invalid' WHERE id=uid(24)",no);
 await test('duplicate matching ACK',"INSERT INTO ediel_route_profiles SELECT (jsonb_populate_record(NULL::ediel_route_profiles,to_jsonb(p)||jsonb_build_object('id',uid(35)))).* FROM ediel_route_profiles p WHERE id=uid(24)",no);
 const refs=JSON.parse(read('source.json')).filter(x=>['E66','S02','S03','E31'].includes(x.code)).flatMap(x=>x.applicationReferences.filter(a=>a.includes('-DDQ-')||a.includes('-DGI-')));
 eq(refs.length,8);
 for(const ref of refs){
  const q=await db.query("SELECT gridex_ediel_technical_ack.reply_reference_matches_v1(p,cr.target_email,$1,'UTILTS') AS ok FROM ediel_route_profiles p JOIN communication_routes cr ON cr.id=p.communication_route_id WHERE p.id=uid(24)",[ref]);
  eq(q.rows,[{ok:true}]);console.log('PASS',++n,ref,'dedicated reference match only');
 }
 await db.exec('ROLLBACK');
 console.log('ROLLBACK',n);
})().catch(e=>{console.error(e.message,e.position,e.where,e.actual,e.expected);process.exitCode=1}).finally(()=>db.close());
