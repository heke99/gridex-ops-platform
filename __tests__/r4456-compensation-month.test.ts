// r4456: NY.61, NY.64, NY.65, NY.67, PB.06, PB.09, PF.07, PF.08, PF.09, PF.10, PF.11, PF.12, PF.14, NY.66, PF.13
import { normalizeContractPricing } from '@/lib/pricing/contractPricingVersioning'
import { expect, it, vi } from 'vitest'
import { calculateStatement, prepareProductionMonth, type StatementBasis } from '@/lib/production/compensationMonth'

const io = vi.hoisted(() => ({ rpc: vi.fn() }))
vi.mock('@/lib/supabase/service', () => ({ supabaseService: io }))

function basis(companyId = 'own'): StatementBasis {
  const at = (n: number) => new Date(Date.parse('2026-10-31T23:00:00Z') + n * 900000).toISOString()
  return {
    companyId, customerId: 'customer', supplyPeriodId: 'supply', meteringPointId: 'point', periodMonth: '2026-11',
    firstDay: '2026-11-01', lastDay: '2026-11-01', priceArea: 'SE3', contractId: null, contractSnapshotId: null,
    contractProduction: null, cancelled: false, isAgent: companyId !== 'own',
    agentCoverage: { '2026-11-01': 'authorized' },
    confirmedFeeVatPercent: null, exemptionWarningDistanceSek: null,
    mandates: [{ id: 'm', validFrom: '2026-10-01', sequence: 1, mandate: { calculation: { included: true } } }],
    models: [{ id: 'm', validFrom: '2026-10-01', sequence: 1, selfBillingTerms: null,
      model: { name: 'Prov', kind: 'fixed', fixedOrePerKwh: companyId === 'own' ? '50' : '100', adjustmentOrePerKwh: '0',
        negativePrice: 'floor_zero', monthlyFeeSekExVat: '0', sharedUnusedCompensated: false } }],
    vatStatuses: [{ id: 'vat', status: 'exempt', sequence: 1, validFrom: '2026-10-01', vatNumber: null, decisionDate: null,
      registeredForOtherBusiness: false, decisionRef: null, statedBy: 'Kunden', statedAt: '2026-10-01', createdAt: at(0) }],
    intervals: Array.from({ length: 96 }, (_, i) => ({ id: String(i), sourceMessageId: 'source', start: at(i), end: at(i+1),
      kwh: i ? '0' : '1.01', qualityStatus: null, qualityEstablished: true, qualified: true, billingStatus: 'billable', billingGateStatus: 'eligible' })),
    spotPrices: [],
  }
}

it('håller tre bolags priser, uppdrag och moms isär och lämnar bara kvitton till körningen', async () => {
  const bases = [basis(), basis('a'), basis('b')]
  bases[1].vatStatuses = []
  bases[2].mandates[0].mandate = null
  const saved = new Map()
  io.rpc.mockImplementation(async (name, args) => {
    const current = bases.find(b => b.companyId === args.p_company_id)!
    if (name === 'ediel_production_compensation_periods_v1') return { data: [current?.supplyPeriodId] }
    expect(args.p_supply_period_id).toBe(current.supplyPeriodId)
    if (name === 'ediel_production_compensation_inputs_v1') return { data: [current] }
    expect(name).toBe('ediel_save_production_compensation_v1')
    expect(args.p_basis).toEqual(current)
    saved.set(current.companyId, args.p_result)
    return { data: { id: current.companyId, invoiceable: args.p_result.invoiceable, alert: null, replayed: false } }
  })
  const results = await Promise.all(bases.map(b => prepareProductionMonth({ companyId: b.companyId, billingMonth: b.periodMonth, actorUserId: 'actor' })))
  expect(saved.get('own')).toMatchObject({ amountSekIncVat: 0.51, invoiceable: true })
  expect(saved.get('a')).toMatchObject({ amountSekExVat: 1.01, amountSekIncVat: null, invoiceable: false })
  expect(saved.get('b')).toMatchObject({ amountSekExVat: null, invoiceable: false })
  expect(results.map(r => r.blocked)).toEqual([0,1,1])
  expect(JSON.stringify(results)).not.toContain('statedBy')
  await expect(prepareProductionMonth({ companyId: 'other', billingMonth: '2026-11', actorUserId: 'actor' })).rejects.toThrow()
})

