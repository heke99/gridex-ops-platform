import { tableDdl } from './helpers/canonicalPgliteSchema'
import { firstIde, secondIde, rejectedIde, mixedResult, installMixed, mixedWire } from './helpers/e66MixedEvidenceFixture'
import { incoming, installSync, routine, otherSource, runSync, seedReply } from './helpers/e66RequestSyncFixture'
import { createHash } from 'node:crypto'
import { readFileSync } from 'node:fs'
import { PGlite } from '@electric-sql/pglite'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { buildUtiltsOutboundDraft } from '@/lib/ediel/utilts'
import { matchesSentE73Reply } from '@/lib/ediel/utilts/e73ReplyBinding'
import { energyHandoffMessage } from './helpers/utiltsObservationHandoff'
import { recountEdifactUnt } from './helpers/recountEdifactUnt'

// T §5.2.4, U F311 and F509. Exercise the SQL period read and the actual
// E73 renderer. Only the actor and accepted-owner stores are synthetic.
const db = new PGlite()
const company = '10000000-0000-4000-8000-000000000001'
const request = '20000000-0000-4000-8000-000000000002'
const actor = '30000000-0000-4000-8000-000000000003'
const source = '40000000-0000-4000-8000-000000000004'
const point = '735999260731000007'
const sql = (name: string) => readFileSync('supabase/migrations/' + name + '.sql', 'utf8')
function definition(name: string, start: string, end: string) {
  const script = sql(name)
  const i = script.indexOf(start), j = script.indexOf(end, i)
  if (i < 0 || j < 0) throw new Error('Missing fixture dependency ' + name)
  return script.slice(i, j + end.length)
}
beforeAll(async () => {
  await db.exec(`
    CREATE ROLE service_role;
    CREATE ROLE anon;
    CREATE ROLE authenticated;
    CREATE SCHEMA gridex_utilts_binding;
    -- This isolated SQL fixture observes the required rebuild calls.
    -- The wire ledger itself is tested separately in the native suite.
    CREATE SCHEMA gridex_ediel_wire_namespace;
    CREATE TABLE gridex_ediel_wire_namespace.calls (id integer);
    CREATE FUNCTION gridex_ediel_wire_namespace.inspect_legacy_v1() RETURNS integer
      LANGUAGE sql AS $$ INSERT INTO gridex_ediel_wire_namespace.calls VALUES (1) RETURNING id $$;
    CREATE SCHEMA gridex_ack_authority;
    CREATE SCHEMA gridex_received_sources;
    CREATE SCHEMA gridex_ediel_outbound_owner;
    CREATE TABLE grid_owner_data_requests(id uuid,company_id uuid,metering_point_id uuid,customer_id uuid,request_scope text);
    CREATE TABLE metering_points(id uuid,company_id uuid,customer_id uuid,normalized_metering_point_id text);
    CREATE TABLE ediel_messages(id uuid,company_id uuid,grid_owner_data_request_id uuid,metering_point_id uuid,
      customer_id uuid,environment text,direction text,message_family text,message_standard text,message_code text,
      status text,message_sent_at timestamptz,raw_payload text,immutable_payload_hash text);
    INSERT INTO grid_owner_data_requests VALUES ('${request}','${company}','${pointId}',null,'meter_values');
    INSERT INTO metering_points VALUES ('${pointId}','${company}',null,'${point}');
    CREATE FUNCTION gridex_actor_has_company_permission(uuid,uuid,text) RETURNS boolean LANGUAGE sql AS
      $$ SELECT $1='${actor}' AND $2='${company}' AND $3='metering.write' $$;
    CREATE FUNCTION gridex_ediel_outbound_owner.require_v1(uuid,uuid) RETURNS jsonb LANGUAGE plpgsql AS
      $$ BEGIN IF $1<>'${company}' OR $2<>'${source}' THEN RAISE EXCEPTION 'fixture_owner'; END IF;
        RETURN jsonb_build_object('rulePackId',$1,'messageProfileId',$2,'version','fixture','sourceHash',repeat('1',64)); END $$;
    CREATE FUNCTION gridex_received_sources.sent_source_is_current_v1(ediel_messages) RETURNS boolean LANGUAGE sql AS
      $$ SELECT $1.immutable_payload_hash=encode(sha256(convert_to($1.raw_payload,'UTF8')),'hex') $$;
  `)
  await db.exec(definition('20261123204302_e66_accumulate_wire_segments_once',
    'CREATE OR REPLACE FUNCTION gridex_utilts_binding.wire_tokens_v1', 'END $_$;'))
  await db.exec(definition('20260930202616_ediel_native_aperak_own_erc_scope',
    'CREATE OR REPLACE FUNCTION gridex_ack_authority.wire_v1', 'END $$;'))
  await db.exec(definition('20260928215000_utilts_late_172_physical_ide_fence',
    'CREATE OR REPLACE FUNCTION gridex_utilts_binding.supported_point_v1', 'END $$;'))
  await db.exec(definition('20261123210700_register_ediel_e66_request_history',
    'CREATE FUNCTION gridex_utilts_binding.e73_request_wire_range_v1', 'REVOKE ALL ON FUNCTION gridex_utilts_binding.e73_sent_request_range_v1(uuid,uuid,text)\nFROM PUBLIC,anon,authenticated,service_role;'))
  await db.exec(sql('20261123215200_match_e66_to_sent_e73_period'))
  await db.exec(sql('20261216000714_ediel_e73_e66_role_proof'))
  await db.exec(sql('20261216000719_ediel_e73_interval_profile'))
}, 30000)
afterAll(async () => { await db.close() })
const pointId = '50000000-0000-4000-8000-000000000005'
const hash = (raw: string) => createHash('sha256').update(raw).digest('hex')
async function draft(environment: 'production' | 'test', applicationReference: string,halfHour=false) {
  const built = await buildUtiltsOutboundDraft({
    code:'E73', environment, applicationReference, senderEdielId:'11111', receiverEdielId:'22222',
    externalReference:'REQ', transactionReference:'REF',
    payload:{legalSenderEdielId:'21660',legalReceiverEdielId:'91100',meterPointId:point,gridAreaId:'TES',
      periodStart:'2026-07-01T00:00:00+01:00',periodEnd:halfHour?'2026-07-01T00:30:00+01:00':'2026-08-01T00:00:00+01:00',requestedMessageCode:'E66'},
  })
  return built.rawPayload!
}

async function insert(raw: string, env: string, digest = hash(raw)) {
  await db.exec('DELETE FROM ediel_messages')
  await db.query(`INSERT INTO ediel_messages VALUES ($1,$2,$3,$4,null,$5,'outbound','UTILTS','edifact','E73','sent',now(),$6,$7)`,
    [source, company, request, pointId, env, raw, digest])
}
async function period(env: string, who = actor, tenant = company) {
  await db.exec('SET ROLE service_role')
  try {
    const { rows } = await db.query<{proof: Record<string,unknown> | null}>(
      'SELECT public.gridex_read_sent_e73_period_v1($1,$2,$3,$4) AS proof', [tenant, request, env, who])
    return rows[0].proof
  } finally { await db.exec('RESET ROLE') }
}
for (const env of ['test','production'] as const) for (const role of ['DDQ','DGI']) for (const series of ['S','T']) {
  it('E73 period, parties and original for ' + env + ' ' + role + ' ' + series, async () => {
    const applicationReference = '23-' + role + '-E66-' + series
    const raw = await draft(env, applicationReference)
    await insert(raw, env)
    const parties = await db.query<{proof: unknown}>(
      'SELECT gridex_utilts_binding.e73_reply_parties_v1($1,$2) AS proof', [raw,env])
    expect(parties.rows[0].proof).toEqual({applicationReference,role,legalSender:'21660',legalReceiver:'91100'})
    const result = await period(env)
    expect(result?.replyBinding).toEqual({companyId:company, environment:env, requestId:request, sourceId:source,
      sourceHash:hash(raw), applicationReference, role, legalSender:'21660', legalReceiver:'91100'})
    expect(new Date(String(result?.requestedFrom)).toISOString()).toBe('2026-06-30T23:00:00.000Z')
    expect(new Date(String(result?.requestedUntil)).toISOString()).toBe('2026-07-31T23:00:00.000Z')
    expect(await period(env === 'test' ? 'production' : 'test')).toBeNull()
  })
}

