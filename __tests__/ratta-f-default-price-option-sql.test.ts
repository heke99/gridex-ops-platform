// EX-08: mallens valda standardalternativ ska följa med till det publicerade avtalet även när alternativen är två.
// PROD-273: en händelse som alltid avbryts ska stanna för granskning.
// OPS-096: Ombearbeta ska nå händelser bakom hundra som inte går att matcha.
import type { PGlite } from '@electric-sql/pglite'
import { afterAll, beforeAll, expect, it } from 'vitest'
import { applyForwardMigration } from './helpers/forwardMigration'
import { createFullCanonicalDatabase } from './helpers/fullCanonicalSchemaDatabase'

const id = (n: number) => `84000000-0000-4000-8000-${String(n).padStart(12, '0')}`
const C = id(1)
let db: PGlite
beforeAll(async () => {
  db = await createFullCanonicalDatabase()
  await applyForwardMigration(db, '20270120679403_operator_provider_event_rotation')
  await applyForwardMigration(db, '20270120679407_interrupted_provider_events_stop')
  await applyForwardMigration(db, '20270120679404_publish_chosen_default_price_option')
  // Prövar funktionerna var för sig. Radernas övriga kedja är inte uppsatt.
}, 180_000)
afterAll(async () => { await db?.close() })

/** Mallens rader så som sparandet lämnar dem: valet ligger i metadata och kolumnen är tom. */
async function publish(base: number, options: Array<{ code: string; isDefault?: boolean }>) {
  await db.exec('set session_replication_role = replica')
  await db.query(`insert into public.tenant_contract_assignments(id, company_id, contract_product_version_id) values ($1, $2, $3)`, [id(base), C, id(base + 1)])
  await db.query(`insert into public.contract_publications(id, assignment_id, channel) values ($1, $2, 'website')`, [id(base + 2), id(base)])
  await db.query(`insert into public.contract_publication_versions(id, contract_publication_id, version_number, contract_product_version_id, price_plan_version_id, legal_bundle_version_id, customer_type, channel, content_sha256, status, energy_direction)
    values ($1, $2, 1, $3, $4, $5, 'private', 'website', $6, 'draft', 'consumption')`, [id(base + 3), id(base + 2), id(base + 1), id(base + 4), id(base + 5), `s${base}`])
  for (const [index, row] of options.entries()) await db.query(`insert into public.contract_price_options(company_id, contract_product_version_id, price_plan_version_id, option_reference, option_code, customer_name, contract_type, binding_months, notice_months, auto_renew_enabled, status, sort_order, metadata)
    values ($1, $2, $3, $4, $4, $4, 'fixed', 12, 1, false, 'active', $5, $6)`, [C, id(base + 1), id(base + 4), row.code, index, JSON.stringify(row.isDefault === undefined ? {} : { is_default: row.isDefault })])
  await db.query('select public.gridex_materialize_publication_price_options_v1($1)', [id(base + 3)])
  return (await db.query<{ option_code: string; is_default: boolean }>(`select option_code, is_default from public.contract_price_options where contract_publication_version_id = $1 order by sort_order`, [id(base + 3)])).rows
}

it('det valda alternativet blir standard oavsett ordning', async () => {
  expect(await publish(100, [{ code: 'pris_100', isDefault: false }, { code: 'pris_140', isDefault: true }])).toEqual([{ option_code: 'pris_100', is_default: false }, { option_code: 'pris_140', is_default: true }])
  expect(await publish(200, [{ code: 'pris_140', isDefault: true }, { code: 'pris_100', isDefault: false }])).toEqual([{ option_code: 'pris_140', is_default: true }, { option_code: 'pris_100', is_default: false }])
})

it('ett ensamt alternativ är standard, inget val hittas på och dubbla val stoppas', async () => {
  expect(await publish(300, [{ code: 'enda' }])).toEqual([{ option_code: 'enda', is_default: true }])
  expect(await publish(400, [{ code: 'forsta' }, { code: 'andra' }])).toEqual([{ option_code: 'forsta', is_default: false }, { option_code: 'andra', is_default: false }])
  await expect(publish(500, [{ code: 'forsta', isDefault: true }, { code: 'andra', isDefault: true }])).rejects.toThrow('PUBLICATION_PRICE_OPTION_DEFAULT_INVALID')
})

it('nästa tryck på Ombearbeta tar händelsen bakom de hundra, bara för rätt bolag', async () => {
  await db.exec('set session_replication_role = replica')
  await db.query(`insert into public.invoice_provider_events(id, company_id, provider, environment, provider_event_id, event_type, status, payload, idempotency_hash, attempt_count, received_at)
    select ('85000000-0000-4000-8000-' || lpad(n::text, 12, '0'))::uuid, case when n = 102 then $2::uuid else $1::uuid end, 'capway_aptic', 'test', 'e' || n, 'invoice.paid', 'needs_review', '{}', 'h' || n, 8, now() - interval '1 day' + n * interval '1 minute'
      from generate_series(1, 102) n`, [C, id(2)])
  const claim = async (token: number) => (await db.query<{ provider_event_id: string }>(`select provider_event_id from public.gridex_claim_invoice_provider_events_for_operator_v1($1, 100, $2)`, [C, id(token)])).rows.map((row) => row.provider_event_id)
  const first = await claim(901)
  expect(first).toHaveLength(100)
  expect(first).not.toContain('e101')
  await db.exec(`set session_replication_role = replica; update public.invoice_provider_events set status = 'needs_review' where status = 'processing'`)
  const second = await claim(902)
  expect(second).toContain('e101')
  expect([...first, ...second]).not.toContain('e102')
})

it('en avbruten händelse tas om högst åtta gånger och går sedan till granskning', async () => {
  await db.exec('truncate public.invoice_provider_events')
  await db.query(`insert into public.invoice_provider_events(company_id, provider, environment, provider_event_id, event_type, status, attempt_count, processing_token, processing_started_at)
    select $1, 'capway_aptic', 'test', x.id, 'invoice.paid', x.status, x.attempts, case when x.status = 'processing' then gen_random_uuid() end, case when x.status = 'processing' then now() - x.age end
      from (values ('uttomd', 'processing', 8, interval '1 hour'), ('kvar', 'processing', 7, interval '1 hour'), ('pagar', 'processing', 8, interval '1 minute'), ('ny', 'received', 0, interval '0')) x(id, status, attempts, age)`, [C])
  const { rows } = await db.query<{ provider_event_id: string }>(`select provider_event_id from public.gridex_claim_invoice_provider_events($1, array['received'], 100, $2)`, [C, id(903)])
  expect(rows.map((row) => row.provider_event_id).sort()).toEqual(['kvar', 'ny'])
  expect((await db.query(`select provider_event_id id, status, failure_reason reason from public.invoice_provider_events where provider_event_id in ('uttomd', 'pagar') order by 1`)).rows)
    .toEqual([{ id: 'pagar', status: 'processing', reason: null }, { id: 'uttomd', status: 'needs_review', reason: 'retry_exhausted: interrupted' }])
})
