// v57: V34-KOMB-001..570 (384 rows), R-E31-223-006, R-E31-254-006-SVAR, AGG-E74-E31, AGG-E74-S03, V34-MÅL-L915, V34-MÅL-L916, V34-MÅL-L917, V34-MÅL-L918, V34-MÅL-M350
import { readFileSync } from 'node:fs'
import { gunzipSync } from 'node:zlib'
import path from 'node:path'
import { describe, expect, it } from 'vitest'
import {
  E74_SELECTABLE_PRODUCTS,
  e74CombinationRowId,
  e74ProductFacts,
  e74ReasonFor,
  e74SettlementMethodFor,
  validateE74Combination,
} from '@/lib/ediel/utilts/e74ProductCombinations'

type MatrixRow = { id: string; flik: string; regel: string; kolumner: Record<string, string> }

const rows: MatrixRow[] = gunzipSync(readFileSync(path.join(process.cwd(), 'quality/sources/ediel-regelmatris-v57/regler_v57.jsonl.gz')))
  .toString('utf8').split('\n').filter(Boolean).map(line => JSON.parse(line) as MatrixRow)
const komb = rows.filter(row => row.flik === 'E74 typ- och produktvillkor')

describe('V34-KOMB decision table (self-verifying against v57)', () => {
  it('has exactly the 384 locked rows', () => {
    expect(komb).toHaveLength(384)
    expect(komb.map(r => r.id)).toEqual(Array.from({ length: 384 }, (_, i) => `V34-KOMB-${String(Math.floor(i / 12) * 18 + (i % 12) + 1).padStart(3, '0')}`))
  })

  it.each(komb.map(r => [r.id, r] as const))('%s: outcome equals Resultat', (_id, row) => {
    const c = row.kolumner
    const outcome = validateE74Combination({
      product: c['Val'],
      f503: c['F503'],
      f223: c['F223'],
      bilateralBasis: c['Bilateral grund'] === 'True',
      f502: c['F502 för vald produkt'],
      kind: c['Slag för vald produkt'],
    })
    expect(outcome.result).toBe(c['Resultat'])
    expect(outcome.ok).toBe(c['Resultat'].startsWith('Måltyp, anledning och bilateral grund stämmer'))
    expect(outcome.rowId).toBe(row.id)
  })

  it('derives each product fact (F502, slag) as the matrix states it', () => {
    const seen = new Map<string, { f502: string; kind: string }>()
    for (const row of komb) seen.set(row.kolumner['Val'], { f502: row.kolumner['F502 för vald produkt'], kind: row.kolumner['Slag för vald produkt'] })
    expect([...seen.keys()]).toEqual([...E74_SELECTABLE_PRODUCTS])
    for (const [product, expected] of seen) {
      const facts = e74ProductFacts(product)
      expect(facts, product).not.toBeNull()
      expect(facts!.phase).toBe(expected.f502)
      expect(facts!.kind).toBe(expected.kind)
    }
  })

  it('rejects inputs outside the table domain instead of guessing', () => {
    const base = { product: 'L915', f503: 'S03', f223: 'Z01', bilateralBasis: true, f502: 'E04', kind: 'S' }
    expect(validateE74Combination(base).ok).toBe(true)
    expect(() => validateE74Combination({ ...base, product: 'L999' })).toThrow('utilts_e74_product_not_selectable')
    expect(() => validateE74Combination({ ...base, f503: 'S04' })).toThrow('utilts_e74_requested_type_unsupported')
    expect(() => validateE74Combination({ ...base, f223: 'E88' })).toThrow('utilts_e74_reason_code_unsupported')
    expect(() => validateE74Combination({ ...base, f502: 'E02' })).toThrow('utilts_e74_product_phase_mismatch')
    expect(() => validateE74Combination({ ...base, kind: 'T' })).toThrow('utilts_e74_product_kind_mismatch')
    expect(e74CombinationRowId('L999', 'S03', 'Z01', true)).toBeNull()
  })
})

describe('series reason and settlement method (R-E31-223-006, R-E31-254-006-SVAR)', () => {
  it('maps reason per requested type and kind', () => {
    expect(e74ReasonFor('S03', 'S')).toBe('Z01')
    expect(e74ReasonFor('E31', 'T')).toBe('E44')
    expect(e74ReasonFor('E31', 'S')).toBe('E43')
  })

  it('gives E01 to S03 and E31 final shares, E02 to E31 quarter series', () => {
    for (const p of ['L915', 'L916', 'M350', 'U915', 'U916']) expect(e74SettlementMethodFor('S03', e74ProductFacts(p)!.kind)).toBe('E01')
    for (const p of ['L917', 'L918', 'U917', 'U918']) expect(e74SettlementMethodFor('E31', e74ProductFacts(p)!.kind)).toBe('E01')
    for (const p of ['L633Q', 'L654Q', 'L919Q', 'L920Q', 'M904Q']) expect(e74SettlementMethodFor('E31', e74ProductFacts(p)!.kind)).toBe('E02')
  })

  it('agrees with the V34-MÅL target rows', () => {
    for (const row of rows.filter(r => r.id.startsWith('V34-MÅL-'))) {
      const field = (name: string) => new RegExp(`${name}: ([A-Z0-9]+)`).exec(row.regel)?.[1]
      const facts = e74ProductFacts(field('Kortkod')!)!
      const requested = field('F503') as 'E31' | 'S03'
      expect(facts.messageCode, row.id).toBe(requested)
      expect(facts.phase, row.id).toBe(field('F502'))
      expect(facts.kind, row.id).toBe(field('Slag'))
      expect(e74ReasonFor(requested, facts.kind), row.id).toBe(field('F223'))
      expect(e74SettlementMethodFor(requested, facts.kind), row.id).toBe(field('F254'))
      const pia = /F511: PIA\+1\+(\S+?)'/.exec(row.regel)![1].split('+').map(c => c.split(':')[0])
      expect([...facts.tuple], row.id).toEqual(pia)
    }
  })
})
