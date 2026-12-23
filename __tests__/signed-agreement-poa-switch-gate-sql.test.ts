// The fullmakt registered from an uploaded signed agreement, written by the real code
// (registerAgreementPowerOfAttorney → savePowerOfAttorney, saveCustomerAuthorizationDocument) into
// the complete canonical schema, against the unchanged supplier switch rule (20261208550000).
// Synthetic people only. Not hosted RLS qualification.
import { readFileSync } from 'node:fs'
import type { PGlite } from '@electric-sql/pglite'
import { beforeAll, describe, expect, it, vi } from 'vitest'

const io = vi.hoisted(() => ({ client: null as unknown }))
vi.mock('server-only', () => ({}))
vi.mock('@/lib/supabase/service', () => ({
  supabaseService: new Proxy({}, { get: (_target, key) => (io.client as Record<string | symbol, unknown>)[key] }),
}))
vi.mock('@/lib/operations/powerOfAttorneyWorkflow', () => ({
  powerOfAttorneyCoverageFromScopes: () => ({}), ensureAuthorizationScopeFromPowerOfAttorney: async () => null, resolveCustomerBlockersAfterSignedPowerOfAttorney: async () => ({ resolved: 0 }),
}))
vi.mock('@/lib/customers/poaDocuments', () => ({ ensurePoaPdfArchive: async () => undefined }))
vi.mock('@/lib/customers/uploadedPoaUnblock', () => ({ unblockWorkWaitingForUploadedPoa: async () => ({ status: 'done' }) }))

import type { SupabaseClient } from '@supabase/supabase-js'
import { contractHasSupplierSwitchPoa, registerAgreementPowerOfAttorney } from '@/lib/customer-contracts/agreementPowerOfAttorney'
import { parseAgreementPoaForm } from '@/lib/customer-contracts/agreementPowerOfAttorneyForm'
import { currentStockholmCalendarDate } from '@/lib/time/stockholm'
import { createFullCanonicalDatabase } from './helpers/fullCanonicalSchemaDatabase'
import { createPostgrestStandIn } from './portal-withdrawal-postgrest'

const id = (n: number) => `5f000000-0000-4000-8000-${n.toString(16).padStart(12, '0')}`
const COMPANY = id(1), OTHER_COMPANY = id(2), CUSTOMER = id(3), SITE = id(5), POINT = id(7), CONTRACT = id(10), OTHER_CONTRACT = id(11), ACTOR = id(20), AGREEMENT = id(21)

let db: PGlite
let seq = 1000
async function seed(table: string, values: Record<string, unknown>) {
  const cols = (await db.query<{ attname: string; type: string; required: boolean }>(`
    select a.attname, format_type(a.atttypid, a.atttypmod) as type, a.attnotnull and not a.atthasdef and a.attgenerated = '' as required
    from pg_attribute a where a.attrelid = $1::regclass and a.attnum > 0 and not a.attisdropped`, [`public.${table}`])).rows
  const row: Record<string, unknown> = {}
  for (const { attname, type, required } of cols) {
    if (required) row[attname] = type.endsWith('[]') ? '{}' : type === 'uuid' ? id(++seq) : /^(integer|bigint|smallint|numeric)/.test(type) ? 0
      : type === 'boolean' ? false : type.startsWith('timestamp') || type === 'date' ? '2026-11-01' : type === 'jsonb' ? '{}' : 'fixture'
  }
  Object.assign(row, values)
  const names = Object.keys(row)
  await db.query(`insert into public.${table} (${names.join(', ')}) values (${names.map((_, i) => `$${i + 1}`).join(', ')})`, names.map((name) => row[name]))
}

const today = currentStockholmCalendarDate()
const governing = async (contract: string, company = COMPANY) => (await db.query<{ v: string | null }>(
  'select public.gridex_supplier_switch_power_of_attorney_v1($1, $2, statement_timestamp()) as v', [company, contract])).rows[0].v
const register = async (ticked: Record<string, string>, signedOn = today) => {
  const choice = parseAgreementPoaForm(new Map(Object.entries({ poa_in_agreement_signer: 'Anna Exempel', ...ticked })), { signedOn })
  return registerAgreementPowerOfAttorney(io.client as SupabaseClient, {
    companyId: COMPANY, customerId: CUSTOMER, contractId: CONTRACT, siteId: SITE, actorUserId: ACTOR, choice: choice!,
    document: { storagePath: `companies/${COMPANY}/customers/${CUSTOMER}/site-${SITE}/complete_agreement/1_avtal.pdf`, sha256: 'a'.repeat(64), fileName: 'avtal.pdf', sizeBytes: 100, authorizationDocumentId: AGREEMENT },
  })
}
async function inCase(run: () => Promise<void>) {
  await db.exec('begin')
  try { await run() } finally { await db.exec('rollback') }
}

