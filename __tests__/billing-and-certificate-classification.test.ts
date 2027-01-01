import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { PGlite } from '@electric-sql/pglite'
import { expect, it } from 'vitest'

const source = (file: string) => readFileSync(resolve(import.meta.dirname, '..', 'supabase', file), 'utf8')
const producers = [
  '20270120680220_issuer_crl_lists.sql',
  '20270120680221_registered_recipient_trust.sql',
  '20270120680225_certificate_route_move.sql',
  '20270120680510_estimated_consumption_billing.sql',
  '20270120680515_mail_values_to_billing.sql',
]

it('classifies all 14 private tables by their actual company ownership and preserves existing entries', async () => {
  const expected: Record<string, string> = {}
  for (const file of producers) {
    const sql = source('migrations/' + file)
    for (const [, name, columns] of sql.matchAll(/CREATE TABLE (gridex_(?:billing_source|certificate_trust)\.\w+) \(([\s\S]*?)\n\);/gi)) {
      if (/\bcompany_id\b/i.test(columns)) expect(columns).toMatch(/\bcompany_id uuid NOT NULL/i)
      expected[name] = /\bcompany_id\b/i.test(columns) ? 'tenant' : 'platform_shared'
    }
  }
  expect(Object.keys(expected)).toHaveLength(14)
  expect(Object.values(expected).filter(kind => kind === 'tenant')).toHaveLength(7)
  const schema = source('schema.sql')
  const table = schema.match(/CREATE TABLE public\.platform_table_classification \([\s\S]+?\n\);/)?.[0]
  const key = schema.match(/ALTER TABLE ONLY public\.platform_table_classification\s+ADD CONSTRAINT platform_table_classification_pkey[^;]*;/)?.[0]
  if (!table || !key) throw new Error('Klassningsregistret saknas')
  const db = new PGlite()
  try {
    await db.exec(table + '\n' + key)
    await db.exec(source('migrations/20270120680226_recipient_address_change.sql')
      .match(/INSERT INTO public\.platform_table_classification[^;]+;/i)![0])
    await db.exec(source('migrations/20270120680622_classify_billing_and_certificate_tables.sql'))
    const { rows } = await db.query<{ table_name: string, kind: string, rationale: string, classified_by: string }>(
      'SELECT table_name, kind, rationale, classified_by FROM public.platform_table_classification')
    expect(rows).toHaveLength(15)
    expect(rows).toContainEqual(expect.objectContaining({
      table_name: 'gridex_certificate_trust.recipient_address_changes', classified_by: 'migration:20270120680226',
    }))
    const added = rows.filter(row => row.classified_by === 'migration:20270120680622')
    expect(Object.fromEntries(added.map(row => [row.table_name, row.kind]))).toEqual(expected)
    for (const row of added) expect(row.rationale.trim()).not.toBe('')
  } finally {
    await db.close()
  }
}, 30_000)
