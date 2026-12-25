// r4456: NY.42, NY.46 (20.8)
import { randomUUID } from 'node:crypto'
import { beforeAll, expect, it, vi } from 'vitest'
import type { EdielMessageRow } from '@/lib/ediel/types'
import { pgliteServiceClient } from './helpers/pgliteServiceClient'
import {
  A, ACTOR, B, C, CUSTOMER, DSO, ESCO, PRODUCT, db, openPermission, provider, publish,
  at, query, revoke, seed, setupApproval, setupLateValueScope, type Permission,
} from './helpers/lateValueScope'

vi.mock('server-only', () => ({}))
vi.mock('@/lib/ediel/db', () => ({createEdielMessageEvent:vi.fn()}))
vi.mock('@/lib/supabase/service', () => ({supabaseService:pgliteServiceClient(() => db)}))

setupLateValueScope(['20270120190001_late_grant_set','20270120618000_pre_stop_aperak_receipt'])
setupApproval()
const table = 'gridex_ediel_ack_replay.positive_service_scope_receipts'
const start = '2026-12-08T23:00Z', end = '2026-12-09T23:00Z'

// Syntetisk tidigare mottagning. Leverantörens transportbevis, identifiering och den
// separata lagringskontrollen har egna prov. Databasens registrering av medgivanden,
// publicering, historik, återkallelse, APERAK-projektion och kvittokontroll körs här.
beforeAll(async () => {
  await seed("insert into permissions(key,name,is_active) values ('communication.write','Kommunikation',true) on conflict do nothing")
  for (const company of [A,B,C]) {
    await seed(`insert into user_permissions(user_id,company_id,permission_id,permission_key,effect,status,is_active)
      select $1,$2,id,key,'allow','active',true from permissions where key='communication.write'`,[ACTOR[company],company])
  }
  await db.exec(`
    alter function gridex_ediel_inbound_context.require_v1(uuid,uuid) rename to fixture_prodat_identity;
    create function gridex_ediel_inbound_context.require_v1(p_company_id uuid,p_message_id uuid) returns jsonb language sql as $$
      select case when m.message_family='UTILTS' then m.parsed_payload
        else gridex_ediel_inbound_context.fixture_prodat_identity(p_company_id,p_message_id) end
      from public.ediel_messages m where m.company_id=p_company_id and m.id=p_message_id $$;
    create or replace function gridex_ediel_ack_replay.require_current_source_role_v2(c uuid,env text,source_id uuid)
      returns jsonb language sql as $$ select m.parsed_payload from public.ediel_messages m
        where m.company_id=c and m.environment=env and m.id=source_id $$;
    create or replace function gridex_utilts_binding.stored_contract_v1(p_company uuid,p_source uuid,p_transaction text)
      returns jsonb language sql as $$ select contract from gridex_utilts_binding.contracts
        where company_id=p_company and source_message_id=p_source and transaction_id=p_transaction $$;
    create or replace function public.gridex_require_utilts_positive_ack_authority_v1(
      p_company_id uuid,p_environment text,p_source_message_id uuid,p_transaction_id text,
      p_ack_message_id uuid default null,p_ack_raw_payload text default null)
      returns jsonb language plpgsql as $$
      begin
        return (select to_jsonb(t) from public.ediel_ack_transaction_results t where company_id=p_company_id
          and environment=p_environment and source_message_id=p_source_message_id and source_transaction_id=p_transaction_id
          and disposition='accepted' and persistence_status='persisted');
      end $$;
  `)
})

