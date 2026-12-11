// ediel-defect: G2-AI-TACKNING
import { describe, expect, it } from 'vitest'
import { aiListTackning } from '@/lib/ediel/aiListFormat'

const at = '2026-11-02T10:00:00Z'
const begaran = { fromDate: '20260101', toDate: '20260401' }

describe('AI-listans månadsfiler mot den begärda perioden (G2-AI-TACKNING, läge logg)', () => {
  it('tre månadsfiler som täcker perioden ger ingen lucka', () => {
    const r = aiListTackning(begaran, [{ fromDate: '20260301', toDate: '20260401' }, { fromDate: '20260101', toDate: '20260201' }, { fromDate: '20260201', toDate: '20260301' }], at)
    expect(r.luckor).toEqual([])
    expect(r.regel.utfall.status).toBe('pass')
  })
  it('en saknad månad och ett ofullständigt slut mäts', () => {
    const r = aiListTackning(begaran, [{ fromDate: '20260101', toDate: '20260201' }, { fromDate: '20260301', toDate: '20260315' }], at)
    expect(r.luckor).toEqual([['20260201', '20260301'], ['20260315', '20260401']])
    expect(r.regel.utfall.status).toBe('fail')
    expect(r.regel.period.lage).toBe('logg')
  })
})
