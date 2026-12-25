// r4456: PM.10, NY.63
import { randomUUID } from 'node:crypto'
import { beforeAll, expect, it } from 'vitest'
import { applyForwardMigration, isCaptured } from './helpers/forwardMigration'
import { apply, db, end, parties, query, seed, setupMoveOut, start } from './helpers/z05lkMoveOut'

setupMoveOut(['20270120250000_z05lk_independent_end','20270120250001_z05lk_ack_scope','20270120577001_z05lk_confirmed_window'])

type Party = typeof parties[number]
type Period = Awaited<ReturnType<typeof start>>
const [a,b,c] = parties
const stop = '202706302300'
let acceptedOriginal = ''
const facility = (n: number) => '735998'+String(n).padStart(12,'0')

beforeAll(async () => {
  acceptedOriginal = (await query<{ sql: string }>(`select pg_get_functiondef('gridex_ediel_transport.accepted_source_basis_v1'::regproc) sql`))[0].sql
  // Synthetic provider and bilateral approval records. Both wire parsers,
  // the exact Z08 match, transition, receipt and replay remain native SQL.
  await db.exec(`
    create or replace function gridex_ediel_transport.accepted_source_basis_v1(p_message public.ediel_messages)
    returns jsonb language sql as $$ select '{"accepted":true}'::jsonb where p_message.message_sent_at is not null $$;
    create or replace function gridex_bilateral_prodat.own_source_capability_v1(m public.ediel_messages,wire jsonb,own jsonb)
    returns jsonb language sql as $$
      select jsonb_build_object('owner','immutable-bilateral-prodat-profile-v1','process','closure_request_lk',
        'profileVersionId',op.profile_id,'sourceHash',repeat('a',64),'sourceGrammarHash',repeat('b',64),'objectId',own->>'point')
      from gridex_bilateral_prodat.closure_operations op
      join public.customer_supply_periods p on p.company_id=op.company_id and p.id=op.period_id
      join public.metering_points x on x.company_id=p.company_id and x.id=p.metering_point_id
      where op.company_id=m.company_id and op.environment=m.environment and x.ediel_metering_point_id=own->>'point'
    $$;
    create or replace function gridex_bilateral_prodat.recorded_profile_authority_v1(profile uuid,company uuid)
    returns boolean language sql as $$ select exists(select from gridex_bilateral_prodat.closure_operations op
      where op.company_id=company and op.profile_id=profile) $$;
    create or replace function gridex_bilateral_prodat.require_recorded_outbound_v1(m public.ediel_messages,actor uuid)
    returns void language plpgsql as $$ begin
      if not exists(select from gridex_bilateral_prodat.outbound_operations op where op.message_id=m.id
        and op.company_id=m.company_id and op.actor_user_id=actor and op.payload_hash=m.immutable_payload_hash)
      then raise exception 'fixture_outbound_receipt_missing'; end if;
    end $$;`)
})

