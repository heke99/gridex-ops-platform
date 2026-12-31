
it('proves XML switch after two roles on an existing supplier Z01 for the same recipient before choice of Z03 and Z13', async () => {
  await seed(db,`update platform_actor_routes set auto_send_allowed=false where id='${network(1).route}'`)
  await seed(db, `
    insert into tenant_message_capabilities(company_id,environment,message_family,message_code,direction,is_enabled,valid_from)
    values ('${A.company}','production','PRODAT','Z01','outbound',true,'2026-01-01');
    insert into ediel_message_profiles(id,rule_pack_id,message_code,transaction_subtype,direction,business_process,profile_key,profile,is_enabled)
    select '${uid(7509)}','${PACK}','Z01',coalesce(k->>'subtype',''),'outbound','x','test-z01','{}',true
    from gridex_ediel_readiness.source_editions e cross join lateral jsonb_array_elements(e.catalog) k
    where k->>'family'='PRODAT' and k->>'code'='Z01' and k->>'direction' in ('both','outbound') and k->'senderRoles' ? 'supplier' limit 1`)
  const x=await verifiedOwner(45)
  await bothRoles()
  const made=await rows("select result_status,reason_code,ediel_route_profile_id from public.gridex_materialize_company_operational_routes($1,'production','PRODAT',$2,$3,'Z01',false)",[A.company,x.owner,x.route])
  console.log('MADE',JSON.stringify(made))
  expect(await rows("select registry_route_id from gridex_ediel_readiness.verified_grid_owner_switch_targets_v1($1,$2)",[A.company,x.owner])).toEqual([{registry_route_id:x.route}])
  const routeState = () => rows(`select p.message_code,p.application_reference,p.ack_mode,cr.route_scope,p.production_mode,p.is_production_ready,
   p.tls_required,p.encryption_mode from ediel_route_profiles p join communication_routes cr on cr.id=p.communication_route_id and cr.company_id=p.company_id
   where p.company_id=$1 and p.environment='production' and p.message_family='PRODAT' and p.receiver_ediel_id=$2 order by p.application_reference,p.message_code`,[A.company,x.id])
  const scope={companyId:A.company,actorUserId:APPROVER}
  const steps = async (label: string, actor: string | null) => {
    const pre = await candidates(A.company,actor)
    console.log('PRE',label,JSON.stringify(pre.map(t=>[t.role,t.code,t.codes,t.materialized])))
    const step = await sync(actor ? scope : {})
    console.log('POST',label,JSON.stringify([step.prepared,step.opened,step.failed,step.held]),JSON.stringify(await routeState()))
  }
  await steps('one',APPROVER)
  await steps('two',APPROVER)
  const status=await finish(A.company,paired)
  console.log('LOCAL_RESULT',status.status,JSON.stringify(await routeState()))
  expect(status.status).toBe('live')
  const before=await routeState()
  expect(await switchProof(A.company,x.owner)).toBeNull()
  console.log('OLD',JSON.stringify((await candidates(A.company,null)).map(t=>[t.role,t.code,t.codes])))
  const install=await import('node:fs')
  for(const sql of ['read','write'])await db.exec(install.readFileSync('__tests__/'+sql+'-1173.sql','utf8'))
  console.log('DATA',JSON.stringify(await rows(`select p.message_code,p.route_version,p.own_subaddress,p.receiver_subaddress,p.counterparty_subaddress,p.environment_type,p.is_production_route,p.sender_sub_address,p.production_mode,p.ack_policy,p.ack_mode,st.production_send_lock_enabled,st.first_production_send_approved, p.metadata,cr.auth_config,m.metadata as map from ediel_route_profiles p join communication_routes cr on cr.id=p.communication_route_id join ediel_actor_settings st on st.id=p.actor_setting_id join company_market_party_routes m on m.route_profile_id=p.id where p.company_id=$1 and p.receiver_ediel_id=$2`,[A.company,x.id])))
  await steps('three',null)
  const states=await routeState()
  expect(states.filter(r=>r.message_code==='Z01')).toHaveLength(1)
  expect(states.filter(r=>r.message_code!=='Z03')).toEqual(before)
  expect(states.filter(r=>r.message_code==='Z03')).toEqual([{message_code:'Z03',application_reference:'23-DDQ-PRODAT',ack_mode:'contrl_and_aperak',route_scope:'supplier_switch',production_mode:'live',is_production_ready:true,tls_required:true,encryption_mode:'smime'}])
  expect(await switchProof(A.company,x.owner)).toMatchObject({companyId:A.company,gridOwnerId:x.owner,registryRouteId:x.route,applicationReference:'23-DDQ-PRODAT',ackMode:'contrl_and_aperak'})
  await steps('four',null)
  expect(await routeState()).toEqual(states)
  expect(await switchProof(B.company,x.owner)).toBeNull()
  expect(await rows('select id from tenant_email_outbox union all select id from manual_email_outbox')).toEqual([])
},100_000)
