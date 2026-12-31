 await exec(read('local.sql'));await exec(read('dispatch.sql'));
 await exec(queue('22'));await exec(attempt('22'));await exec("INSERT INTO gridex_ediel_transport.reservations VALUES(uid(22),uid(322),'prepared')");
 const z03=read('../../renumber1033/20270120679288_first_z03_owner_consent.sql')
 eq(require('node:crypto').createHash('sha256').update(z03).digest('hex'),'129968c6fb2006bddaf1086614c3d6c7a94277082ed8b6dd8e7f70ddf688da34');
 await exec(z03)
 const clean=async()=>{for(const t of ['owner_bindings','decisions','origins','automation_choices','first_messages','receipts']){
  eq(await rows('select count(*)::int n from gridex_first_z03.'+t),[{n:0}],t)
 }}
 await clean();pass('full original 79209/79288 loaded without decision')
 const zhold='first_z03_owner_consent_required'
 eq(await rows("select (gridex_first_z03.message_contract_v1(uid(1),uid(23))).id=uid(100) as matched"),[{matched:true}]);pass('signed contract found on Z03')
 await refused('Z03 without E73 guard',queue('23'),zhold,'P0001')
