import { readFileSync } from 'node:fs'
import type { PGlite } from '@electric-sql/pglite'
import { afterAll, beforeAll, expect, it } from 'vitest'
import { createFullCanonicalDatabase } from './helpers/fullCanonicalSchemaDatabase'
import { insertMigrationReferenceRows } from './helpers/migrationReferenceRows'

const uid = (n: number) => '7b000000-0000-4000-8000-' + String(n).padStart(12, '0')
const a = uid(1), b = uid(2), member = uid(3), admin = uid(5)
const review = uid(21), emptyReview = uid(23), mail = uid(40), otherMail = uid(41), second = uid(42)
const standalone = uid(92)
let db: PGlite

async function seed() {
  await db.query(`insert into public.companies(id,name,status,lifecycle_status,is_active) values
 ($1,'Synthetic M08 A','active','active',true),($2,'Synthetic M08 B','active','active',true)`, [uid(1), uid(2)])
  for (const n of [3, 4, 5]) {
    const user = uid(n), email = 'staff-' + n + '@example.invalid'
    await db.query('insert into auth.users(id,email,email_confirmed_at) values ($1,$2,now())', [user, email])
    await db.query(`insert into auth.sessions(id,user_id,not_after,aal) values($1,$2,now()+interval '1 day','aal2')`, [uid(10 + n), user])
    await db.query(`insert into public.user_profiles(id,user_status,email,active_company_id) values($1,'active',$2,$3)`, [user, email, n === 5 ? null : uid(n - 2)])
  }
  await db.query(`insert into public.admin_users(user_id,role,is_active) values ($1,'platform_admin',true)`, [uid(5)])
  await db.query(`insert into public.permissions(key,name,is_active) values ('metering.write','metering.write',true) on conflict do nothing`)
  for (const n of [0, 1]) {
    const co = uid(n + 1), user = uid(n + 3), role = uid(10 + n), key = 'syntetisk_' + (n ? 'b' : 'a')
    await db.query(`insert into public.company_memberships(company_id,user_id,membership_role,status,is_active,accepted_at)
     values ($1,$2,'member','active',true,now())`, [co, user])
    await db.query(`insert into public.roles(id,key,name,scope) values ($1,$2,$2,'company')`, [role, key])
    const perm = await db.query(`insert into public.role_permissions(role_id,role_key,permission_id,permission_key)
     select $1,$2,p.id,p.key from public.permissions p where p.key='metering.write' and p.is_active`, [role, key])
    expect(perm.affectedRows).toBe(1)
    await db.query(`insert into public.user_roles(user_id,company_id,role,role_id) values ($1,$2,$3,$4)`, [user, co, key, role])
    const reviewId = uid(21 + n)
    await db.query(`insert into public.ediel_rule_reviews(id,company_id,environment,rule_id,subject_type,subject_key,status,input_refs,outcome,rule_edition,review_hash)
    values ($1,$2,'test','M08','metering_error',$3,'action_required','{}','{}','R44.5.6',$4)`, [reviewId, co, reviewId, reviewId.replaceAll('-', '').repeat(2)])
    await db.query(`insert into public.tenant_ediel_profiles(company_id,environment,market,is_enabled,valid_from) values($1,'test','electricity',true,now()-interval '84 days')`, [co])
    await db.query(`insert into public.tenant_actor_identifiers(company_id,environment,actor_id,identifier_type,identifier_value,valid_from)
    values ($1,'test',$2,'EdielId',$3,now()-interval '84 days')`, [co, uid(51 + n), n ? '44444' : '33333'])
    await db.query(`insert into public.tenant_actor_roles(company_id,environment,actor_id,role_code,valid_from)
    values ($1,'test',$2,'electricity_supplier',now()-interval '84 days')`, [co, uid(51 + n)])
  }
  await db.query(`insert into public.platform_market_actors(id,name) values ($1,'Synthetic agent')`, [uid(50)])
  await db.query(`insert into public.platform_actor_identifiers(actor_id,identifier_type,identifier_value,source,is_verified,valid_from)
   values ($1,'EdielId','22222','manual',true,current_date-84)`, [uid(50)])
  // Only the two pre-existing mandates, as in helpers/sharedAddressStack.ts.
  // No activation, login, message, receipt, revocation or test in replica mode.
  await db.exec('set local session_replication_role=replica')
  await db.query(`insert into public.tenant_counterparty_relations
   (id,company_id,environment,counterparty_actor_id,relation_type,is_enabled,valid_from,edi_agreement_reference,
    edi_agreement_signed_on,mandate_roles,svk_approved_on,svk_approval_reference,processing_reference,mandate_functions,
    agreement_updated_by,agent_start_notice_on,notice_reference,assignment_reference,assignment_signed_on,processing_signed_on)
   select x.id,x.co,'test',$5,'ediel_transport_agent',true,
      public.gridex_withdrawal_business_day_end_v1((current_date-56)::timestamp at time zone 'Europe/Stockholm'),
      'synthetic agreement',
      current_date-84,array['electricity_supplier'],current_date-84,'synthetic approval','synthetic processing','metering',
      $6,current_date-84,'synthetic notice','synthetic assignment',current_date-84,current_date-84
   from (values ($1::uuid,$2::uuid),($3::uuid,$4::uuid)) as x(id,co)`, [uid(60), uid(1), uid(61), uid(2), uid(50), uid(5)])
  await db.exec('set local session_replication_role=origin')
  await db.query(`insert into public.ediel_mailboxes(id,environment,mailbox_name,email_address,mailbox_type,is_active,is_shared_platform_mailbox,metadata)
    values ($1,'test','Shared M08','shared@example.invalid','shared',true,true,'{"scope":"platform_shared"}')`, [uid(32)])
  // Produce actual receipts from synthetic E66 messages.
  await db.query(`insert into gridex_ediel_readiness.source_editions(source_version,input_manifest,catalog) values (repeat('1',64),'{}',
   '[{"family":"UTILTS","code":"E66","direction":"inbound","applicationReferences":["M08"],"receiverRoles":["supplier"]}]')`)
  await db.query(`insert into public.ediel_rule_packs(id,market,family,guide_version,guide_revision,unh_association_code,valid_from,status,source_document,source_hash)
   values ($1,'electricity','UTILTS','25.A','5','E5SE5A',current_date-84,'active','synthetic M08',repeat('1',64))`, [uid(80)])
  await db.query(`insert into public.ediel_message_profiles(id,rule_pack_id,message_code,direction,business_process,profile_key,profile)
   values ($1,$2,'E66','inbound','metering','UTILTS:E66:25.A:r5','{"family":"UTILTS","messageCode":"E66","canonicalDirection":"inbound"}')`, [uid(81), uid(80)])
  for (const n of [0, 1, 2]) {
    const forB = n === 1, co = uid(forB ? 2 : 1), legal = forB ? '44444' : '33333', mail = uid(40 + n), xid = uid(70 + n)
    const wire = "UNB+UNOC:3+11111+22222+261221:1200+T" + n + "++M08++++1'UNH+1+UTILTS:D:02B:UN:E5SE5A'BGM+E66'NAD+MR+" + legal + "'FTX+AAI+++Mätvärde " + n + "'UNT+5+1'UNZ+1+T" + n + "'"
    await db.query(`insert into public.inbound_email_messages(id,company_id,environment,mailbox_id,received_at,subject,raw_email,from_address)
     values ($1,$2,'test',$3,now()-interval '21 days','synthetic_subject','synthetic_private_body','private@example.invalid')`, [mail, co, uid(32)])
    await db.query(`insert into public.ediel_messages(id,company_id,inbound_email_message_id,environment,direction,message_received_at,message_family,message_code,raw_payload,status)
    values ($1,$2,$3,'test','inbound',now()-interval '21 days','UTILTS','E66',$4,'received')`, [xid, co, mail, wire])
    const r = await db.query(`select h.status,h.reason,h.company_id=x.company_id and h.company_id=m.company_id
    and h.source_received_at=x.message_received_at and h.source_received_at=m.received_at
    and h.context#>>'{facts,transportRelation,id}'=$2
    and h.context->>'transportActorId'=$3 and h.context->>'legalActorId'=$4
    and h.payload_sha256=encode(sha256(convert_to(x.raw_payload,'UTF8')),'hex') as exact
    from public.ediel_messages x join gridex_ediel_inbound_context.receipts h on h.source_message_id=x.id
    join public.inbound_email_messages m on x.inbound_email_message_id=m.id where x.id=$1`,
      [xid, uid(forB ? 61 : 60), uid(50), uid(forB ? 52 : 51)])
    expect(r.rows).toEqual([{ status: 'ready', reason: null, exact: true }])
  }
  // The platform admin also needs the existing company permission to document a review.
  await db.query(`insert into public.company_memberships(company_id,user_id,membership_role,status,is_active,accepted_at)
    values ($1,$2,'member','active',true,now())`, [a, admin])
  await db.query(`insert into public.user_roles(user_id,company_id,role,role_id) values($1,$2,'syntetisk_a',$3)`, [admin, a, uid(10)])
  await db.query(`insert into public.ediel_rule_reviews(id,company_id,environment,rule_id,subject_type,subject_key,status,input_refs,outcome,rule_edition,review_hash)
    select $1::uuid,company_id,environment,rule_id,subject_type,$1::text,status,input_refs,outcome,rule_edition,review_hash
    from public.ediel_rule_reviews where id=$2`, [emptyReview, review])
  await db.query(`insert into public.ediel_messages(id,company_id,environment,direction,message_family,message_code,sender_ediel_id,message_received_at)
    values ($1,$2,'test','inbound','UTILTS','E66','11111',now()),($3,$4,'test','inbound','UTILTS','E66','11111',now())`,
    [standalone, a, uid(93), b])
}

