import { randomUUID } from 'node:crypto'
import type { PGlite } from '@electric-sql/pglite'
import { afterAll, beforeAll, expect, it, vi } from 'vitest'
import { upsertGridOwnerContactChannelAction } from '@/app/admin/network-owners/[id]/contact-channels/actions'
import { findGridOwnerManualContact } from '@/lib/customer-operations/manualGridOwnerSendGuards'
import { seedRows } from './helpers/companyPeople'
import { applyForwardMigration } from './helpers/forwardMigration'
import { createFullCanonicalDatabase } from './helpers/fullCanonicalSchemaDatabase'
import { pgliteServiceClient, prepareServiceRole } from './helpers/pgliteServiceClient'

const port = vi.hoisted(() => ({ client: null as ReturnType<typeof pgliteServiceClient> | null, guard: vi.fn() }))
vi.mock('@/lib/supabase/service', () => ({ get supabaseService() { return port.client } }))
vi.mock('@/lib/admin/guards', () => ({ requirePlatformAdminActionAccess: port.guard }))
vi.mock('next/cache', () => ({ revalidatePath: () => undefined }))
vi.mock('next/navigation', () => ({
  unstable_rethrow: () => undefined,
  redirect: (url: string) => {
    const params = new URL(url, 'https://prov.example').searchParams
    throw Error(params.get('status') + ' ' + params.get('message'))
  },
}))

let db: PGlite
const admin = randomUUID(), a = randomUUID(), b = randomUUID(), actor = randomUUID()
const channel = (companyId: string, gridOwnerId: string, channelType: string) =>
  findGridOwnerManualContact({ companyId, gridOwnerId, channelType })
function save(gridOwnerId: string, channelType: string, email: string, companyId = '') {
  const form = new FormData()
  for (const [key, value] of Object.entries({
    grid_owner_id: gridOwnerId, channel_type: channelType, company_id: companyId, email, is_enabled: 'on', is_verified: 'on',
  })) form.set(key, value)
  return upsertGridOwnerContactChannelAction(form)
}

beforeAll(async () => {
  db = await createFullCanonicalDatabase()
  await prepareServiceRole(db)
  await applyForwardMigration(db, '20270120679092_verified_manual_contact')
  await seedRows(db, `insert into public.companies(id,name) values ('${a}','Bolag A'),('${b}','Bolag B');
    insert into auth.users(id,email) values ('${admin}','admin@prov.example');
    insert into public.platform_market_actors(id,name) values ('${actor}','Provnät')`)
  await db.exec(`set request.jwt.claims='{"role":"service_role"}'`)
  port.client = pgliteServiceClient(() => db)
  port.guard.mockResolvedValue({ userId: admin })
}, 180_000)
afterAll(async () => { await db?.close() })

it('ger bara tjänsten läsrätt till kontaktvyn och öppnar inte det interna schemat', async () => {
  const view = 'public.grid_owner_manual_contact_candidates_v1'
  const source = 'gridex_ediel_readiness.manual_contact_technical_addresses_v1'
  const rights = await db.query(`select reloptions @> array['security_invoker=true'] as invoker,
    has_table_privilege('authenticated',oid,'SELECT') as member,
    has_table_privilege('anon',oid,'SELECT') as anon,
    has_table_privilege('service_role',oid,'SELECT') as service,
    has_table_privilege('service_role',oid,'INSERT,UPDATE,DELETE') as writer
    from pg_class where oid in ($1::regclass,$2::regclass)`, [view, source])
  expect(rights.rows).toEqual(Array(2).fill({ invoker: true, member: false, anon: false, service: true, writer: false }))
  await expect(db.transaction(async tx => {
    await tx.exec('set local role service_role')
    await tx.exec('select * from gridex_ediel_readiness.manual_contact_technical_addresses_v1')
  })).rejects.toThrow(/permission denied/)
})

