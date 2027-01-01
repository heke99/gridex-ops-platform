// r4456: PB.03, NY.53, NY.63, SV.07
// Skälet när Z03 stoppas når bolagets handläggare, och serverns anrop för återkallelse
// använder alltid bolaget och personen i inloggningen.
import { createElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { RouteDecisionBlockedError } from '@/lib/ediel/flows/routeDecisionContext'
import type { RouteDecisionOutput } from '@/lib/routes/routeDecisionTypes'

const io = vi.hoisted(() => ({ queue: vi.fn(), z03: vi.fn(), serviceRpc: vi.fn(), protect: vi.fn(), trace: vi.fn(), state: null as { error: string } | null, required: [] as unknown[], operational: null as string | null }))
const id = (n: number) => `16160000-0000-4000-8000-${String(n).padStart(12, '0')}`
const company = id(1), actor = id(2), artifactId = id(3)
vi.mock('server-only', () => ({}))
vi.mock('react', async original => ({ ...await original<typeof import('react')>(), useActionState: (action: unknown) => [io.state, action, false] }))
vi.mock('@/app/admin/cis/actions', () => ({ queueSupplierSwitchOutboundAction: io.queue }))
vi.mock('@/app/admin/ediel/actions', () => ({ prepareSwitchZ03Action: io.z03 }))
vi.mock('@/lib/http/apiError', async original => ({ ...await original<typeof import('@/lib/http/apiError')>(), traceApiError: io.trace }))
vi.mock('@/lib/supabase/service', () => ({ supabaseService: { rpc: io.serviceRpc } }))
vi.mock('@/lib/supabase/server', () => ({ createSupabaseServerClient: async () => ({ rpc: vi.fn() }) }))
vi.mock('@/lib/customers/protectedIdentity', async original => ({ ...await original<typeof import('@/lib/customers/protectedIdentity')>(), requireCustomerFileAccess: io.protect }))
vi.mock('@/lib/admin/guards', () => ({ requireAdminActionAccess: async (requirement: unknown) => { io.required.push(requirement); return { companyId: company, userId: actor } } }))
vi.mock('@/lib/tenant/governance', async original => ({ ...await original<Record<string, unknown>>(), requireCompanyOperationalForWrites: async (value: string) => { io.operational = value } }))

import { prepareSwitchOutboundAction, prepareZ03WithReasonAction } from '@/app/admin/operations/switches/prepare-outbound-action'
import PrepareSwitchOutboundForm from '@/components/admin/customers/PrepareSwitchOutboundForm'
import PrepareZ03Form from '@/components/admin/customers/PrepareZ03Form'
import { revokeCustomerMasterdataSource } from '@/lib/ediel/production/contractOriginalSourceIntake'
import { heldBasisMessage, registeredBasisText } from '@/lib/ediel/production/registeredBasisText'
import { isSafeUserMessage } from '@/lib/http/userMessage'

beforeEach(() => { vi.clearAllMocks(); io.state = null; io.required.length = 0; io.operational = null; io.protect.mockResolvedValue(undefined) })

describe('skälet när Z03 stoppas', () => {
  const prepare = async (error?: unknown) => {
    const data = new FormData(); data.set('request_id', id(9))
    if (error) io.queue.mockRejectedValue(error); else io.queue.mockResolvedValue(undefined)
    return prepareSwitchOutboundAction({ error: 'förra försöket' }, data)
  }

  it.each([
    ['customer_masterdata_source_held', 'contract_check_name', 'Kundnamnet'],
    ['customer_masterdata_source_held', 'contract_check_network', 'Nätägaren'],
    ['customer_masterdata_source_held', 'first_z03_owner_consent_required', 'Ägaren måste godkänna'],
    ['prodat_new_agreement_brp_held', 'registered_brp_not_approved', 'Balansansvarig är registrerad men inte godkänd.'],
    ['prodat_new_agreement_requested_method_held', 'unique_authentic_new_agreement_requested_method_declaration', 'Begärd mätmetod'],
    ['customer_masterdata_source_held', 'registered_masterdata_revoked', 'Kunduppgifterna ur avtalet är återkallade.'],
    ['customer_masterdata_source_held', 'same_authentic_signed_masterdata_customer_contract', 'Registrera kundens uppgifter ur det avtal som gäller'],
  ])('%s:%s visas i klartext utan koder', async (prefix, code, text) => {
    const result = await prepare(Error(heldBasisMessage(prefix, [code])))
    expect(result?.error).toContain(text)
    expect(result?.error).not.toContain('_')
    expect(io.trace).not.toHaveBeenCalled()
  })

  it('en egen svensk text visas som den är', async () => {
    expect(await prepare(Error('Ärendet hittades inte'))).toEqual({ error: 'Ärendet hittades inte' })
  })

  it.each([['ett databasfel', Object.assign(Error('relation "hemlig" does not exist'), { code: '42P01' })], ['en okänd kod', Error('customer_masterdata_source_held:okand_kod')], ['något annat än ett fel', 'sträng']])('%s loggas och visas utan tekniska uppgifter', async (_name, error) => {
    expect(await prepare(error)).toEqual({ error: 'Anmälan kunde inte göras. Försök igen, eller kontakta support om felet är kvar.' })
    expect(io.trace).toHaveBeenCalledOnce()
  })

  it('en omdirigering från inloggningen släpps igenom', async () => {
    const { redirect } = await import('next/navigation')
    let signal: unknown
    try { redirect('/login') } catch (error) { signal = error }
    await expect(prepare(signal)).rejects.toBe(signal)
  })

  it('ett lyckat försök tar bort det gamla skälet och skickar bara ärendet vidare', async () => {
    expect(await prepare()).toBeNull()
    expect([...(io.queue.mock.calls[0][0] as FormData).entries()]).toEqual([['request_id', id(9)]])
  })

  it('knappen visar skälet där handläggaren står', () => {
    const html = () => renderToStaticMarkup(createElement(PrepareSwitchOutboundForm, { requestId: id(9), label: 'Förbered utskick' }))
    expect(html()).toContain(`value="${id(9)}"`)
    expect(html()).not.toContain('role="alert"')
    io.state = { error: 'Balansansvarig är registrerad men inte godkänd.' }
    expect(html()).toMatch(/role="alert"[^>]*>Balansansvarig är registrerad men inte godkänd\./)
  })
})

describe('Förbered Z03 på kundkortet och i ärendet', () => {
  it.each([
    [['production_send_locked'], 'Bolaget får inte skicka till nätägaren ännu.'],
    [['production_route_profile_not_ready'], 'Kopplingen till nätägaren saknas eller är inte klar.'],
    [['production_send_locked', 'production_route_profile_not_ready', 'production_send_locked'],
      'Bolaget får inte skicka till nätägaren ännu. Kopplingen till nätägaren saknas eller är inte klar.'],
    [['unknown_route_error'], 'Kopplingen till nätägaren kunde inte godkännas.'],
    [['missing_route'], 'Kopplingen till nätägaren saknas.'],
    [['ambiguous_route'], 'Det finns flera kopplingar till nätägaren, och systemet kan inte välja mellan dem.'],
    [['missing_company_actor_setting'], 'Bolagets Ediel-id saknas.'],
  ] as const)('visar bara godkända besked för ruttfel %j', async (codes, summary) => {
    const blockingReasons = codes.map(code => ({ code, severity: 'blocking' as const, message: 'Intern uppgift' }))
    const error = new RouteDecisionBlockedError({ blockingReasons } as RouteDecisionOutput)
    io.z03.mockRejectedValueOnce(error)
    const result = await prepareZ03WithReasonAction(null, new FormData())
    expect(result?.error).toBe(summary + ' Kontakta support, som kontrollerar bolagets koppling till nätägaren.')
    expect(io.trace).toHaveBeenCalledWith('supplier_switch_prepare_outbound', error)
  })

  it('visar skälet när Z03 stoppas och skickar annars formuläret oförändrat', async () => {
    const data = new FormData(); data.set('switchRequestId', id(9)); data.set('forceRegenerate', 'true')
    io.z03.mockRejectedValueOnce(Error(heldBasisMessage('customer_masterdata_source_held', ['registered_masterdata_revoked'])))
    expect((await prepareZ03WithReasonAction(null, data))?.error).toBe(registeredBasisText(['registered_masterdata_revoked']))
    io.z03.mockResolvedValueOnce(undefined)
    expect(await prepareZ03WithReasonAction({ error: 'förra försöket' }, data)).toBeNull()
    expect(io.z03).toHaveBeenLastCalledWith(data)
    expect(io.queue).not.toHaveBeenCalled()
  })
  it('visar skälet i formuläret, och ett tekniskt fel utan detaljer', async () => {
    const html = () => renderToStaticMarkup(createElement(PrepareZ03Form, null, createElement('button', null, 'Förbered Z03')))
    expect(html()).not.toContain('role="alert"')
    io.z03.mockRejectedValue(Object.assign(Error('relation "hemlig" does not exist'), { code: '42P01' }))
    io.state = await prepareZ03WithReasonAction(null, new FormData())
    expect(html()).toContain('Förbered Z03</button></fieldset><p role="alert"')
    expect(html()).not.toContain('hemlig')
  })
})

describe('återkallelse av kunduppgifter', () => {
  it('görs för inloggningens bolag och person efter samma spärrar som andra ändringar', async () => {
    io.serviceRpc.mockResolvedValue({ data: { status: 'revoked', artifactId }, error: null })
    expect(await revokeCustomerMasterdataSource({ artifactId, reason: 'Fel adress' })).toMatchObject({ status: 'revoked' })
    expect(io.serviceRpc).toHaveBeenCalledExactlyOnceWith('ediel_revoke_customer_masterdata_source_v1', { p_company_id: company, p_actor_user_id: actor, p_artifact_id: artifactId, p_reason: 'Fel adress' })
    expect(io.required).toEqual([{ allOf: ['communication.write', 'customers.write', 'contracts.write'] }])
    expect(io.operational).toBe(company)
    expect(io.protect).toHaveBeenCalledWith({ companyId: company, userId: actor }, artifactId)
  })

  it('når aldrig databasen när kundens uppgifter är skyddade', async () => {
    io.protect.mockRejectedValue(Error('skyddad'))
    await expect(revokeCustomerMasterdataSource({ artifactId, reason: 'Fel adress' })).rejects.toThrow('skyddad')
    expect(io.serviceRpc).not.toHaveBeenCalled()
  })

  it.each([{ status: 'authorized', artifactId }, { status: 'revoked', artifactId: id(4) }, null])('ett oväntat svar är inte en återkallelse: %o', async data => {
    io.serviceRpc.mockResolvedValue({ data, error: null })
    await expect(revokeCustomerMasterdataSource({ artifactId, reason: 'Fel adress' })).rejects.toThrow('contract_original_revocation_result_invalid')
  })
})

it.each([
  ['contract_check_signature', 'Signaturen'], ['contract_check_identity', 'identitet'],
  ['contract_check_dispute', 'tvistig'], ['contract_check_poa', 'Fullmakten'],
  ['contract_check_point', 'mätpunkt'], ['contract_check_date', 'startdatumet'],
  ['registered_brp_missing', 'Välj bolagets balansansvarig'], ['registered_brp_wrong_direction', 'andra riktningen'],
  ['registered_rescission_kind_missing', 'Rätta den registrerade uppsägningen på avtalet'], ['registered_rescission_clause_page_outside_original', 'ange rätt sida'],
  ['registered_masterdata_revoked', 'Registrera rätt uppgifter på nytt'], ['current_unpurged_signed_masterdata_originals', 'Kontrollera avtalet'],
])('%s säger vad som ska göras', (code, text) => {
  expect(registeredBasisText([code])).toContain(text)
  expect(isSafeUserMessage(heldBasisMessage('held', [code]))).toBe(true)
})
