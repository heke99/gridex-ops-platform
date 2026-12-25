// r4456: SV.05, SV.06, R5.16
// The panel, the form and the action a person uses. The database answers are given by the test.
import { renderToStaticMarkup } from 'react-dom/server'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { UTILTS_PRODUCT_NAMES } from '@/lib/ediel/rulebook/utiltsProductNames'
import { UTILTS_TIME_SERIES_PRODUCTS } from '@/lib/ediel/rulebook/utiltsTimeSeriesProductCatalogue'
import { describeReceivedSeries } from '@/lib/ediel/utilts/areaSeriesView'
import { areaMessage, listedArea, s05Area } from './helpers/omradesserieMeddelande'

const io = vi.hoisted(() => ({ rpc: vi.fn(), message: vi.fn(), access: vi.fn(), revalidate: vi.fn(), answers: { data: [] as unknown[] | null, error: null as unknown } }))
vi.mock('server-only', () => ({}))
vi.mock('next/cache', () => ({ revalidatePath: io.revalidate }))
// Static rendering does not wait for forms that load on demand.
vi.mock('@/components/admin/customers/lazyCustomerForms', async () => ({ ApproveAreaSeriesForm: (await import('@/components/admin/ediel/ApproveAreaSeriesForm')).default }))
vi.mock('@/lib/supabase/service', () => ({ supabaseService: { rpc: io.rpc } }))
vi.mock('@/lib/supabase/tenantQuery', () => ({ tenantSelect: () => ({ eq: () => ({ eq: async () => io.answers }) }) }))
vi.mock('@/lib/ediel/db', () => ({ getEdielMessageById: io.message }))
vi.mock('@/lib/admin/guards', () => ({ requireCompanyOperationalActionAccess: io.access }))
vi.mock('@/app/admin/ediel/actions', () => ({ processEdielOperationalMessageAction: async () => undefined }))

const A = '10000000-0000-4000-8000-000000000001', B = '10000000-0000-4000-8000-000000000002', SOURCE = '20000000-0000-4000-8000-000000000001', USER = '70000000-0000-4000-8000-000000000001'
const products = [...new Map(UTILTS_TIME_SERIES_PRODUCTS.map(row => [row.productCode + row.messageCode, row])).values()]
const answer = (id: string, disposition: string, issue_codes: string[] = []) => ({ source_transaction_id: id, disposition, persistence_status: disposition === 'accepted' ? 'persisted' : 'not_applicable', issue_codes })
beforeEach(() => {
  vi.clearAllMocks()
  io.answers = { data: [], error: null }
  io.access.mockImplementation(async (company: string) => { if (company !== A) throw new Error('Forbidden'); return { userId: USER } })
  io.message.mockImplementation(async (id: string, scope: { companyId: string }) => id === SOURCE && scope.companyId === A ? { id, company_id: A, environment: 'test' } : null)
  io.rpc.mockResolvedValue({ data: { approvalId: 'x' }, error: null })
})

describe('alla 91 koder visas med kod och svenskt namn', () => {
  it('har ett namn för varje kod i listan och inga andra', () => {
    expect(products).toHaveLength(91)
    expect(Object.keys(UTILTS_PRODUCT_NAMES).sort()).toEqual(products.map(row => row.productCode).sort())
  })

  it.each(products.map(row => [row.messageCode, row.productCode, row.tuple[3]]))('%s %s', (code, product, detail) => {
    const raw = areaMessage(code, 'V1', [listedArea(code, 'ONE', product)]), [row, ...rest] = describeReceivedSeries({ message_code: code, raw_payload: raw }, [answer('ONE', 'accepted')])
    expect(rest).toEqual([])
    expect(row).toMatchObject({ transactionId: 'ONE', code: product, name: UTILTS_PRODUCT_NAMES[product], area: expect.stringContaining('TES'), canApprove: false })
    expect(row.name.length).toBeGreaterThan(3)
    expect(row.values.length).toBeGreaterThan(0)
    expect(row.status).toBe(code === 'S08' ? 'Väntar på handläggare' : 'Mottagen och sparad')
    // SV.06. Only the months are normally sent to suppliers.
    expect(row.note).toBe(code === 'E31' && detail !== 'Z58' ? 'Skickas normalt inte till leverantörer. Används aldrig till faktura, kundens mätvärden eller andelstal.' : null)
  })

  it('visar S05 med namnen från listan, märker E31-T och säger vad som väntar', () => {
    expect(describeReceivedSeries({ message_code: 'S05', raw_payload: areaMessage('S05', 'V2', [s05Area('ONE', '5032')]) }, [])[0])
      .toMatchObject({ code: '5032', name: 'Uppregleringspris', status: 'Inte behandlad', values: ['2 SEK', '2 EUR', '3 SEK', '3 EUR'] })
    expect(describeReceivedSeries({ message_code: 'E31', raw_payload: areaMessage('E31', 'V3', [listedArea('E31', 'ONE', 'L917')], { app: '23-DDQ-E31-T' }) }, [])[0].note).toContain('Skickas normalt inte')
    const mixed = { message_code: 'S05', raw_payload: areaMessage('S05', 'V4', [s05Area('KNOWN', 'L359'), s05Area('UNKNOWN', 'OKAND')]) }
    expect(describeReceivedSeries(mixed, [answer('KNOWN', 'accepted'), answer('UNKNOWN', 'internal_review', ['S05_PRODUCT'])], new Map([['KNOWN', 'saved'], ['UNKNOWN', 'not_listed']]))).toMatchObject([
      { code: 'L359', status: 'Mottagen och sparad', reason: null, canApprove: false },
      { code: null, name: 'Okänd serie Z04+X99+Z02+Z58+Z05', status: 'Väntar på handläggare', reason: expect.stringContaining('Serien finns inte i produktlistan.'), canApprove: true },
    ])
  })
})