it.each([
  ['power_of_attorney', 'UTILTS', '39981'],
  ['facility_information_request', 'PRODAT', '39982'],
])('stoppar %s när en %s-adress tillkommer före eller efter verifieringen', async (kind, family, id) => {
  const owner = randomUUID()
  await db.query("insert into public.grid_owners(id,name,owner_code,ediel_id) values ($1,'Provnät',$2,$2)", [owner, id])
  const local = 'teknisk_' + id + '@prov.example', shared = 'kontakt' + id + '@prov.example'
  await expect(save(owner, kind, shared)).rejects.toThrow(/^success /)
  await expect(save(owner, kind, local, a)).rejects.toThrow(/^success /)
  expect(await channel(a, owner, kind)).toMatchObject({ email: local })
  expect(await channel(b, owner, kind)).toMatchObject({ email: shared })
  const before = await db.query('select * from public.grid_owner_contact_channels where grid_owner_id=$1 order by id', [owner])
  await db.query(`insert into public.platform_actor_routes(actor_id,message_family,communication_type,communication_address)
    values ($1,$2,'SMTP',$3)`, [actor, family, ' \t' + local.toUpperCase() + '  '])
  // A:s kontakt är nu teknisk. Den får inte döljas av den gemensamma adressen.
  expect(await channel(a, owner, kind)).toBeNull()
  expect(await channel(b, owner, kind)).toMatchObject({ email: shared })
  await expect(save(owner, kind, local, b)).rejects.toThrow(/^error .*Ediel/)
  await expect(save(owner, kind, local)).rejects.toThrow(/^error .*Ediel/)
  expect((await db.query('select * from public.grid_owner_contact_channels where grid_owner_id=$1 order by id', [owner])).rows)
    .toEqual(before.rows)
  await expect(save(owner, kind, 'annan' + local, a)).rejects.toThrow(/^success /)
  expect(await channel(a, owner, kind)).toMatchObject({ email: 'annan' + local })
  expect(await channel(b, owner, kind)).toMatchObject({ email: shared })
})

it('behåller adresskontrollen för äldre nätägaruppgifter och Ediel-brevlådor', async () => {
  const owner = randomUUID()
  await db.query(`insert into public.grid_owners(id,name,owner_code,ediel_id,communication_email,contact_email,email)
    values ($1,'Äldre provnät','39983','39983','transport@prov.example','kontakt@prov.example','nät@prov.example')`, [owner])
  await db.exec("insert into public.ediel_mailboxes(mailbox_name,email_address) values ('Exempel','inkorg@prov.example')")
  for (const address of ['TRANSPORT@prov.example', 'kontakt@prov.example', 'nät@prov.example', 'inkorg@prov.example']) {
    await expect(save(owner, 'power_of_attorney', address)).rejects.toThrow(/^error .*Ediel/)
  }
  expect(await channel(a, owner, 'power_of_attorney')).toBeNull()
  await expect(save(owner, 'power_of_attorney', 'fullmakt@prov.example')).rejects.toThrow(/^success /)
  expect(await channel(a, owner, 'power_of_attorney')).toMatchObject({ email: 'fullmakt@prov.example' })
  await db.query("update public.grid_owners set contact_email='Fullmakt@prov.example' where id=$1", [owner])
  expect(await channel(a, owner, 'power_of_attorney')).toBeNull()
})