async function request(who: Party, p: Period, env = 'test', stopAt = stop) {
  const operation = randomUUID(), profile = randomUUID(), message = randomUUID()
  const li = 'LK'+p.point
  const raw = `UNB+UNOC:3+${who.supplier}:14+54321:14+261101:1200+LK-I++23-DDQ-PRODAT++++1'UNH+M+PRODAT:D:97A:UN:E2SE6A'BGM+Z08+LK+9'NAD+FR+${who.supplier}:160:SVK'NAD+DO+54321:160:SVK'LIN+1++${p.point}:::9'CCI++Z13'CAV+Z23'RFF+LI:${li}'RFF+Z05:TES'NAD+UD+PERSON-A:SE2:260'DTM+93:${stopAt}:203'UNT+13+M'UNZ+1+LK-I'`
  await seed(`insert into gridex_bilateral_prodat.profile_versions(id,company_id,environment,legal_actor_id,dso_actor_id,
    grid_area_code,process,bilateral_agreement_id,consumption_supply_period_id,source_reference,source_sha256,
    legal_decision_reference,registry_version,approved_by,approved_at,valid_from,valid_to)
    values ($1,$2,$3,gen_random_uuid(),gen_random_uuid(),'TES','closure_request_lk',gen_random_uuid(),$4,
      'test',repeat('a',64),'test','1',$5,'2026-01-01','2026-01-01','2028-01-01')`,[profile,who.company,env,p.period,who.actor])
  await seed(`insert into gridex_bilateral_prodat.closure_operations
    (id,company_id,environment,actor_user_id,period_id,profile_id,effective_at,period_binding,supply_basis,profile_binding)
    select $1,$2,$3,$4,p.id,$5,gridex_received_sources.permission_time_v1($6),to_jsonb(p),'{}','{}'
    from customer_supply_periods p where p.id=$7 and p.company_id=$2`,[operation,who.company,env,who.actor,profile,stopAt,p.period])
  await seed(`insert into ediel_messages(id,company_id,environment,direction,message_family,message_code,status,raw_payload,
    message_sent_at,immutable_rendered_at,immutable_payload_hash,created_by,source_operation_id,application_reference,sender_ediel_id,receiver_ediel_id)
    values ($1,$2,$3,'outbound','PRODAT','Z08','sent',$4,'2026-11-01','2026-11-01',encode(sha256(convert_to($4,'UTF8')),'hex'),$5,$6,'23-DDQ-PRODAT',$7,'54321')`,
  [message,who.company,env,raw,who.actor,operation,who.supplier])
  const capability = {objects:[{profileVersionId:profile,lineItemReference:li,objectId:p.point,identityAgency:'9',customerId:p.customer,pointId:p.meter}]}
  await seed(`insert into gridex_bilateral_prodat.outbound_operations
    (message_id,company_id,environment,actor_user_id,payload_hash,capability,creation_txid)
    select id,company_id,environment,created_by,immutable_payload_hash,$2,txid_current() from ediel_messages where id=$1`,
  [message,JSON.stringify(capability)])
  await seed(`insert into gridex_bilateral_prodat.artifacts(id,company_id,environment,selector,scope,scope_hash,source_bytes,
    source_hash,mime_type,source_reference,source_version,receipt_hash,submitted_by)
    values ($1,$2,$3,'{}',jsonb_build_object('sourceGrammarHash',repeat('b',64)),encode(sha256(convert_to($1::uuid::text,'UTF8')),'hex'),'fixture',repeat('a',64),
      'text/plain','test','1',repeat('d',64),$4)`,[operation,who.company,env,who.actor])
  await seed(`insert into gridex_bilateral_prodat.origins(ground_id,company_id,artifact_id,review_id,ground_binding)
    values ($1,$2,$3,gen_random_uuid(),'{}')`,[profile,who.company,operation])
  return { message, operation, li }
}

async function validationFacet(source: string) {
  await seed(`insert into gridex_received_sources.prodat_object_validation_facets(
      assessment_id,company_id,environment,source_message_id,source_payload_hash,facts_text,facts_hash)
    select v.id,v.company_id,v.environment,v.source_message_id,v.source_payload_hash,facts,encode(sha256(convert_to(facts,'UTF8')),'hex')
    from gridex_received_sources.validation_assessments v
    join ediel_messages m on m.id=v.source_message_id and m.company_id=v.company_id
    cross join lateral (select jsonb_build_object(
      'owner','canonical-full-prodat-object-validation-v1','sharedAccepted',true,'coverage','full_canonical_guide_objects_only',
      'objects',jsonb_agg(jsonb_build_object('objectId',o->>'point','identityAgency',o->>'identityAgency',
      'lineItemReference',o->>'li','firstLineIndex',gridex_bilateral_prodat.first_line_index_v1(m.raw_payload,o),
      'disposition','accepted')))::text facts
      from jsonb_array_elements(gridex_received_sources.normal_switch_wire_v1(m.raw_payload)->'objects') o) f
    where m.id=$1`,[source])
}

const changed = (ids: string[]) => query(`select source_end_message_id as source,
    market_end_at at time zone 'Europe/Stockholm' = timestamp '2027-07-01' as midnight
    from customer_supply_periods where id=any($1) and source_end_message_id is not null`,[ids])