it('nekar främmande bolag före första skrivningen', async () => {
  io.rpc.mockReset().mockResolvedValueOnce({ data: ['supply'] }).mockResolvedValueOnce({ data: [basis('other')] })
  await expect(prepareProductionMonth({ companyId: 'own', billingMonth: '2026-11', actorUserId: 'actor' })).rejects.toThrow()
  expect(io.rpc).toHaveBeenCalledTimes(2)
})

it.each(['quality','gap','duplicate','no-model','cancelled','wrong-contract','ineligible','quarter'] as const)('stoppar %s', reason => {
  const b = basis()
  if (reason === 'quality') b.intervals[2].qualityEstablished = false
  if (reason === 'gap') b.intervals.splice(8,1)
  if (reason === 'duplicate') b.intervals[2].id = b.intervals[1].id
  if (reason === 'no-model') b.models = []
  if (reason === 'cancelled') b.cancelled = true
  if (reason === 'wrong-contract') { b.contractId = 'c'; b.contractSnapshotId = 's'; b.contractProduction = {enabled: true, compensation_ore_per_kwh: 60} }
  if (reason === 'ineligible') b.intervals[0].billingGateStatus = 'blocked'
  if (reason === 'quarter') { b.intervals[0].end = b.intervals[3].end; b.intervals.splice(1,3) }
  expect(calculateStatement(b)).toMatchObject({ invoiceable: false, amountSekIncVat: null })
})

it('beräknar ett helt dygn med avtalspris samt med kvartspris och stoppar vid saknad kvart', () => {
  const b = basis()
  b.contractId = 'c'; b.contractSnapshotId = 's'; b.contractProduction = { enabled: true, compensation_sek_per_kwh: '0.5' }
  expect(calculateStatement(b).amountSekIncVat).toBe(0.51)
  const q = basis()
  q.models[0].model = { ...q.models[0].model, kind: 'quarter_hour' }
  delete q.models[0].model!.fixedOrePerKwh
  q.spotPrices = q.intervals.map(row => ({ id: row.id, start: row.start, source: 'source', orePerKwh: '20' }))
  expect(calculateStatement(q).amountSekIncVat).toBe(0.2)
  q.spotPrices.pop()
  expect(calculateStatement(q).amountSekIncVat).toBeNull()
})

it('drar av först efter moms och visar avgifter separat för rätt kund och månad', async () => {
  const { productionInvoiceSection } = await import('@/lib/production/invoiceSection')
  const b = basis()
  b.intervals[0].kwh = '200'
  b.models[0].model = { ...b.models[0].model, monthlyFeeSekExVat: '20', monthlyFeePartialMonth: 'full' }
  b.confirmedFeeVatPercent = '25'
  const statement = { ...b, id: 'one', result: calculateStatement(b), invoiceable: true }
  expect(productionInvoiceSection(b, [statement], '100000')).toMatchObject({ amountToPayOre: '92500', compensationOre: '10000', feeOre: '2500' })
  expect(() => productionInvoiceSection({ ...b, periodMonth: '2026-13' }, [], '0')).toThrow()
  for (const bad of [{ companyId: 'b' }, { customerId: 'other' }, { periodMonth: 'other' }, { invoiceable: false }])
    expect(() => productionInvoiceSection(b, [{ ...statement, ...bad }], '100000')).toThrow()
  expect(() => productionInvoiceSection(b, [statement, statement], '100000')).toThrow()
})

it('nekar två skilda spotpriser även när flyttal rundar dem till samma tal', () => {
  const b = basis()
  b.models[0].model = { ...b.models[0].model, kind: 'quarter_hour' }
  delete b.models[0].model!.fixedOrePerKwh
  b.spotPrices = b.intervals.map(row => ({ id: row.id, start: row.start, source: 'source', orePerKwh: '20' }))
  b.spotPrices.push({ ...b.spotPrices[0], id: 'extra', orePerKwh: '20.0000000000000001' })
  expect(calculateStatement(b).invoiceable).toBe(false)
})

