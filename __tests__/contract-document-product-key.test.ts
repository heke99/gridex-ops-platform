// masterplan-free: plan 20261219 avtalsmallar step D (product key for the contract templates),
// and the owner request 2026-12-20: a 100 % portfolio (förvaltat) contract maps to portfoljpris.
import { describe, expect, it } from 'vitest'
import {
  CONTRACT_DOCUMENT_PRODUCT_KEYS,
  contractDocumentMixShares,
  contractDocumentProductKey,
} from '@/lib/customer-contracts/documentProduct'
import { CONTRACT_DOCUMENT_PRODUCT_KEYS as TEMPLATE_PRODUCT_KEYS } from '@/lib/contract-documents/registry'

const mix = (spot: number, portfolio: number, fixed: number) => ({
  snapshot_json: {
    portfolio_method: {
      mix_shares: { spot_weight_percent: spot, portfolio_weight_percent: portfolio, fixed_weight_percent: fixed },
    },
  },
})

describe('contractDocumentProductKey: single-type contracts', () => {
  it.each([
    ['fixed', 'fastpris'],
    ['variable_hourly', 'timpris'],
    ['hourly_spot', 'timpris'],
    ['variable_quarterly', 'kvartspris'],
    ['variable_monthly', 'rorligt_manadspris'],
    ['variable', 'rorligt_manadspris'],
    ['variable_spot', 'rorligt_manadspris'],
    ['spot', 'rorligt_manadspris'],
  ])('%s → %s, whatever the snapshot says', (contractType, key) => {
    expect(contractDocumentProductKey({ contract_type: contractType }, null)).toEqual({ key, reason: null })
    expect(contractDocumentProductKey({ contract_type: contractType }, mix(50, 0, 50))).toEqual({ key, reason: null })
  })

  it('uses the template registry’s product keys (one source, step A)', () => {
    expect(CONTRACT_DOCUMENT_PRODUCT_KEYS).toBe(TEMPLATE_PRODUCT_KEYS)
    expect([...CONTRACT_DOCUMENT_PRODUCT_KEYS].sort())
      .toEqual(['fastpris', 'kvartspris', 'mixpris_fast', 'mixpris_forvaltat', 'portfoljpris', 'rorligt_manadspris', 'timpris'])
  })

  it.each([
    [null, 'Avtalet saknar avtalstyp.'],
    ['', 'Avtalet saknar avtalstyp.'],
    ['manual_override', 'Ett manuellt avtal utan prismodell har ingen avtalsmall.'],
    ['something_else', 'Avtalstypen something_else har ingen avtalsmall.'],
  ])('%s → no template, with a reason', (contractType, reason) => {
    expect(contractDocumentProductKey({ contract_type: contractType }, null)).toEqual({ key: null, reason })
  })
})

describe('contractDocumentProductKey: mixed and portfolio contracts', () => {
  it.each([
    ['mixed', mix(50, 0, 50), 'mixpris_fast'],
    ['mixed', mix(30, 70, 0), 'mixpris_forvaltat'],
    ['portfolio', mix(20, 80, 0), 'mixpris_forvaltat'],
    // Owner request 2026-12-20: the whole consumption priced through the managed portfolio.
    ['portfolio', mix(0, 100, 0), 'portfoljpris'],
    ['mixed', mix(0, 100, 0), 'portfoljpris'],
    ['portfolio', { snapshot_json: { mix: { portfolio_weight_percent: '100' } } }, 'portfoljpris'],
    ['portfolio', { snapshot_json: { base_price_components_snapshot: [{ source_type: 'portfolio', weight_percent: 100 }] } }, 'portfoljpris'],
    ['portfolio', { portfolio_weight_percent: 100, spot_weight_percent: 0, fixed_weight_percent: 0, snapshot_json: {} }, 'portfoljpris'],
  ])('%s with shares → %s', (contractType, snapshot, key) => {
    expect(contractDocumentProductKey({ contract_type: contractType }, snapshot)).toEqual({ key, reason: null })
  })

  it.each([
    ['mixed', mix(40, 30, 30), 'blandningen stöds inte av mallarna'],
    ['portfolio', mix(40, 30, 30), 'blandningen stöds inte av mallarna'],
    ['mixed', mix(0, 50, 50), 'utan rörlig andel'],
    ['mixed', mix(100, 0, 0), 'bara rörlig andel'],
    ['portfolio', mix(0, 80, 0), 'inte 100 %'],
    ['mixed', mix(0, 60, 0), 'inte 100 %'],
    ['portfolio', mix(0, 50, 50), 'utan rörlig andel'],
    ['portfolio', mix(50, 0, 50), 'fast andel'],
    ['portfolio', mix(100, 0, 0), 'utan förvaltad andel'],
    ['mixed', null, 'saknar andelar'],
    ['portfolio', {}, 'saknar andelar'],
  ])('%s %j → no template', (contractType, snapshot, reason) => {
    const product = contractDocumentProductKey({ contract_type: contractType }, snapshot as Record<string, unknown> | null)
    expect(product.key).toBeNull()
    expect(product.reason).toContain(reason)
  })
})

describe('contractDocumentMixShares', () => {
  it('reads the portfolio method first, then a legacy mix object', () => {
    expect(contractDocumentMixShares(mix(30, 70, 0))).toEqual({ spotPercent: 30, portfolioPercent: 70, fixedPercent: 0, source: 'portfolio_method' })
    expect(contractDocumentMixShares({ mix: { spot_weight_percent: '60', fixed_weight_percent: '40' } }))
      .toEqual({ spotPercent: 60, portfolioPercent: null, fixedPercent: 40, source: 'mix' })
  })

  it('falls back to the snapshot row columns, then to base components without adding price areas up', () => {
    expect(contractDocumentMixShares({ spot_weight_percent: 50, fixed_weight_percent: 50, snapshot_json: {} }))
      .toEqual({ spotPercent: 50, portfolioPercent: null, fixedPercent: 50, source: 'snapshot_columns' })
    expect(contractDocumentMixShares({
      snapshot_json: {
        base_price_components_snapshot: [
          { source_type: 'spot', weight_percent: 40 },
          { source_type: 'fixed', weight_percent: 60, price_area: 'SE3' },
          { source_type: 'fixed', weight_percent: 60, price_area: 'SE4' },
        ],
      },
    })).toEqual({ spotPercent: 40, portfolioPercent: 0, fixedPercent: 60, source: 'base_components' })
  })

  it('ignores weights outside 0..100', () => {
    expect(contractDocumentMixShares({ mix: { spot_weight_percent: 150, fixed_weight_percent: -5 } }).source).toBeNull()
  })
})
