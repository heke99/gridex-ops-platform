import { beforeEach, expect, it, vi } from 'vitest'
import { listInvoiceReviewRows } from '@/lib/billing/invoiceReviewData'

vi.mock('server-only', () => ({}))

const rpc = vi.hoisted(() => vi.fn())
vi.mock('@/lib/supabase/service', () => ({ supabaseService: { rpc } }))

const page = (id: string, company = 'A') => ({
  error: null, data: { company, underlays: [{ id }], customers: [], contracts: [], runs: [], invoices: [], items: [] },
})
const empty = { error: null, data: { ...page('').data, underlays: [] } }
const read = (company = 'A', month = 11, environment: 'test' | 'production' = 'test') =>
  listInvoiceReviewRows({ companyId: company, billingMonth: '2026-' + month, activePath: { provider: 'capway_aptic', environment } }, 'overview')
beforeEach(() => { rpc.mockReset() })

it('delar bara samtidiga läsningar i samma bolag och månad och sparar inget färdigt resultat', async () => {
  rpc.mockImplementation(async (_name, args) => args.p_after_id ? { ...empty, data: { ...empty.data, company: args.p_company_id } } : page(args.p_month.toString(), args.p_company_id))
  const results = await Promise.all([read(), read('B'), read('A', 12), read()])
  expect(results.map(x => x[0].underlayId)).toEqual(['11', '11', '12', '11'])
  expect(results[0][0]).not.toBe(results[3][0])
  expect(rpc).toHaveBeenCalledTimes(6)
  await Promise.all([read(), read('A', 11, 'production')])
  expect(rpc).toHaveBeenCalledTimes(10)
})

it('läser vidare efter kort sida, avbryter vid upprepad nyckel och gör nytt försök utan återanvändning', async () => {
  rpc.mockResolvedValueOnce(page('a')).mockResolvedValueOnce(page('a'))
  await expect(Promise.all([read(), read()])).rejects.toThrow('invoice_review_underlay_cursor_not_advanced')
  rpc.mockResolvedValueOnce(page('a')).mockResolvedValueOnce(page('b')).mockResolvedValueOnce(empty)
  expect((await read()).map(row => row.underlayId)).toEqual(['a', 'b'])
  expect(rpc.mock.calls.at(-1)?.[1]).toEqual({ p_company_id:'A', p_year:2026, p_month:11, p_after_id:'b' })
})

it('avvisar fel bolag, avbruten läsning och saknade delmängder utan att visa en delsumma', async () => {
  rpc.mockResolvedValueOnce(page('a','B'))
  await expect(read()).rejects.toThrow('invoice_review_invalid_page')
  rpc.mockResolvedValueOnce(page('a')).mockResolvedValueOnce({data:null,error:new Error('read_failed')})
  await expect(read()).rejects.toThrow('read_failed')
  rpc.mockResolvedValueOnce({data: { ...page('a').data, invoices: null }, error: null})
  await expect(read()).rejects.toThrow('invoice_review_invalid_page')
})