const receipts = (source:string) => query(`select operation_id,original_message_id,period_id,source_object->>'point' point
    from gridex_bilateral_prodat.closure_end_receipts where source_message_id=$1`,[source])

it('closes both directions once and records only the requested consumption point', async () => {
  const first = await start(a,facility(2))
  const other = await start(a,facility(1),'production')
  const own = await request(a,first)
  const source = await end(a,[{point:other.point},{point:first.point,li:own.li}])
  await validationFacet(source)
  expect(await apply(a,source)).toMatchObject({applied:true})
  expect(await apply(a,source)).toMatchObject({applied:true,idempotent:true})
  expect(await changed([first.period,other.period])).toEqual([{source,midnight:true},{source,midnight:true}])
  expect(await receipts(source)).toEqual([{operation_id:own.operation,original_message_id:own.message,period_id:first.period,point:first.point}])
  for (let attempt=0;attempt<2;attempt++) {
    await query('select public.ediel_require_prodat_bilateral_positive_source_v1($1,$2)',[a.company,source])
    await query(`select public.ediel_require_recorded_prodat_bilateral_ack_source_v1(company_id,id,
      encode(sha256(convert_to(raw_payload,'UTF8')),'hex')) from ediel_messages where id=$1`,[source])
  }
  expect(await query(`select positive_objects from gridex_bilateral_prodat.source_capability_receipts
    where source_message_id=$1`,[source])).toMatchObject([{positive_objects:[{process:'closure_request_lk',pointId:first.meter}]}])
  expect(await query('select 1 from gridex_received_sources.supply_source_transitions where source_message_id=$1',[source])).toHaveLength(1)
})

it.each(['reference','minute'] as const)('rejects a wrong requested %s without applying the independent sibling', async mismatch => {
  const index = mismatch==='reference' ? 10 : 20
  const first = await start(a,facility(index+2))
  const other = await start(a,facility(index+1),'production')
  const own = await request(a,first)
  const source = await end(a,[{point:other.point},{point:first.point,li:mismatch==='reference'?'OTHER':own.li,
    end:mismatch==='minute'?'202706302301':stop}])
  await expect(apply(a,source)).rejects.toThrow('bilateral_closure_exact_sent_original_required')
  expect(await changed([first.period,other.period])).toEqual([])
  expect(await receipts(source)).toEqual([])
})

it('isolates identical facilities across companies and environments', async () => {
  const target = await start(b,facility(30))
  const same = await start(c,target.point)
  await request(c,same)
  await request(b,target,'production')
  const source = await end(b,[{point:target.point}])
  expect(await apply(b,source)).toMatchObject({applied:true})
  expect(await changed([target.period])).toEqual([{source,midnight:true}])
  expect(await changed([same.period])).toEqual([])
  expect(await receipts(source)).toEqual([])
})

it('does not use the requested period as proof for an unrelated customer identity', async () => {
  const first = await start(a,facility(41))
  const other = await start(a,facility(42),'production')
  const own = await request(a,first)
  const source = await end(a,[{point:first.point,li:own.li},{point:other.point,identity:'PERSON-B'}])
  expect(await apply(a,source)).toMatchObject({applied:false,reason:expect.stringMatching(/^z05_(original_object_mismatch|accepted_relationship_baseline_required)$/)})
  expect(await changed([first.period,other.period])).toEqual([])
  expect(await receipts(source)).toEqual([])
})

