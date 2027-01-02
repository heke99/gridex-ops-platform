// 108, N09. Det öppna tillståndet kommer från Z13/Z14-provet. Inga verkliga leveranser.
import { randomUUID } from 'node:crypto'
import { readFileSync } from 'node:fs'
import { afterAll, beforeAll, expect, it, vi } from 'vitest'
import { A, B, ACTOR, CUSTOMER, DSO, ESCO, db, id, hash, query, seed, consent, openPermission, setupHistory, state, ends, receive, PRODUCT } from './helpers/vhHistory'
import { prepareServiceRole, pgliteServiceClient } from './helpers/pgliteServiceClient'
import { seedProdatRegistry } from './helpers/prodat27Registry'
import { ruleEditionBlock } from './helpers/smodeDb'
import { applyForwardMigration } from './helpers/forwardMigration'
import { insertMigrationReferenceRows } from './helpers/migrationReferenceRows'
import { smtpEnvironment, OPS_ADDRESS } from './helpers/supplyReceptionStack'

const ports = vi.hoisted(() => ({ send: vi.fn(), service: {} }))
vi.mock('server-only', () => ({}))
vi.mock('nodemailer', () => ({ default: { createTransport: () => ({ sendMail: ports.send }) } }))
vi.mock('@/lib/supabase/service', () => ({ get supabaseService() { return ports.service } }))
vi.mock('next/cache', () => ({ revalidatePath: vi.fn() }))
vi.mock('next/server', async importOriginal => ({ ...await importOriginal<typeof import('next/server')>(), after: vi.fn() }))

import { executeEdielServiceAdministration } from '@/lib/ediel/services/administration'
import type { EdielMessageRow } from '@/lib/ediel/types'
import { getEdielOutboundReadinessBlocker } from '@/lib/ediel/outbox/readinessGuard'
import { sendOutboxItem } from '@/lib/ediel/outbox/sendOutboxItem'
import { stockholmDateForInstant } from '@/lib/time/stockholm'

const dso = id(901), target = 'nat@example.invalid'
setupHistory([], { realTransportJournal: true })
beforeAll(async () => {
  for (const [k,v] of Object.entries(smtpEnvironment)) vi.stubEnv(k,v)
  const files = new Map<string, Blob>()
  ports.service = { ...pgliteServiceClient(() => db), storage: { from: (bucket: string) => ({
    async upload(path: string, raw: Buffer) {
      files.set(bucket + '/' + path, new Blob([new Uint8Array(raw)]))
      return {error:null}
    },
    async download(path: string) {
      return { data: files.get(bucket + '/' + path), error:null }
    },
  }) } }
  ports.send.mockResolvedValue({ accepted:[target], rejected:[], messageId:'local-only', response:'250 local-only' })
  await prepareServiceRole(db)
  await db.exec(ruleEditionBlock(readFileSync('supabase/migrations/20261231800000_ediel_rule_edition_energy_sharing_wrong_recipient.sql', 'utf8')))
  for (const name of ['20270120656001_ediel_unsent_outbox_retry', '20270120656101_ediel_smtp_mailbox_hold',
    '20270120659001_energy_sharing_end_held', '20270120659101_sharing_watch_tasks',
    '20270120659301_sharing_manual_requests', '20270120659501_sharing_send_day']) await applyForwardMigration(db, name)
  await seedProdatRegistry(db)
  await insertMigrationReferenceRows(db, ['gridex_ediel_readiness.source_editions', 'gridex_ediel_transport.technical_expectation_editions',
    'gridex_ediel_ack_guide.editions', 'gridex_ediel_ack_guide.edition_extensions', 'gridex_ediel_ack_guide.err_reason_source_editions'])
  await seed("insert into platform_market_actors(id,name,match_status,verified_at) values($1,'Provnät','verified',now())",[dso])
  await seed("insert into platform_actor_roles(actor_id,actor_role,is_active) values($1,'grid_owner',true)",[dso])
  await seed("insert into platform_actor_identifiers(actor_id,identifier_type,identifier_value,is_verified) values($1,'EdielId',$2,true)",[dso,DSO])
  await seed(`insert into platform_actor_routes(actor_id,message_family,environment,status,is_verified,communication_address,metadata)
    values($1,'PRODAT','test','active',true,$2,'{"subaddress_status":"not_required_confirmed"}')`,[dso,target])
  await seed(`insert into ediel_mailboxes(environment,mailbox_name,email_address,smtp_from,smtp_host,smtp_port,is_shared_platform_mailbox)
    values ('test','Prov',$1,$1,'smtp.example.invalid',465,true)`,[OPS_ADDRESS])
  await seed(`insert into permissions(key,name,is_active) select k,k,true from unnest(array['communication.read','communication.write','ediel.read','ediel.send','communication.send','customers.read']) k on conflict do nothing`)
},180000)
afterAll(() => { vi.unstubAllEnvs() })