it('använder avtalsversionens egen kvartsmodell och nekar en motstridig fast ersättning', () => {
  const b = basis()
  b.contractId = 'c'; b.contractSnapshotId = 's'
  const model: Record<string, unknown> = { ...b.models[0].model, kind: 'quarter_hour' }
  delete model.fixedOrePerKwh
  b.contractProduction = { enabled: true, price_model: model }
  b.spotPrices = b.intervals.map(row => ({ id: row.id, start: row.start, source: 'source', orePerKwh: '20' }))
  expect(calculateStatement(b).amountSekIncVat).toBe(0.2)
  b.contractProduction.compensation_ore_per_kwh = '50'
  expect(calculateStatement(b).invoiceable).toBe(false)
})

it('läser och sparar en period i taget och avbryter när en period byter identitet', async () => {
  io.rpc.mockReset().mockResolvedValueOnce({ data: ['supply', 'next'] }).mockResolvedValueOnce({ data: [basis()] })
    .mockResolvedValueOnce({ data: { id: 'one', invoiceable: true, replayed: false, alert: null } })
    .mockResolvedValueOnce({ data: [basis()] })
  await expect(prepareProductionMonth({ companyId: 'own', billingMonth: '2026-11', actorUserId: 'actor' })).rejects.toThrow('production_month_scope_invalid')
  expect(io.rpc.mock.calls.map(([, p]) => p.p_supply_period_id)).toEqual([undefined, 'supply', 'supply', 'next'])
})

it('debiterar inte ett äldre fastprisavtal med en avgift som bara finns i bolagets nya modell', () => {
  const b = basis()
  b.contractId = 'c'; b.contractSnapshotId = 's'; b.contractProduction = { enabled: true, compensation_sek_per_kwh: '0.5' }
  b.models[0].model = { ...b.models[0].model, monthlyFeeSekExVat: '20', monthlyFeePartialMonth: 'full' }
  b.confirmedFeeVatPercent = '25'
  expect(calculateStatement(b)).toMatchObject({ invoiceable: false, fees: [], holds: [{ code: 'contract_price_unconfirmed' }] })
})

it('visar avdraget på ersättningsraden utan att dra av det ännu en gång', () => {
  const b = basis()
  b.models[0].model!.adjustmentOrePerKwh = '-2'
  expect(calculateStatement(b).lines[0]).toMatchObject({ adjustmentOrePerKwh: '-2', averageOrePerKwh: '48', amountSekExVat: 0.48 })
})

it('betalar inte oanvänd andel på äldre fastpris utan villkor i avtalet', () => {
  const b = basis()
  b.periodMonth = '2027-01'
  b.firstDay = b.lastDay = '2027-01-02'
  const at = (i:number) => new Date(Date.parse('2027-01-01T23:00:00Z')+900000*i).toISOString()
  b.intervals = b.intervals.map((row,i)=>({...row,start:at(i),end:at(i+1)}))
  b.contractId = 'c'; b.contractSnapshotId = 's'; b.contractProduction = {enabled:true,compensation_ore_per_kwh:'50'}
  b.models[0].model!.sharedUnusedCompensated = true
  b.intervals[0].sharing = {caseId:'case',hold:null,share:'1',outputs:[{pointId:'out',reviewId:'r',valueId:'v',share:'1',kwh:'0'}]}
  expect(calculateStatement(b)).toMatchObject({invoiceable:false,holds:[{code:'contract_price_unconfirmed'}]})
  b.contractProduction.price_model = b.models[0].model
  expect(calculateStatement(b)).toMatchObject({invoiceable:true,amountSekIncVat:0.51})
})

it('prövar avtalsstöd för oanvänd andel på delningsdagen även när samma modell gällt i flera dagar', () => {
  const b = basis()
  b.periodMonth = '2027-01'
  b.firstDay = '2027-01-02'
  b.lastDay = '2027-01-03'
  const at = (i:number) => new Date(Date.parse('2027-01-01T23:00:00Z')+900000*i).toISOString()
  b.intervals = [...b.intervals,...b.intervals].map((row,i)=>({...row,id:String(i),start:at(i),end:at(i+1)}))
  b.contractId = 'c'; b.contractSnapshotId = 's'; b.contractProduction = {enabled:true,compensation_ore_per_kwh:'50'}
  b.models[0].model!.sharedUnusedCompensated = true
  b.intervals[96].sharing = {caseId:'case',hold:null,share:'1',outputs:[{pointId:'out',reviewId:'r',valueId:'v',share:'1',kwh:'0'}]}
  expect(calculateStatement(b).invoiceable).toBe(false)
  b.models.push({...b.models[0],id:'next',validFrom:b.lastDay,sequence:2,model:{...b.models[0].model,sharedUnusedCompensated:false}})
  expect(calculateStatement(b)).toMatchObject({invoiceable:true,amountSekIncVat:0.51})
})
it('stops only agent calculations without evidence for the delivery day',()=>{
 const b=basis('a')
 expect(calculateStatement({...b,agentCoverage:{}}).holds).toEqual([{code:'mandate_missing',day:b.firstDay}])
 expect(calculateStatement({...b,agentCoverage:{[b.firstDay]:'authorized'}}).invoiceable).toBe(true)
 expect(calculateStatement(basis()).invoiceable).toBe(true)
})