it.each([
  ['target_email', 'PRODAT', '39801'],
  ['endpoint', 'PRODAT', '39802'],
  ['receiver_email', 'UTILTS', '39803'],
  ['smtp_to', 'UTILTS', '39804'],
  ['smtp_from', 'PRODAT', '39805'],
  ['mailbox', 'PRODAT', '39806'],
])('spärrar en lokal Ediel-adress i %s för %s även efter verifiering', async (field, family, id) => {
  const owner = randomUUID(), kind = family === 'PRODAT' ? 'power_of_attorney' : 'facility_information_request'
  const shared = 'delad' + id + '@prov.example', other = 'person' + id + '@prov.example'
  await db.query("insert into public.grid_owners(id,name,owner_code,ediel_id) values ($1,'Provnät',$2,$2)", [owner, id])
  await expect(save(owner, kind, shared)).rejects.toThrow(/^success /)
  await expect(save(owner, kind, other, b)).rejects.toThrow(/^success /)
  expect(await channel(a, owner, kind)).toMatchObject({ email: shared })
  const address = (column: string) => field === column ? '  ' + shared.toUpperCase() + '  ' : null
  const route = await db.query<{ id: string }>(`insert into public.communication_routes(
      company_id,route_name,route_type,grid_owner_id,target_system,target_email,endpoint,supported_payload_version,environment_type,counterparty_ediel_id)
    values ($1,'Prov','ediel_partner',$2,'ediel',$3,$4,$5,'production',$6) returning id`,
  [a, owner, address('target_email'), address('endpoint'), family, id])
  if (!['target_email', 'endpoint'].includes(field)) {
    await db.query(`insert into public.ediel_route_profiles(company_id,communication_route_id,message_family,environment,
      receiver_ediel_id,receiver_email,smtp_to,smtp_from,mailbox) values ($1,$2,$3,'production',$4,$5,$6,$7,$8)`,
    [a, route.rows[0].id, family, id, address('receiver_email'), address('smtp_to'), address('smtp_from'), address('mailbox')])
  }
  expect.soft(await channel(a, owner, kind)).toBeNull()
  await expect.soft(save(owner, kind, shared, a)).rejects.toThrow(/^error .*Ediel/)
  await expect.soft(save(owner, kind, shared, b)).rejects.toThrow(/^error .*Ediel/)
  expect(await channel(b, owner, kind)).toMatchObject({ email: other })
})

it('skiljer tekniska avsändare och mottagare från vanliga mejlvägar', async () => {
  const owner = randomUUID(), kind = 'power_of_attorney'
  await db.query("insert into public.grid_owners(id,name,owner_code,ediel_id) values ($1,'Provnät','39807','39807')", [owner])
  await seedRows(db, `
    insert into public.communication_routes(company_id,route_name,route_type,grid_owner_id,target_system,target_email,endpoint)
      values ('${a}','Mejl','email_manual','${owner}','manual','kontakt@nat.example','svar@nat.example');
    insert into public.grid_owner_contact_routes(company_id,grid_owner_id,channel,target_email)
      values ('${a}','${owner}','ediel','ediel@nat.example'), ('${a}','${owner}','email','mejl@nat.example');
    insert into public.ediel_mailboxes(company_id,mailbox_name,smtp_from,smtp_to)
      values ('${a}','Teknisk','Från <FROM@box.example>','to@box.example');
    insert into public.ediel_actor_settings(company_id,actor_name,actor_ediel_id,mailbox,smtp_from_email,smtp_reply_to_email,contact_email)
      values ('${a}','Prov','39807','box@akt.example','from@akt.example','reply@akt.example','kontakt@akt.example');
    insert into public.ediel_transport_profiles(company_id,transport_channel,sender_email,receiver_email)
      values ('${a}','smtp','from@transport.example','to@transport.example');
    insert into public.ediel_counterparties(company_id,counterparty_name,counterparty_ediel_id,counterparty_role,email,email_address)
      values ('${a}','Prov','39807','test_portal','portal@akt.example','portal2@akt.example'),
             ('${a}','Nät','39808','grid_owner','handlaggare@akt.example',null);
    insert into public.platform_grid_owners(name,source,communication_email)
      values ('Provnät','actor_registry_backfill','arkiv@nat.example')`)
  for (const address of ['ediel@nat.example', 'from@box.example', 'to@box.example', 'box@akt.example',
    'from@akt.example', 'reply@akt.example', 'from@transport.example', 'to@transport.example',
    'portal@akt.example', 'portal2@akt.example', 'arkiv@nat.example']) {
    await expect.soft(save(owner, kind, address, a), address).rejects.toThrow(/^error .*Ediel/)
  }
  for (const email of ['kontakt@nat.example', 'svar@nat.example', 'mejl@nat.example', 'kontakt@akt.example', 'handlaggare@akt.example']) {
    await expect(save(owner, kind, email, a)).rejects.toThrow(/^success /)
    expect(await channel(a, owner, kind)).toMatchObject({ email })
    expect(await channel(b, owner, kind)).toBeNull()
  }
})