async function setup(company: string, point: string, reason: 'B79'|'B80') {
  const actor = ACTOR[company], customer = CUSTOMER[company], sender = ESCO[company]
  const profile = randomUUID(), grid = randomUUID(), route = randomUUID()
  await seed("insert into company_capabilities(company_id,capability_code,enabled,readiness_status) values ($1,'ediel_test',true,'ready')",[company])
  await seed("update customers set first_name='Prov',last_name='Kund',personal_number='199001011234',billing_country='SE' where id=$1",[customer])
  await seed(`insert into user_permissions(user_id,company_id,permission_id,permission_key,effect,status,is_active)
    select $1,$2,id,key,'allow','active',true from permissions where key <> 'metering.write'`,[actor,company])
  await seed("insert into tenant_ediel_profiles(id,company_id,environment,is_enabled,valid_from) values($1,$2,'test',true,'2026-01-01Z')",[profile,company])
  await seed("insert into tenant_actor_roles(company_id,environment,actor_id,role_code,valid_from) values($1,'test',$2,'energy_service_company','2026-01-01Z')",[company,actor])
  await seed("insert into tenant_actor_identifiers(company_id,environment,actor_id,identifier_type,identifier_value,valid_from) values($1,'test',$2,'EdielId',$3,'2026-01-01Z')",[company,actor,sender])
  await seed("insert into ediel_actor_settings(company_id,environment,actor_role,actor_name,actor_ediel_id,ediel_id) values($1,'test','energy_service_company','Energiprov',$2,$2)",[company,sender])
  await seed("insert into grid_owners(id,company_id,name,ediel_id,environment,is_active,lifecycle_status,owner_code) values($1,$2,'Provnät',$3,'test',true,'active','TES')",[grid,company,DSO])
  await seed(`insert into communication_routes(id,company_id,route_name,route_scope,grid_owner_id,environment_type,target_system,is_active,target_email)
    values($1,$2,'Mätning','metering_access',$3,'bilateral_test','ediel',true,$4)`,[route,company,grid,target])
  await seed(`insert into ediel_route_profiles(company_id,communication_route_id,route_name,environment,message_standard,payload_format,sender_ediel_id,receiver_ediel_id,
    application_reference,is_enabled,is_active,mailbox,smtp_host,smtp_port,smtp_to,receiver_email,transport_security_mode)
    values($1,$2,'Mätning','test','edifact','edifact',$3,$4,'23-DGI-PRODAT',true,true,$5,'smtp.example.invalid',465,$6,$6,'unencrypted')`,
  [company,route,sender,DSO,OPS_ADDRESS,target])
  const p = await openPermission({ company, facilities: [point], end: `${new Date().getUTCFullYear()+2}01010000`, answered: false })
  await seed(`insert into gridex_ediel_transport.attempts(id,message_id,company_id,environment,actor_user_id,owner,binding,
      entered_at,observed_at,classification,provider_result)
    select gen_random_uuid(),id,company_id,environment,$1,'{}',jsonb_build_object('originalHash',immutable_payload_hash,'to',$2::text),
      now(),now(),'accepted',jsonb_build_object('accepted',jsonb_build_array($2::text),'rejected','[]'::jsonb)
    from ediel_messages where company_id=$3 and message_code='Z13'`, [actor,target,company])
  const z14 = await receive('Z14', p, [{ point, reason: p.mode, end: p.end, status: 'A74' }])
  expect(z14.result).toMatchObject({ applied: true, status: 'active', permissionId: p.id })
  const { assignment } = await consent(p)
  await seed('update ediel_service_assignments set provider_actor_id=$1,actor_profile_id=$2,dso_actor_id=$3 where id=$4',[actor,profile,dso,assignment])
  await seed(`insert into gridex_service_administration.scope_versions(company_id,assignment_id,scope_basis_version,scope)
    select company_id,id,1,gridex_service_administration.scope_v1(a) from ediel_service_assignments a where id=$1`,[assignment])
  await seed(`insert into ediel_service_evidence(company_id,assignment_id,kind,source_reference,source_sha256,source_version,valid_from,status,approved_by,approved_at,approved_assignment_version,permission_termination_reason,permission_termination_at)
    values($1,$2,'service_contract','avslut',$3,'1','2026-01-01Z','verified',$4,now(),1,$5,date_trunc('minute',now())-interval '1 minute')`,[company,assignment,hash(assignment),actor,reason])
  async function command(action: 'end_assignment'|'terminate_permission', permissionId=p.id) {
    const [{ version }] = await query<{ version:number }>('select version::int from ediel_service_assignments where id=$1',[assignment])
    return executeEdielServiceAdministration({companyId:company,actorUserId:actor,command:{ action, assignmentId:assignment, expectedVersion:version,
      ...(action==='terminate_permission'?{permissionId,preferredRouteId:route}:{}) }})
  }
  async function window(start: Date) {
    const [row] = await query<{ coverage: string }>(`select gridex_ediel_services.periodic_window_v1(a,$2,$3,$4,$4::timestamptz+interval '1 hour') coverage
      from ediel_service_assignments a where id=$1`, [assignment,point,PRODUCT,start.toISOString()])
    return row.coverage
  }
  return { p, command, actor, company, point, sender, reason, window }
}