for (const env of ['test','production'] as const) for (const role of ['DDQ','DGI']) {
  it('keeps UNB test indicator and legal role independent of the profile for '+env+' '+role, async()=>{
    const app='23-'+role+'-E66-'+(env==='test'?'S':'T')
    const raw=await draft(env,app)
    const range=async(wire:string,environment:string,object=point)=>(await db.query<{ok:boolean}>(
      'SELECT gridex_utilts_binding.e73_request_wire_range_v1($1,$2,$3) IS NOT NULL AS ok',
      [wire,environment,object])).rows[0].ok
    expect(await range(raw,env)).toBe(true)
    expect(await range(raw,env==='test'?'production':'test')).toBe(false)
    expect(await range(raw,env,'735999260731000014')).toBe(false)
    expect(await range(raw.replace('NAD+'+role,'NAD+'+(role==='DDQ'?'DGI':'DDQ')),env)).toBe(false)
    expect(await range(raw.replace(app,app.slice(0,-1)+'X'),env)).toBe(false)
    expect(await range(raw.replace('RFF+E66','RFF+S02'),env)).toBe(false)
  })
}

for(const [from,to] of [
  ['RFF+E66',"RFF+S02'RFF+E66"],['RFF+E66',"RFF+E66'RFF+S02"],['RFF+E66','RFF+E66+EXTRA'],
  [":719'",":719+EXTRA'"],[":406'",":406+EXTRA'"],
] as const) it('rejects ambiguous E73 interval evidence '+to,async()=>{
  const raw=await draft('production','23-DGI-E66-T')
  expect(raw).toContain(from)
  await insert(recountEdifactUnt(raw.replace(from,to)),'production')
  expect(await period('production')).toBeNull()
})

it('rejects ambiguous sent originals before picking a matching role or customer', async () => {
  const raw = await draft('test','23-DDQ-E66-T')
  await insert(raw,'test')
  await db.exec('INSERT INTO ediel_messages SELECT * FROM ediel_messages')
  expect(await period('test')).toBeNull()
  await insert(raw,'test',hash(raw+'changed'))
  expect(await period('test')).toBeNull()
  await insert(raw,'test')
  await db.exec("UPDATE ediel_messages SET status='queued'")
  expect(await period('test')).toBeNull()
})

it('preserves service, permission, tenant and request scope', async () => {
  await insert(await draft('test','23-DDQ-E66-T'),'test')
  await expect(period('test',source)).rejects.toThrow('ediel_sent_e73_period_forbidden')
  await expect(period('test',actor,source)).rejects.toThrow('ediel_sent_e73_period_forbidden')
  await expect(period('other')).rejects.toThrow('ediel_sent_e73_period_invalid_scope')
  await db.exec('SET ROLE authenticated')
  try {
    await expect(db.query('SELECT public.gridex_read_sent_e73_period_v1($1,$2,$3,$4)',
      [company, request, 'test', actor])).rejects.toThrow(/permission denied/)
  } finally { await db.exec('RESET ROLE') }
  await db.exec("UPDATE ediel_messages SET customer_id='"+actor+"'")
  expect(await period('test')).toBeNull()
})

for (const [from,to] of [
  ['NAD+DDQ','NAD+DGI'], ['NAD+DDQ','NAD+DDQ+21660:SVK:260'], ['NAD+DDQ',"NAD+DDQ'NAD+DDQ"],
  ['NAD+MS+21660:SVK:260','NAD+MS+21660:SVK:305'], ['NAD+MR+91100','NAD+MR+9110'],
  ['23-DDQ-E66-T','23-DDQ-E66-T:ALT'], ['RFF+E66','RFF+S02'],
]) it('refuses unsupported E73 header or type ' + to, async () => {
  const raw = await draft('test','23-DDQ-E66-T')
  const altered = recountEdifactUnt(raw.replace(from,to))
  expect(altered).not.toEqual(raw)
  await insert(altered,'test')
  expect(await period('test')).toBeNull()
})

for (const role of ['DDQ','DGI']) it('matches E66 to the SQL proof behind an agent for '+role, async () => {
  const app = '23-'+role+'-E66-T'
  await insert(await draft('test',app),'test')
  const proof = (await period('test'))?.replyBinding as Record<string,unknown>
  const message = energyHandoffMessage('2026-10-21',company)
  const raw = message.raw_payload!.replace('23-DDQ-E66-T++1\'',app+"++1++1'")
    .replace('NAD+DDQ','NAD+'+role).replace('91100:ZZ+21660:ZZ','22222:ZZ+11111:ZZ')
    .replace('E88::260',role==='DGI'?'E23::260':'E88::260')
  const reply = {...message,raw_payload:raw,application_reference:app}
  expect(matchesSentE73Reply(reply,request,proof)).toBe(true)
  expect(matchesSentE73Reply(reply,request,undefined)).toBe(false)
  expect(matchesSentE73Reply(reply,source,proof)).toBe(false)
  expect(matchesSentE73Reply({...reply,company_id:actor},request,proof)).toBe(false)
  expect(matchesSentE73Reply({...reply,environment:'production'},request,proof)).toBe(false)
  expect(matchesSentE73Reply({...reply,application_reference:app.slice(0,-1)+'S'},request,proof)).toBe(false)
  for (const change of [{sourceHash:'bad'}, {sourceId:''}, {applicationReference:app.slice(0,-1)+'S'},
    {role:role==='DDQ'?'DGI':'DDQ'}, {legalSender:'11111'}, {legalReceiver:'22222'}])
    expect(matchesSentE73Reply(reply,request,{...proof,...change})).toBe(false)

  for (const [from,to] of [
    ['NAD+'+role,"NAD+"+role+" "], ['NAD+MS+91100:SVK:260','NAD+MS+91100:SVK:260 '],
    ['NAD+MR+21660:SVK:260','NAD+MR+21660:SVK:260 '],
    ['NAD+MS+91100','NAD+MS+22222'], ['NAD+MR+21660','NAD+MR+11111'], ['NAD+MS+91100','NAD+MR+91100'],
    ['NAD+'+role,'NAD+'+(role==='DDQ'?'DGI':'DDQ')], ['NAD+'+role,'NAD+'+role+'+12345:SVK:260'],
    ['NAD+'+role,"NAD+DDQ'NAD+DGI"], [app,app.slice(0,-1)+'S'], ['BGM+E66','BGM+E73'],
    ['++1++1\'', "++1'"], ['SEQ++1',"NAD+"+role+"'SEQ++1"],
  ]) {
    const changed = recountEdifactUnt(raw.replace(from,to))
    expect(changed).not.toEqual(raw)
    expect(matchesSentE73Reply({...reply,raw_payload:changed},request,proof)).toBe(false)
  }
  expect(matchesSentE73Reply({...reply,raw_payload:raw+raw},request,proof)).toBe(false)
})

function indicator(raw: string, value: string) {
  return raw.replace(/UNB[^']+/, unb => {
    const fields = unb.split('+')
    expect(fields[7]).toContain('23-DDQ-E66-')
    while (fields.length < 11) fields.push('')
    return [...fields.slice(0, 11), value].join('+')
  })
}

for (const [env, flag] of [['test','1:ALT'], ['test','1 '], ['test','1+2'],
  ['production','2'], ['production','0'], ['production',':']] as const) {
  it('refuses E73 UNB/0035 ' + JSON.stringify(flag) + ' for ' + env, async () => {
    const raw = await draft(env,'23-DDQ-E66-'+(env === 'test' ? 'T' : 'S'))
    const altered = indicator(raw, flag)
    expect(altered).not.toEqual(raw)
    await insert(altered,env)
    expect(await period(env)).toBeNull()
  })
}