it('mäter syntetiska mottagare', async () => {
  const owner = randomUUID(), kind = 'power_of_attorney', size = 3000
  await db.query("insert into public.grid_owners(id,name,owner_code,ediel_id) values ($1,'Provnät','39815','39815')", [owner])
  await expect(save(owner,kind,'shared@perf.example')).rejects.toThrow(/^success /)
  await expect(save(owner,kind,'local@perf.example',a)).rejects.toThrow(/^success /)
  await seedRows(db, `
   insert into public.communication_routes(company_id,route_name,route_type,grid_owner_id,target_system,target_email,endpoint)
     select '${a}','R'||i,'ediel_partner','${owner}','ediel','r'||i||'@tech.example','s'||i||'@tech.example' from generate_series(1,${size}) i;
   insert into public.ediel_route_profiles(company_id,communication_route_id,message_family,environment,receiver_email,smtp_to,smtp_from,mailbox)
     select '${a}',id,'PRODAT','production',target_email,target_email,'local@tech.example','local@tech.example' from public.communication_routes
     where grid_owner_id='${owner}';
   insert into public.platform_actor_routes(actor_id,message_family,communication_type,communication_address)
     select '${actor}','UTILTS','SMTP','u'||i||'@tech.example' from generate_series(1,${size}) i;
   analyze public.communication_routes; analyze public.ediel_route_profiles; analyze public.platform_actor_routes;
   analyze public.grid_owner_contact_channels;`)
  const timings = []
  for (let i=0;i<4;i++) {
    const start = performance.now()
    expect(await channel(a,owner,kind)).toMatchObject({email:'local@perf.example'})
    const read = performance.now()
    await expect(save(owner,kind,'local@perf.example',a)).rejects.toThrow(/^success /)
    timings.push({read:Math.round(read-start), verify:Math.round(performance.now()-read)})
  }
  console.info('GD-BENCH',JSON.stringify(timings))
  await db.transaction(async tx => {
    await tx.exec("set local role service_role")
    const plan = await tx.query<{'QUERY PLAN':string}>(`explain (analyze, costs off)
      select is_technical_address from public.grid_owner_manual_contact_candidates_v1 where grid_owner_id='${owner}' and channel_type='${kind}'
        and is_enabled and is_verified and (company_id is null or company_id='${a}')`)
    console.info('GD-PLAN',plan.rows.map(r=>r['QUERY PLAN']).filter(r=>/Plan|communication_routes|ediel_route_profiles|platform_actor_routes|[Tt]ime:|Materialize|Function Scan/.test(r)).join('\n'))
  })
  for (const [label,statement] of Object.entries({"once":"CREATE OR REPLACE VIEW gridex_ediel_readiness.manual_contact_technical_addresses_v1\n WITH (security_invoker=true) AS\n SELECT lower(part.address) AS address\n FROM (\n   SELECT concat_ws(' ',g.communication_email,g.contact_email,g.email) AS value FROM public.grid_owners g\n   UNION ALL SELECT g.communication_email FROM public.platform_grid_owners g WHERE g.source='actor_registry_backfill'\n   UNION ALL SELECT concat_ws(' ',m.email_address,m.smtp_from,m.smtp_to) FROM public.ediel_mailboxes m\n   UNION ALL SELECT concat_ws(' ',a.mailbox,a.smtp_from_email,a.smtp_reply_to_email) FROM public.ediel_actor_settings a\n   UNION ALL SELECT r.communication_address FROM public.platform_actor_routes r\n   UNION ALL SELECT concat_ws(' ',r.target_email,r.endpoint) FROM public.communication_routes r WHERE r.route_type='ediel_partner'\n   UNION ALL SELECT concat_ws(' ',p.receiver_email,p.smtp_to,p.smtp_from,p.mailbox) FROM public.ediel_route_profiles p\n     WHERE p.route_type<>'email_manual'\n   UNION ALL SELECT concat_ws(' ',t.sender_email,t.receiver_email) FROM public.ediel_transport_profiles t WHERE t.transport_channel='smtp'\n   UNION ALL SELECT c.target_email FROM public.grid_owner_contact_routes c WHERE c.channel='ediel'\n   UNION ALL SELECT concat_ws(' ',p.email,p.email_address) FROM public.ediel_counterparties p\n     WHERE p.environment='test' AND (p.role='test_portal' OR p.counterparty_role='test_portal')\n ) sources\n CROSS JOIN LATERAL regexp_split_to_table(sources.value,'[[:space:]<>,;:()\"]+') AS part(address)\n WHERE position('@' IN part.address)>0;\n\nCREATE OR REPLACE VIEW public.grid_owner_manual_contact_candidates_v1\n WITH (security_invoker=true) AS\n SELECT c.id,c.grid_owner_id,c.company_id,c.channel_type,c.email,c.source,c.is_enabled,c.is_verified,c.verified_at,\n   lower(regexp_replace(c.email,'^[[:space:]]+|[[:space:]]+$','','g')) IN (SELECT t.address FROM gridex_ediel_readiness.manual_contact_technical_addresses_v1 t) AS is_technical_address\n FROM public.grid_owner_contact_channels c\n WHERE c.is_verified AND c.is_enabled;\n\n","array":"CREATE OR REPLACE VIEW gridex_ediel_readiness.manual_contact_technical_addresses_v1\n WITH (security_invoker=true) AS\n SELECT lower(part.address) AS address\n FROM (\n   SELECT concat_ws(' ',g.communication_email,g.contact_email,g.email) AS value FROM public.grid_owners g\n   UNION ALL SELECT g.communication_email FROM public.platform_grid_owners g WHERE g.source='actor_registry_backfill'\n   UNION ALL SELECT concat_ws(' ',m.email_address,m.smtp_from,m.smtp_to) FROM public.ediel_mailboxes m\n   UNION ALL SELECT concat_ws(' ',a.mailbox,a.smtp_from_email,a.smtp_reply_to_email) FROM public.ediel_actor_settings a\n   UNION ALL SELECT r.communication_address FROM public.platform_actor_routes r\n   UNION ALL SELECT concat_ws(' ',r.target_email,r.endpoint) FROM public.communication_routes r WHERE r.route_type='ediel_partner'\n   UNION ALL SELECT concat_ws(' ',p.receiver_email,p.smtp_to,p.smtp_from,p.mailbox) FROM public.ediel_route_profiles p\n     WHERE p.route_type<>'email_manual'\n   UNION ALL SELECT concat_ws(' ',t.sender_email,t.receiver_email) FROM public.ediel_transport_profiles t WHERE t.transport_channel='smtp'\n   UNION ALL SELECT c.target_email FROM public.grid_owner_contact_routes c WHERE c.channel='ediel'\n   UNION ALL SELECT concat_ws(' ',p.email,p.email_address) FROM public.ediel_counterparties p\n     WHERE p.environment='test' AND (p.role='test_portal' OR p.counterparty_role='test_portal')\n ) sources\n CROSS JOIN LATERAL regexp_split_to_table(sources.value,'[[:space:]<>,;:()\"]+') AS part(address)\n WHERE position('@' IN part.address)>0;\n\nCREATE OR REPLACE VIEW public.grid_owner_manual_contact_candidates_v1\n WITH (security_invoker=true) AS\n SELECT c.id,c.grid_owner_id,c.company_id,c.channel_type,c.email,c.source,c.is_enabled,c.is_verified,c.verified_at,\n   lower(regexp_replace(c.email,'^[[:space:]]+|[[:space:]]+$','','g')) = ANY(ARRAY(SELECT t.address FROM gridex_ediel_readiness.manual_contact_technical_addresses_v1 t)) AS is_technical_address\n FROM public.grid_owner_contact_channels c\n WHERE c.is_verified AND c.is_enabled;\n\n","unnest":"CREATE OR REPLACE VIEW gridex_ediel_readiness.manual_contact_technical_addresses_v1\n WITH (security_invoker=true) AS\n SELECT unnest(regexp_split_to_array(lower(sources.value),'[[:space:]<>,;:()\"]+')) AS address \n FROM (\n   SELECT concat_ws(' ',g.communication_email,g.contact_email,g.email) AS value FROM public.grid_owners g\n   UNION ALL SELECT g.communication_email FROM public.platform_grid_owners g WHERE g.source='actor_registry_backfill'\n   UNION ALL SELECT concat_ws(' ',m.email_address,m.smtp_from,m.smtp_to) FROM public.ediel_mailboxes m\n   UNION ALL SELECT concat_ws(' ',a.mailbox,a.smtp_from_email,a.smtp_reply_to_email) FROM public.ediel_actor_settings a\n   UNION ALL SELECT r.communication_address FROM public.platform_actor_routes r\n   UNION ALL SELECT concat_ws(' ',r.target_email,r.endpoint) FROM public.communication_routes r WHERE r.route_type='ediel_partner'\n   UNION ALL SELECT concat_ws(' ',p.receiver_email,p.smtp_to,p.smtp_from,p.mailbox) FROM public.ediel_route_profiles p\n     WHERE p.route_type<>'email_manual'\n   UNION ALL SELECT concat_ws(' ',t.sender_email,t.receiver_email) FROM public.ediel_transport_profiles t WHERE t.transport_channel='smtp'\n   UNION ALL SELECT c.target_email FROM public.grid_owner_contact_routes c WHERE c.channel='ediel'\n   UNION ALL SELECT concat_ws(' ',p.email,p.email_address) FROM public.ediel_counterparties p\n     WHERE p.environment='test' AND (p.role='test_portal' OR p.counterparty_role='test_portal')\n ) sources\n WHERE position('@' IN sources.value)>0;\nCREATE OR REPLACE VIEW public.grid_owner_manual_contact_candidates_v1\n WITH (security_invoker=true) AS\n SELECT c.id,c.grid_owner_id,c.company_id,c.channel_type,c.email,c.source,c.is_enabled,c.is_verified,c.verified_at,\n   lower(regexp_replace(c.email,'^[[:space:]]+|[[:space:]]+$','','g')) IN (SELECT t.address FROM gridex_ediel_readiness.manual_contact_technical_addresses_v1 t) AS is_technical_address\n FROM public.grid_owner_contact_channels c\n WHERE c.is_verified AND c.is_enabled;\n\n","position":"CREATE OR REPLACE VIEW gridex_ediel_readiness.manual_contact_technical_addresses_v1\n WITH (security_invoker=true) AS\n SELECT lower(sources.value) AS address \n FROM (\n   SELECT concat_ws(' ',g.communication_email,g.contact_email,g.email) AS value FROM public.grid_owners g\n   UNION ALL SELECT g.communication_email FROM public.platform_grid_owners g WHERE g.source='actor_registry_backfill'\n   UNION ALL SELECT concat_ws(' ',m.email_address,m.smtp_from,m.smtp_to) FROM public.ediel_mailboxes m\n   UNION ALL SELECT concat_ws(' ',a.mailbox,a.smtp_from_email,a.smtp_reply_to_email) FROM public.ediel_actor_settings a\n   UNION ALL SELECT r.communication_address FROM public.platform_actor_routes r\n   UNION ALL SELECT concat_ws(' ',r.target_email,r.endpoint) FROM public.communication_routes r WHERE r.route_type='ediel_partner'\n   UNION ALL SELECT concat_ws(' ',p.receiver_email,p.smtp_to,p.smtp_from,p.mailbox) FROM public.ediel_route_profiles p\n     WHERE p.route_type<>'email_manual'\n   UNION ALL SELECT concat_ws(' ',t.sender_email,t.receiver_email) FROM public.ediel_transport_profiles t WHERE t.transport_channel='smtp'\n   UNION ALL SELECT c.target_email FROM public.grid_owner_contact_routes c WHERE c.channel='ediel'\n   UNION ALL SELECT concat_ws(' ',p.email,p.email_address) FROM public.ediel_counterparties p\n     WHERE p.environment='test' AND (p.role='test_portal' OR p.counterparty_role='test_portal')\n ) sources\n WHERE position('@' IN sources.value)>0;CREATE OR REPLACE VIEW public.grid_owner_manual_contact_candidates_v1\n WITH (security_invoker=true) AS\n WITH tech AS MATERIALIZED (SELECT address FROM gridex_ediel_readiness.manual_contact_technical_addresses_v1) SELECT c.id,c.grid_owner_id,c.company_id,c.channel_type,c.email,c.source,c.is_enabled,c.is_verified,c.verified_at,\n   EXISTS(SELECT FROM tech t WHERE position(lower(c.email) IN t.address)>0 AND lower(c.email)=ANY(regexp_split_to_array(t.address,'[[:space:]<>,;:()\"]+'))) AS is_technical_address\n FROM public.grid_owner_contact_channels c\n WHERE c.is_verified AND c.is_enabled;\n\n","uncached":"CREATE OR REPLACE VIEW gridex_ediel_readiness.manual_contact_technical_addresses_v1\n WITH (security_invoker=true) AS\n SELECT lower(sources.value) AS address \n FROM (\n   SELECT concat_ws(' ',g.communication_email,g.contact_email,g.email) AS value FROM public.grid_owners g\n   UNION ALL SELECT g.communication_email FROM public.platform_grid_owners g WHERE g.source='actor_registry_backfill'\n   UNION ALL SELECT concat_ws(' ',m.email_address,m.smtp_from,m.smtp_to) FROM public.ediel_mailboxes m\n   UNION ALL SELECT concat_ws(' ',a.mailbox,a.smtp_from_email,a.smtp_reply_to_email) FROM public.ediel_actor_settings a\n   UNION ALL SELECT r.communication_address FROM public.platform_actor_routes r\n   UNION ALL SELECT concat_ws(' ',r.target_email,r.endpoint) FROM public.communication_routes r WHERE r.route_type='ediel_partner'\n   UNION ALL SELECT concat_ws(' ',p.receiver_email,p.smtp_to,p.smtp_from,p.mailbox) FROM public.ediel_route_profiles p\n     WHERE p.route_type<>'email_manual'\n   UNION ALL SELECT concat_ws(' ',t.sender_email,t.receiver_email) FROM public.ediel_transport_profiles t WHERE t.transport_channel='smtp'\n   UNION ALL SELECT c.target_email FROM public.grid_owner_contact_routes c WHERE c.channel='ediel'\n   UNION ALL SELECT concat_ws(' ',p.email,p.email_address) FROM public.ediel_counterparties p\n     WHERE p.environment='test' AND (p.role='test_portal' OR p.counterparty_role='test_portal')\n ) sources\n WHERE position('@' IN sources.value)>0;CREATE OR REPLACE VIEW public.grid_owner_manual_contact_candidates_v1\n WITH (security_invoker=true) AS\n SELECT c.id,c.grid_owner_id,c.company_id,c.channel_type,c.email,c.source,c.is_enabled,c.is_verified,c.verified_at,\n   EXISTS(SELECT FROM gridex_ediel_readiness.manual_contact_technical_addresses_v1 t WHERE position(lower(c.email) IN t.address)>0 AND lower(c.email)=ANY(regexp_split_to_array(t.address,'[[:space:]<>,;:()\"]+'))) AS is_technical_address\n FROM public.grid_owner_contact_channels c\n WHERE c.is_verified AND c.is_enabled;\n\n","spacetrim":"CREATE OR REPLACE VIEW gridex_ediel_readiness.manual_contact_technical_addresses_v1\n WITH (security_invoker=true) AS\n SELECT lower(sources.value) AS address \n FROM (\n   SELECT concat_ws(' ',g.communication_email,g.contact_email,g.email) AS value FROM public.grid_owners g\n   UNION ALL SELECT g.communication_email FROM public.platform_grid_owners g WHERE g.source='actor_registry_backfill'\n   UNION ALL SELECT concat_ws(' ',m.email_address,m.smtp_from,m.smtp_to) FROM public.ediel_mailboxes m\n   UNION ALL SELECT concat_ws(' ',a.mailbox,a.smtp_from_email,a.smtp_reply_to_email) FROM public.ediel_actor_settings a\n   UNION ALL SELECT r.communication_address FROM public.platform_actor_routes r\n   UNION ALL SELECT concat_ws(' ',r.target_email,r.endpoint) FROM public.communication_routes r WHERE r.route_type='ediel_partner'\n   UNION ALL SELECT concat_ws(' ',p.receiver_email,p.smtp_to,p.smtp_from,p.mailbox) FROM public.ediel_route_profiles p\n     WHERE p.route_type<>'email_manual'\n   UNION ALL SELECT concat_ws(' ',t.sender_email,t.receiver_email) FROM public.ediel_transport_profiles t WHERE t.transport_channel='smtp'\n   UNION ALL SELECT c.target_email FROM public.grid_owner_contact_routes c WHERE c.channel='ediel'\n   UNION ALL SELECT concat_ws(' ',p.email,p.email_address) FROM public.ediel_counterparties p\n     WHERE p.environment='test' AND (p.role='test_portal' OR p.counterparty_role='test_portal')\n ) sources\n WHERE position('@' IN sources.value)>0;CREATE OR REPLACE VIEW public.grid_owner_manual_contact_candidates_v1\n WITH (security_invoker=true) AS\n WITH tech AS MATERIALIZED (SELECT address FROM gridex_ediel_readiness.manual_contact_technical_addresses_v1) SELECT c.id,c.grid_owner_id,c.company_id,c.channel_type,c.email,c.source,c.is_enabled,c.is_verified,c.verified_at,\n   EXISTS(SELECT FROM tech t WHERE position(normalized.email IN t.address)>0 AND normalized.email=ANY(regexp_split_to_array(t.address,'[[:space:]<>,;:()\"]+'))) AS is_technical_address\n FROM public.grid_owner_contact_channels c\n CROSS JOIN LATERAL (SELECT lower(regexp_replace(c.email,'^[[:space:]]+|[[:space:]]+$','','g')) AS email OFFSET 0) normalized WHERE c.is_verified AND c.is_enabled;\n\n"})) {
    await db.exec(statement)
    const timings = []
    for (let i=0;i<5;i++) {
      const start = performance.now()
      expect(await channel(a,owner,kind)).toMatchObject({email:'local@perf.example'})
      timings.push(Math.round(performance.now()-start))
    }
    console.info('GD-STRATEGY',label,JSON.stringify(timings))
    await db.transaction(async tx => {
      await tx.exec("set local role service_role")
      const plan = await tx.query<{'QUERY PLAN':string}>(`explain (analyze, costs off)
        select is_technical_address from public.grid_owner_manual_contact_candidates_v1 where grid_owner_id='${owner}' and channel_type='${kind}'
          and is_enabled and is_verified and (company_id is null or company_id='${a}')`)
      console.info('GD-PLAN',plan.rows.map(r=>r['QUERY PLAN']).filter(r=>/Plan|communication_routes|ediel_route_profiles|platform_actor_routes|[Tt]ime:|Materialize|Function Scan/.test(r)).join('\n'))
    })
  }
},120_000)