describe('handläggarens sida och åtgärd', () => {
  const panel = async (states: unknown) => {
    io.rpc.mockResolvedValue(states)
    const { default: ReceivedSeriesPanel } = await import('@/components/admin/ediel/ReceivedSeriesPanel')
    return renderToStaticMarkup(await ReceivedSeriesPanel({ message: { id: SOURCE, company_id: A, environment: 'test', message_code: 'S05', raw_payload: areaMessage('S05', 'V5', [s05Area('ONE', 'OKAND')]) } as never }))
  }
  it('visar godkännande och omkörning för en okänd serie, och säger till när status inte går att läsa', async () => {
    io.answers = { data: [answer('ONE', 'internal_review', ['S05_PRODUCT'])], error: null }
    const open = await panel({ data: { ONE: 'not_listed' }, error: null })
    for (const text of ['Okänd serie Z04+X99+Z02+Z58+Z05', 'Godkänn serien', 'Kör meddelandet igen']) expect(open).toContain(text)
    expect(io.rpc).toHaveBeenCalledWith('gridex_read_utilts_area_series_v1', { p_company_id: A, p_environment: 'test', p_source_id: SOURCE })
    const wrongSender = await panel({ data: { ONE: 'sender_unknown' }, error: null })
    expect(wrongSender).not.toContain('Godkänn serien')
    expect(wrongSender).toContain('Avsändaren är inte registrerad som bolagets balansansvariga')
    expect(await panel({ data: null, error: { message: 'x' } })).toContain('Status för serierna kunde inte läsas.')
  })

  const send = async (over: Record<string, string> = {}) => {
    const { approveAreaSeriesAction } = await import('@/app/admin/ediel/area-series-actions')
    const form = new FormData()
    for (const [key, value] of Object.entries({ companyId: A, sourceMessageId: SOURCE, transactionId: 'ONE', reason: ' Överenskommet ', ...over })) form.set(key, value)
    return approveAreaSeriesAction(form)
  }
  it('godkänner med metering.write i det egna bolaget', async () => {
    expect(await send()).toMatchObject({ approved: true })
    expect(io.access).toHaveBeenCalledWith(A, { allOf: ['metering.write'] })
    expect(io.rpc.mock.calls).toEqual([['gridex_approve_utilts_area_series_v1', { p_company_id: A, p_environment: 'test', p_source_id: SOURCE, p_actor_user_id: USER, p_transaction_id: 'ONE', p_reason: 'Överenskommet' }]])
    expect(io.revalidate).toHaveBeenCalledWith(`/admin/ediel/messages/${SOURCE}`)
  })
  it.each([['ett annat bolag', { companyId: B }], ['ett meddelande som inte finns i bolaget', { sourceMessageId: B }], ['tom motivering', { reason: ' ' }], ['ogiltigt id', { sourceMessageId: 'x' }]])('nekar %s utan att fråga databasen', async (_name, over) => {
    expect(await send(over)).toMatchObject({ approved: false })
    expect(io.rpc).not.toHaveBeenCalled()
  })
  it('säger till när databasen nekar', async () => {
    io.rpc.mockResolvedValue({ data: null, error: { message: 'utilts_area_series_operator_required' } })
    expect(await send()).toMatchObject({ approved: false })
    expect(io.revalidate).not.toHaveBeenCalled()
  })
})