beforeAll(async () => {
  db = await createFullCanonicalDatabase()
  await db.exec(`set row_security=on; set check_function_bodies=on; alter role service_role with bypassrls;
    grant usage on schema auth to authenticated, service_role; set time zone 'Europe/Stockholm'`)
  // The next full capture already includes the migration. Exercise the installed functions in either case.
  const { rows } = await db.query<{ installed: boolean }>(
    "select to_regprocedure('public.gridex_m08_report_options_v1(uuid,text)') is not null as installed",
  )
  if (!rows[0].installed) {
    await db.exec(readFileSync('supabase/migrations/20270120679162_ediel_m08_report_scope.sql', 'utf8'))
  }
  await insertMigrationReferenceRows(db, [
    'gridex_ediel_retention.record_class_catalog', 'gridex_correction_process.epochs', 'gridex_ediel_retention.process_class_catalog',
  ], name => /^(20260924073337|20261001012305|20261001015945)_/.test(name))
  await db.exec('begin')
  await seed()
  await db.exec('commit')
}, 180_000)

afterAll(async () => { await db?.close() })

async function options(company: string, user = admin, environment = 'test') {
  return db.transaction(async tx => {
    await tx.exec('set local role authenticated')
    await tx.query("select set_config('request.jwt.claims', $1, true)", [
      JSON.stringify({ role: 'authenticated', sub: user, session_id: user === admin ? uid(15) : uid(13), aal: 'aal2' }),
    ])
    expect((await tx.query('select id from public.inbound_email_messages')).rows).toEqual([])
    const { rows } = await tx.query<{ id: string }>('select * from public.gridex_m08_report_options_v1($1,$2)', [company, environment])
    for (const row of rows) expect(Object.keys(row).sort()).toEqual(['id', 'received_at'])
    return rows.map(row => row.id)
  })
}

