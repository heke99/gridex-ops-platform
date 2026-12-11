// Rättningsplanen: F-E73-BYGG, G2-E73-260A, G2-E73-BGM-IDE (rättningsplanen steg 11)
// E73 har samma 223, 502, 509 och 513 som det förväntade svaret, LOC+239 med
// treställigt nätområde, och IDE skiljer sig från BGM.
import { describe, expect, it } from 'vitest'
import { buildUtiltsOutboundDraft } from '@/lib/ediel/utilts'
import { e73TransactionReference } from '@/lib/ediel/utilts/e73RequestCodes'

const base = {
  code: 'E73' as const,
  environment: 'test' as const,
  senderEdielId: '11111',
  receiverEdielId: '22222',
  externalReference: 'S11-DOC',
  transactionReference: 'S11-TX',
}
const payload = {
  legalSenderEdielId: '33333',
  legalReceiverEdielId: '44444',
  meterPointId: '735999100001686670',
  gridAreaId: 'TES',
  periodStart: '2026-09-30T00:00:00+01:00',
  periodEnd: '2026-10-01T00:00:00+01:00',
}
const segments = (raw: string) => raw.split(/'\s*/).map(s => s.trim()).filter(Boolean)
const build = async (applicationReference: string, extra: Record<string, unknown> = {}) =>
  segments((await buildUtiltsOutboundDraft({ ...base, applicationReference, payload: { ...payload, ...extra } })).rawPayload!)

describe('E73 speglar det förväntade svaret (F-E73-BYGG)', () => {
  it('E73 för E66 till elleverantör: 223 E88, 502 E02, 509 DDQ och 513 E17', async () => {
    const s = await build('23-DDQ-E66-S', { requestedMessageCode: 'E66' })
    expect(s).toContain('STS+7++E88::260')
    expect(s).toContain('MKS+23+E02::260')
    expect(s).toContain('NAD+DDQ')
    expect(s.slice(s.indexOf('CCI+++E12::260'), s.indexOf('CCI+++E12::260') + 2)).toEqual(['CCI+++E12::260', 'CAV+E17::260'])
    expect(s.some(x => x.includes('E73::260') && x.startsWith('STS'))).toBe(false)
  })
  it('E73 för E66 från DGI: 223 E23 och 509 DGI', async () => {
    const s = await build('23-DGI-E66-S', { requestedMessageCode: 'E66' })
    expect(s).toContain('STS+7++E23::260')
    expect(s).toContain('NAD+DGI')
  })
  it('E73 för produktionsanläggning: 513 E18', async () => {
    const s = await build('23-DDQ-E66-S', { requestedMessageCode: 'E66', siteType: 'production' })
    expect(s).toContain('CAV+E18::260')
  })
  it('skriver varken RFF+TN eller DTM+597', async () => {
    const s = await build('23-DDQ-E66-S', { requestedMessageCode: 'E66', registrationTime: '2026-10-01T10:00:00+01:00' })
    expect(s.filter(x => x.startsWith('RFF+TN'))).toEqual([])
    expect(s.filter(x => x.startsWith('DTM+597'))).toEqual([])
  })
})

describe('Fält 260a (G2-E73-260A)', () => {
  it('skriver det treställiga nätområdet i LOC+239', async () => {
    expect(await build('23-DDQ-E66-S', { requestedMessageCode: 'E66' })).toContain('LOC+239+TES:SVK:260')
  })
  it('vägrar nätägarens Ediel-id eller ägarkod i stället för nätområdet', async () => {
    await expect(build('23-DDQ-E66-S', { requestedMessageCode: 'E66', gridAreaId: '21660' })).rejects.toThrow(/utilts_e73_grid_area_code_required/)
    await expect(build('23-DDQ-E66-S', { requestedMessageCode: 'E66', gridAreaId: null })).rejects.toThrow(/utilts_e73_grid_area_code_required/)
  })
})

describe('BGM skiljer sig från IDE (G2-E73-BGM-IDE)', () => {
  it('ger ett eget transaktionsnummer för IDE', () => {
    const bgm = `E73${'A'.repeat(32)}`
    const ide = e73TransactionReference(bgm)
    expect(ide).not.toBe(bgm)
    expect(ide.length).toBeLessThanOrEqual(35)
    expect(e73TransactionReference('KORT')).toBe('TKORT')
  })
})
