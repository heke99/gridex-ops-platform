// M08 på Prövningar och frister. Riktig sida, formulär och PostgREST-klient.
// Session, nät och åtgärder är syntetiska. Behörighet och RLS provas separat i databasen.
import { PostgrestClient } from '@supabase/postgrest-js'
import { renderToStaticMarkup } from 'react-dom/server'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import Page from '@/app/admin/ediel/rule-reviews/page'

const session = vi.hoisted(() => ({ guard: vi.fn(), client: vi.fn() }))
vi.mock('server-only', () => ({}))
vi.mock('@/lib/admin/guards', () => ({ requireAdminPageAccess: session.guard }))
vi.mock('@/lib/supabase/server', () => ({ createSupabaseServerClient: session.client }))
vi.mock('@/lib/supabase/service', () => ({ get supabaseService() { throw new Error('Ingen serviceklient för rapportval') } }))
vi.mock('@/app/admin/ediel/rule-reviews/actions', () => ({
  documentRuleReviewAction: vi.fn(), resolveRuleReviewAction: vi.fn(), reviewHeldEndingAction: vi.fn(), takeRuleReviewAction: vi.fn(),
}))

const uid = (n: number) => n.toString(16).padStart(8, '0') + '-0000-4000-8000-000000000001'
const company = uid(1), other = uid(2)
const review = { id: uid(3), rule_id: 'M08', subject_type: 'metering_error', status: 'action_required',
  first_reviewed_at: '2026-12-01T10:00:00Z', documentation: {}, outcome: {}, environment: 'test' }
const newest = { id: uid(4), received_at: '2026-12-20T08:00:00.123456+00:00' }
const undated = { id: uid(5), received_at: null }
const rpc = 'rpc/gridex_m08_report_options_v1'
const mail = 'inbound_email_messages'
const reviews = 'ediel_rule_reviews'
const metadata = { select: 'id,received_at', order: 'received_at.desc.nullslast,id.asc', limit: '100' }
const calls: { path: string, method: string, query: Record<string, string>, body: unknown }[] = []
let replies: Record<string, unknown>

beforeEach(() => {
  calls.length = 0
  replies = { [reviews]: [review], [mail]: [], [rpc]: [newest, undated] }
  session.guard.mockReset().mockResolvedValue({ companyId: company, userId: uid(6), permissions: ['metering.write'], isPlatformAdmin: true })
  session.client.mockReset().mockResolvedValue(new PostgrestClient('http://synthetic.invalid/rest/v1', {
    retry: false,
    fetch: async (input, init = {}) => {
      const url = new URL(String(input)), path = url.pathname.slice('/rest/v1/'.length)
      const body = init.body ? JSON.parse(String(init.body)) : null
      calls.push({ path, method: String(init.method), query: Object.fromEntries(url.searchParams), body })
      const environment = body ? body.p_environment : url.searchParams.get('environment')?.slice(3)
      const key = path + ':' + environment
      const answer = Object.hasOwn(replies, key) ? replies[key] : replies[path]
      if (answer instanceof Error) throw answer
      if (answer instanceof Response) return answer
      return Response.json(answer)
    },
  }))
})

function ordinary() {
  session.guard.mockResolvedValueOnce({ companyId: company, userId: uid(6), permissions: ['metering.write'], isPlatformAdmin: false })
}

async function page() {
  const params = { view: 'all', company_id: other }
  return renderToStaticMarkup(await Page({ searchParams: Promise.resolve(params) }))
}