async function document(reviewId: string, reportMessageId: string | null, actor = admin) {
  return db.transaction(async tx => {
    await tx.exec(`set local role service_role; set local request.jwt.claims='{"role":"service_role"}'`)
    const { rows } = await tx.query<{ result: string }>(
      "select public.gridex_ediel_rule_review_act_v1($1,$2,$3,'document',$4)->>'result' as result",
      [a, actor, reviewId, { documentation: { reportMessageId, rationale: 'Synthetic M08' } }],
    )
    return rows[0].result
  })
}

async function snapshot() {
  const { rows } = await db.query(`select
    (select jsonb_agg(r order by r.id) from public.ediel_rule_reviews r) as reviews,
    (select jsonb_agg(e order by e.id) from public.ediel_rule_review_events e) as events`)
  return rows[0]
}

async function expectNoDispatch() {
  const { rows } = await db.query(`select
    not exists(select from public.ediel_messages where direction='outbound') and
    not exists(select from public.ediel_message_intents) and
    not exists(select from public.ediel_outbox) and
    not exists(select from public.outbound_requests) and
    not exists(select from public.grid_owner_data_requests) and
    not exists(select from public.customer_info_requests) and
    not exists(select from public.customer_operation_jobs) as quiet`)
  expect(rows).toEqual([{ quiet: true }])
}

