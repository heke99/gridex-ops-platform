// Ägarbeslut 2026-12-31: mixavtal med rörlig del per timme eller kvart kräver samma samtycke som timpris. Mot hela schemat.
import { readFileSync } from 'node:fs'
import { createHash, randomUUID } from 'node:crypto'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { createDatabaseBefore } from './helpers/signingChainDatabase'
import { dynamicPriceContractType, isDynamicPriceContract } from '@/lib/customer-legal/obligations'

let db: Awaited<ReturnType<typeof createDatabaseBefore>>
const company = randomUUID(), other = randomUUID()
async function seed(sql: string, args: unknown[]) {
  await db.exec('set session_replication_role=replica')
  try { await db.query(sql, args) } finally { await db.exec('set session_replication_role=origin') }
}
type Price = Record<string, unknown> | null
async function sign(type: string, own: Price, locked: Price = null, options: { consent?: boolean; lockedCompany?: string } = {}) {
  const contract = randomUUID(), price = randomUUID()
  if (locked) await seed(`insert into contract_price_snapshots(id,company_id,contract_id,snapshot_json,snapshot_hash) values($1,$2,$3,$4,repeat('a',64))`, [price, options.lockedCompany ?? company, contract, locked])
  await seed(`insert into customer_contracts(id,company_id,customer_id,status,source_type,contract_name,contract_type,price_snapshot,contract_price_snapshot_id)
    values($1,$2,$3,'pending_signature','catalog','Prov',$4,$5,$6)`, [contract, company, randomUUID(), type, own ?? {}, locked ? price : null])
  if (options.consent) await seed(`insert into customer_legal_records(company_id,kind,contract_id,customer_id,occurred_on,legal_basis,details)
    values($1,'dynamic_price_consent',$2,$2,'2026-12-31','prov','{"riskInformationVersion":"v","channel":"online_signing"}')`, [company, contract])
  await db.query(`update customer_contracts set status='signed' where id=$1`, [contract])
}
const file = '20270120679705_mixed_dynamic_price_consent.sql'
beforeAll(async () => {
  db = await createDatabaseBefore('20270120679705')
  await db.exec(`do $$ declare t record; begin for t in select tgname from pg_trigger where tgrelid='public.customer_contracts'::regclass and not tgisinternal
    and tgname<>'customer_contracts_dynamic_price_consent' loop execute format('alter table public.customer_contracts disable trigger %I',t.tgname); end loop; end $$`)
}, 180000)
afterAll(async () => { await db?.close() })

const hourly = { interval_resolution: 'hourly' }
it('före ändringen signeras ett mixavtal per timme, eller utan uppgift, utan samtycke', async () => {
  await sign('mixed', hourly)
  await sign('mixed', null)
  await db.exec(readFileSync(`supabase/migrations/${file}`, 'utf8'))
})
describe('efter ändringen', () => {
  it.each<[string, Price, Price]>([['avtalets prisbild', hourly, null], ['låst pris per kvart', null, { interval_resolution: 'quarterly' }],
    ['underliggande pris', { pricing: hourly }, null], ['erbjudandets prisbild', null, { pricing_snapshot: { interval_resolution: 'quarter_hour' } }],
    ['uppgiften saknas', null, null], ['uppgiften saknas i båda', { spotMarkupOrePerKwh: 5 }, { pricing: {} }], ['månad och timme', { interval_resolution: 'monthly' }, hourly]])('nekar utan samtycke: %s', async (_, own, locked) => {
    await expect(sign('mixed', own, locked)).rejects.toThrow('dynamic_price_consent_required')
    await sign('mixed', own, locked, { consent: true })
    expect(isDynamicPriceContract(dynamicPriceContractType('mixed', own, locked))).toBe(true)
  })
  it.each<[string, Price]>([['mixed', { interval_resolution: 'monthly' }], ['mixed', { pricing: { interval_resolution: 'monthly' } }], ['fixed', hourly], ['variable_monthly', { interval_resolution: 'monthly' }]])('släpper %s %j', async (type, own) => {
    await sign(type, own)
    expect(isDynamicPriceContract(dynamicPriceContractType(type, own))).toBe(false)
  })
  it('timpris kräver samtycke som förut, och ett annat bolags pris räknas inte', async () => {
    await expect(sign('variable_hourly', null)).rejects.toThrow('dynamic_price_consent_required')
    await sign('mixed', { interval_resolution: 'monthly' }, hourly, { lockedCompany: other })
  })
  it('avtalstabellens förteckning över kontroller följer funktionen', async () => {
    const [{ body }] = (await db.query<{ body: string }>(`select prosrc body from pg_proc where proname='gridex_require_dynamic_price_consent_v1'`)).rows
    const profile = JSON.parse(readFileSync('scripts/helpers/ediel-poa-contract-trigger-profile.native.json', 'utf8')) as { triggers: { name: string; bodyMD5: string }[] }
    expect(profile.triggers.find(({ name }) => name === 'customer_contracts_dynamic_price_consent')?.bodyMD5).toBe(createHash('md5').update(body).digest('hex'))
  })
})
