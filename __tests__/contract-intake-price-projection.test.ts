import { describe, it, expect } from 'vitest'
import { buildIntakePriceSnapshot } from '@/lib/customers/intakePriceSnapshot'
import { frozenPriceLines, frozenPriceSummary } from '@/lib/customer-contracts/frozenPriceDisplay'
import { buildAgreementPdfBuffer } from '@/lib/customer-contracts/agreementPdf'

const bases = [{ source_type: 'spot', weight_percent: 100 }]
const catalog = { spot_markup_ore_per_kwh: 7, monthly_fee_sek: 59 }
describe('Accepted price projection for web and signed confirmations', () => {
  it.each([[5,32],[0,0]])('retains the individually agreed %s öre and %s kr next to a base array', (markup,fee) => {
    const {snapshot_json} = buildIntakePriceSnapshot({
      consolidatedInvoice:false, optionalFeeLines:[], spotMarkupOrePerKwh:markup, monthlyFeeSek:fee,
    },catalog,'variable_monthly')
    const frozen = {...snapshot_json,base_price_components_snapshot:bases,fixedPriceOrePerKwh:123}
    const lines = frozenPriceLines(frozen)
    expect(lines).toContain(`${markup} öre/kWh spotpåslag`)
    expect(lines).toContain(`${fee} kr/mån`)
    expect(frozenPriceSummary(frozen)).toEqual(lines.join(', '))
    expect(lines.join(' ')).not.toMatch(/123|59 kr|7 öre/)
    const pdf = buildAgreementPdfBuffer({
      companyName:'Exempel', customerName:'Test', customerNumber:'1',contractNumber:'2',contractName:'Månadspris',
      signedAt:'2026-12-17',offerReference:'3',priceLines:lines,legalVersions:[],
    }).toString('latin1')
    expect(pdf).toContain(`${markup} \\366re/kWh`)
    expect(pdf).toContain(`${fee} kr/m`)
  })
  it('respects explicit empty fee arrays and excluded fees', () => {
    for (const price_components_snapshot of [[],[{component_type:'spot_markup',name:'Påslag',amount:5,calculation_type:'per_kwh',unit:'ore_per_kwh',selected:false}]]) {
      const result = frozenPriceLines({...catalog,base_price_components:bases,price_components_snapshot})
      expect(result).toHaveLength(1)
      expect(result[0]).toContain('Spotpris')
    }
  })
  it('never counts a fixed base twice', () => {
    const result = frozenPriceLines({fixed_price_ore_per_kwh:123,monthly_fee_sek:0,
      base_price_components:[{source_type:'fixed',fixed_price_sek_per_kwh:1.23}]})
    expect(result).toEqual(['Fast pris: 1,23 kr/kWh exkl. moms','0 kr/mån'])
  })
})
