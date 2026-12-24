// r4456: PB.06, PB.09, NY.65
import { expect, it } from 'vitest'
import { calculateCompensation } from '@/lib/production/compensation'
import { productionInvoiceSection } from '@/lib/production/invoiceSection'

const day = '2027-01-03'
const companies = [
  { companyId: 'own', price: '50', taxable: false, ore: 100 },
  { companyId: 'client-a', price: '80', taxable: true, ore: 200 },
  { companyId: 'client-b', price: '120', taxable: false, ore: 240 },
]
// Reuse all customer-facing identifiers. Distinct statement and supply IDs
// ensure the duplicate checks cannot mask a missing company check.
const common = { customerId: 'customer', periodMonth: '2027-01', meteringPointId: 'point' }
const statements = companies.map(({companyId, price, taxable}) => ({
  ...common, companyId, id: 'statement-' + companyId, supplyPeriodId: 'period-' + companyId,
  invoiceable: true,
  result: calculateCompensation({
    firstDay: day, lastDay: day, spotPrices: [], confirmedFeeVatPercent: null,
    intervals: [{start:'2027-01-02T23:00:00Z',end:'2027-01-03T23:00:00Z',kwh:'2'}],
    models: [{ id:'price', sequence:1, validFrom:day, model:{
      name: companyId, kind:'fixed', fixedOrePerKwh:price, adjustmentOrePerKwh:'0',
      monthlyFeeSekExVat:'0', negativePrice:'floor_zero', sharedUnusedCompensated:false,
    }}],
    vatStatuses: [{id:'vat',sequence:1,validFrom:day,status:taxable?'taxable':'exempt',
      vatNumber:taxable?'SE000000000001':null,registeredForOtherBusiness:false,decisionDate:null,
      decisionRef:null,statedBy:'Test',statedAt:day,createdAt:day}],
  }),
}))

it.each(companies)('keeps price, VAT and invoice lines separate for $companyId', ({companyId, taxable, ore}) => {
  const scope = {...common,companyId}
  const own = statements.find(s=>s.companyId===companyId)!
  const invoice = productionInvoiceSection(scope,[own],'1000')
  expect(invoice.compensationOre).toBe(String(ore))
  expect(invoice.amountToPayOre).toBe(String(1000-ore))
  expect(invoice.points).toMatchObject([{statementId:own.id,lines:[{modelName:companyId,vatPercent:taxable?25:0}]}])
  for (const other of statements.filter(s=>s!==own)) {
    for (const rows of [[other],[own,other],[other,own]]) {
      expect(()=>productionInvoiceSection(scope,rows,'1000')).toThrow('production_invoice_statement_invalid')
    }
  }
  expect(productionInvoiceSection(scope,[own],'1000')).toEqual(invoice)
})