it('does not use E73 NAD before BGM as SG2', async () => {
  const raw = await draft('test','23-DDQ-E66-T')
  const nad = raw.match(/NAD[^']+'/g)!
  expect(nad).toHaveLength(3)
  const altered = raw.replace(/NAD[^']+'/g,'').replace('BGM+',nad.join('')+'BGM+')
  expect(altered).not.toEqual(raw)
  await insert(altered,'test')
  expect(await period('test')).toBeNull()
})

for (const env of ['test','production'] as const) it('checks original E66 UNB/0035 for '+env, async () => {
  const app = '23-DDQ-E66-'+(env === 'test' ? 'T' : 'S')
  await insert(await draft(env,app),env)
  const proof = (await period(env))?.replyBinding
  const msg = energyHandoffMessage('2026-10-21',company)
  const raw = msg.raw_payload!.replace("23-DDQ-E66-T++1'",app+"++1++1'")
  const accepts = (flag: string) => matchesSentE73Reply({...msg, environment:env,
    application_reference:app,raw_payload:indicator(raw, flag)},request,proof)
  expect(accepts(env === 'test' ? '1' : '')).toBe(true)
  for (const flag of ['0','2','1:ALT','1 ','1+2',':',env === 'test' ? '' : '1'])
    expect(accepts(flag), JSON.stringify(flag)).toBe(false)
})

async function withSync(requested:string, reply:string, check:()=>Promise<void>,mixed?:{reverse:boolean}) {
  await db.exec('BEGIN')
  try {
    await insert(await draft('test','23-'+requested+'-E66-T',!!mixed),'test')
    const raw = energyHandoffMessage('2026-10-21',company).raw_payload!
      .replace("23-DDQ-E66-T++1'","23-"+reply+"-E66-T++1++1'")
      .replace('NAD+DDQ','NAD+'+reply).replace('91100:ZZ+21660:ZZ','22222:ZZ+11111:ZZ')
      .replace('E88::260',reply==='DGI'?'E23::260':'E88::260')
      .replace('NAD+MS', "RFF+ACW:REF'NAD+MS")
    await seedReply(db,mixed?mixedWire(raw,mixed.reverse):recountEdifactUnt(raw),reply,actor)
    await check()
  } finally { await db.exec('ROLLBACK') }
}
async function requestState() {
  const {rows} = await db.query(`SELECT q.status AS request,o.status AS outbound,
    q.response_payload IS NOT NULL AS response,o.acknowledged_at IS NOT NULL AS acknowledged,
    (SELECT count(*)::int FROM outbound_dispatch_events) AS events,
    (SELECT count(*)::int FROM gridex_e66_request_retry.terminal_handoffs) AS handoffs
    FROM grid_owner_data_requests q JOIN outbound_requests o ON q.id=o.source_id`)
  return rows[0]
}
const untouched = {request:'sent',outbound:'sent',response:false,acknowledged:false,events:0,handoffs:0}
const received = {request:'received',outbound:'acknowledged',response:true,acknowledged:true,events:1,handoffs:0}
const sync = (retry=false) => runSync(db,actor,company,request,retry)
let syncInstalled = false
async function setupSync() {
  if (syncInstalled) return
  await installSync(db,actor,company)
  await db.exec(`CREATE SCHEMA gridex_ediel_responses;
    ALTER TABLE metering_points ADD product_direction text, ADD measurement_type text;
    ${routine('gridex_ediel_responses.agent_at_receipt_v1')}
    ${routine('gridex_utilts_binding.e66_business_coverage_v1')}`)
  await db.exec(sql('20261216000715_ediel_e66_sync_party_binding'))
  expect((await db.query('SELECT * FROM gridex_ediel_wire_namespace.calls')).rows).toHaveLength(1)
  syncInstalled = true
}
describe('request status and acknowledgement',()=>{
  beforeAll(setupSync)
  for (const requested of ['DDQ','DGI']) for (const reply of ['DDQ','DGI']) {
    it('E66 SQL sync '+requested+' to '+reply, async () => withSync(requested,reply,async()=>{
      if (reply!==requested) {
        await expect(sync()).rejects.toThrow('e66_current_request_reply_binding_invalid')
        expect(await requestState()).toEqual(untouched)
        return
      }
      await expect(sync()).resolves.toMatchObject({status:'received'})
      expect(await requestState()).toEqual(received)
      await expect(sync()).resolves.toMatchObject({status:'received'})
      expect(await requestState()).toEqual(received)
    }))
  }

  it('holds a resumed wrong-role command without a terminal handoff',async()=>withSync('DGI','DDQ',async()=>{
    await expect(sync(true)).resolves.toEqual({sourceId:incoming,status:'held',reason:'reply_binding_invalid'})
    expect(await requestState()).toEqual(untouched)
  }))
  it('keeps a valid resumed command and produces one handoff',async()=>withSync('DDQ','DDQ',async()=>{
    await expect(sync(true)).resolves.toMatchObject({sourceId:incoming,status:'received'})
    expect(await requestState()).toEqual({...received,handoffs:1})
  }))

  async function rewriteOriginal(from:string, to:string, id=incoming) {
    const {rows} = await db.query<{raw_payload:string}>('SELECT raw_payload FROM ediel_messages WHERE id=$1',[id])
    const changed = recountEdifactUnt(rows[0].raw_payload.replace(from,to))
    expect(changed).not.toEqual(rows[0].raw_payload)
    await db.query("UPDATE ediel_messages SET raw_payload=$1,immutable_payload_hash=encode(sha256(convert_to($1,'UTF8')),'hex') WHERE id=$2",[changed,id])
  }
  async function bindingHeld() {
    const decision = await sync().catch(e=>e.message)
    expect(await requestState()).toEqual(untouched)
    expect(decision).toBe('e66_current_request_reply_binding_invalid')
  }
  for (const [from,to] of [
    ['NAD+MS+91100','NAD+MS+22222'],['NAD+MR+21660','NAD+MR+11111'],['NAD+DDQ','NAD+DGI'],
    ['NAD+DDQ','NAD+DDQ '],['NAD+MS+91100:SVK:260','NAD+MS+91100:SVK:305'],
    ['23-DDQ-E66-T','23-DDQ-E66-S'],['23-DDQ-E66-T','23-DDQ-E66-T:ALT'],
    ["++1++1'","++1++1:X'"],['ACW:REF','ACW:OTHER'],['ACW:REF',"ACW:REF'RFF+ACW:OTHER"],
  ]) it('E66 SQL sync holds changed original '+to,async()=>withSync('DDQ','DDQ',async()=>{
    await rewriteOriginal(from,to)
    await bindingHeld()
  }))

  for (const [label,statement] of [
    ['missing period',"UPDATE ediel_messages SET status='queued' WHERE direction='outbound'"],
    ['changed source hash',"UPDATE ediel_messages SET immutable_payload_hash=repeat('0',64) WHERE direction='inbound'"],
    ['changed original request hash',"UPDATE ediel_messages SET immutable_payload_hash=repeat('0',64) WHERE direction='outbound'"],
    ['ambiguous originals',"INSERT INTO ediel_messages SELECT * FROM ediel_messages WHERE direction='outbound'"],
    ['other tenant context',"UPDATE fixture_roles SET company_id=id"],
    ['other environment context',"UPDATE fixture_roles SET environment='production'"],
    ['other active role',`UPDATE fixture_roles SET ctx=ctx||'{"actorRole":"energy_service_company"}'`],
    ['other active actor',`UPDATE fixture_roles SET ctx=ctx||'{"legalEdielId":"11111"}'`],
    ['context reference',`UPDATE fixture_roles SET ctx=ctx||'{"applicationReference":"23-DDQ-E66-S"}'`],
    ['partial coverage without period',"UPDATE metering_values SET period_end='2026-07-14 23:00Z'; DELETE FROM ediel_messages WHERE direction='outbound'"],
  ]) it('E66 SQL sync holds '+label,async()=>withSync('DDQ','DDQ',async()=>{
    await db.exec(statement)
    await bindingHeld()
  }))

  for (const retry of [false,true]) {
    it('requires the ACW on the exact E73 despite three hints on '+(retry?'retry':'sync'),async()=>withSync('DDQ','DDQ',async()=>{
      await rewriteOriginal('ACW:REF','ACW:ALIAS')
      await db.exec(`
        UPDATE grid_owner_data_requests SET external_reference='ALIAS';
        INSERT INTO ediel_messages SELECT (jsonb_populate_record(null::ediel_messages,
          to_jsonb(m)||jsonb_build_object('id',gen_random_uuid(),'customer_id',gen_random_uuid()))).*
          FROM ediel_messages m CROSS JOIN generate_series(1,2) WHERE m.direction='outbound';
      `)
      if (!retry) return bindingHeld()
      await expect(sync(true)).resolves.toMatchObject({status:'held',reason:'reply_binding_invalid'})
      expect(await requestState()).toEqual(untouched)
    }))
  }
  it('accepts a header ACW referring to the original BGM',async()=>withSync('DDQ','DDQ',async()=>{
    await rewriteOriginal('ACW:REF','ACW:REQ')
    await expect(sync()).resolves.toMatchObject({status:'received'})
    expect(await requestState()).toEqual(received)
  }))

  it('keeps three hints ambiguous for every caller even when they share a request ID',async()=>withSync('DDQ','DDQ',async()=>{
    await db.exec(`
      INSERT INTO ediel_messages SELECT (jsonb_populate_record(null::ediel_messages,
        to_jsonb(m)||jsonb_build_object('id',gen_random_uuid(),'customer_id',gen_random_uuid()))).*
        FROM ediel_messages m CROSS JOIN generate_series(1,2) WHERE m.direction='outbound';
      SET LOCAL ROLE service_role;
    `)
    const {rows}=await db.query("SELECT cardinality(public.gridex_match_e66_to_sent_e73_reference_v1($1,'test',$2,'REF')) AS n",[company,actor])
    await db.exec('RESET ROLE')
    expect(rows).toEqual([{n:3}])
    await bindingHeld()
  }))

  it('requires wire evidence even if the request lookup returns a single ID',async()=>withSync('DDQ','DDQ',async()=>{
    await rewriteOriginal('ACW:REF','ACW:ALIAS')
    await db.exec(`CREATE OR REPLACE FUNCTION public.gridex_match_e66_to_sent_e73_reference_v1(
      p_company_id uuid,p_environment text,p_actor_user_id uuid,p_reference text) RETURNS uuid[]
      LANGUAGE sql AS $$SELECT ARRAY['${request}'::uuid]$$;`)
    await bindingHeld()
  }))

  async function addContributor(primary:boolean) {
    await db.exec(`
      INSERT INTO ediel_messages SELECT (jsonb_populate_record(null::ediel_messages,
        to_jsonb(m)||jsonb_build_object('id','${otherSource}'))).* FROM ediel_messages m WHERE id='${incoming}';
      INSERT INTO fixture_roles SELECT '${otherSource}',company_id,environment,ctx FROM fixture_roles WHERE id='${incoming}';
      ${primary
        ? "UPDATE metering_values SET source_ediel_message_id='"+otherSource+"'"
        : "INSERT INTO metering_value_sources SELECT '"+otherSource+"',company_id,metering_value_id,'"+otherSource+"',normalized_metering_value_id,source_transaction_reference,source_type FROM metering_value_sources"}
    `)
  }
  for (const primary of [true,false]) {
    it('E66 SQL sync verifies a contributing '+(primary?'primary':'linked reply'),async()=>withSync('DDQ','DDQ',async()=>{
      await addContributor(primary)
      await rewriteOriginal('NAD+MS+91100','NAD+MS+22222',otherSource)
      await bindingHeld()
    }))
  }
  it('E66 SQL sync still acknowledges legitimate partial coverage',async()=>withSync('DDQ','DDQ',async()=>{
    await db.exec("UPDATE metering_values SET period_end='2026-07-14 23:00Z'")
    await expect(sync()).resolves.toMatchObject({status:'partial'})
    expect(await requestState()).toEqual({...received,request:'sent'})
  }))
  it('E66 SQL sync preserves cancellation and replacement without request effects',async()=>withSync('DDQ','DGI',async()=>{
    await db.exec("UPDATE grid_owner_data_requests SET status='cancelled'")
    await expect(sync()).resolves.toEqual({status:'cancelled'})
    expect(await requestState()).toEqual({...untouched,request:'cancelled'})
    await db.exec("UPDATE grid_owner_data_requests SET status='sent'; UPDATE metering_values SET is_current=false")
    await expect(sync()).resolves.toEqual({status:'replaced'})
    expect(await requestState()).toEqual(untouched)
  }))

  for (const [label,statement] of [
    ['disabled profile','UPDATE tenant_ediel_profiles SET is_enabled=false'],
    ['expired role',"UPDATE tenant_actor_roles SET valid_to='2020-02-01'"],
    ['expired agent',"UPDATE tenant_counterparty_relations SET valid_to='2020-02-01'"],
    ['endpoint changed',"UPDATE platform_actor_identifiers SET identifier_value='33333'"],
    ['grant withdrawn','UPDATE fixture_grants SET allowed=false'],
    ['wrong grant transaction',"UPDATE fixture_grants SET tx='OTHER'"],
    ['other dispatch',"UPDATE outbound_requests SET id=company_id"],
    ['primary outside tenant',"UPDATE metering_values SET source_ediel_message_id=company_id"],
  ]) it('E66 SQL sync holds DGI on '+label,async()=>withSync('DGI','DGI',async()=>{
    await db.exec(statement)
    await bindingHeld()
    await expect(sync(true)).resolves.toMatchObject({status:'held',reason:'reply_binding_invalid'})
    expect(await requestState()).toEqual(untouched)
  }))

  it('E66 SQL sync preserves the role check when history exceeds its cap',async()=>withSync('DDQ','DDQ',async()=>{
    await db.exec(`CREATE OR REPLACE FUNCTION public.gridex_read_e66_request_response_history_v1(
      p_company_id uuid,p_request_id uuid,p_environment text,p_limit integer DEFAULT 100) RETURNS jsonb
      LANGUAGE plpgsql AS $$BEGIN RAISE EXCEPTION 'e66_request_history_capacity' USING ERRCODE='54000'; END $$;`)
    await addContributor(false)
    await rewriteOriginal('NAD+DDQ','NAD+DGI',otherSource)
    await bindingHeld()
  }))

  it('E66 SQL sync requires the current actor, tenant and service role',async()=>withSync('DDQ','DDQ',async()=>{
    await expect(runSync(db,otherSource,company,request)).rejects.toThrow('e66_current_request_bound_actor_required')
    await expect(runSync(db,actor,otherSource,request)).rejects.toThrow('e66_current_request_bound_actor_required')
    const {rows}=await db.query(`SELECT
      has_function_privilege('authenticated','public.gridex_sync_current_e66_request_v1(uuid,uuid,uuid,uuid,uuid[],jsonb)','EXECUTE') AS app,
      has_function_privilege('service_role','gridex_utilts_binding.e66_reply_reference_v1(text,text,jsonb)','EXECUTE') AS wire,
      has_function_privilege('service_role','gridex_utilts_binding.e66_sync_sources_match_v1(public.grid_owner_data_requests,text,uuid,uuid,uuid,uuid[])','EXECUTE') AS helper`)
    expect(rows).toEqual([{app:false,wire:false,helper:false}])
    expect(await requestState()).toEqual(untouched)
  }))

  it('E66 SQL sync refuses drift in the original receiver endpoint even with a valid local profile',async()=>withSync('DDQ','DDQ',async()=>{
    await rewriteOriginal('11111:ZZ','55555:ZZ')
    await bindingHeld()
  }))

  it('E66 SQL sync keeps a separate company out of the decision',async()=>withSync('DDQ','DDQ',async()=>{
    await db.exec(`INSERT INTO tenant_ediel_profiles SELECT id,id,environment,market,is_enabled,valid_from,valid_to FROM tenant_ediel_profiles;
      INSERT INTO tenant_actor_roles SELECT '${otherSource}',environment,role_code,actor_id,valid_from,valid_to FROM tenant_actor_roles;`)
    await expect(sync()).resolves.toMatchObject({status:'received'})
    expect(await requestState()).toEqual(received)
  }))

  // 20270103110000: an endpoint may be shared, but the principal must own a relation.
  it.each([true,false])('E66 SQL sync at a shared endpoint with own authority %s',async own=>withSync('DDQ','DDQ',async()=>{
    await db.exec(`INSERT INTO tenant_counterparty_relations
      SELECT id,'${otherSource}',environment,relation_type,is_enabled,valid_from,valid_to,counterparty_actor_id FROM tenant_counterparty_relations`)
    if (own) {
      await expect(sync()).resolves.toMatchObject({status:'received'})
      expect(await requestState()).toEqual(received)
    } else {
      await db.query('DELETE FROM tenant_counterparty_relations WHERE company_id=$1',[company])
      await bindingHeld()
    }
  }))

  it('E66 SQL sync rechecks DGI authority on replay even after a valid first result',async()=>withSync('DGI','DGI',async()=>{
    await expect(sync()).resolves.toMatchObject({status:'received'})
    await db.exec('UPDATE fixture_grants SET allowed=false')
    await expect(sync()).rejects.toThrow('e66_current_request_reply_binding_invalid')
    expect(await requestState()).toEqual(received)
  }))
})

// Compare each accepted IDE with its own E73 evidence and grant, including
// the re-read of a basis already sealed when the grant was still current.
const grantHistory = [
  'public.ediel_grant_revocation_bases', 'public.ediel_service_history',
  'gridex_service_administration.commands', 'gridex_service_administration.scope_versions',
].map(tableDdl).join('\n')
async function withMixed(requested:string,reply:string,check:()=>Promise<void>,reverse=false) {
  return withSync(requested,reply,async()=>{
    await installMixed(db,actor,reverse)
    await db.exec(`ALTER TABLE ediel_service_assignments ADD status text DEFAULT 'active';
      ALTER TABLE ediel_service_evidence ADD kind text, ADD permission_termination_at timestamptz, ADD permission_termination_reason text;
      ALTER TABLE ediel_assignment_permission_links ADD created_at timestamptz DEFAULT now();
      ALTER TABLE metering_permissions ADD data_erased_at timestamptz;
      ALTER TABLE metering_permission_sites ADD id uuid DEFAULT gen_random_uuid(), ADD permission_end_at timestamptz;
      ${grantHistory}
      ${routine('gridex_service_administration.scope_v1')}
      ${routine('gridex_ediel_services.local_stop_v1')}
      ${routine('gridex_ediel_services.late_value_scope_v1')}`)
    await check()
  }, {reverse})
}
const evidence = (tx=firstIde) => mixedResult(db,'read',tx)
const seal = (tx=firstIde) => mixedResult(db,'seal',tx)
const ready = (tx=firstIde) => mixedResult(db,'ready',tx)
const coverage = () => mixedResult(db,'coverage')
const entire = {currentBasisCount:2,unavailableBasisCount:0,combinedObservedComplete:true,
  ordinaryProtectedCoveredSeconds:0,mixedObservedCoveredSeconds:1800,combinedObservedRemainingGaps:[]}
const partial = {currentBasisCount:1,unavailableBasisCount:1,combinedObservedComplete:false,
  ordinaryProtectedCoveredSeconds:0,mixedObservedCoveredSeconds:900}
async function heldBeforeSeal() {
  await expect(evidence()).resolves.toBeNull()
  await expect(seal()).rejects.toMatchObject({code:'55000',message:'mixed_e73_basis_evidence_unavailable'})
  expect((await db.query('SELECT * FROM gridex_e66_intake.mixed_e73_request_basis')).rows).toHaveLength(0)
  expect(await requestState()).toEqual(untouched)
}
describe('mixed E66 per IDE',()=>{
  const migration = sql('20261216000716_ediel_e66_mixed_ide_party_binding')
  const signature = 'gridex_e66_intake.read_mixed_e73_evidence_v1(uuid,text,uuid,uuid,text)'
  let originalOid: number
  let originalSyncCheck: string
  beforeAll(async()=>{
    await setupSync()
    await db.exec(routine('gridex_e66_intake.read_mixed_e73_evidence_v1'))
    await db.exec(`REVOKE ALL ON FUNCTION ${signature} FROM PUBLIC,anon,authenticated,service_role`)
    originalSyncCheck = (await db.query<{definition:string}>(
      'SELECT pg_get_functiondef($1::regprocedure) AS definition',
      ['gridex_utilts_binding.e66_sync_sources_match_v1(public.grid_owner_data_requests,text,uuid,uuid,uuid,uuid[])'],
    )).rows[0].definition
    originalOid = (await db.query<{oid:number}>('SELECT $1::regprocedure::oid AS oid',[signature])).rows[0].oid
    await db.exec(migration)
    expect((await db.query('SELECT * FROM gridex_ediel_wire_namespace.calls')).rows).toHaveLength(2)
  })

  // PM.14. A business coverage change must not authorize an extra response.
  // Local ports for E50 and persisted replies. No transport or mailbox writes.
  it.each([false,true])('keeps mixed production reply and Seen decisions stable on replay, missing quarter %s',missing=>withMixed('DGI','DGI',async()=>{
    await db.exec(sql('20261229700000_ediel_production_mixed_reply'))
    await db.exec(`
      UPDATE metering_points SET product_direction='production',measurement_type='production';
      UPDATE metering_values SET reading_type='production',direction='production';
      UPDATE gridex_utilts_binding.metering_application_receipts r SET value_hash=gridex_e66_intake.mixed_e73_value_fingerprint_v1(v) FROM metering_values v WHERE v.id=r.value_id;
      ALTER TABLE ediel_ack_transaction_results ADD finalized_at timestamptz, ADD response_message_id uuid;
      ALTER TABLE ediel_messages ADD ack_outcome text, ADD related_message_id uuid;
      CREATE TABLE gridex_e66_intake.mixed_prelinked_holds(source_id uuid);
      CREATE TABLE gridex_e66_intake.sg11_format_holds(source_id uuid);
      CREATE TABLE gridex_e66_intake.sg11_compatibility_holds(source_id uuid);
      CREATE TABLE gridex_e66_intake.registration_rejections(source_id uuid);
      CREATE TABLE gridex_e66_intake.mixed_worker_attempts(source_id uuid,lease_expires_at timestamptz);
      CREATE FUNCTION gridex_e66_intake.require_mixed_e50_original_v1(gridex_e66_intake.work,uuid,text) RETURNS void LANGUAGE sql AS 'SELECT';
      CREATE FUNCTION gridex_e66_intake.require_mixed_e50_wire_v1(text,text) RETURNS void LANGUAGE sql AS 'SELECT';
      ${routine('gridex_e66_intake.mixed_e66_seen_proof_v1')}
    `)
    if (missing) await db.exec(`UPDATE ediel_messages SET raw_payload=replace(raw_payload,'202607010030:719','202607010045:719') WHERE message_code='E73';
        UPDATE ediel_messages SET immutable_payload_hash=encode(sha256(convert_to(raw_payload,'UTF8')),'hex') WHERE message_code='E73'`)
    const sealed = [await seal(),await seal(secondIde)]
    expect(await seal()).toEqual({...Object(sealed[0]),replayed:true})
    expect(await seal(secondIde)).toEqual({...Object(sealed[1]),replayed:true})
    const before = await coverage()
    expect(before).toMatchObject({combinedObservedComplete:!missing,combinedObservedCoveredSeconds:1800})
    for (const ide of [firstIde,secondIde]) {
      const first = await ready(ide)
      expect(first).toMatchObject({transactionId:ide,responseType:'positive_aperak',dispatchAuthorized:false,
        status:missing?'hold_partial_coverage':'ready_for_reply_evaluation'})
      expect(await ready(ide)).toEqual(first)
    }
    // Even pre-existing finalized ACK receipts cannot make partial coverage
    // sufficient for Seen. These synthetic replies are not a dispatch decision.
    await db.exec(`
      UPDATE ediel_ack_transaction_results SET finalized_at=now(), final_response_type=planned_response_type,response_message_id=gen_random_uuid();
      INSERT INTO ediel_messages(id,company_id,environment,direction,message_family,message_standard,ack_outcome,related_message_id,raw_payload)
      SELECT response_message_id,company_id,environment,'outbound',case when disposition='accepted' then 'APERAK' else 'UTILTS_ERR' end,
      'edifact',case when disposition='accepted' then 'positive' else 'negative' end,source_message_id,
      'UNB+UNOC:3+11111:ZZ+22222:ZZ+260701:1234+1++UTILTS''UNH+1+APERAK:D:96A:UN''RFF+ACW:' || source_transaction_id || '''UNT+3+1''UNZ+1+1'''
      FROM ediel_ack_transaction_results;
      UPDATE ediel_messages SET immutable_payload_hash=encode(sha256(convert_to(raw_payload,'UTF8')),'hex') WHERE related_message_id IS NOT NULL;
      CREATE TABLE gridex_ediel_ack_replay.creation_receipts AS
        SELECT m.id AS ack_message_id,m.related_message_id AS source_message_id,m.company_id,m.environment,'${actor}'::uuid as actor_user_id,
          w.payload_sha256 AS source_payload_hash,m.message_family AS family,'relatedTransactionReference'::text AS sequence_field,
          a.source_transaction_id AS sequence_value,m.ack_outcome AS outcome,m.immutable_payload_hash AS ack_payload_hash
        FROM ediel_messages m JOIN ediel_ack_transaction_results a ON a.response_message_id=m.id JOIN gridex_e66_intake.work w ON w.source_id=m.related_message_id;
      CREATE TABLE gridex_e66_intake.mixed_e73_ide_completions AS
        SELECT b.source_id,b.transaction_id,b.actor_id,c.source_payload_hash AS source_sha256,b.evidence_sha256 AS basis_sha256,c.ack_payload_hash AS wire_sha256
        FROM gridex_e66_intake.mixed_e73_request_basis b JOIN gridex_ediel_ack_replay.creation_receipts c ON b.transaction_id=c.sequence_value;
      CREATE TABLE gridex_e66_intake.mixed_e50_attempts AS
        SELECT source_message_id as source_id,sequence_value AS transaction_id,ack_message_id AS response_id,null::uuid AS lease_token,
          now() AS completed_at,ack_payload_hash AS response_sha256,null::timestamptz AS lease_expires_at
        FROM gridex_ediel_ack_replay.creation_receipts WHERE family='UTILTS_ERR';
    `)
    const responses = async () => (await db.query(`select a.source_transaction_id, a.response_message_id,
      a.final_response_type, a.finalized_at, m.raw_payload, m.immutable_payload_hash
      from ediel_ack_transaction_results a join ediel_messages m on m.id=a.response_message_id
      order by a.source_transaction_id`)).rows
    const saved=await responses()
    expect(saved).toHaveLength(3)
    // Exercise the real mailbox disposition RPC with a synthetic claim and
    // the same mailbox UID and canonical reception on both local polls.
    await db.exec(`
      CREATE TABLE ediel_mailboxes AS SELECT mailbox_id id,company_id,environment,false is_shared_platform_mailbox,
        'worker'::text locked_by,now() locked_at FROM gridex_e66_intake.work;
      CREATE TABLE inbound_email_messages AS SELECT source_id id,mailbox_id,company_id,environment,'account'::text imap_account_scope,
        'INBOX'::text imap_folder,1::bigint imap_uid_validity,2::bigint imap_uid,repeat('a',64) raw_mailbox_bytes_sha256,
        'received'::text processing_status,'not_checked'::text match_status
        FROM gridex_e66_intake.work;
      CREATE TABLE gridex_ediel_transport.legacy_imap_job_recoveries(inbound_email_message_id uuid,mailbox_id uuid,
        account_scope text,folder text,uid_validity bigint,uid bigint,physical_sha256 text);
      CREATE TABLE gridex_ack_authority.source_correlations(ack_message_id uuid,company_id uuid,environment text,ack_payload_hash text);
      CREATE TABLE gridex_ack_authority.applied_receipts(ack_message_id uuid);
      ALTER TABLE ediel_messages ADD inbound_email_message_id uuid;
      ALTER TABLE gridex_ediel_inbound_receptions.receptions ADD inbound_email_message_id uuid, ADD environment text,
        ADD classification text, ADD received_payload_hash text, ADD canonical_payload_hash text;
      INSERT INTO gridex_ediel_inbound_receptions.receptions(company_id,source_message_id,inbound_email_message_id,
          environment,classification,received_payload_hash,canonical_payload_hash)
        SELECT company_id,source_id,source_id,environment,'first_reception',payload_sha256,payload_sha256
        FROM gridex_e66_intake.work;
      ${routine('public.gridex_can_acknowledge_verified_imap_source_v1')}
      SET LOCAL ROLE service_role;
    `)
    const seen=async()=> (await db.query<{ok:boolean}>(`select public.gridex_can_acknowledge_verified_imap_source_v1(
      $1,'worker',now(),$1,'account','INBOX',1,2,repeat('a',64)) as ok`,[incoming])).rows[0].ok
    expect([await seen(),await seen()]).toEqual([!missing,!missing])
    await db.exec('reset role')
    expect(await responses()).toEqual(saved)
    expect(await coverage()).toEqual(before)
  }))

  it('preserves the private reader and refuses a changed predecessor',async()=>{
    await expect(db.exec(migration)).rejects.toThrow('mixed_e73_reader_predecessor_changed')
    await db.exec('ROLLBACK')
    const {rows}=await db.query(`SELECT oid,prosecdef AS definer,
      has_function_privilege('authenticated',oid,'EXECUTE') AS app,
      has_function_privilege('service_role',oid,'EXECUTE') AS service FROM pg_proc WHERE oid=$1::regprocedure`,[signature])
    expect(rows).toEqual([{oid:originalOid,definer:false,app:false,service:false}])
  })

  it('can replay two already sealed bases without changing either hash',()=>withMixed('DGI','DGI',async()=>{
    // Reproduce previously issued evidence in this fixture transaction only.
    await db.exec(originalSyncCheck)
    await db.exec(routine('gridex_e66_intake.read_mixed_e73_evidence_v1').replace('CREATE FUNCTION','CREATE OR REPLACE FUNCTION'))
    const first = await seal()
    const second = await seal(secondIde)
    await db.exec(migration.replace(/^BEGIN;$/m,'').replace(/COMMIT;\s*$/,''))
    await expect(seal()).resolves.toEqual({...Object(first),replayed:true})
    await expect(seal(secondIde)).resolves.toEqual({...Object(second),replayed:true})
    await expect(coverage()).resolves.toMatchObject(entire)
  }))

  it('requires authority past the requested overlap to the end of the IDE',()=>withMixed('DGI','DGI',async()=>{
    // Shorten the request only. The second E66 quarter still ends at 23:30Z.
    await db.exec(`UPDATE ediel_messages SET raw_payload=replace(raw_payload,'202607010030:719','202607010020:719')
      WHERE message_code='E73';
      UPDATE ediel_messages SET immutable_payload_hash=encode(sha256(convert_to(raw_payload,'UTF8')),'hex') WHERE message_code='E73';
      UPDATE ediel_data_access_grants SET data_end='2026-06-30 23:20Z'`)
    await expect(seal()).resolves.toMatchObject({replayed:false})
    await expect(seal(secondIde)).rejects.toMatchObject({code:'55000',message:'mixed_e73_basis_evidence_unavailable'})
    await expect(coverage()).resolves.toMatchObject({combinedObservedComplete:false,mixedObservedCoveredSeconds:900})
    await db.exec("UPDATE ediel_data_access_grants SET data_end='2026-06-30 23:30Z'")
    await seal(secondIde)
    await expect(coverage()).resolves.toMatchObject({combinedObservedComplete:true,mixedObservedCoveredSeconds:1200})
  }))

  it('holds a direct retry when its own accepted periodic reason is no longer qualified',()=>withSync('DGI','DGI',async()=>{
    await db.exec(`
      CREATE SCHEMA gridex_ediel_services;
      CREATE FUNCTION gridex_ediel_services.lock_periodic_reason_graph_v1() RETURNS void LANGUAGE sql AS 'SELECT';
      CREATE FUNCTION gridex_ediel_services.periodic_reason_series_v1(uuid,text,uuid) RETURNS jsonb
        LANGUAGE sql AS $$SELECT jsonb_build_object('status','judged','series',
          jsonb_build_array(jsonb_build_object('transactionId','${firstIde}','holdReason',null,'reasonCode','E23','receivedReasonCode','E88')))$$;
      ${routine('gridex_ediel_services.require_own_periodic_reason_v1')}
      ${routine('gridex_ediel_services.require_periodic_outcome_v1')}
      CREATE OR REPLACE FUNCTION gridex_utilts_binding.require_current_esco_storage_v1(uuid,text,uuid,jsonb)
        RETURNS void LANGUAGE sql AS $$ SELECT gridex_ediel_services.require_periodic_outcome_v1(
          $1,$3,$4#>>'{0,transactionId}',$4#>>'{0,disposition}',$4#>'{0,issueCodes}') $$;
    `)
    await expect(sync(true)).resolves.toMatchObject({status:'held',reason:'reply_binding_invalid'})
    expect(await requestState()).toEqual(untouched)
  }))

  it('preserves an unexpected P0U01 on direct retry',()=>withSync('DGI','DGI',async()=>{
    await db.exec(`CREATE OR REPLACE FUNCTION gridex_utilts_binding.require_current_esco_storage_v1(uuid,text,uuid,jsonb)
      RETURNS void LANGUAGE plpgsql AS $$BEGIN RAISE EXCEPTION 'fixture_other_failure' USING ERRCODE='P0U01'; END $$;`)
    await expect(sync(true)).rejects.toMatchObject({code:'P0U01',message:'fixture_other_failure'})
    expect(await requestState()).toEqual(untouched)
  }))

  it('propagates unexpected own-IDE errors without recording a basis',()=>withMixed('DGI','DGI',async()=>{
    await db.exec(`CREATE OR REPLACE FUNCTION gridex_ediel_source_rules.require_v1(uuid,uuid) RETURNS void
      LANGUAGE plpgsql AS $$BEGIN RAISE EXCEPTION 'fixture_unavailable' USING ERRCODE='P0U01'; END $$;`)
    await expect(seal()).rejects.toMatchObject({code:'P0U01',message:'fixture_unavailable'})
    expect((await db.query('SELECT * FROM gridex_e66_intake.mixed_e73_request_basis')).rows).toHaveLength(0)
    expect(await requestState()).toEqual(untouched)
  }))
  // r4456: NY.61, PM.14
  // r4456: PM.14, NY.61. Use the actual actor permission and evidence readers.
  it('keeps sealed quarters when the original operator changes roles or leaves',()=>withMixed('DDQ','DDQ',async()=>{
    const coverageSql=sql('20270120312001_production_request_coverage')
    const partial=sql('20270120312003_production_partial_review')
    await db.exec(sql('20261229700000_ediel_production_mixed_reply'))
    await db.exec(`
      CREATE SCHEMA auth;
      CREATE TABLE auth.users(id uuid,deleted_at timestamptz,banned_until timestamptz);
      ALTER TABLE auth.users ADD email_confirmed_at timestamptz DEFAULT now(); CREATE TABLE user_profiles(id uuid,user_status text); INSERT INTO user_profiles VALUES ('${actor}','active');
      CREATE TABLE companies(id uuid,status text,is_active boolean);
      CREATE TABLE company_memberships(company_id uuid,user_id uuid,status text,is_active boolean);
      CREATE TABLE permissions(id int,key text,name text,is_active boolean);
      CREATE TABLE admin_users(user_id uuid,role text,is_active boolean);
      CREATE TABLE user_roles(user_id uuid,company_id uuid,role_id int,role text,is_active boolean,status text);
      CREATE TABLE roles(id int,key text,name text,is_active boolean);
      CREATE TABLE role_permissions(role_id int,permission_id int,effect text);
      CREATE TABLE user_permissions(user_id uuid,company_id uuid,permission_key text,permission_id int,is_active boolean,status text,effect text);
      CREATE TABLE user_permission_overrides(user_id uuid,company_id uuid,permission_key text,is_active boolean,effect text,valid_from timestamptz,valid_to timestamptz);
      INSERT INTO auth.users VALUES ('${actor}');
      INSERT INTO companies VALUES ('${company}','active',true),('${otherSource}','active',true);
      INSERT INTO company_memberships SELECT id,'${actor}','active',true FROM companies;
      INSERT INTO permissions VALUES (1,'metering.write',null,true);
      INSERT INTO roles VALUES (1,'operator',null,true),(2,'reader',null,true);
      INSERT INTO user_roles SELECT '${actor}',id,1,null,true,'active' FROM companies;
      INSERT INTO role_permissions VALUES (1,1,'allow');
      DROP FUNCTION gridex_actor_has_company_permission(uuid,uuid,text);
      ${routine('public.gridex_normalize_platform_role')}
      ${routine('public.gridex_get_user_permissions_in_company')}
      ${routine('public.gridex_actor_has_company_permission')}
      UPDATE metering_points SET product_direction='production';
      ALTER TABLE metering_values ADD quality_code text, ADD value_kwh numeric DEFAULT 1;
      ALTER TABLE normalized_metering_values ADD quality_status text,ADD quantity_kwh numeric DEFAULT 1,
        ADD period_start timestamptz,ADD period_end timestamptz,ADD IF NOT EXISTS direction text,ADD IF NOT EXISTS status text;
      UPDATE metering_values SET reading_type='production',direction='production';
      UPDATE normalized_metering_values n SET period_start=v.period_start,period_end=v.period_end,direction='production' FROM metering_values v WHERE n.id=v.id;
      UPDATE gridex_utilts_binding.metering_application_receipts r SET value_hash=gridex_e66_intake.mixed_e73_value_fingerprint_v1(v),
        normalized_hash=gridex_e66_intake.mixed_e73_normalized_fingerprint_v1(n) FROM metering_values v join normalized_metering_values n on n.id=v.id WHERE v.id=r.value_id;
      ${coverageSql.slice(coverageSql.indexOf('CREATE FUNCTION'),coverageSql.indexOf('-- Copy'))}
      ${coverageSql.slice(coverageSql.indexOf('CREATE FUNCTION gridex_utilts_binding.e66_mixed'),coverageSql.indexOf('CREATE FUNCTION gridex_utilts_binding.e66_business'))}
      ${partial.slice(partial.indexOf('CREATE FUNCTION'),partial.indexOf('FROM PUBLIC')+ 'FROM PUBLIC,anon,authenticated,service_role;'.length)}
      CREATE FUNCTION fixture_business(c uuid) RETURNS boolean LANGUAGE sql SECURITY DEFINER AS $$
        SELECT gridex_utilts_binding.e66_mixed_business_coverage_v1(c,'${request}','test',tstzrange('2026-06-30 23:00Z','2026-06-30 23:30Z'))
          = '{["2026-06-30 23:00Z","2026-06-30 23:30Z")}'::tstzmultirange
      $$;
    `)
    await seal(); await seal(secondIde)
    await db.exec(sql('20270120312004_production_sealed_reader').split('BEGIN;')[1].split('COMMIT;')[0])
    const verify = async(active:boolean)=>{
      await db.exec('SET LOCAL ROLE service_role')
      expect((await db.query(`select fixture_business('${company}') covered,fixture_business('${otherSource}') foreign_coverage,
        gridex_actor_has_company_permission('${actor}','${company}','metering.write') authorized,
        gridex_actor_has_company_permission('${actor}','${otherSource}','metering.write') other_authorized`)).rows)
        .toEqual([{covered:true,foreign_coverage:false,authorized:active,other_authorized:true}])
      await db.exec('RESET ROLE')
      if(!active) await expect(evidence()).rejects.toMatchObject({code:'42501'})
    }
    await verify(true)
    await db.exec(`update user_roles set role_id=2 where company_id='${company}'`)
    await verify(false)
    await db.exec(`update user_roles set role_id=1;delete from company_memberships where company_id='${company}'`)
    await verify(false)
    await db.exec("update gridex_e66_intake.mixed_e73_request_basis set evidence_sha256='changed'")
    await db.exec('SET LOCAL ROLE service_role')
    expect((await db.query(`select fixture_business('${company}') covered`)).rows).toEqual([{covered:false}])
    await db.exec('RESET ROLE')
  }))

  it('counts fed-in energy for a production point only, and withdrawn energy as before',()=>withMixed('DGI','DGI',async()=>{
    const production = sql('20261229700000_ediel_production_mixed_reply')
    const store = (direction:string) => db.exec(`UPDATE metering_values SET reading_type='${direction}',direction='${direction}';
      UPDATE gridex_utilts_binding.metering_application_receipts r SET value_hash=gridex_e66_intake.mixed_e73_value_fingerprint_v1(v) FROM metering_values v WHERE v.id=r.value_id`)
    const point = (direction:string|null) => db.query('UPDATE metering_points SET product_direction=$1',[direction])
    await db.exec('ALTER TABLE metering_points ADD IF NOT EXISTS product_direction text, ADD IF NOT EXISTS measurement_type text')
    await point('production'); await store('production')
    await expect(evidence()).resolves.toBeNull()
    const before = (await db.query('SELECT oid,proowner,proacl::text FROM pg_proc WHERE oid=$1::regprocedure',[signature])).rows
    await db.exec(production); await db.exec(production)
    expect((await db.query('SELECT oid,proowner,proacl::text FROM pg_proc WHERE oid=$1::regprocedure',[signature])).rows).toEqual(before)
    await expect(evidence()).resolves.toMatchObject({transactionId:firstIde,requestId:request})
    await seal(); await seal(secondIde)
    await expect(coverage()).resolves.toMatchObject(entire)
    await point(null); await expect(evidence()).resolves.toBeNull()
    await store('consumption'); await expect(evidence()).resolves.toMatchObject({transactionId:firstIde})
    await point('production'); await expect(evidence()).resolves.toBeNull()
  }))
  for (const requested of ['DDQ','DGI']) for (const reply of ['DDQ','DGI']) {
    it('checks '+requested+' to '+reply,()=>withMixed(requested,reply,async()=>{
      if (requested!==reply) return heldBeforeSeal()
      await expect(evidence()).resolves.toMatchObject({transactionId:firstIde,transactionIndex:0,requestId:request,reference:'REF'})
      await expect(evidence(rejectedIde)).resolves.toBeNull()
      await expect(seal()).resolves.toMatchObject({status:'basis_recorded',replayed:false})
      await expect(ready()).resolves.toMatchObject({status:'hold_partial_coverage',dispatchAuthorized:false})
      await expect(seal(secondIde)).resolves.toMatchObject({replayed:false})
      await expect(coverage()).resolves.toMatchObject(entire)
      await expect(ready()).resolves.toMatchObject({status:'ready_for_reply_evaluation',dispatchAuthorized:false})
      await expect(seal()).resolves.toMatchObject({replayed:true})
      expect(await requestState()).toEqual(untouched)
    }))
  }
  for(const reverse of [false,true]) it('rechecks the full grant period in '+(reverse?'reverse':'wire')+' order',()=>
    withMixed('DGI','DGI',async()=>{
      await expect(evidence()).resolves.toMatchObject({transactionIndex:reverse?2:0})
      await seal()
      await seal(secondIde)
      await expect(coverage()).resolves.toMatchObject(entire)
      await db.exec("UPDATE ediel_data_access_grants SET data_end='2026-06-30 23:29:59Z'")
      await expect(coverage()).resolves.toMatchObject(partial)
      await expect(ready()).resolves.toMatchObject({status:'hold_partial_coverage',dispatchAuthorized:false})
      await expect(ready(secondIde)).resolves.toMatchObject({status:'hold_basis_stale',dispatchAuthorized:false})
      await expect(seal(secondIde)).rejects.toMatchObject({code:'55000'})
      await expect(seal()).resolves.toMatchObject({replayed:true})
      await expect(evidence(rejectedIde)).resolves.toBeNull()
      expect(await requestState()).toEqual(untouched)
    },reverse))

  for (const [label,statement] of [
    ['wrong DSO', "UPDATE platform_actor_identifiers SET identifier_value='90000' WHERE identifier_value='91100'"],
    ['unverified DSO', "UPDATE platform_actor_identifiers SET is_verified=false WHERE identifier_value='91100'"],
    ['wrong customer','UPDATE ediel_service_assignments SET customer_id=company_id'],
    ['other tenant','UPDATE ediel_data_access_grants SET company_id=id'],
    ['wrong product',"UPDATE ediel_data_access_grants SET product_ids=ARRAY['other']"],
    ['revoked mandate','UPDATE ediel_data_access_grants SET revoked_at=now()'],
    ['wrong point',"UPDATE metering_permission_sites SET facility_id='other'"],
    ['inactive permission',"UPDATE metering_permissions SET status='inactive'"],
    ['wrong Z14 environment',"UPDATE ediel_messages SET environment='production' WHERE message_code='Z14'"],
    ['expired transport agent',"UPDATE tenant_counterparty_relations SET valid_to='2020-03-01'"],
    ['disabled profile','UPDATE tenant_ediel_profiles SET is_enabled=false'],
    ['expired tenant role',"UPDATE tenant_actor_roles SET valid_to='2020-03-01'"],
    ['mismatched application',"UPDATE ediel_messages SET application_reference='23-DGI-E66-S' WHERE message_code='E66'"],
    ['wrong legal actor',`UPDATE fixture_roles SET ctx=ctx||'{"legalEdielId":"11111"}'`],
    ['wrong captured endpoint',`UPDATE fixture_roles SET ctx=ctx||'{"transportEdielId":"33333"}'`],
    ['wrong transport route',"UPDATE ediel_messages SET sender_ediel_id='99999' WHERE message_code='E73'"],
    ['wrong captured hash',"UPDATE ediel_messages SET immutable_payload_hash=repeat('0',64) WHERE message_code='E66'"],
    ['wrong contract digest',"UPDATE gridex_utilts_binding.contracts SET contract_hash=repeat('1',64)"],
    ['wrong membership order', "UPDATE gridex_utilts_binding.receipts SET membership='[]'"],
  ]) it('holds DGI on '+label,()=>withMixed('DGI','DGI',async()=>{
    await db.exec(statement)
    await heldBeforeSeal()
  }))

  for (const [from,to] of [
    ['NAD+MS+91100','NAD+MS+22222'],['NAD+MR+21660','NAD+MR+11111'],['NAD+DDQ','NAD+DGI'],
    ['23-DDQ-E66-T','23-DDQ-E66-S'],['ACW:REF',"ACW:REF'RFF+ACW:REF"],
  ]) it('checks original '+to,()=>withMixed('DDQ','DDQ',async()=>{
    await db.query("UPDATE ediel_messages SET raw_payload=replace(raw_payload,$1,$2) WHERE message_code='E66'",[from,to])
    const {rows}=await db.query<{raw_payload:string}>("SELECT raw_payload FROM ediel_messages WHERE message_code='E66'")
    expect(rows[0].raw_payload).toContain(to)
    const raw=recountEdifactUnt(rows[0].raw_payload)
    await db.query("UPDATE ediel_messages SET raw_payload=$1,immutable_payload_hash=$2 WHERE message_code='E66'",[raw,hash(raw)])
    await db.query('UPDATE gridex_e66_intake.work SET payload_sha256=$1',[hash(raw)])
    await db.query('UPDATE gridex_utilts_binding.receipts SET raw_hash=$1',[hash(raw)])
    await heldBeforeSeal()
  }))

  for (const [label,statement] of [
    ['Z14 window',"UPDATE metering_permission_sites SET end_at='2026-06-30 23:15Z'"],
    ['own periodic reason',`UPDATE fixture_reasons SET received='E88' WHERE tx='${secondIde}'`],
    ['series product',"UPDATE meter_reading_series SET product_id='other' WHERE period_start='2026-06-30 23:15Z'"],
    ['series interval',"UPDATE meter_reading_series SET period_end='2026-06-30 23:29Z' WHERE period_start='2026-06-30 23:15Z'"],
    ['stale value',"UPDATE metering_values SET is_current=false WHERE period_start='2026-06-30 23:15Z'"],
  ]) it('keeps the first IDE on a changed '+label,()=>withMixed('DGI','DGI',async()=>{
    await seal()
    await seal(secondIde)
    await db.exec(statement)
    await expect(coverage()).resolves.toMatchObject(partial)
    await expect(ready(secondIde)).resolves.toMatchObject({status:'hold_basis_stale',dispatchAuthorized:false})
    await expect(seal()).resolves.toMatchObject({replayed:true})
    expect(await requestState()).toEqual(untouched)
  }))

  it('does not silently consume an unexpected role error',()=>withMixed('DDQ','DDQ',async()=>{
    await db.exec(`CREATE OR REPLACE FUNCTION gridex_ediel_ack_replay.require_current_source_role_v2(c uuid,env text,source_id uuid)
      RETURNS jsonb LANGUAGE plpgsql AS $$BEGIN RAISE EXCEPTION 'fixture_unexpected'; END $$;`)
    await expect(seal()).rejects.toThrow('fixture_unexpected')
    expect(await requestState()).toEqual(untouched)
  }))
})
