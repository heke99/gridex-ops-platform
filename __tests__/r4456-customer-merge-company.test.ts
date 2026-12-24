// r4456: 11.1
// Riktiga kundkort och index ur schemat, med relationen som den såg ut före 11.1.
import { PGlite } from '@electric-sql/pglite'
import { afterAll, afterEach, beforeAll, beforeEach, expect, it } from 'vitest'
import { functionDdl, readMigration, tableDdl, tableIndexes } from './helpers/canonicalPgliteSchema'

const db = new PGlite()
const id = (n: number) => `00000000-0000-4000-8000-${String(n).padStart(12, '0')}`
const a = id(1), b = id(2), gridex = id(3)
const cards = [
  { company: a, old: id(11), main: id(12) },
  { company: b, old: id(21), main: id(22) },
  { company: gridex, old: id(31), main: id(32) },
]
const insert = (company: string | null, card: string, main: string | null = null) =>
  db.query('INSERT INTO public.customers(company_id, id, merged_into_customer_id) VALUES ($1, $2, $3)', [company, card, main])
const link = (company: string, card: string, main: string) =>
  db.query('UPDATE public.customers SET merged_into_customer_id = $3 WHERE company_id = $1 AND id = $2', [company, card, main])
const snapshot = async () => (await db.query<{ id: string }>('SELECT * FROM public.customers ORDER BY id')).rows
const migrate = () => db.exec(readMigration('20270120541100_customer_merge_company.sql'))

beforeAll(async () => {
  await db.exec('SET check_function_bodies = on')
  for (const fn of ['normalize_email', 'normalize_org_number', 'normalize_personal_number', 'normalize_phone', 'new_public_resource_reference']) {
    await db.exec(functionDdl('public.gridex_' + fn))
  }
  await db.exec(tableDdl('public.customers'))
  // Återskapa utgångsläget också när schemat senare innehåller den nya kontrollen.
  await db.exec('ALTER TABLE public.customers DROP CONSTRAINT IF EXISTS customers_merged_into_company_required')
  for (const index of tableIndexes('public.customers', ['customers_staff_public_reference_idx'])) await db.exec(index)
  await db.exec(`ALTER TABLE public.customers ADD CONSTRAINT customers_merged_into_customer_id_fkey
    FOREIGN KEY (merged_into_customer_id) REFERENCES public.customers(id) ON DELETE SET NULL`)
  for (const { company, old, main } of cards) {
    await insert(company, main)
    await insert(company, old)
  }
  await insert(null, id(41))
}, 60_000)
beforeEach(async () => { await db.exec('BEGIN') })
afterEach(async () => { await db.exec('ROLLBACK') })
afterAll(async () => { await db.close() })

it('behåller befintliga sammanslagningar och rensar bara länken i rätt bolag när målkortet tas bort', async () => {
  for (const { company, old, main } of cards) await link(company, old, main)
  const before = await snapshot()
  await migrate()
  await migrate() // omkörning utan att länkar eller kundkort ändras
  expect(await snapshot()).toEqual(before)
  await db.query('DELETE FROM public.customers WHERE company_id = $1 AND id = $2', [a, cards[0].main])
  expect(await snapshot()).toEqual(before.filter(row => row.id !== cards[0].main).map(row =>
    row.id === cards[0].old ? { ...row, merged_into_customer_id: null } : row))
})

it.each(cards)('tillåter sammanslagning i $company och nekar varje annat bolag', async ({ company, old, main }) => {
  await migrate()
  await insert(company, id(50), main)
  await link(company, old, main)
  for (const target of cards.filter(card => card.company !== company)) {
    await db.exec('SAVEPOINT foreign_link')
    await expect(link(company, old, target.main)).rejects.toMatchObject({ code: '23503' })
    await db.exec('ROLLBACK TO SAVEPOINT foreign_link')
    await expect(insert(company, id(51), target.main)).rejects.toMatchObject({ code: '23503' })
    await db.exec('ROLLBACK TO SAVEPOINT foreign_link')
  }
  const { rows } = await db.query('SELECT merged_into_customer_id FROM public.customers WHERE company_id = $1 AND id = $2', [company, old])
  expect(rows).toEqual([{ merged_into_customer_id: main }])
})

it.each([
  [null, cards[0].main, '23514'], [null, id(41), '23514'], [a, id(41), '23503'], [a, id(99), '23503'],
] as const)('nekar länken från %s till %s utan styrkt bolag på båda korten', async (company, main, code) => {
  await migrate()
  await insert(null, id(42))
  await expect(insert(company, id(43), main)).rejects.toMatchObject({ code })
})

it.each([cards[0].old, cards[0].main])('nekar byte eller borttagning av bolag på länkat kort %s', async card => {
  await migrate()
  await link(a, cards[0].old, cards[0].main)
  for (const company of [gridex, null]) {
    await db.exec('SAVEPOINT move_card')
    await expect(db.query('UPDATE public.customers SET company_id = $3 WHERE company_id = $1 AND id = $2', [a, card, company]))
      .rejects.toMatchObject({ code: card === cards[0].old && !company ? '23514' : '23503' })
    await db.exec('ROLLBACK TO SAVEPOINT move_card')
  }
})

it.each([[a, id(99)], [a, cards[1].main], [gridex, cards[0].main], [null, cards[0].main], [b, id(41)], [null, id(41)]] as const)(
  'stoppar migreringen med tydligt fel vid befintlig felaktig länk från %s till %s', async (company, target) => {
    if (target === id(99)) await db.exec('ALTER TABLE public.customers DROP CONSTRAINT customers_merged_into_customer_id_fkey')
    await insert(company, id(60), target)
    const before = await snapshot()
    await db.exec('SAVEPOINT before_migration')
    await expect(migrate()).rejects.toMatchObject({ code: '23514', message: 'customers_merged_into_company_mismatch' })
    await db.exec('ROLLBACK TO SAVEPOINT before_migration')
    expect(await snapshot()).toEqual(before)
  })