const unavailable = { code: '55000', message: 'ediel_rule_review_report_unavailable' }

it('accepts a standalone inbound Ediel ID or null and refuses foreign, linked and missing IDs', async () => {
  expect(await document(emptyReview, null)).toBe('documented')
  expect(await document(emptyReview, standalone)).toBe('documented')
  expect(await document(emptyReview, null)).toBe('documented')
  const before = await snapshot()
  for (const id of [otherMail, uid(70), uid(71), uid(93), uid(99)]) {
    await expect(document(emptyReview, id)).rejects.toMatchObject(unavailable)
  }
  expect(await snapshot()).toEqual(before)
  await expectNoDispatch()
})

it('protects the precise review point even with no previous or proposed report', async () => {
  const customer = uid(6), site = uid(7), point = uid(8), protectedReview = uid(24)
  await db.query(`insert into public.customers(id,company_id,customer_type,status,customer_number,full_name)
    values ($1,$2,'private','active','K-1','Synthetic M08')`, [customer, a])
  await db.query("insert into public.customer_sites(id,company_id,customer_id,site_name) values ($1,$2,$3,'M08')", [site, a, customer])
  await db.query(`insert into public.metering_points(id,company_id,customer_id,site_id,metering_point_id)
    values ($1,$2,$3,$4,'735999000000007201')`, [point, a, customer, site])
  await db.query('insert into public.customer_protected_identities(company_id,customer_id) values ($1,$2)', [a, customer])
  await db.query(`insert into public.ediel_rule_reviews(id,company_id,environment,rule_id,subject_type,subject_key,metering_point_id,
    status,input_refs,outcome,rule_edition,review_hash)
    select $1::uuid,company_id,environment,rule_id,subject_type,$1::text,$2,status,input_refs,outcome,rule_edition,review_hash
    from public.ediel_rule_reviews where id=$3`, [protectedReview, point, review])
  const before = await snapshot()
  await expect(document(protectedReview, null)).rejects.toMatchObject(unavailable)
  await expect(document(protectedReview, standalone)).rejects.toMatchObject(unavailable)
  expect(await snapshot()).toEqual(before)
  await expectNoDispatch()
})

it('rejects first save, replay, replacement and clear if the shared mandate ends after selection', async () => {
  expect(await options(a, member)).toEqual([])
  expect(await options(a, admin, 'production')).toEqual([])
  expect(await options(b)).toEqual([otherMail])
  await expect(document(review, mail, member)).rejects.toMatchObject(unavailable)
  expect(await document(review, mail)).toBe('documented')
  expect(await document(review, mail)).toBe('unchanged')
  expect(await options(a)).toEqual([mail, second])

  // End the assignment in a separate committed request. Its exclusive end must be a Swedish workday.
  const closed = await db.transaction(async tx => {
    await tx.exec(`set local role service_role; set local request.jwt.claims='{"role":"service_role"}'`)
    return tx.query(`select public.gridex_admin_close_agent_mandate_v1($1,$2,current_date-42,
      (public.gridex_withdrawal_business_day_end_v1((current_date-14)::timestamp at time zone 'Europe/Stockholm')
        at time zone 'Europe/Stockholm')::date - 1,'Synthetic handover',$3) as id`, [a, uid(60), admin])
  })
  expect(closed.rows).toEqual([{ id: uid(60) }])
  expect(await options(a)).toEqual([])
  expect(await options(b)).toEqual([otherMail])

  expect((await db.query('select documentation from public.ediel_rule_reviews where id=$1', [review])).rows)
    .toMatchObject([{ documentation: { reportMessageId: mail } }])
  const before = await snapshot()
  await expect(document(emptyReview, second)).rejects.toMatchObject(unavailable)
  for (const id of [mail, second, standalone, null]) {
    await expect(document(review, id)).rejects.toMatchObject(unavailable)
  }
  expect(await snapshot()).toEqual(before)
  await expectNoDispatch()
})