it('preserves both separate requests around an independent object on replay', async () => {
  const first = await start(a,facility(51))
  const other = await start(a,facility(52),'production')
  const last = await start(a,facility(53))
  const left = await request(a,first)
  const right = await request(a,last)
  const source = await end(a,[{point:first.point,li:left.li},{point:other.point},{point:last.point,li:right.li}])
  await validationFacet(source)
  expect(await apply(a,source)).toMatchObject({applied:true})
  expect(await apply(a,source)).toMatchObject({applied:true,idempotent:true})
  expect(await changed([first.period,other.period,last.period])).toHaveLength(3)
  const result = await receipts(source)
  expect(result).toHaveLength(2)
  expect(result).toEqual(expect.arrayContaining([
    {operation_id:left.operation,original_message_id:left.message,period_id:first.period,point:first.point},
    {operation_id:right.operation,original_message_id:right.message,period_id:last.period,point:last.point}
  ]))
  await query('select public.ediel_require_prodat_bilateral_positive_source_v1($1,$2)',[a.company,source])
  await query(`select public.ediel_require_recorded_prodat_bilateral_ack_source_v1(company_id,id,
    encode(sha256(convert_to(raw_payload,'UTF8')),'hex')) from ediel_messages where id=$1`,[source])
  // Simulate incomplete historical evidence in the isolated fixture.
  await seed('delete from gridex_bilateral_prodat.closure_end_receipts where operation_id=$1',[left.operation])
  expect(await query('select gridex_bilateral_prodat.recorded_closure_end_current_v1($1,$2) ok',
    [a.company,source])).toEqual([{ok:false}])
})

