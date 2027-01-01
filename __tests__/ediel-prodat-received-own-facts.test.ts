// krav utanför masterplanens register: AT-17, AT-52, AT-53, AT-55
import { beforeEach, describe, expect, it, vi } from 'vitest'
import type { EdielMessageRow } from '@/lib/ediel/types'

const state = vi.hoisted(() => ({ rpc: vi.fn(), tables: {} as Record<string, Record<string, unknown>[]>, sent: [] as string[], fail: false, companies: new Set<unknown>() }))
vi.mock('@/lib/supabase/service', () => ({ supabaseService: { rpc: state.rpc, from: (table: string) => {
  const eq: Record<string, unknown> = {}; let like = ''
  const query: Record<string, unknown> = {
    eq: (key: string, value: unknown) => { eq[key] = value; if (key === 'company_id') state.companies.add(value); return query },
    like: (_: string, value: string) => { like = value.slice(1, -1); return query },
    then: (done: (value: unknown) => unknown) => {
      let data = state.tables[table] ?? []
      if (table === 'ediel_messages') data = like ? state.sent.filter(raw => raw.includes(like)).map(() => ({ id: 's' })) : eq.message_family === 'CONTRL' ? state.tables.contrl ?? [] : data
      return Promise.resolve(state.fail ? { data: null, error: { message: 'nere' } } : { data, error: null }).then(done)
    } }
  for (const name of ['select', 'or', 'neq', 'lt', 'order', 'limit', 'in']) query[name] = () => query
  return query
} } }))
import { receivedOwnFactIssues } from '@/lib/ediel/prodat/receivedOwnFacts'

const POINT = '735999888000000116'
const raw = (code: string, own: { reason?: string; interchange?: string; sender?: string; extra?: string; li?: string } = {}) => ["UNA:+.? '", `UNB+UNOC:3+80001:ZZ+70001:ZZ+261231:1000+${own.interchange ?? 'REF2'}++23-DDQ-PRODAT++1'`,
  "UNH+1+PRODAT:D:97A:UN:E2SE6A'", `BGM+${code}+DOK1+9+AB'`, "DTM+137:202612311000:203'", `NAD+FR+${own.sender ?? '80001'}:160:SVK'`, "NAD+DO+70001:160:SVK'",
  `LIN+1++${POINT}:::9'`, `CCI++Z13'CAV+${own.reason ?? 'E64'}'`, own.extra ?? '', `RFF+LI:${own.li ?? 'NAT123456'}'`, "UNT+9+1'", "UNZ+1+REF2'"].join('')
const message = (code: string, own: Parameters<typeof raw>[1] = {}, row: Partial<EdielMessageRow> = {}) => ({ id: 'm', company_id: 'c', direction: 'inbound', message_standard: 'edifact', message_family: 'PRODAT',
  message_code: code, environment: 'production', created_at: '2026-12-31T09:00:00Z', raw_payload: raw(code, own), ...row }) as EdielMessageRow
const koder = async (value: EdielMessageRow) => (await receivedOwnFactIssues(value)).map(({ prodatDiagnostic: d }) => d?.kind === 'application' ? `${d.ercCode}/${d.applicationCode}` : d?.kind === 'field' ? `42/${d.fieldNumber}` : d?.kind)
beforeEach(() => { state.rpc.mockReset(); state.tables = {}; state.sent = []; state.fail = false; state.companies.clear() })

