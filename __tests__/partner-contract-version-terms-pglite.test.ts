// OPS-1811B-18 (finding IDs, not masterplan register IDs)
// gridex_create_partner_contract_v1 must store binding_months, notice_months and automatic renewal
// of the exact contract product version selected by the offer resolver (migration 20261201230020).
// PGlite hosts the canonical tables and the actual RPC; the offer resolver is replaced by a fixed
// synthetic offer as in supabase/tests/20261201230010_partner_contract_poa_scope_and_terms_test.sql.
// Table triggers are not installed here; the native pgTAP test covers the trigger-enabled path.
import type { PGlite } from '@electric-sql/pglite'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { functionDdl, readMigration, tableDdl } from './helpers/canonicalPgliteSchema'

const predecessor = readMigration('20261201230010_partner_poa_move_out_scope.sql')
const migration = readMigration('20261201230020_partner_contract_version_terms.sql')

const COMPANY = '00000000-0000-4000-8000-000000000001'
const OTHER_COMPANY = '00000000-0000-4000-8000-000000000002'
const CLIENT = '00000000-0000-4000-8000-000000000009'
const PRODUCT = '00000000-0000-4000-8000-0000000000a1'
const FOREIGN_PRODUCT = '00000000-0000-4000-8000-0000000000b1'
const VERSIONS = {
  fixed24: '00000000-0000-4000-8000-0000000000a2',
  flexible: '00000000-0000-4000-8000-0000000000a4',
  open: '00000000-0000-4000-8000-0000000000a5',
  foreign: '00000000-0000-4000-8000-0000000000b2',
}

let db: PGlite

async function selectVersion(versionId: string, productId = PRODUCT) {
  await db.exec(`create or replace function public.gridex_resolve_partner_api_offer_v1(p_company_id uuid, p_offer_reference text, p_customer_type text default null::text)
    returns jsonb language sql as $f$ select jsonb_build_object('energy_direction', 'consumption',
      'publication_version_id', '00000000-0000-4000-8000-0000000000a3', 'contract_product_version_id', '${versionId}',
      'contract_product_id', '${productId}', 'contract_type', 'fixed') $f$`)
}

let sequence = 0
async function createContract(withPoa = false) {
  sequence += 1
  const payload = {
    offer_reference: 'OFF-1', external_customer_id: `ext-${sequence}`,
    customer: { type: 'private', first_name: 'A', last_name: 'B', identity_number: '198001011234', email: `a${sequence}@example.invalid` },
    site: { electricity_type: 'consumption', street: 'Gatan 1', postal_code: '11111', city: 'Stad' },
    ...(withPoa ? { power_of_attorney: { accepted: true, transaction_type: 'SWITCH', poa_type: 'web', signer_name: 'A B' } } : {}),
  }
  const result = await db.query<{ r: { contract_reference: string } }>(
    'select public.gridex_create_partner_contract_v1($1, $2, $3::jsonb) as r', [COMPANY, CLIENT, JSON.stringify(payload)],
  )
  const reference = result.rows[0].r.contract_reference
  const contract = (await db.query<{ id: string; company_id: string; contract_product_version_id: string; binding_months: number | null; notice_months: number | null; auto_renew_enabled: boolean; contract_name: string }>(
    `select id, company_id, contract_product_version_id, binding_months, notice_months, auto_renew_enabled, contract_name
     from public.customer_contracts where customer_contract_reference = $1`, [reference],
  )).rows[0]
  return contract
}

