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
