
it('checks combined case on an existing supplier Z01 for the same recipient before choice of Z03 and Z13', async () => {
  await seed(db,`update platform_actor_routes set auto_send_allowed=false where id='${network(1).route}'`)
  await seed(db, `
    insert into tenant_message_capabilities(company_id,environment,message_family,message_code,direction,is_enabled,valid_from)
    values ('${A.company}','production','PRODAT','Z01','outbound',true,'2026-01-01');
    insert into ediel_message_profiles(id,rule_pack_id,message_code,transaction_subtype,direction,business_process,profile_key,profile,is_enabled)
    select '${uid(7509)}','${PACK}','Z01',coalesce(k->>'subtype',''),'outbound','x','test-z01','{}',true
    from gridex_ediel_readiness.source_editions e cross join lateral jsonb_array_elements(e.catalog) k
    where k->>'family'='PRODAT' and k->>'code'='Z01' and k->>'direction' in ('both','outbound') and k->'senderRoles' ? 'supplier' limit 1`)
  await bothRoles()
  const x = await materialize(2)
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
  if(status.status==='live')await steps('three',null)
  const states=await routeState()
  expect(states.filter(r=>r.message_code==='Z01')).toHaveLength(1)
  expect(states.filter(r=>r.message_code==='Z03')).toHaveLength(0)
  expect(await switchProof(A.company,x.owner)).toBeNull()
  expect(await switchProof(B.company,x.owner)).toBeNull()
  expect(await rows('select id from tenant_email_outbox union all select id from manual_email_outbox')).toEqual([])
},100_000)