it(process.env.GRIDEX_JOURNEY_PG ? 'Sänder Z18V och tar emot Z15 i två bolag' : 'Z18V väntar på bekräftad subadress i två bolag', async () => {
  vi.useRealTimers()
  const a = await setup(A, '735999260731000007', 'B80')
  const b = await setup(B, '735999260731000014', 'B79')
  await db.exec('select gridex_ediel_wire_namespace.inspect_legacy_v1()')
  for (const [own, other] of [[a,b], [b,a]]) {
    const before = await state(other.p)
    const previous = ports.send.mock.calls.length
    const today = stockholmDateForInstant(new Date())
    const end = new Date(today + 'T00:00:00+01:00')
    expect(await own.window(new Date(end.getTime()-86400000))).toBe('eligible')
    expect(await own.command('end_assignment')).toMatchObject({status:'market_termination_required',permissionId:own.p.id})
    const tasks = () => query(`select metadata->>'source' as source,site_id,metering_point_id,priority,status,customer_id,description from customer_operation_tasks where company_id=$1
      and task_type='send_z18_market_termination'`, [own.company])
    const expectedTasks = [
      { source:'service_permission', site_id:null, metering_point_id:null, priority:'high', status:'open', customer_id:CUSTOMER[own.company], description:expect.stringContaining(own.p.id) },
    ]
    expect(await tasks()).toEqual(expectedTasks)
    await expect(own.command('terminate_permission', other.p.id)).rejects.toMatchObject({ code: 'P0002' })
    expect(await query("select id from ediel_outbox where company_id=$1",[own.company])).toEqual([])
    const result = await own.command('terminate_permission')
    expect(result).toMatchObject({status:'queued',message:{message_code:'Z18'}})
    const [message] = await query<EdielMessageRow>(`select * from ediel_messages where company_id=$1 and message_code='Z18'`,[own.company])
    expect(result).toMatchObject({message:{id:message.id}})
    expect(message).toMatchObject({company_id:own.company,customer_id:CUSTOMER[own.company],environment:'test',sender_ediel_id:own.sender,receiver_ediel_id:DSO})
    const day = today.replaceAll('-','')+'0000'
    const raw = message.raw_payload
    for (const field of [`UNB+UNOC:3+${own.sender}:ZZ+${DSO}:ZZ`, '++23-DGI-PRODAT', 'BGM+Z18+',
      `LIN+1++${own.point}:::9'`, `RFF+LI:${own.p.li}'`, `RFF+Z09:PERM-${own.point.slice(-5)}'`,
      `DTM+164:${day}:203'`, "CCI++Z13'CAV+S17'", `CCI++Z25'CAV+${own.reason}'`]) expect(raw).toContain(field)
    expect(raw).not.toContain(other.point)
    expect(raw).not.toContain('CAV+' + other.reason)
    const rows = await query<{id:string}>(`select id from ediel_outbox where company_id=$1 and ediel_message_id=$2 and status='queued'`, [own.company,message.id])
    expect(rows).toHaveLength(1)
    const deliver = () => sendOutboxItem({actorUserId:own.actor, outboxItemId:rows[0].id})
    const confirmAddress = () => seed(`update platform_actor_routes set metadata='{"subaddress_status":"not_required_confirmed"}' where actor_id=$1`, [dso])
    expect(await getEdielOutboundReadinessBlocker(message)).toBeNull()
    await seed("update platform_actor_routes set metadata='{}' where actor_id=$1", [dso])
    expect(await getEdielOutboundReadinessBlocker(message)).toContain('prodat_receiver_not_ready:missing_prodat_route')
    expect(await tasks()).toEqual(expectedTasks)
    expect(ports.send).toHaveBeenCalledTimes(previous)
    // PGlite räcker till stoppet. Transportjournalens djupa funktionskedja kräver PostgreSQL.
    if (!process.env.GRIDEX_JOURNEY_PG) {
      expect(await deliver()).toMatchObject({ status:'blocked',error:expect.stringContaining('missing_prodat_route') })
      expect(await query('select status,sent_at from ediel_outbox where company_id=$1',[own.company])).toEqual([{status:'blocked',sent_at:null}])
      expect(await tasks()).toEqual(expectedTasks)
      expect(await state(other.p)).toEqual(before)
      expect(ports.send).not.toHaveBeenCalled()
      await confirmAddress()
      continue
    }
    await confirmAddress()
    expect(await getEdielOutboundReadinessBlocker(message)).toBeNull()
    const sent = await deliver()
    expect(sent).toMatchObject({status:'sent',delivery:'new_acceptance'})
    expect(await deliver()).toMatchObject({status:'blocked'})
    expect(ports.send).toHaveBeenCalledTimes(previous+1)
    const mail = ports.send.mock.calls[previous][0]
    expect(mail.envelope).toEqual({from:OPS_ADDRESS,to:[target]})
    const [headers,body] = mail.raw.toString('latin1').split(/\r?\n\r?\n/)
    const wire = /Content-Transfer-Encoding: base64/i.test(headers) ? Buffer.from(body,'base64').toString('latin1') : body.trim()
    expect(wire.trim()).toBe(raw)
    expect(await query(`select classification,provider_result->'accepted' as accepted from gridex_ediel_transport.attempts where company_id=$1 and message_id=$2`,
      [own.company,message.id])).toEqual([{classification:'accepted',accepted:[target]}])
    expect(await query(`select status, sent_at is not null sent from ediel_outbox where company_id=$1`,[own.company]))
      .toEqual([{ status:'sent', sent:true }])
    const reply = await ends(own.p,own.p.points,day,own.reason)
    expect(await query(`select qualified_original_message_id as original from gridex_received_sources.permission_effect_receipts
      where company_id=$1 and source_message_id=$2`,[own.company,reply.message])).toEqual([{original:message.id}])
    expect(reply.result).toMatchObject({ applied:true,status:'ended',permissionId:own.p.id })
    expect(await state(own.p)).toMatchObject({status:'ended',approved_end_at:end,sites:[{facility_id:own.point,status:'ended'}]})
    expect(await own.window(end)).toBe('outside')
    expect(await state(other.p)).toEqual(before)
  }
}, 180000)