it('behöver inget ombud för en dag med styrkt egen registrering',()=>{
  const b=basis('a')
  b.mandates=[]
  b.agentCoverage={[b.firstDay]:'own'}
  expect(calculateStatement(b).invoiceable).toBe(true)
  b.agentCoverage[b.firstDay]=null
  expect(calculateStatement(b).invoiceable).toBe(false)
  b.agentCoverage[b.firstDay]='authorized'
  expect(calculateStatement(b).invoiceable).toBe(false)
})

it.each(['read','calculate','save'])('håller bara den felande perioden vid %s och sparar nästa',async step=>{
  const written:string[]=[]
  io.rpc.mockReset().mockImplementation(async (name,args)=>{
    const id=args.p_supply_period_id
    if(!id)return {data:['first','broken','last']}
    if(name==='ediel_production_compensation_inputs_v1'){
      if(id==='broken' && step==='read')throw new Error('confidential')
      const row={...basis(),supplyPeriodId:id}
      if(id==='broken' && step==='calculate')row.models=null as never
      return {data:[row]}
    }
    if(id==='broken' && step==='save')return {error:{message:'confidential'}}
    written.push(id)
    return {data:{id,invoiceable:true,replayed:false,alert:null}}
  })
  const result=await prepareProductionMonth({companyId:'own',billingMonth:'2026-11',actorUserId:'actor'})
  expect(written).toEqual(['first','last'])
  expect(result.blocked).toBe(1)
  expect(result.receipts.map(row=>row.supplyPeriodId)).toEqual(['first','broken','last'])
  expect(result.receipts[1]).toMatchObject({invoiceable:false,failureStep:step,id:null})
  expect(JSON.stringify(result)).not.toContain('confidential')
})

it.each(['read', 'save'])('avbryter före nästa period om anslutningen bryts vid %s', async step => {
  const offline = new TypeError('fetch failed')
  io.rpc.mockReset().mockImplementation(async (name, args) => {
    if (!args.p_supply_period_id) return { data: ['first', 'next'] }
    if (name === 'ediel_production_compensation_inputs_v1' && step === 'save') {
      return { data: [{ ...basis(), supplyPeriodId: 'first' }] }
    }
    throw offline
  })
  await expect(prepareProductionMonth({ companyId: 'own', billingMonth: '2026-11', actorUserId: 'actor' }))
    .rejects.toBe(offline)
  expect(io.rpc.mock.calls.map(([, p]) => p.p_supply_period_id)).toEqual(
    step === 'save' ? [undefined, 'first', 'first'] : [undefined, 'first'])
})

it('räknar på låst kvartspris även när bolagets pris sedan är fast', () => {
  const b = basis()
  b.contractId = 'signed'
  b.contractSnapshotId = 'frozen'
  const model = {
    kind: 'quarter_hour',
    name: 'Kvart',
    adjustmentOrePerKwh: '-2.5',
    monthlyFeeSekExVat: '0',
    negativePrice: 'floor_zero',
  }
  const offer = normalizeContractPricing({
    name: 'Produktion',
    contractType: 'variable_quarterly',
    customerType: 'private',
    priceAreas: 'SE3',
    productionEnabled: true,
    productionVatRate: '0',
    companyId: b.companyId,
    productionTerms: { companyId: b.companyId, model },
  })
  b.contractProduction = JSON.parse(JSON.stringify(offer.snapshot.production))
  b.spotPrices = b.intervals.map((row) => ({ id: row.id, start: row.start, source: 'source', orePerKwh: '20' }))
  expect(calculateStatement(b)).toMatchObject({ amountSekIncVat: 0.18, invoiceable: true })
  b.spotPrices = b.spotPrices.map((row) => ({ ...row, orePerKwh: '-3' }))
  expect(calculateStatement(b).amountSekIncVat).toBe(0)
})