beforeEach(async () => {
  const { PGlite } = await import('@electric-sql/pglite')
  db = new PGlite()
  await db.exec(`create schema auth; create schema extensions;
    create function auth.role() returns text language sql stable as
      $$ select nullif(current_setting('request.jwt.claim.role', true), '') $$`)
  for (const fn of ['public.gridex_new_public_resource_reference', 'public.gridex_normalize_email', 'public.gridex_normalize_org_number',
    'public.gridex_normalize_personal_number', 'public.gridex_normalize_phone', 'public.gridex_normalize_facility_id']) await db.exec(functionDdl(fn))
  for (const table of ['integration_api_clients', 'contract_products', 'contract_product_versions', 'customers', 'customer_sites',
    'customer_contracts', 'powers_of_attorney']) await db.exec(tableDdl(`public.${table}`))
  await db.exec(`
    insert into public.integration_api_clients(id, company_id, name, key_prefix, secret_hash, status)
      values ('${CLIENT}', '${COMPANY}', 'Partner', 'pk_test', 'x', 'active');
    insert into public.contract_products(id, company_id, name, product_code, product_category) values
      ('${PRODUCT}', '${COMPANY}', 'Fast 24', 'F24', 'electricity'),
      ('${FOREIGN_PRODUCT}', '${OTHER_COMPANY}', 'Other tenant', 'OT', 'electricity');
    insert into public.contract_product_versions(id, contract_product_id, version_number, customer_type, contract_type, energy_direction,
      binding_months, notice_months, automatic_renewal, pricing_model, content_sha256) values
      ('${VERSIONS.fixed24}', '${PRODUCT}', 1, 'private', 'fixed', 'consumption', 24, 3, true, 'fixed', repeat('a', 64)),
      ('${VERSIONS.flexible}', '${PRODUCT}', 2, 'private', 'fixed', 'consumption', 12, 1, false, 'fixed', repeat('b', 64)),
      ('${VERSIONS.open}', '${PRODUCT}', 3, 'private', 'fixed', 'consumption', null, null, false, 'fixed', repeat('c', 64)),
      ('${VERSIONS.foreign}', '${FOREIGN_PRODUCT}', 1, 'private', 'fixed', 'consumption', 36, 6, true, 'fixed', repeat('d', 64));
  `)
  // Prerequisites of 20261201230010: an installed RPC and offer resolver. The predecessor body
  // (OPS-1811-25, before OPS-1811B-18) then replaces the snapshot's RPC.
  await selectVersion(VERSIONS.fixed24)
  await db.exec(functionDdl('public.gridex_create_partner_contract_v1'))
  await db.exec(`begin;\n${predecessor}\ncommit;`)
  await db.exec(`set request.jwt.claim.role = 'service_role'`)
})

afterEach(async () => { await db?.close() })

describe('OPS-1811B-18 partner contract stores the selected version terms', () => {
  it('stored no terms before the forward migration (reproduction)', async () => {
    await selectVersion(VERSIONS.fixed24)
    const contract = await createContract()
    expect(contract.contract_product_version_id).toBe(VERSIONS.fixed24)
    expect(contract).toMatchObject({ binding_months: null, notice_months: null, auto_renew_enabled: false })
  })

  it('stores binding, notice and renewal of exactly the chosen version after 20261201230020', async () => {
    await db.exec(`begin;\n${migration}\ncommit;`)

    await selectVersion(VERSIONS.fixed24)
    const fixed = await createContract(true)
    expect(fixed).toMatchObject({
      company_id: COMPANY, contract_product_version_id: VERSIONS.fixed24, contract_name: 'Fast 24',
      binding_months: 24, notice_months: 3, auto_renew_enabled: true,
    })
    const poa = (await db.query<{ scope: string }>('select scope from public.powers_of_attorney where customer_contract_id = $1', [fixed.id])).rows
    expect(poa).toEqual([{ scope: 'supplier_switch' }])

    await selectVersion(VERSIONS.flexible)
    expect(await createContract()).toMatchObject({
      contract_product_version_id: VERSIONS.flexible, binding_months: 12, notice_months: 1, auto_renew_enabled: false,
    })

    await selectVersion(VERSIONS.open)
    expect(await createContract()).toMatchObject({
      contract_product_version_id: VERSIONS.open, binding_months: null, notice_months: null, auto_renew_enabled: false,
    })
  })

  it('never copies terms from another tenant product version', async () => {
    await db.exec(`begin;\n${migration}\ncommit;`)
    await selectVersion(VERSIONS.foreign, FOREIGN_PRODUCT)
    expect(await createContract()).toMatchObject({
      company_id: COMPANY, contract_name: 'API contract', binding_months: null, notice_months: null, auto_renew_enabled: false,
    })
  })

  it('keeps the service-role guard and writes nothing for other callers', async () => {
    await db.exec(`begin;\n${migration}\ncommit;`)
    await selectVersion(VERSIONS.fixed24)
    await db.exec(`set request.jwt.claim.role = 'authenticated'`)
    await expect(createContract()).rejects.toThrow('partner_api_service_role_required')
    expect((await db.query('select 1 from public.customer_contracts')).rows).toHaveLength(0)
  })
})
