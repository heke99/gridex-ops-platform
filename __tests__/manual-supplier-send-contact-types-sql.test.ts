// Samlad åtgärdsplan 2026-12-19, avsnitt 13 (delspår 6): AVT-080 in the database.
// Runs the real send trigger (20261018183448) and its forward replacement
// (20261219200000) in PGlite on the real table DDL from supabase/schema.sql.
// The database must agree with the application rule: a fullmakt is only sent
// to the current supplier's 'poa', 'customer_service' or 'switching' address,
// never to a 'general' address alone. The reservation guard from
// 20261219150000 is loaded too, to prove both triggers coexist.
import { PGlite } from '@electric-sql/pglite'
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest'
import { MANUAL_SUPPLIER_POA_CONTACT_TYPES } from '@/lib/customer-operations/manualGridOwnerSendGuards'
import { readMigration, tableDdl } from './helpers/canonicalPgliteSchema'

const CO = '11111111-1111-4111-8111-111111111111'
const OTHER_CO = '99999999-9999-4999-8999-999999999999'
const CU = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa'
const SITE = 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb'
const POA = 'cccccccc-cccc-4ccc-8ccc-cccccccccccc'
const REQ = 'dddddddd-dddd-4ddd-8ddd-dddddddddddd'
const OUT = 'eeeeeeee-eeee-4eee-8eee-eeeeeeeeeeee'
const CIR = 'f1111111-1111-4111-8111-111111111111'
const DOC = 'f2222222-2222-4222-8222-222222222222'
const ES = 'f3333333-3333-4333-8333-333333333333'
const ACT = 'f4444444-4444-4444-8444-444444444444'
const PC = 'f5555555-5555-4555-8555-555555555555'
const PC_OTHER = 'f6666666-6666-4666-8666-666666666666'
const EMAIL = 'fullmakt@supplier.example'
const SHA = 'a'.repeat(64)
const PATH = `companies/${CO}/customers/${CU}/powers-of-attorney/${POA}/fullmakt-${SHA}.pdf`

const TABLES = ['customer_sites', 'customer_info_requests', 'electricity_suppliers', 'platform_market_actors', 'platform_actor_contacts',
  'platform_actor_roles', 'grid_owner_information_requests', 'manual_email_outbox', 'powers_of_attorney', 'grid_owners', 'customer_site_resolution']

function sendTriggerFrom(migration: string) {
  const start = migration.indexOf('create or replace function public.gridex_assert_verified_site_owner_for_manual_outbox()')
  expect(start).toBeGreaterThan(-1)
  const end = migration.indexOf('\n$$;', start)
  return migration.slice(start, end + 4)
}

let db: PGlite
beforeAll(async () => {
  db = new PGlite()
  // Reference defaults call unrelated helpers; a random text value stands in.
  for (const name of TABLES) await db.exec(tableDdl(`public.${name}`).replace(/ DEFAULT public\.gridex_[a-z_]+\([^)]*\)\)?/g, ' DEFAULT gen_random_uuid()::text')
    .replace(/,\n\s+normalized_facility_id text GENERATED ALWAYS AS \(public\.gridex_normalize_facility_id\(facility_id\)\) STORED/, ''))
  // The fullmakt currency function is not under test here; it is held true so
  // only the contact category decides the outcome.
  await db.exec(`create function public.gridex_manual_reply_poa_current_v1(uuid,uuid,uuid,uuid,uuid,text,uuid) returns boolean language sql as $$ select true $$`)
  const original = readMigration('20261018183448_manual_mail_automatic_application.sql')
  await db.exec(sendTriggerFrom(original))
  await db.exec(`create or replace trigger manual_email_outbox_verified_site_owner_tg
    before insert or update of status,external_delivery,request_id,company_id,to_email on public.manual_email_outbox
    for each row execute function public.gridex_assert_verified_site_owner_for_manual_outbox();`)
  await db.exec(readMigration('20261219150000_manual_outbox_fullmakt_binding_guard.sql'))
}, 60_000)
afterAll(async () => { await db?.close() })