describe('svar som reglerna låser', () => {
  it.each([['Z06', 'E64'], ['Z10', 'E58']])('%s %s för okänd anläggning och okänt ärende: 40/105', async (code, reason) => {
    expect(await koder(message(code, { reason }))).toEqual(['40/105'])
    expect([...state.companies]).toEqual(['c'])
  })
  it.each(['metering_points', 'customer_sites', 'metering_permission_sites', 'external_contract_intakes', 'supplier_switch_requests', 'metering_permissions'])('känd genom %s: inget svar väljs', async table => {
    state.tables[table] = [{ id: 'x' }]
    expect(await koder(message('Z06'))).toEqual([])
  })
  it.each([POINT, 'NAT123456'])('%s finns i något vi har sänt: inget svar väljs', async value => {
    state.sent = [`LIN+1++${value}`]
    expect(await koder(message('Z06'))).toEqual([])
  })
  it.each([['Z04', 'Z22'], ['Z04', 'Z26'], ['Z04', 'Z70'], ['Z05', 'Z22']])('%s %s för okänd anläggning registreras av en handläggare och får inget eget svar', async (code, reason) => { expect(await koder(message(code, { reason }))).toEqual([]) })
  const confirmation = (reason = 'Z22', it = POINT) => message('Z04', { reason, extra: `NAD+UD+199001011234:SE2:260'NAD+IT+${it}::9'` })
  it.each(['Z22', 'Z23'])('Z04 %s kräver uttryckligt besked att alla egna kandidater saknas', async reason => {
    state.rpc.mockResolvedValueOnce({ data: true }).mockResolvedValueOnce({ data: false }).mockResolvedValueOnce({ error: {} })
    expect(await koder(confirmation(reason))).toEqual(['40/105'])
    expect(state.rpc).toHaveBeenCalledWith('ediel_z04_without_candidate_v1', expect.objectContaining({ p_company_id: 'c', p_message_id: 'm', p_point: POINT }))
    expect(await koder(confirmation(reason))).toEqual([])
    expect(await koder(confirmation(reason))).toEqual([])
  })
  it.each(['match', 'elsewhere'])('respekterar tidigare val %s och motstridiga anläggnings-id', async choice => {
    expect(await koder(confirmation('Z22', '735999888000000117'))).toEqual([])
    state.tables.ediel_answer_choices = [{ choice, line_no: 1 }]
    expect(await koder(confirmation())).toEqual([])
    expect(state.rpc).not.toHaveBeenCalled()
  })
  it('Z14 med okänd ärendereferens: 42/226, med känd: inget', async () => {
    expect(await koder(message('Z14', { reason: 'S17' }))).toEqual(['42/226'])
    state.tables.metering_permissions = [{ id: 'x' }]
    expect(await koder(message('Z14', { reason: 'S17' }))).toEqual([])
  })
  it('Z10 med samma mätare: 42/224, med ny mätare: inget', async () => {
    state.tables.metering_points = [{ id: 'x' }]
    expect(await koder(message('Z10', { reason: 'E58', extra: "RFF+MG:38230'RFF+Z02:38230'" }))).toEqual(['42/224'])
    expect(await koder(message('Z10', { reason: 'E58', extra: "RFF+MG:99117'RFF+Z02:38230'" }))).toEqual([])
  })
  describe('samma BGM-id igen', () => {
    const earlier = (own: Parameters<typeof raw>[1] = {}, row = {}) => { state.tables.metering_points = [{ id: 'x' }]; state.tables.contrl = [{ id: 'k' }]; state.tables.ediel_messages = [{ id: 'f', raw_payload: raw('Z06', { interchange: 'REF1', ...own }), syntax_check_status: null, contrl_status: null, ...row }] }
    it('i en ny överföring: 40/103', async () => { earlier(); expect(await koder(message('Z06'))).toEqual(['40/103']) })
    it('från en annan avsändare: inget', async () => { earlier({ sender: '80002' }); expect(await koder(message('Z06'))).toEqual([]) })
    it('samma överföring hör till CONTRL och prövas inte här', async () => { earlier({ interchange: 'REF2' }); expect(await koder(message('Z06'))).toEqual([]) })
    it('det första togs aldrig emot (inget positivt CONTRL): inget', async () => { earlier(); state.tables.contrl = []; expect(await koder(message('Z06'))).toEqual([]) })
  })
  it.each(['Z06', 'Z10', 'Z14', 'Z04'])('%s och databasen svarar inte: behandlingen avbryts och görs om, inget tyst godkännande', async code => {
    state.fail = true; await expect(koder(message(code))).rejects.toThrow('prodat_own_facts_unavailable')
    state.fail = false; await expect(koder(message(code))).resolves.toBeDefined()
  })
  it('testsystemet och testmiljöns spärrade original ändras inte', async () => {
    expect(await koder(message('Z06', { sender: '91100' }))).toEqual([])
    expect(await koder(message('Z06', {}, { validation_report: { inboundEnvironmentGate: { businessEffects: 'suppressed' } } }))).toEqual([])
  })
})
