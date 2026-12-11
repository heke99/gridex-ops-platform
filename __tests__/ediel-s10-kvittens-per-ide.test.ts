// ediel-defect: G2-KVITTENS-PER-IDE
// Gridex-krav U-07-B71058C: högst en positiv APERAK, en negativ APERAK och ett ERR per original.
// I dag skapas en kvittens per transaktion (tillåtet enligt källan); läge logg mäter överskottet.
import { describe, expect, it } from 'vitest'
import { utiltsKvittensPerOriginal } from '@/lib/ediel/utilts/kvittensPerOriginal'
import { periodAt } from '@/lib/ediel/rules/registry'

const at = '2026-11-02T10:00:00Z'
const d = (responseType: 'positive_aperak' | 'negative_aperak' | 'utilts_err' | 'none', transactionId: string) =>
  ({ transactionId, disposition: 'accepted' as const, responseType, issueCodes: [] })

describe('kvittenser per original (G2-KVITTENS-PER-IDE, läge logg)', () => {
  it('en kvittens per slag ger inget utfall', () => {
    expect(utiltsKvittensPerOriginal([d('positive_aperak', 'T1'), d('utilts_err', 'T2'), d('negative_aperak', 'T3'), d('none', 'T4')], at)).toEqual([])
  })
  it('flera av samma slag mäts med antalet', () => {
    expect(utiltsKvittensPerOriginal([d('positive_aperak', 'T1'), d('positive_aperak', 'T2'), d('utilts_err', 'T3'), d('utilts_err', 'T4'), d('utilts_err', 'T5')], at)).toEqual([
      expect.objectContaining({ ruleId: 'UTILTS-KVITTENS-PER-ORIGINAL', varde: 'positive_aperak:2', transaktion: null }),
      expect.objectContaining({ ruleId: 'UTILTS-KVITTENS-PER-ORIGINAL', varde: 'utilts_err:3' }),
    ])
    expect(periodAt('UTILTS-KVITTENS-PER-ORIGINAL', at).lage).toBe('logg')
  })
})