async function receipt(p: Permission, profile: string, app='23-DGI-E66-T') {
  const company = p.company, source = randomUUID(), series = randomUUID(), tx = 'TX1'
  const context = {companyId:company, environment:'test', actorRole:'esco', family:'UTILTS', code:'E66',
    applicationReference:app, legalEdielId:ESCO[company], legalActorId:provider[company], facts:{profile:{id:profile}}}
  const contract = {seriesKind:'actual', messageCode:'E66', observations:[{externalPoint:p.points[0],productCode:PRODUCT}]}
  const raw = `UNH+1+UTILTS:D:97A:UN'BGM+E66'NAD+MS+${DSO}:160:SVK'UNT+4+1'`
  const ack = `UNH+2+APERAK:D:97A:UN'BGM+312'ERC+100'RFF+ACW:${tx}'UNT+5+2'`
  await seed(`insert into ediel_messages(id,company_id,environment,direction,message_family,message_code,raw_payload,
    status,customer_id,application_reference,parsed_payload,message_standard,message_received_at,requires_aperak)
    values($1,$2,'test','inbound','UTILTS','E66',$3,'received',$4,$5,$6,'edifact',now(),true)`,
    [source,company,raw,CUSTOMER[company],app,context])
  await seed(`insert into meter_reading_series(id,company_id,source_ediel_message_id,dedupe_key,series_kind,message_code,
    period_start,period_end,external_metering_point_id,product_id) values($1,$2,$3,$4,'actual','E66',$5,$6,$7,$8)`,
    [series,company,source,source,start,end,p.points[0],PRODUCT])
  await seed(`insert into gridex_utilts_binding.contracts(series_id,company_id,environment,source_message_id,
    transaction_id,contract_version,contract,contract_hash) values($1,$2,'test',$3,$4,2,$5,$6)`,[series,company,source,tx,contract,'a'.repeat(64)])
  await seed(`insert into ediel_ack_transaction_results(company_id,environment,source_message_id,source_transaction_id,
    syntax_result,guide_validation_result,processability_result,disposition,persistence_status,persisted_series_id)
    values($1,'test',$2,$3,'positive','positive','positive','accepted','persisted',$4)`,[company,source,tx,series])
  const args = [company,source,ack]
  const capture = () => query("select gridex_ediel_ack_replay.capture_positive_service_scope_v1($1,'test',$2,$3,$4)",[...args,ACTOR[company]])
  const check = () => query("select gridex_ediel_ack_replay.require_positive_service_scope_v1($1,'test',$2,$3)",args)
  const read = () => query<{recorded_at: Date, projection: {version:number,transactions:{scopes:{grant:{id:string,status:string}}[]}[]}}>(
    `select recorded_at,projection from ${table} where company_id=$1 and source_message_id=$2`,[company,source])
  return {capture,check,read,source}
}

it.each([
  [A,1,'23-DGI-E66-T','S17'],
  [B,2,'23-DGI-E66-S','S18'],
  [C,2,'23-DGI-E66-T','S17'],
] as const)('behåller samma kvitto i bolag %s, version %i, %s och %s', async (company,version,app,mode) => {
  const p = await openPermission({company,mode})
  const g = await publish(p)
  const a = await receipt(p,g.profile,app)
  await a.capture()
  if (version === 1) {
    // Tidigare format sparade det enda uppdraget direkt i transaktionen.
    await seed(`update ${table} set projection=projection || jsonb_build_object('version',1,'transactions',
      jsonb_build_array(((projection#>'{transactions,0}')-'scopes')||(projection#>'{transactions,0,scopes,0}')))
      where company_id=$1 and source_message_id=$2`,[company,a.source])
  }
  await a.check()
  const original = await a.read()
  expect(original).toHaveLength(1)
  expect(original[0].projection.version).toBe(version)
  await revoke(p,g,end)
  await a.check()
  await a.capture()
  expect(await a.read()).toEqual(original)
  expect(await query("select status from ediel_data_access_grants where id=$1",[g.grant])).toEqual([{status:'revoked'}])
})

it('får sitt första kvitto efter återkallelsen, utan att väcka medgivandet',async()=>{
  const p = await openPermission()
  const g = await publish(p)
  const a = await receipt(p,g.profile)
  await revoke(p,g,end)
  await a.capture()
  await a.check()
  await a.capture()
  expect(await a.read()).toMatchObject([{projection:{transactions:[{scopes:[{grant:{id:g.grant,status:'revoked'}}]}]}}])
})

it('låser båda uppdragen och tar aldrig med en senare publicering',async()=>{
  const p = await openPermission()
  const g = await publish(p)
  const h = await publish(p,{profile:g.profile})
  const a = await receipt(p,g.profile)
  await a.capture()
  const original = await a.read()
  expect(original[0].projection.transactions[0].scopes.map(s=>s.grant.id).sort()).toEqual([g.grant,h.grant].sort())
  await revoke(p,g)
  await publish(p,{profile:g.profile})
  await a.capture()
  await a.check()
  expect(await a.read()).toEqual(original)
  await revoke(p,h,start)
  await expect(a.check()).rejects.toThrow('ediel_ack_service_scope_captured_grant_not_current')
})

