// masterplan-free: plan 20261219 avtalsmallar step B (writer of the company settings the contract templates print).
// Runs the real forward migrations 20261222730000 (owner rule), 20261222741000 (columns and
// constraints) and 20261222750000 (the writer) in PostgreSQL (PGlite), over the table columns of
// companies, company_memberships and audit_logs from supabase/schema.sql. Two companies: only an
// active owner (through service_role) changes the settings of their own company, the checks match
// the column constraints, and every change writes one audit row with old and new values.
// Not hosted RLS or production qualification.
import fs from 'node:fs'
import path from 'node:path'
import { PGlite } from '@electric-sql/pglite'
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest'
import { COMPANY_A, COMPANY_B } from './helpers/contractDocumentFixtures'

type Row = Record<string, unknown>
const read = (file: string) => fs.readFileSync(path.join(process.cwd(), file), 'utf8')
const schema = read('supabase/schema.sql')
const templateMigration = read('supabase/migrations/20261222730000_contract_document_templates.sql')
const columnsMigration = read('supabase/migrations/20261222741000_company_contract_document_settings.sql')
const writerMigration = read('supabase/migrations/20261222750000_company_contract_document_settings_writer.sql')
const tables = ['companies', 'company_memberships', 'audit_logs']

const uid = (n: number) => `e7500000-0000-4000-8000-${String(n).padStart(12, '0')}`
const A = COMPANY_A.id, B = COMPANY_B.id, PAUSED = '00000000-0000-4000-8000-00000000000c'
const OWNER_A = uid(1), ADMIN_A = uid(2), MEMBER_A = uid(3), DISABLED_OWNER_A = uid(4), OWNER_B = uid(5), OWNER_PAUSED = uid(6)

const URL_A = 'https://testkraft.example.se/angerratt'
const COURT = 'Linköpings tingsrätt'
const PAYMENT = 'Faktura via bankgiro'

let db: PGlite

async function q<T extends Row = Row>(sql: string, params: unknown[] = []): Promise<T[]> {
  return (await db.query<T>(sql, params)).rows
}
async function settings(companyId: string): Promise<Row> {
  const [row] = await q(`select contract_withdrawal_info_url, contract_district_court, contract_payment_method
    from public.companies where id = $1`, [companyId])
  return row
}
function update(values: { company?: string; actor?: string | null; url?: string | null; court?: string | null; payment?: string | null } = {}) {
  return db.query<{ result: Row }>(`select public.gridex_update_company_contract_document_settings_v1($1, $2, $3, $4, $5) as result`, [
    values.company ?? A, 'actor' in values ? values.actor : OWNER_A,
    'url' in values ? values.url : URL_A, 'court' in values ? values.court : COURT, 'payment' in values ? values.payment : PAYMENT,
  ]).then((result) => result.rows[0].result)
}
async function failure(promise: Promise<unknown>): Promise<string> {
  try {
    await promise
  } catch (error) {
    return (error as Error).message
  }
  throw new Error('expected the database call to fail')
}
const audits = () => q(`select * from public.audit_logs where action = 'company.contract_document_settings_updated' order by created_at, id`)
const EMPTY = { contract_withdrawal_info_url: null, contract_district_court: null, contract_payment_method: null }

