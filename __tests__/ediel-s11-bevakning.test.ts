// ediel-defect: G-BEVAKNING-PATAL, G-INTERN-BEVAKNING, G2-E73-SVAR
import { describe, expect, it } from 'vitest'
import { e73InternSvarsfrist, e73SvarUtfall, kvittensPatalUtfall } from '@/lib/ediel/sla/bevakning'

describe('påtal av utebliven kvittens inom tre vardagar (G-BEVAKNING-PATAL, läge logg)', () => {
  const fristAt = '2026-12-04T10:30:00Z' // fredag
  it('kvittens i tid ger inget att påtala', () => {
    expect(kvittensPatalUtfall({ kvittensFristAt: fristAt, kvittensAt: '2026-12-04T10:10:00Z', kontrolleradAt: '2026-12-20T00:00:00Z' })).toBeNull()
  })
  it('påtal senast tredje vardagen godtas; utan påtal efter fristen mäts fel', () => {
    expect(kvittensPatalUtfall({ kvittensFristAt: fristAt, patalAt: '2026-12-09T12:00:00Z', kontrolleradAt: '2026-12-10T00:00:00Z' })?.utfall.status).toBe('pass')
    const sent = kvittensPatalUtfall({ kvittensFristAt: fristAt, kontrolleradAt: '2026-12-10T12:00:00Z' })
    expect(sent?.utfall.status).toBe('fail')
    expect(sent?.period.lage).toBe('logg')
    expect(kvittensPatalUtfall({ kvittensFristAt: fristAt, kontrolleradAt: '2026-12-08T12:00:00Z' })?.utfall.status).toBe('pending')
  })
})

describe('intern svarsbevakning för egen E73 (G-INTERN-BEVAKNING, läge logg)', () => {
  it('fem vardagar från sändningen', () => {
    expect(e73InternSvarsfrist({ sentAt: '2026-12-07T09:00:00Z', svarAt: '2026-12-14T09:00:00Z', kontrolleradAt: '2026-12-20T00:00:00Z' }).utfall.status).toBe('pass')
    expect(e73InternSvarsfrist({ sentAt: '2026-12-07T09:00:00Z', kontrolleradAt: '2026-12-15T09:00:00Z' }).utfall.status).toBe('fail')
  })
})

describe('svar på egen E73 (G2-E73-SVAR, läge logg)', () => {
  const begard = ['2026-11-01T00:00:00+01:00', '2026-12-01T00:00:00+01:00'] as const
  it('ERR registreras som besvarad utan data', () => {
    const r = e73SvarUtfall({ svar: 'ERR', begard, at: '2026-12-02T00:00:00Z' })
    expect(r).toMatchObject({ status: 'besvarad_utan_data', saknade: [[begard[0], begard[1]]] })
    expect(r.regel.utfall.status).toBe('fail')
  })
  it('E66 som täcker en del ger de saknade delperioderna', () => {
    const r = e73SvarUtfall({ svar: 'E66', begard, tackt: [['2026-11-01T00:00:00+01:00', '2026-11-15T00:00:00+01:00']], at: '2026-12-02T00:00:00Z' })
    expect(r).toMatchObject({ status: 'delvis_besvarad', saknade: [['2026-11-15T00:00:00+01:00', begard[1]]] })
    expect(e73SvarUtfall({ svar: 'E66', begard, tackt: [[begard[0], begard[1]]], at: '2026-12-02T00:00:00Z' }).status).toBe('besvarad')
  })
})