it.each([start,'2026-12-09T22:59:59Z'])('nekar både före och efter kvittoskrivning om slutet är %s',async stop=>{
  const p = await openPermission()
  const g = await publish(p)
  const a = await receipt(p,g.profile), b = await receipt(p,g.profile)
  await a.capture()
  const original = await a.read()
  await revoke(p,g,stop)
  await expect(a.check()).rejects.toThrow('ediel_ack_service_scope_current_grant_required')
  await expect(a.capture()).rejects.toThrow('ediel_ack_service_scope_current_grant_required')
  await expect(b.capture()).rejects.toThrow('ediel_ack_service_scope_current_grant_required')
  expect(await a.read()).toEqual(original)
  expect(await b.read()).toEqual([])
})

it.each(['journal','version','uppdrag','DDQ'])('gör inget undantag för ändrat underlag eller annan typ, %s',async kind=>{
  const p = await openPermission()
  const g = await publish(p)
  const a = await receipt(p,g.profile,kind==='DDQ'?'23-DDQ-E66-T':undefined)
  await a.capture()
  const original = await a.read()
  await revoke(p,g)
  if (kind==='journal') await seed(`update ediel_service_history set before_record=null
    where entity_id=$1 and after_record->>'status'='revoked'`,[g.grant])
  if (kind==='version') await seed('update ediel_data_access_grants set version=version+1 where id=$1',[g.grant])
  if (kind==='uppdrag') await seed("update ediel_service_assignments set updated_at=updated_at+interval '1 second' where id=$1",[g.assignment])
  await expect(a.check()).rejects.toThrow(/ediel_ack_service_scope_(receipt_changed|current_grant_required)/)
  await expect(a.capture()).rejects.toThrow(/ediel_ack_service_scope_(receipt_conflict|current_grant_required)/)
  expect(await a.read()).toEqual(original)
})

it.each(['före','efter'])('behåller mottagningens 30-minutersfrist när APERAK tas fram %s återkallelsen',async when=>{
  const {createAckTimersForMessage} = await import('@/lib/ediel/sla/createAckTimers')
  const p = await openPermission()
  const g = await publish(p)
  const a = await receipt(p,g.profile)
  const [{message}] = await query<{message: EdielMessageRow}>(
    'select to_jsonb(m) as message from ediel_messages m where company_id=$1 and id=$2',[A,a.source])
  const timers = () => createAckTimersForMessage({actorUserId:ACTOR[A],message})
  const due = () => query<{id:string,due_at:Date}>(`select id,due_at from ediel_sla_timers
    where company_id=$1 and ediel_message_id=$2 and timer_type='aperak_due'`,[A,a.source])
  const plan = await timers()
  expect(plan).toMatchObject({anchorKind:'local_ingress_at',anchorCertainty:'observed'})
  const limits = await due()
  expect(limits).toHaveLength(1)
  const deadline = limits[0].due_at.getTime()
  expect(deadline-Date.parse(message.message_received_at!)).toBe(30*60_000)
  if (when==='före') await a.capture()
  at(new Date(deadline-60_000).toISOString())
  await revoke(p,g)
  const [{revoked_at}] = await query<{revoked_at:Date}>(
    'select revoked_at from ediel_data_access_grants where company_id=$1 and id=$2',[A,g.grant])
  expect(revoked_at.getTime()).toBe(deadline-60_000)
  if (when==='efter') {
    at(new Date(deadline-30_000).toISOString())
    await a.capture()
  }
  const original = await a.read()
  expect(original).toHaveLength(1)
  const captured = original[0].recorded_at.getTime()
  if (when==='före') expect(captured).toBeLessThan(revoked_at.getTime())
  else expect(captured).toBeGreaterThan(revoked_at.getTime())
  expect(captured).toBeLessThan(deadline)
  at(new Date(deadline-1000).toISOString())
  await a.check()
  await a.capture()
  await timers()
  expect(Date.now()).toBe(deadline-1000)
  expect(await a.read()).toEqual(original)
  expect(await due()).toEqual(limits)
})
