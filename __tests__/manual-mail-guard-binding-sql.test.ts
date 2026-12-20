// Contract review 2026-12-17: AVT-075, AVT-077, AVT-078 (database preflight)
// Runs the real forward migrations in PGlite on the real table DDL from
// supabase/schema.sql and proves that a manual e-mail can only be reserved
// ('sending') with the case's own fullmakt and exactly its archived extract.
// AVT-077 (owner decision 2026-12-20): a first request and every reminder to
// the grid owner each carry exactly one attachment, the fullmakt; a reminder
// to the current supplier carries none.
import assert from 'node:assert/strict'
import fs from 'node:fs'
import path from 'node:path'
import { PGlite } from '@electric-sql/pglite'
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest'

const CO = '11111111-1111-4111-8111-111111111111'
const OTHER_CO = '99999999-9999-4999-8999-999999999999'
const CU = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa'
const S1 = 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbb1'
const S2 = 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbb2'
const POA1 = 'cccccccc-cccc-4ccc-8ccc-ccccccccccc1'
const POA2 = 'cccccccc-cccc-4ccc-8ccc-ccccccccccc2'
const REQ = 'dddddddd-dddd-4ddd-8ddd-dddddddddddd'
const OUT = 'eeeeeeee-eeee-4eee-8eee-eeeeeeeeeeee'
const SHA = 'a'.repeat(64)
const PATH = `companies/${CO}/customers/${CU}/powers-of-attorney/${POA1}/fullmakt-${SHA}.pdf`

function tableDdl(schema: string, name: string): string {
  const found = schema.match(new RegExp(String.raw`CREATE TABLE public\.${name} \(.*?\n\);`, 's'))
  assert.ok(found, `Missing real table DDL ${name}`)
  // Reference defaults call unrelated helpers; a random text value stands in.
  return found[0].replace(/ DEFAULT public\.gridex_[a-z_]+\([^)]*\)\)?/g, " DEFAULT gen_random_uuid()::text")
}

let db: PGlite
beforeAll(async () => {
  const schema = fs.readFileSync(path.join(process.cwd(), 'supabase', 'schema.sql'), 'utf8')
  db = new PGlite()
  for (const name of ['grid_owner_information_requests', 'powers_of_attorney', 'manual_email_outbox']) await db.exec(tableDdl(schema, name))
  for (const name of ['20261219150000_manual_outbox_fullmakt_binding_guard.sql', '20261219210000_manual_outbox_customer_wide_fullmakt.sql',
    '20261219720000_manual_outbox_grid_owner_follow_up_fullmakt.sql']) {
    await db.exec(fs.readFileSync(path.join(process.cwd(), 'supabase', 'migrations', name), 'utf8'))
  }
}, 60_000)
afterAll(async () => { await db?.close() })

const extract = (overrides: Record<string, unknown> = {}) => JSON.stringify([{ filename: 'fullmakt.pdf', kind: 'power_of_attorney_archived_pdf',
  poa_id: POA1, expected_sha256: SHA, poa_document_path: PATH, content: 'JVBERi0=', contentType: 'application/pdf', ...overrides }])

async function reset(input: { poa?: Record<string, unknown>; requestPoa?: string | null; attachments?: string; followUp?: boolean; requestCompany?: string; requestType?: string } = {}) {
  await db.exec('delete from public.manual_email_outbox; delete from public.grid_owner_information_requests; delete from public.powers_of_attorney;')
  const poa = { site_id: S1, customer_site_id: S1, customer_id: CU, company_id: CO, ...input.poa }
  await db.query(`insert into public.powers_of_attorney(id,company_id,customer_id,site_id,customer_site_id,status,metadata)
    values ($1,$2,$3,$4,$5,'signed',$6::jsonb), ($7,$2,$3,$8,$8,'signed','{}'::jsonb)`,
  [POA1, poa.company_id, poa.customer_id, poa.site_id, poa.customer_site_id, JSON.stringify({ document_archive: { path: PATH, sha256: SHA } }), POA2, S2])
  await db.query(`insert into public.grid_owner_information_requests(id,company_id,customer_id,customer_site_id,request_type,channel,status,poa_id)
    values ($1,$2,$3,$4,$6,'manual_email','manual_email_queued',$5)`,
  [REQ, input.requestCompany ?? CO, CU, S1, input.requestPoa === undefined ? POA1 : input.requestPoa, input.requestType ?? 'facility_identifier_lookup'])
  await db.query(`insert into public.manual_email_outbox(id,company_id,request_id,to_email,actual_recipient_email,subject,attachments,status,idempotency_key,external_delivery,recipient_resolution)
    values ($1,$2,$3,'go@owner.example','go@owner.example','S',$4::jsonb,'queued','k-1',true,$5::jsonb)`,
  [OUT, CO, REQ, input.attachments ?? extract(), JSON.stringify(input.followUp ? { follow_up_kind: 'reminder' } : {})])
}

async function reserve(): Promise<string | null> {
  try {
    await db.query(`update public.manual_email_outbox set status='sending', locked_by='w' where id=$1`, [OUT])
    return null
  } catch (error) {
    const err = error as { code?: string; message?: string }
    expect(err.code).toBe('23514')
    return String(err.message)
  }
}

beforeEach(async () => { await reset() })

