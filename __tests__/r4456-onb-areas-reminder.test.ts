// masterplan: R44.5.6 NY.53. Reminder on the approval page, never a stop.
import { renderToStaticMarkup } from 'react-dom/server'
import { beforeEach, expect, it, vi } from 'vitest'

const rpc = vi.hoisted(() => vi.fn())
vi.mock('@/lib/supabase/service', () => ({ supabaseService: { rpc } }))
vi.mock('@/app/admin/ediel/ny-elhandlare/area-actions', () => ({ saveAreasAction: vi.fn() }))
import { AreasReminder } from '@/app/admin/ediel/ny-elhandlare/areas'

const area = (code: string | null, patch = {}) => ({ code, expected: true, consumption: '11111', production: '22222', ...patch })
const show = async (company: string) => renderToStaticMarkup(await AreasReminder({ company }))
beforeEach(() => { rpc.mockReset() })

it('names each area that lacks a balance responsible, for the company in question', async () => {
  rpc.mockImplementation(async (_name: string, args: { p_company_id: string }) => ({ error: null, data: args.p_company_id === 'A'
    ? { ready: false, expected: ['AAA', 'BBB'], areas: [area('AAA'), area('BBB', { production: null })] }
    : { ready: true, expected: ['CCC'], areas: [area('CCC')] } }))
  const html = await show('A')
  expect(html).toContain('BBB')
  expect(html).not.toContain('AAA')
  expect(html).toContain('stoppar inte godkännandet')
  expect(html).toContain('company=A&amp;environment=production')
  expect(await show('B')).toBe('')
  expect(rpc).toHaveBeenCalledWith('gridex_admin_supplier_areas_v1', { p_company_id: 'A', p_environment: 'production' })
})

it('says so when nothing is registered or the read fails', async () => {
  rpc.mockResolvedValue({ error: null, data: { ready: false, expected: [], areas: [] } })
  expect(await show('A')).toContain('Inga nätområden är angivna')
  rpc.mockResolvedValue({ error: { message: 'x' }, data: null })
  expect(await show('A')).toContain('kunde inte läsas')
})