it('stämmer av ören och kronor utan avrundningsfel för ett låst fast pris', () => {
  const b = basis()
  b.contractId = 'c'
  b.contractSnapshotId = 's'
  b.contractProduction = normalizeContractPricing({
    name: 'Produktion',
    contractType: 'variable_monthly',
    customerType: 'private',
    priceAreas: 'SE3',
    productionEnabled: true,
    productionVatRate: '0',
    productionCompensationOrePerKwh: '72,4',
  }).snapshot.production
  expect(calculateStatement(b)).toMatchObject({ invoiceable: true, amountSekIncVat: 0.73 })
})

it.each(['taxable', 'exempt'] as const)('bevarar ersättning och månadsavgift vid byte av standardpris (%s)', (status) => {
  const b = basis()
  b.contractId = 'c'
  b.contractSnapshotId = 's'
  b.lastDay = '2026-11-02'
  const at = (i: number) => new Date(Date.parse('2026-10-31T23:00:00Z') + 900000 * i).toISOString()
  b.intervals = [...b.intervals, ...b.intervals].map((row, i) => ({
    ...row,
    id: String(i),
    start: at(i),
    end: at(i + 1),
  }))
  b.confirmedFeeVatPercent = '25'
  b.contractProduction = {
    enabled: true,
    price_model: { ...b.models[0].model, monthlyFeeSekExVat: '10', monthlyFeePartialMonth: 'full' },
  }
  b.vatStatuses[0].status = status
  const unchanged = calculateStatement(b)
  b.models.push({ ...b.models[0], id: 'next', sequence: 2, validFrom: b.lastDay })
  const result = calculateStatement(b)
  expect(result.invoiceable).toBe(true)
  expect(result.fees).toEqual([
    expect.objectContaining({ firstDay: b.firstDay, lastDay: b.lastDay, amountSekExVat: 10 }),
  ])
  expect(result.lines.map((row) => row.modelId)).toEqual(['m', 'next'])
  expect(result.amountSekExVat).toBe(unchanged.amountSekExVat)
  expect(result.amountSekIncVat).toBe(unchanged.amountSekIncVat)
  expect(result.groups).toEqual(unchanged.groups)
  expect(result.lines.map((row) => row.amountSekExVat)).toEqual([0.51, 0.5])
  expect(result.lines.map((row) => row.vatSek)).toEqual(status === 'taxable' ? [0.13, 0.12] : [0, 0])
  // A new VAT decision remains a separate period even on a locked contract.
  b.vatStatuses.push({ ...b.vatStatuses[0], status: status === 'taxable' ? 'exempt' : 'taxable',
    validFrom: b.lastDay, sequence: 2, id: 'new-vat' })
  expect(calculateStatement(b).lines.map((row) => row.amountSekExVat)).toEqual([0.51, 0.51])
})

// 78. Fyra kvartar med solel. Övriga kvartar har uppmätt noll, aldrig ett ifyllt värde.
async function lockedSolarTerms(companyId: string) {
  const { receiptTermsDraft, newReceiptDraftVersion } = await import('@/lib/production/receiptTermsDefault')
  const terms = receiptTermsDraft(newReceiptDraftVersion, 'Provbolag')!
  const offer = normalizeContractPricing({
    name: 'Solel', contractType: 'variable_quarterly', customerType: 'private', priceAreas: 'SE3',
    productionEnabled: true, productionVatRate: '0', companyId, productionTerms: { companyId, model: terms.price },
  })
  return JSON.parse(JSON.stringify(offer.snapshot.production))
}