async function seed(input: { contactType: string; boundContact?: string; extra?: { id: string; type: string } } ) {
  await db.exec(TABLES.map((name) => `delete from public.${name};`).join(' '))
  await db.query(`insert into public.customer_sites(id,company_id,customer_id,current_supplier_id,status,protected_identity) values ($1,$2,$3,$4,'active',false)`, [SITE, CO, CU, ES])
  await db.query(`insert into public.platform_market_actors(id,name,status,match_status) values ($1,'Leverantör AB','active','verified')`, [ACT])
  await db.query(`insert into public.platform_actor_roles(actor_id,actor_role,is_active) values ($1,'electricity_supplier',true)`, [ACT])
  await db.query(`insert into public.electricity_suppliers(id,name,is_active,platform_market_actor_id) values ($1,'Leverantör AB',true,$2)`, [ES, ACT])
  await db.query(`insert into public.platform_actor_contacts(id,actor_id,contact_type,email,channel,is_verified,verified_at) values ($1,$2,$3,$4,'email',true,now())`,
    [PC, ACT, input.contactType, EMAIL])
  if (input.extra) {
    await db.query(`insert into public.platform_actor_contacts(id,actor_id,contact_type,email,channel,is_verified,verified_at) values ($1,$2,$3,'annan@supplier.example','email',true,now())`,
      [input.extra.id, ACT, input.extra.type])
  }
  const contact = input.boundContact ?? PC
  const contactEmail = contact === PC ? EMAIL : 'annan@supplier.example'
  await db.query(`insert into public.customer_info_requests(id,company_id,customer_id,site_id,target_party_type,request_type,status,authorization_document_id,verified_payload)
    values ($1,$2,$3,$4,'current_supplier','supplier_contract_information','ready_to_send',$5,$6::jsonb)`,
  [CIR, CO, CU, SITE, DOC, JSON.stringify({ manual_supplier_request_id: REQ, supplier_id: ES, supplier_actor_id: ACT, supplier_contact_id: contact })])
  await db.query(`insert into public.powers_of_attorney(id,company_id,customer_id,site_id,customer_site_id,status,metadata) values ($1,$2,$3,$4,$4,'signed',$5::jsonb)`,
    [POA, CO, CU, SITE, JSON.stringify({ document_archive: { path: PATH, sha256: SHA } })])
  await db.query(`insert into public.grid_owner_information_requests(id,company_id,customer_id,customer_site_id,request_type,channel,status,poa_id,recipient_email,metadata)
    values ($1,$2,$3,$4,'current_supplier_contract_information_request','manual_email','ready_to_send',$5,$6,$7::jsonb)`,
  [REQ, CO, CU, SITE, POA, contactEmail, JSON.stringify({ customer_info_request_id: CIR, target_party: 'current_supplier', supplier_id: ES,
    supplier_actor_id: ACT, supplier_contact_id: contact, authorization_document_id: DOC })])
  return contactEmail
}

async function queue(toEmail: string, companyId = CO): Promise<string | null> {
  try {
    await db.query(`insert into public.manual_email_outbox(id,company_id,request_id,to_email,actual_recipient_email,subject,attachments,status,idempotency_key,external_delivery)
      values ($1,$2,$3,$4,$4,'Fullmakt',$5::jsonb,'queued','k-1',true)`,
    [OUT, companyId, REQ, toEmail, JSON.stringify([{ filename: 'fullmakt.pdf', kind: 'power_of_attorney_archived_pdf', poa_id: POA,
      expected_sha256: SHA, poa_document_path: PATH, content: 'JVBERi0=', contentType: 'application/pdf' }])])
    return null
  } catch (error) {
    const err = error as { code?: string; message?: string }
    expect(err.code).toBe('23514')
    return String(err.message)
  }
}

const REFUSED = 'manual_supplier_outbox_requires_verified_current_supplier'

describe('send trigger before the forward migration (20261018183448)', () => {
  it('still accepts a general supplier address for a fullmakt (the defect)', async () => {
    expect(await queue(await seed({ contactType: 'general' }))).toBeNull()
  })
})

describe('send trigger after 20261219200000', () => {
  beforeAll(async () => {
    await db.exec(readMigration('20261219200000_manual_supplier_send_fullmakt_contact_types.sql'))
  })
  beforeEach(async () => { await db.exec('delete from public.manual_email_outbox;') })

  it('accepts exactly the fullmakt categories the application sends to', async () => {
    expect([...MANUAL_SUPPLIER_POA_CONTACT_TYPES]).toEqual(['poa', 'customer_service', 'switching'])
    for (const type of MANUAL_SUPPLIER_POA_CONTACT_TYPES) {
      expect(await queue(await seed({ contactType: type }))).toBeNull()
    }
  })

  it('refuses a fullmakt to a general address alone', async () => {
    expect(await queue(await seed({ contactType: 'general' }))).toBe(REFUSED)
  })

  it('does not let a general address block a fullmakt category, nor be chosen over one', async () => {
    expect(await queue(await seed({ contactType: 'switching', extra: { id: PC_OTHER, type: 'general' } }))).toBeNull()
    expect(await queue(await seed({ contactType: 'switching', extra: { id: PC_OTHER, type: 'general' }, boundContact: PC_OTHER }))).toBe(REFUSED)
  })

  it('refuses a send in the name of another company (tenant isolation)', async () => {
    expect(await queue(await seed({ contactType: 'poa' }), OTHER_CO)).toBe('manual_outbox_request_ownership')
  })

  it('keeps the reservation guard from 20261219150000 working on the same row', async () => {
    expect(await queue(await seed({ contactType: 'poa' }))).toBeNull()
    await db.query(`update public.manual_email_outbox set status='sending', locked_by='w' where id=$1`, [OUT])
    const row = await db.query<{ status: string }>('select status from public.manual_email_outbox where id=$1', [OUT])
    expect(row.rows[0].status).toBe('sending')
    await db.query(`update public.manual_email_outbox set status='queued', attachments='[]'::jsonb where id=$1`, [OUT])
    await expect(db.query(`update public.manual_email_outbox set status='sending' where id=$1`, [OUT]))
      .rejects.toMatchObject({ message: 'manual_outbox_requires_one_authorised_fullmakt_extract' })
  })

  it('replaces the original function body except for the contact categories', () => {
    const before = sendTriggerFrom(readMigration('20261018183448_manual_mail_automatic_application.sql'))
    const after = sendTriggerFrom(readMigration('20261219200000_manual_supplier_send_fullmakt_contact_types.sql'))
    expect(after).toBe(before.replace("pc.contact_type in ('poa','customer_service','switching','general')", "pc.contact_type in ('poa','customer_service','switching')"))
    expect(after).not.toBe(before)
  })
})