beforeAll(async () => {
  db = await createFullCanonicalDatabase()
  await db.exec(`insert into gridex_correction_process.epochs(table_name)
    select distinct c.relname from pg_trigger t join pg_class c on c.oid = t.tgrelid join pg_proc p on p.oid = t.tgfoid
    where p.proname = 'capture_v1' and p.pronamespace = 'gridex_correction_process'::regnamespace`)
  await db.exec(`insert into gridex_ediel_retention.process_class_catalog values ('correction_process_fact_body', 'facts', 'fixture')`)
  await db.exec(readFileSync('supabase/migrations/20261208550000_supplier_switch_power_of_attorney_send_gate.sql', 'utf8'))
  await db.exec(readFileSync('supabase/migrations/20261231999996_poa_scope_facility_information.sql', 'utf8'))
  await db.exec('set session_replication_role = replica')
  await db.query(`insert into auth.users(id) values ($1)`, [ACTOR])
  await seed('companies', { id: COMPANY, name: 'Bolag A' })
  await seed('companies', { id: OTHER_COMPANY, name: 'Bolag B' })
  await seed('customers', { id: CUSTOMER, company_id: COMPANY, customer_type: 'private', personal_number: '198112189876' })
  await seed('customer_sites', { id: SITE, company_id: COMPANY, customer_id: CUSTOMER, facility_id: '735999000000000017' })
  await seed('metering_points', { id: POINT, company_id: COMPANY, customer_id: CUSTOMER, site_id: SITE, customer_site_id: SITE })
  for (const contract of [CONTRACT, OTHER_CONTRACT]) {
    await seed('customer_contracts', { id: contract, company_id: COMPANY, customer_id: CUSTOMER, site_id: SITE, customer_site_id: SITE, metering_point_id: POINT, status: 'signed' })
  }
  await db.exec('set session_replication_role = origin')
  io.client = { ...createPostgrestStandIn(() => db), auth: { getUser: async () => ({ data: { user: { id: ACTOR } }, error: null }) } }
}, 600_000)

describe('the fullmakt in an uploaded agreement and the supplier switch rule', () => {
  it('a ticked switch fullmakt authorizes the switch of its own contract, from the signing day', () => inCase(async () => {
    expect(await governing(CONTRACT)).toBeNull()
    const { powerOfAttorneyId } = await register({ poa_in_agreement_switch: 'yes', poa_in_agreement_information: 'yes' })
    expect(await governing(CONTRACT)).toBe(powerOfAttorneyId)
    expect(await contractHasSupplierSwitchPoa(COMPANY, CONTRACT)).toBe(true)
    expect(await governing(OTHER_CONTRACT)).toBeNull()
    expect(await governing(CONTRACT, OTHER_COMPANY)).toBeNull()
    // The readiness view's other conditions are not this test's subject.
    await db.exec(`alter view public.customer_contract_lifecycle_readiness_v rename to readiness_original_v;
      create view public.customer_contract_lifecycle_readiness_v as select c.company_id, c.customer_id, c.id as customer_contract_id,
        true as switch_ready, '{}'::text[] as blockers, 'signed'::text as lifecycle_stage from public.customer_contracts c`)
    const ready = await db.query<{ r: Record<string, unknown> }>('select public.gridex_assert_supplier_switch_ready($1, $2) as r', [COMPANY, CONTRACT])
    expect(ready.rows[0].r).toMatchObject({ ready: true, power_of_attorney_id: powerOfAttorneyId })
  }))

  it('a fullmakt for information only never authorizes the switch, and does not displace one that does', () => inCase(async () => {
    await register({ poa_in_agreement_information: 'yes' })
    expect(await governing(CONTRACT)).toBeNull()
    expect(await contractHasSupplierSwitchPoa(COMPANY, CONTRACT)).toBe(false)
    const { powerOfAttorneyId } = await register({ poa_in_agreement_switch: 'yes' })
    await register({ poa_in_agreement_information: 'yes' })
    expect(await governing(CONTRACT)).toBe(powerOfAttorneyId)
  }))

  it('stores the agreement as evidence, company-bound', () => inCase(async () => {
    const { powerOfAttorneyId, warnings } = await register({ poa_in_agreement_switch: 'yes' })
    expect(warnings).toEqual([])
    const document = await db.query('select company_id, customer_contract_id, document_type, status, file_checksum from public.customer_authorization_documents where power_of_attorney_id = $1', [powerOfAttorneyId])
    expect(document.rows).toEqual([{ company_id: COMPANY, customer_contract_id: CONTRACT, document_type: 'power_of_attorney', status: 'active', file_checksum: 'a'.repeat(64) }])
    const audit = await db.query(`select company_id, actor_user_id from public.audit_logs where action = 'power_of_attorney.registered_from_signed_agreement'`)
    expect(audit.rows).toEqual([{ company_id: COMPANY, actor_user_id: ACTOR }])
  }))
})