// r4456: 13.7b, NY.63, PM.10. PostgREST kör en STABLE funktion i en skrivskyddad transaktion.
it('prissätter slutfakturan efter egen Z08LK och Z05LK på det sätt PostgREST anropar läsningen', async () => {
  const p = await start(a,facility(61))
  const own = await request(a,p,'test','202612010000')
  const source = await end(a,[{point:p.point,li:own.li,end:'202612010000'}])
  await validationFacet(source)
  expect(await apply(a,source)).toMatchObject({applied:true})
  const contract = randomUUID(), plan = randomUUID(), version = randomUUID(), price = randomUUID(), underlay = randomUUID()
  await seed(`insert into customer_contracts(id,company_id,customer_id,metering_point_id,status,contract_type,termination_reason,ended_at)
    select $1,company_id,customer_id,metering_point_id,'terminated','variable_hourly','supply_end',end_date from customer_supply_periods where id=$2`,[contract,p.period])
  await seed(`update customer_supply_periods set contract_id=$1,status='ended' where id=$2`,[contract,p.period])
  await seed(`update ediel_messages set immutable_payload_hash=encode(sha256(convert_to(raw_payload,'UTF8')),'hex') where id=any($1)`,[[p.source,source]])
  await seed(`insert into gridex_received_sources.normal_switch_confirmations(source_message_id,period_id,company_id,switch_id,original_message_id,
      original_payload_hash,contract_id,protected_contract_hash,source_object,legal_context,market_start_at,confirmed_period,confirmed_switch)
    select $1,p.id,p.company_id,gen_random_uuid(),$1,repeat('a',64),c.id,gridex_received_sources.production_contract_hash_v1(c),
      t.source_objects->0,'{}',p.market_start_at,'{}','{}'
    from customer_supply_periods p join customer_contracts c on c.id=p.contract_id
    join gridex_received_sources.supply_source_transitions t on t.source_message_id=$1 where p.id=$2`,[p.source,p.period])
  await seed(`insert into gridex_received_sources.normal_supply_activations(period_id,company_id,source_message_id,actor_user_id,previous_period,resulting_period,result)
    values ($1,$2,$3,$4,'{}','{}','{}')`,[p.period,a.company,p.source,a.actor])
  await seed(`insert into price_plan_versions(id,company_id,price_plan_id,version_number,content_sha256,status,locked_at)
    values ($1,$2,$3,1,repeat('b',64),'published','2026-01-01')`,[version,a.company,plan])
  await seed(`insert into contract_price_snapshots(id,company_id,contract_id,price_plan_version_id,snapshot_hash,snapshot_json)
    values ($1,$2,$3,$4,repeat('c',64),'{"interval_resolution":"hourly"}')`,[price,a.company,contract,version])
  const span = ['2026-10-31T23:00:00Z','2026-11-30T23:00:00Z']
  await seed(`insert into billing_underlays(id,company_id,customer_id,metering_point_id,contract_id,supply_period_id,contract_price_snapshot_id,
      pricing_snapshot_id,pricing_snapshot,price_plan_version_id,total_kwh,energy_direction,underlay_year,underlay_month,price_area,payload)
    values ($1,$2,$3,$4,$5,$6,$7,$7,'{"interval_resolution":"hourly"}',$8,1,'consumption',2026,11,'SE3',
      jsonb_build_object('billing_period_start_instant',$9::text,'billing_period_end_instant',$10::text))`,
  [underlay,a.company,a.customer,p.meter,contract,p.period,price,version,...span])
  await seed(`insert into gridex_billing_source.underlay_bindings(underlay_id,company_id,source_basis,source_basis_hash,exact_total_kwh)
    select $1,p.company_id,basis,encode(sha256(convert_to(basis::text,'UTF8')),'hex'),1 from customer_supply_periods p
    cross join lateral (select jsonb_build_object('energyDirection','consumption','contractId',$2::text,'contractStatus','terminated',
      'start',$4::text,'end',$5::text,'priceVersionHash',repeat('b',64),
      'price',jsonb_build_object('id',$6::text,'snapshot_json','{"interval_resolution":"hourly"}'::jsonb),
      'supply',jsonb_build_object('qualified',true,'activated',true,'initialSourceMessageId',p.source_message_id,
        'currentSourceMessageId',p.source_end_message_id,'marketStateVersion',p.market_state_version)) basis) b
    where p.id=$3`,[underlay,contract,p.period,...span,price])

  // Som PostgREST: funktionens egen klass avgör om transaktionen är skrivskyddad.
  const read = (name = 'public.gridex_read_interval_pricing_snapshot_v1') => db.transaction(async tx => {
    const [{ stable }] = (await tx.query<{ stable: boolean }>(`select provolatile<>'v' stable from pg_proc where oid=$1::regproc`,[name])).rows
    if (name.startsWith('public.')) await tx.exec('set local role service_role')
    if (stable) await tx.exec('set transaction read only')
    return (await tx.query<{ r: { receipt: Record<string, unknown> } }>(`select ${name}($1,$2,$3,$4,'SE3','hourly',$5) r`,
      [a.company,underlay,...span,JSON.stringify((await tx.query<{ u: unknown }>('select to_jsonb(u) u from public.billing_underlays u where id=$1',[underlay])).rows[0].u)])).rows[0].r
  })
  const approved = (await query<{ sql: string }>(`select pg_get_functiondef('gridex_ediel_transport.accepted_source_basis_v1'::regproc) sql`))[0].sql
  try {
    // Den riktiga prövningen av det sända originalet, med sitt lås. Så här gick det före rättningen.
    await db.exec(acceptedOriginal)
    // Finns rättningen redan i bilden är den tidigare funktionen den inre läsningen, som prövas direkt efter.
    if (!isCaptured('20270120577102_interval_pricing_locked_read.sql')) await expect(read()).rejects.toMatchObject({ code: '25006' })
    await applyForwardMigration(db,'20270120577102_interval_pricing_locked_read')
    await expect(read('gridex_billing_source.read_interval_pricing_snapshot_v1')).rejects.toMatchObject({ code: '25006' })
    // Provet saknar leverantörens kvitto. Den riktiga prövningen når ändå förbi låset och nekar av rätt skäl.
    await expect(read()).rejects.not.toMatchObject({ code: '25006' })
  } finally { await db.exec(approved) }
  expect((await read()).receipt).toMatchObject({ company_id: a.company, billing_underlay_id: underlay })
  expect(await query(`select r.rolname from pg_roles r where r.rolname in ('anon','authenticated','service_role')
    and has_function_privilege(r.rolname,'gridex_billing_source.read_interval_pricing_snapshot_v1(uuid,uuid,timestamptz,timestamptz,text,text,jsonb)','execute')`)).toEqual([])
  expect(await query(`select r.rolname from pg_roles r where r.rolname in ('anon','authenticated','service_role')
    and has_function_privilege(r.rolname,'public.gridex_read_interval_pricing_snapshot_v1(uuid,uuid,timestamptz,timestamptz,text,text,jsonb)','execute')`)).toEqual([{ rolname: 'service_role' }])
}, 120_000)