describe('M08 väljer en redovisning för det aktiva bolaget', () => {
  it('hämtar bara referens och tid som plattformsadmin och behåller valt alternativ', async () => {
    replies[reviews] = [{ ...review, status: 'late', documentation: { reportMessageId: undated.id } }, { ...review, id: uid(7) }]
    const html = await page()
    expect(session.guard).toHaveBeenCalledWith({ allOf: ['metering.write'] })
    expect(session.client).toHaveBeenCalledTimes(1)
    expect(calls[0].query.company_id).toBe('eq.' + company)
    expect(calls.slice(1)).toEqual([
      { path: rpc, method: 'POST', query: metadata, body: { p_company_id: company, p_environment: 'test' } },
    ])
    expect(html).toContain('2026-12-20 09:00 · referens 00000004')
    expect(html).toContain('— · referens 00000005')
    expect(html.indexOf(newest.id)).toBeLessThan(html.indexOf(undated.id))
    expect(html).toContain(`value="${undated.id}" selected=""`)
    expect(html).toContain('name="report_message_id"')
    expect(html).toContain('Spara uppgiften och pröva igen')
  })

  it('behåller den äldre profilens begränsade referenser utan ytterligare hämtning', async () => {
    ordinary()
    replies[mail] = [undated]
    const html = await page()
    expect(calls.map(c => c.path)).toEqual([reviews, mail])
    expect(calls[1].query).toEqual({ ...metadata, company_id: 'eq.' + company, environment: 'eq.test' })
    expect(html).toContain(undated.id)
    expect(html).not.toContain(newest.id)
  })

  it('hämtar inga nya referenser när vanlig personal saknar läsrader enligt RLS', async () => {
    ordinary()
    const html = await page()
    expect(calls.map(c => c.path)).toEqual([reviews, mail])
    expect(html).not.toContain(' · referens ')
    expect(html).not.toContain(newest.id)
  })

  it.each([mail, rpc])('håller isär test och produktion för %s', async path => {
    replies[reviews] = [review, { ...review, id: uid(9), environment: 'production' }]
    if (path === mail) ordinary()
    replies[path + ':test'] = [undated]
    replies[path + ':production'] = [newest]
    const [test, production] = (await page()).split('<li').slice(1)
    expect(test).toContain(undated.id)
    expect(test).not.toContain(newest.id)
    expect(production).toContain(newest.id)
    expect(production).not.toContain(undated.id)
    expect(calls.filter(c => c.path === mail).map(c => c.query.environment).sort()).toEqual(path === mail ? ['eq.production', 'eq.test'] : [])
    expect(calls.filter(c => c.path === rpc)).toHaveLength(path === rpc ? 2 : 0)
  })

  it('anropar ingen rapportkälla för okänd miljö', async () => {
    replies[reviews] = [{ ...review, environment: null }]
    expect(await page()).not.toContain('name="report_message_id"')
    expect(calls.map(c => c.path)).toEqual([reviews])
  })

  it('använder aldrig testlistan när hämtningen i produktion nekas', async () => {
    replies[reviews] = [review, { ...review, id: uid(9), environment: 'production' }]
    replies[rpc + ':production'] = Response.json({ message: 'internt_fel' }, { status: 403 })
    const [test, production] = (await page()).split('<li').slice(1)
    expect(test).toContain(newest.id)
    expect(production).toContain('Redovisningarna kunde inte läsas')
    expect(production).not.toContain('name="report_message_id"')
    expect(production).not.toContain(newest.id)
  })

  it.each([mail, rpc])('låter inte ett tomt svar från %s rensa en redan sparad redovisning', async path => {
    if (path === mail) ordinary()
    replies[reviews] = [{ ...review, documentation: { reportMessageId: newest.id } }, { ...review, id: uid(9) }]
    replies[path] = []
    const [saved, blank] = (await page()).split('<li').slice(1)
    expect(saved).toContain('Den sparade redovisningen finns inte bland de valbara alternativen')
    expect(saved).not.toContain('name="report_message_id"')
    expect(saved).not.toContain('Spara uppgiften och pröva igen')
    expect(saved).not.toContain(newest.id)
    expect(blank).toContain('name="report_message_id"')
  })

  it('stoppar bara den prövning där referensen fallit utanför de hundra senaste', async () => {
    replies[rpc] = Array.from({ length: 100 }, (_, i) => ({ ...newest, id: uid(10 + i) }))
    replies[reviews] = [{ ...review, documentation: { reportMessageId: newest.id } },
      { ...review, id: uid(9), documentation: { reportMessageId: uid(109) } }]
    const [old, current] = (await page()).split('<li').slice(1)
    expect(old).toContain('Den sparade redovisningen finns inte bland de valbara alternativen')
    expect(old).not.toContain('name="report_message_id"')
    expect(old).not.toContain(newest.id)
    expect(current).toContain(`value="${uid(109)}" selected=""`)
    expect(calls.map(c => c.path)).toEqual([reviews, rpc])
  })

  it('godtar inte en tidigare referens som bara finns i den andra miljön', async () => {
    replies[reviews] = [{ ...review, documentation: { reportMessageId: newest.id } },
      { ...review, id: uid(9), environment: 'production', documentation: { reportMessageId: newest.id } }]
    replies[rpc + ':test'] = [undated]
    replies[rpc + ':production'] = [newest]
    const [test, production] = (await page()).split('<li').slice(1)
    expect(test).not.toContain('name="report_message_id"')
    expect(test).not.toContain(newest.id)
    expect(production).toContain(`value="${newest.id}" selected=""`)
  })

  it('kan visa hundra alternativ', async () => {
    replies[rpc] = Array.from({ length: 100 }, (_, i) => ({ ...newest, id: uid(10 + i) }))
    expect((await page()).match(/ · referens /g)).toHaveLength(100)
  })

  it('visar inga referenser när RPC returnerar en tom lista', async () => {
    replies[rpc] = []
    const html = await page()
    expect(calls.map(c => c.path)).toEqual([reviews, rpc])
    expect(html).toContain('Inte mottagen')
    expect(html).not.toContain(' · referens ')
  })

  it('frågar varken om rapporter eller prövningar utan valt bolag eller nekad sidåtkomst', async () => {
    session.guard.mockResolvedValueOnce({ companyId: null }).mockRejectedValueOnce(new Error('nekad'))
    expect(await page()).toContain('Välj ett bolag')
    await expect(page()).rejects.toThrow('nekad')
    expect(session.client).not.toHaveBeenCalled()
  })

  it('hämtar inga alternativ för avslutad M08 eller annan öppen regel', async () => {
    replies[reviews] = [{ ...review, status: 'resolved' }, { ...review, id: uid(8), rule_id: 'M01' }]
    expect(await page()).not.toContain('name="report_message_id"')
    expect(calls.map(c => c.path)).toEqual([reviews])
  })

  for (const [path, name, answer] of [
    [mail, 'läsfel', Response.json({ message: 'internt_fel' }, { status: 403 })],
    [mail, 'saknade data', null],
    [rpc, 'nekad RPC', Response.json({ message: 'internt_fel' }, { status: 403 })],
    [rpc, 'avbrott', new Error('internt_fel')],
    [rpc, 'extra fält', [{ ...newest, subject: 'internt_fel' }]],
    [rpc, 'felaktig referens', [newest, { ...undated, id: 'internt_fel' }]],
    [rpc, 'felaktig tid', [{ ...newest, received_at: 'internt_fel' }]],
    [rpc, 'fler än hundra svar', Array.from({ length: 101 }, (_, i) => ({ ...newest, id: uid(10 + i) }))],
  ] as const) {
    it(`stoppar M08 vid ${name} utan att dölja andra formulär`, async () => {
      replies[reviews] = [review, { ...review, id: uid(8), rule_id: 'M01' }]
      if (path === mail) ordinary()
      replies[path] = answer
      const html = await page()
      expect(calls.map(c => c.path)).toEqual(path === mail ? [reviews, mail] : [reviews, rpc])
      expect(html).toContain('Redovisningarna kunde inte läsas')
      expect(html).not.toMatch(/internt_fel|report_message_id|Inte mottagen| · referens /)
      expect(html).toContain('name="available_on"')
    })
  }
})