describe('database preflight on reservation', () => {
  it('reserves a first request bound to the case fullmakt with exactly its archived extract', async () => {
    expect(await reserve()).toBeNull()
  })
  it('rejects the fullmakt of facility S2 on a case for facility S (AVT-075)', async () => {
    await reset({ requestPoa: POA2, attachments: extract({ poa_id: POA2 }) })
    expect(await reserve()).toBe('manual_outbox_requires_fullmakt_for_case_facility')
  })
  it('rejects contradicting facility columns, another customer and a missing fullmakt (AVT-075)', async () => {
    await reset({ poa: { customer_site_id: S2 } })
    expect(await reserve()).toBe('manual_outbox_requires_fullmakt_for_case_facility')
    await reset({ poa: { customer_id: 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaa2' } })
    expect(await reserve()).toBe('manual_outbox_requires_fullmakt_for_case_facility')
    await reset({ requestPoa: null })
    expect(await reserve()).toBe('manual_outbox_requires_case_fullmakt')
  })
  it('rejects a case of another company (tenant isolation)', async () => {
    await reset({ requestCompany: OTHER_CO })
    expect(await reserve()).toBe('manual_outbox_requires_bound_case')
  })
  it('rejects zero, two or an unauthorised file on a first request (AVT-077)', async () => {
    await reset({ attachments: '[]' })
    expect(await reserve()).toBe('manual_outbox_requires_one_authorised_fullmakt_extract')
    const two = JSON.stringify([...JSON.parse(extract()), { filename: 'x.csv', content: 'eA==' }])
    await reset({ attachments: two })
    expect(await reserve()).toBe('manual_outbox_requires_one_authorised_fullmakt_extract')
    await reset({ attachments: extract({ kind: 'power_of_attorney_generated_pdf' }) })
    expect(await reserve()).toBe('manual_outbox_requires_one_authorised_fullmakt_extract')
  })
  it('rejects an extract whose locked hash or path differs from the archive record (AVT-078)', async () => {
    await reset({ attachments: extract({ expected_sha256: 'b'.repeat(64) }) })
    expect(await reserve()).toBe('manual_outbox_requires_one_authorised_fullmakt_extract')
    await reset({ attachments: extract({ expected_sha256: undefined }) })
    expect(await reserve()).toBe('manual_outbox_requires_one_authorised_fullmakt_extract')
    await reset({ attachments: extract({ poa_document_path: 'companies/x/old.pdf' }) })
    expect(await reserve()).toBe('manual_outbox_requires_one_authorised_fullmakt_extract')
  })
  it('reserves a reminder to the grid owner only with exactly the fullmakt (AVT-077, owner decision 2026-12-20)', async () => {
    await reset({ followUp: true })
    expect(await reserve()).toBeNull()
    await reset({ followUp: true, attachments: '[]' })
    expect(await reserve()).toBe('manual_outbox_requires_one_authorised_fullmakt_extract')
    const two = JSON.stringify([...JSON.parse(extract()), ...JSON.parse(extract())])
    await reset({ followUp: true, attachments: two })
    expect(await reserve()).toBe('manual_outbox_requires_one_authorised_fullmakt_extract')
    await reset({ followUp: true, attachments: extract({ expected_sha256: 'b'.repeat(64) }) })
    expect(await reserve()).toBe('manual_outbox_requires_one_authorised_fullmakt_extract')
  })
  it('never reserves a grid-owner reminder carrying another company\'s fullmakt (tenant isolation)', async () => {
    const foreignPoa = 'cccccccc-cccc-4ccc-8ccc-ccccccccccc9'
    await reset({ followUp: true, attachments: extract({ poa_id: foreignPoa }) })
    await db.query(`insert into public.powers_of_attorney(id,company_id,customer_id,site_id,customer_site_id,status,metadata) values ($1,$2,$3,$4,$4,'signed',$5::jsonb)`,
      [foreignPoa, OTHER_CO, CU, S1, JSON.stringify({ document_archive: { path: PATH, sha256: SHA } })])
    expect(await reserve()).toBe('manual_outbox_requires_one_authorised_fullmakt_extract')
    // A case of company A cannot be bound to company B's fullmakt either.
    await reset({ followUp: true, requestPoa: foreignPoa, attachments: extract({ poa_id: foreignPoa }) })
    await db.query(`insert into public.powers_of_attorney(id,company_id,customer_id,site_id,customer_site_id,status,metadata) values ($1,$2,$3,$4,$4,'signed',$5::jsonb)`,
      [foreignPoa, OTHER_CO, CU, S1, JSON.stringify({ document_archive: { path: PATH, sha256: SHA } })])
    expect(await reserve()).toBe('manual_outbox_requires_fullmakt_for_case_facility')
  })
  it('reserves a reminder to the current supplier only without attachments', async () => {
    await reset({ followUp: true, requestType: 'current_supplier_contract_information_request' })
    expect(await reserve()).toBe('manual_outbox_follow_up_must_not_attach_files')
    await reset({ followUp: true, attachments: '[]', requestType: 'current_supplier_contract_information_request' })
    expect(await reserve()).toBeNull()
  })
  it('does not interfere with terminal transitions of an unbound row', async () => {
    await reset({ attachments: '[]' })
    await db.query(`update public.manual_email_outbox set status='failed' where id=$1`, [OUT])
    const row = await db.query<{ status: string }>(`select status from public.manual_email_outbox where id=$1`, [OUT])
    expect(row.rows[0].status).toBe('failed')
  })
})
