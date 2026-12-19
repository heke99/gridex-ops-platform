// Owner decision B (2026-12-19): the sender identity guard on company_email_settings runs in PGlite
// with the table DDL from supabase/schema.sql and a minimal companies table (id, legal_company_id).
// Two companies and one workspace of company A. Not a full schema replay.
import { readFileSync } from 'node:fs'
import { PGlite } from '@electric-sql/pglite'
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest'

const schema = readFileSync('supabase/schema.sql', 'utf8')
const migration = readFileSync('supabase/migrations/20261219351000_company_email_sender_identity_guard.sql', 'utf8')
const A = 'a0000000-0000-4000-8000-00000000000a'
const B = 'b0000000-0000-4000-8000-00000000000b'
const A2 = 'a0000000-0000-4000-8000-0000000000a2'
let db: PGlite

function tableDdl() {
  const found = schema.match(/CREATE TABLE public\.company_email_settings \([\s\S]*?\n\);/)?.[0]
  if (!found) throw new Error('company_email_settings DDL missing from schema.sql')
  return found
}

async function attempt(sql: string, role?: 'authenticated') {
  await db.exec('begin')
  try {
    if (role) await db.exec(`set local role ${role}`)
    await db.exec(sql)
    await db.exec('commit')
    return null
  } catch (error) {
    await db.exec('rollback')
    return error instanceof Error ? error.message : String(error)
  }
}

async function row(companyId: string) {
  const { rows } = await db.query<Record<string, unknown>>(
    'select domain, sender_email, verification_status, verified_at, provider_domain_id, sender_mode from public.company_email_settings where company_id = $1', [companyId])
  return rows[0]
}

beforeAll(async () => {
  db = new PGlite()
  await db.exec(`create role anon nologin; create role authenticated nologin;
    create table public.companies (id uuid primary key, legal_company_id uuid references public.companies(id));
    insert into public.companies(id) values ('${A}'), ('${B}');
    insert into public.companies(id, legal_company_id) values ('${A2}', '${A}');`)
  await db.exec(tableDdl())
  await db.exec(migration)
  await db.exec('grant select, insert, update on public.company_email_settings to authenticated')
})
afterAll(async () => { await db?.close() })

beforeEach(async () => {
  await db.exec('delete from public.company_email_settings')
  await db.exec(`insert into public.company_email_settings(company_id, sender_name, sender_email, domain, verification_status, verified_at, provider_domain_id, sender_mode)
    values ('${B}', 'Kundtjänst B', 'kundtjanst@bolaget-b.se', 'bolaget-b.se', 'verified', now(), 'resend-b', 'verified_domain')`)
})

describe('avsändaridentitet per bolag i databasen', () => {
  it('bolag A kan inte verifiera eller börja verifiera bolag B:s domän', async () => {
    await db.exec(`insert into public.company_email_settings(company_id, sender_name, sender_email, domain)
      values ('${A}', 'A', 'kundtjanst@BOLAGET-B.se', ' Bolaget-B.se ')`)
    expect(await row(A)).toMatchObject({ domain: 'bolaget-b.se', sender_email: 'kundtjanst@bolaget-b.se', verification_status: 'not_started' })
    expect(await attempt(`update public.company_email_settings set verification_status = 'verified', verified_at = now(),
      provider_domain_id = 'resend-b', sender_mode = 'verified_domain' where company_id = '${A}'`)).toMatch(/company_email_domain_claimed_by_other_company/)
    expect(await attempt(`update public.company_email_settings set verification_status = 'pending_dns' where company_id = '${A}'`))
      .toMatch(/company_email_domain_claimed_by_other_company/)
    expect((await row(A)).verification_status).toBe('not_started')
  })

  it('en arbetsyta inom samma juridiska bolag får dela domän', async () => {
    await db.exec(`insert into public.company_email_settings(company_id, sender_name, sender_email, domain, verification_status, verified_at, sender_mode)
      values ('${A}', 'A', 'kundtjanst@bolaget-a.se', 'bolaget-a.se', 'verified', now(), 'verified_domain')`)
    expect(await attempt(`insert into public.company_email_settings(company_id, sender_name, sender_email, domain, verification_status, verified_at, sender_mode)
      values ('${A2}', 'A2', 'info@bolaget-a.se', 'bolaget-a.se', 'verified', now(), 'verified_domain')`)).toBeNull()
  })

  it('domänbyte startar om verifieringen', async () => {
    await db.exec(`update public.company_email_settings set domain = 'nya-b.se', sender_email = 'kundtjanst@nya-b.se' where company_id = '${B}'`)
    expect(await row(B)).toMatchObject({ domain: 'nya-b.se', verification_status: 'not_started', verified_at: null, provider_domain_id: null, sender_mode: 'fallback_platform_sender' })
  })

  it('en verifierad rad måste ha avsändaren på den verifierade domänen', async () => {
    expect(await attempt(`update public.company_email_settings set sender_email = 'kundtjanst@bolaget-a.se' where company_id = '${B}'`))
      .toMatch(/company_email_sender_outside_verified_domain/)
    expect(await attempt(`update public.company_email_settings set sender_email = 'info@bolaget-b.se' where company_id = '${B}'`)).toBeNull()
  })

  it('inloggade användare kan inte själva markera en domän som verifierad', async () => {
    await db.exec(`insert into public.company_email_settings(company_id, sender_name, sender_email, domain)
      values ('${A}', 'A', 'kundtjanst@bolaget-a.se', 'bolaget-a.se')`)
    expect(await attempt(`update public.company_email_settings set verification_status = 'verified', verified_at = now(),
      sender_mode = 'verified_domain' where company_id = '${A}'`, 'authenticated')).toMatch(/company_email_verification_server_only/)
    expect(await attempt(`update public.company_email_settings set provider_domain_id = 'resend-b' where company_id = '${A}'`, 'authenticated'))
      .toMatch(/company_email_verification_server_only/)
    expect(await attempt(`update public.company_email_settings set reply_to_email = 'svar@bolaget-a.se' where company_id = '${A}'`, 'authenticated')).toBeNull()
    expect((await row(A)).verification_status).toBe('not_started')
  })
})