// R19. The public entry point delegates the protected-customer decision to the private selector.
it('grants only the M08 entry point to authenticated and keeps the selector private', async () => {
  const { rows } = await db.query(`select p.proname, p.prosecdef, pg_get_function_result(p.oid) as result,
    array(select acl.grantee::regrole::text from aclexplode(coalesce(p.proacl, acldefault('f', p.proowner))) acl
          where acl.grantee <> p.proowner and acl.privilege_type = 'EXECUTE' order by 1) as grants,
    has_function_privilege('authenticated', p.oid, 'EXECUTE') as allowed,
    has_function_privilege('authenticated', p.oid, 'EXECUTE WITH GRANT OPTION') as delegable,
    has_function_privilege('anon', p.oid, 'EXECUTE') as anonymous,
    has_function_privilege('service_role', p.oid, 'EXECUTE') as service
    from pg_proc p where p.oid in (
      'public.gridex_m08_report_options_v1(uuid,text)'::regprocedure,
      'gridex_ediel_inbound_context.m08_candidates_v1(uuid,text,uuid)'::regprocedure
    ) order by p.proname`)
  const common = { result: 'TABLE(id uuid, received_at timestamp with time zone)', delegable: false, anonymous: false, service: false }
  expect(rows).toEqual([
    { ...common, proname: 'gridex_m08_report_options_v1', prosecdef: true, grants: ['authenticated'], allowed: true },
    { ...common, proname: 'm08_candidates_v1', prosecdef: false, grants: [], allowed: false },
  ])
})

it('hides report options when the only open M08 review belongs to a protected customer', async () => {
  const customer = uid(101), site = uid(102), point = uid(103)
  await db.transaction(async tx => {
    await tx.query(`insert into public.customers(id,company_id,customer_type,status,customer_number,full_name)
      values ($1,$2,'private','active','K-2','Synthetic M08 B')`, [customer, b])
    await tx.query("insert into public.customer_sites(id,company_id,customer_id,site_name) values ($1,$2,$3,'M08')", [site, b, customer])
    await tx.query(`insert into public.metering_points(id,company_id,customer_id,site_id,metering_point_id)
      values ($1,$2,$3,$4,'735999000000007202')`, [point, b, customer, site])
    const linked = await tx.query(`update public.ediel_rule_reviews set metering_point_id=$1
      where company_id=$2 and environment='test' and rule_id='M08' and status='action_required' and resolved_at is null`, [point, b])
    expect(linked.affectedRows).toBe(1)
    const read = async () => {
      await tx.exec('set local role authenticated')
      await tx.query("select set_config('request.jwt.claims', $1, true)", [
        JSON.stringify({ role: 'authenticated', sub: admin, session_id: uid(15), aal: 'aal2' }),
      ])
      const { rows } = await tx.query("select * from public.gridex_m08_report_options_v1($1,'test')", [b])
      await tx.exec('reset role')
      return rows
    }
    expect(await read()).toEqual([{ id: otherMail, received_at: expect.any(Date) }])
    await tx.query('insert into public.customer_protected_identities(company_id,customer_id) values ($1,$2)', [b, customer])
    expect(await read()).toEqual([])
    await tx.rollback()
  })
  expect(await options(b)).toEqual([otherMail])
  await expectNoDispatch()
})