beforeAll(async () => {
  db = new PGlite()
  await db.exec(`create schema auth;
    create role anon; create role authenticated; create role service_role;
    create function auth.role() returns text language sql stable as $$select current_setting('test.role', true)$$;
    create function auth.uid() returns uuid language sql stable as $$select null::uuid$$;
    create function public.gridex_is_current_session_allowed() returns boolean language sql stable as $$select false$$;
    create function public.gridex_user_is_platform_admin() returns boolean language sql stable as $$select false$$;`)
  for (const name of tables) {
    const ddl = schema.match(new RegExp(String.raw`CREATE TABLE public\.${name} \([\s\S]*?\n\);`))![0]
    const columns = ddl.split('\n').slice(1, -1).filter((line) => /^    [a-z_][a-z0-9_]* /.test(line)).map((line) => {
      let column = line.trim().replace(/,$/, '').replace(/ NOT NULL/g, '')
      if (column.includes(' GENERATED ALWAYS AS')) column = column.slice(0, column.indexOf(' GENERATED ALWAYS AS'))
      if (/DEFAULT public\./.test(column)) column = column.slice(0, column.indexOf(' DEFAULT'))
      if (column.startsWith('id uuid')) column = 'id uuid primary key default gen_random_uuid()'
      return column
    })
    await db.exec(`create table public.${name} (${columns.join(', ')})`)
  }
  await db.exec(`alter table public.audit_logs alter column entity_type set not null, alter column entity_id set not null,
      alter column action set not null, alter column actor_type set not null, alter column request_id set not null,
      alter column correlation_id set not null, alter column resource_type set not null, alter column resource_id set not null;`)
  const canRead = schema.match(/CREATE FUNCTION public\.gridex_can_read_company\(p_company_id uuid\)[\s\S]*?\n\$\$;/)![0]
  await db.exec(canRead)
  await db.exec(templateMigration)
  await db.exec(columnsMigration)
  await db.exec(writerMigration)

  await db.query(`insert into public.companies(id, name, status) values ($1, $2, 'active'), ($3, $4, 'onboarding'), ($5, 'Pausat Test AB', 'paused')`,
    [A, COMPANY_A.namn, B, COMPANY_B.namn, PAUSED])
  await db.query(`insert into public.company_memberships(company_id, user_id, membership_role, status, is_active, disabled_at, removed_at, suspended_at)
    values ($1, $3, 'owner', 'active', true, null, null, null),
           ($1, $4, 'admin', 'active', true, null, null, null),
           ($1, $5, 'member', 'active', true, null, null, null),
           ($1, $6, 'owner', 'disabled', false, now(), null, null),
           ($2, $7, 'owner', 'active', true, null, null, null),
           ($8, $9, 'owner', 'active', true, null, null, null)`,
  [A, B, OWNER_A, ADMIN_A, MEMBER_A, DISABLED_OWNER_A, OWNER_B, PAUSED, OWNER_PAUSED])
})
afterAll(async () => { await db.close() })
beforeEach(async () => {
  await db.exec(`delete from public.audit_logs;
    update public.companies set contract_withdrawal_info_url = null, contract_district_court = null, contract_payment_method = null;`)
  await db.query(`select set_config('test.role', 'service_role', false)`)
})