function sharedSolarDay() {
  const b = basis()
  b.periodMonth = '2027-01'
  b.firstDay = b.lastDay = '2027-01-03'
  b.contractId = 'solar'
  b.contractSnapshotId = 'signed'
  const start = (i: number) => new Date(Date.parse('2027-01-03T00:00:00+01:00') + i * 900000).toISOString()
  b.intervals = b.intervals.map((row, i) => ({
    ...row, start: start(i), end: start(i + 1), kwh: ['2', '1', '1', '2'][i] ?? '0',
    sharing: { caseId: 'share', share: '0.5', hold: null, outputs: [
      { pointId: 'consumption', reviewId: 'review', valueId: 'out-' + i, share: '0.5', kwh: ['1', '0.5', '0.5', '1'][i] ?? '0' },
    ] },
  }))
  b.spotPrices = b.intervals.map((row, i) => ({
    id: 'spot-' + i, start: row.start, source: 'SE3', orePerKwh: ['52', '2', '-10', '102'][i] ?? '0',
  }))
  return b
}

it('räknar avtalad solel efter delning kvart för kvart och visar samma avdrag på fakturan', async () => {
  const { productionInvoiceSection, productionInvoiceSummary } = await import('@/lib/production/invoiceSection')
  const b = sharedSolarDay()
  // Ett förslag räcker inte. Den låsta modellen ska gälla även om bolagets aktuella pris är ett annat.
  expect(calculateStatement(b)).toMatchObject({ invoiceable: false, holds: [{ code: 'contract_price_unconfirmed' }] })
  b.contractProduction = await lockedSolarTerms(b.companyId)
  b.models[0].model = { ...b.models[0].model, fixedOrePerKwh: '84' }
  const result = calculateStatement(b)
  // 1 × 50 + 0,5 × 0 + 0,5 × 0 + 1 × 100 = 150 öre. De delade tre kWh ger ingen dubbel ersättning.
  expect(result).toMatchObject({ invoiceable: true, holds: [], amountSekExVat: 1.5, amountSekIncVat: 1.5,
    lines: [{ totalKwh: '6', sharedKwh: '3', kwh: '3', adjustmentOrePerKwh: '-2' }] })
  const statement = { ...b, id: 'receipt', invoiceable: true, result }
  const offset = productionInvoiceSection(b, [statement], '1250')
  expect(offset).toMatchObject({ amountToPayOre: '1100', compensationOre: '150', feeOre: '0' })
  const summary = productionInvoiceSummary({
    mode: 'deduct', electricityOre: '1250', appliedOre: offset.compensationOre, amountToPayOre: offset.amountToPayOre,
    carryInOre: '0', carryOutOre: '0', section: { heading: 'Ersättning', parts: [{
      statementId: statement.id, supplyPeriodId: b.supplyPeriodId, periodMonth: b.periodMonth, form: 'deduction_only',
      firstDay: b.firstDay, lastDay: b.lastDay, facilityId: null, correction: false, documents: [],
      productionOre: offset.compensationOre, feeOre: offset.feeOre, amountOre: offset.compensationOre, vatOre: '0',
      kwh: result.lines[0].kwh, lines: result.lines, groups: result.groups, fees: result.fees,
    }] },
  })
  expect(summary).toMatchObject({ amountToPay: 11, lines: [{ line_type: 'production', quantity: -3, amount_inc_vat: -1.5 }] })
  expect(summary.parts[0].rows).toContain('Inmatat 6 kWh, varav delad el utan ersättning 3 kWh')
  expect(summary.parts[0].rows).toContain('I priset ingår justering med -2 öre/kWh')
  expect(() => productionInvoiceSection({ ...b, companyId: 'other' }, [statement], '1250')).toThrow()
})

it.each(['estimated', 'missing', 'unverified', 'missing-consumption'])('betalar aldrig uppskattad solel eller ofullständig delning (%s)', async reason => {
  const { productionInvoiceSection } = await import('@/lib/production/invoiceSection')
  const b = sharedSolarDay()
  b.contractProduction = await lockedSolarTerms(b.companyId)
  if (reason === 'estimated') b.intervals[2].qualityStatus = 'estimated'
  if (reason === 'missing') b.intervals.splice(2, 1)
  if (reason === 'unverified') b.intervals[2].qualityEstablished = false
  if (reason === 'missing-consumption') b.intervals[2].sharing = { hold: 'missing' }
  const result = calculateStatement(b)
  expect(result).toMatchObject({ invoiceable: false, amountSekIncVat: null })
  expect(() => productionInvoiceSection(b, [{ ...b, id: 'receipt', invoiceable: true, result }], '1250')).toThrow()
})