describe('gridex_update_company_contract_document_settings_v1', () => {
  it('lets the active owner set the three settings of their own company, never the other company', async () => {
    const result = await update()
    expect(result).toMatchObject({ company_id: A, unchanged: false, contract_withdrawal_info_url: URL_A, contract_district_court: COURT,
      contract_payment_method: PAYMENT, changed_fields: ['contract_district_court', 'contract_payment_method', 'contract_withdrawal_info_url'] })
    expect(await settings(A)).toEqual({ contract_withdrawal_info_url: URL_A, contract_district_court: COURT, contract_payment_method: PAYMENT })
    expect(await settings(B)).toEqual(EMPTY)

    await update({ company: B, actor: OWNER_B, url: null, court: 'Malmö tingsrätt', payment: null })
    expect(await settings(B)).toEqual({ ...EMPTY, contract_district_court: 'Malmö tingsrätt' })
    expect(await settings(A)).toEqual({ contract_withdrawal_info_url: URL_A, contract_district_court: COURT, contract_payment_method: PAYMENT })
  })

  it('writes one audit row with the old and new values, and none for an unchanged save', async () => {
    await update({ url: null, court: null })
    await update()
    const rows = await audits()
    expect(rows).toHaveLength(2)
    expect(rows[1]).toMatchObject({
      company_id: A, actor_user_id: OWNER_A, actor_type: 'user', entity_type: 'company', entity_id: A, resource_type: 'company', resource_id: A,
      correlation_id: `company-contract-document-settings:${A}`,
      old_values: { contract_withdrawal_info_url: null, contract_district_court: null, contract_payment_method: PAYMENT },
      new_values: { contract_withdrawal_info_url: URL_A, contract_district_court: COURT, contract_payment_method: PAYMENT },
    })
    expect(rows[1].metadata).toEqual({ source: 'contract_document_settings', changed_fields: ['contract_district_court', 'contract_withdrawal_info_url'] })

    const unchanged = await update()
    expect(unchanged).toMatchObject({ unchanged: true, changed_fields: [] })
    expect(await audits()).toHaveLength(2)
  })

  it('clears a setting given as null or blank', async () => {
    await update()
    await update({ url: '', court: '   ', payment: null })
    expect(await settings(A)).toEqual(EMPTY)
    expect((await audits()).at(-1)).toMatchObject({ new_values: EMPTY })
  })

  it('refuses admins, members, inactive owners and owners of another company, and changes nothing', async () => {
    for (const actor of [ADMIN_A, MEMBER_A, DISABLED_OWNER_A, OWNER_B, uid(99)]) {
      expect(await failure(update({ actor }))).toBe('contract_document_template_owner_required')
    }
    expect(await failure(update({ company: B, actor: OWNER_A }))).toBe('contract_document_template_owner_required')
    expect(await settings(A)).toEqual(EMPTY)
    expect(await settings(B)).toEqual(EMPTY)
    expect(await audits()).toEqual([])
  })

  it('refuses a paused company and callers other than service_role', async () => {
    expect(await failure(update({ company: PAUSED, actor: OWNER_PAUSED }))).toBe('contract_document_template_company_not_operational')
    for (const role of ['authenticated', 'anon', '']) {
      await db.query(`select set_config('test.role', $1, false)`, [role])
      expect(await failure(update())).toBe('contract_document_template_service_role_required')
    }
    await db.query(`select set_config('test.role', 'service_role', false)`)
    expect(await failure(update({ actor: null }))).toBe('contract_document_template_scope_required')
    expect(await settings(A)).toEqual(EMPTY)
  })

  it.each([
    'http://testkraft.example.se/angerratt',
    'testkraft.example.se/angerratt',
    'https://testkraft',
    'https://testkraft.example.se/ånger rätt',
    `https://testkraft.example.se/${'a'.repeat(500)}`,
    'https://testkraft.example.se/\nx',
    ' https://testkraft.example.se/angerratt',
  ])('refuses the withdrawal web address %j with a named error', async (url) => {
    expect(await failure(update({ url }))).toBe('company_contract_document_settings_withdrawal_url_invalid')
    expect(await settings(A)).toEqual(EMPTY)
  })

  it.each(['Linköping', ' Linköpings tingsrätt', 'Linköpings tingsrätt ', 'tingsrätt', `${'A'.repeat(120)} tingsrätt`, 'Linköpings\ttingsrätt'])(
    'refuses the district court %j with a named error', async (court) => {
      expect(await failure(update({ court }))).toBe('company_contract_document_settings_district_court_invalid')
      expect(await settings(A)).toEqual(EMPTY)
    })

  it.each(['x', ' Faktura', 'Faktura ', 'Faktura\nvia bankgiro', 'F'.repeat(121)])(
    'refuses the payment method %j with a named error', async (payment) => {
      expect(await failure(update({ payment }))).toBe('company_contract_document_settings_payment_method_invalid')
      expect(await settings(A)).toEqual(EMPTY)
    })

  it('accepts every value the column constraints accept (the checks agree)', async () => {
    for (const [url, court, payment] of [
      ['https://a.se/x', 'Umeå tingsrätt', 'Autogiro'],
      [`https://testkraft.example.se/${'a'.repeat(450)}`, `${'B'.repeat(100)}s tingsrätt`, 'P'.repeat(120)],
      ['https://testkraft.example.se?fraga=1#del', 'Göteborgs tingsrätt', 'Faktura via bankgiro 123-4567'],
    ]) {
      await update({ url, court, payment })
      expect(await settings(A)).toEqual({ contract_withdrawal_info_url: url, contract_district_court: court, contract_payment_method: payment })
    }
  })

  it('is executable by service_role only', async () => {
    const grants = await q<{ grantee: string }>(`select grantee::regrole::text as grantee from (
      select (aclexplode(proacl)).grantee from pg_proc where proname = 'gridex_update_company_contract_document_settings_v1') g`)
    const names = grants.map((row) => row.grantee)
    expect(names).toContain('service_role')
    expect(names).not.toContain('authenticated')
    expect(names).not.toContain('anon')
    expect(names).not.toContain('-')
  })
})
