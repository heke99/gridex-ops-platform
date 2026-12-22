// r4456: PB.03, NY.53, NY.63, SV.07
// Skälet när Z03 stoppas når bolagets handläggare, och serverns anrop för återkallelse och sidantal
// använder alltid bolaget och personen i inloggningen.
import { NextRequest } from 'next/server'
import { createElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { beforeEach, describe, expect, it, vi } from 'vitest'

const io = vi.hoisted(() => ({ queue: vi.fn(), serviceRpc: vi.fn(), sessionRpc: vi.fn(), protect: vi.fn(), trace: vi.fn(), state: null as { error: string } | null, required: [] as unknown[], operational: null as string | null }))
const id = (n: number) => `16160000-0000-4000-8000-${String(n).padStart(12, '0')}`
const company = id(1), actor = id(2), artifactId = id(3), sha = 'a'.repeat(64)
vi.mock('server-only', () => ({}))
vi.mock('react', async original => ({ ...await original<typeof import('react')>(), useActionState: (action: unknown) => [io.state, action, false] }))
vi.mock('@/app/admin/cis/actions', () => ({ queueSupplierSwitchOutboundAction: io.queue }))
vi.mock('@/lib/http/apiError', async original => ({ ...await original<typeof import('@/lib/http/apiError')>(), traceApiError: io.trace }))
vi.mock('@/lib/supabase/service', () => ({ supabaseService: { rpc: io.serviceRpc } }))
vi.mock('@/lib/supabase/server', () => ({ createSupabaseServerClient: async () => ({ rpc: io.sessionRpc, auth: { getUser: async () => ({ data: { user: { id: '16160000-0000-4000-8000-000000000002' } }, error: null }) } }) }))
vi.mock('@/lib/customers/protectedIdentity', async original => ({ ...await original<typeof import('@/lib/customers/protectedIdentity')>(), requireCustomerFileAccess: io.protect }))
vi.mock('@/lib/admin/guards', () => ({ requireAdminActionAccess: async (requirement: unknown) => { io.required.push(requirement); return { companyId: company, userId: actor } } }))
vi.mock('@/lib/admin/apiGuards', () => ({ requireAdminApiAccess: async () => ({ guard: { companyId: company, userId: actor }, response: null }) }))
vi.mock('@/lib/tenant/governance', async original => ({ ...await original<Record<string, unknown>>(), requireCompanyOperationalForWrites: async (value: string) => { io.operational = value } }))

import { prepareSwitchOutboundAction } from '@/app/admin/operations/switches/prepare-outbound-action'
import PrepareSwitchOutboundForm from '@/components/admin/customers/PrepareSwitchOutboundForm'
import { GET } from '@/app/api/ediel/supply-rescission-sources/[artifactId]/route'
import { revokeCustomerMasterdataSource } from '@/lib/ediel/production/contractOriginalSourceIntake'
import { heldBasisMessage } from '@/lib/ediel/production/registeredBasisText'

beforeEach(() => { vi.clearAllMocks(); io.state = null; io.required.length = 0; io.operational = null; io.protect.mockResolvedValue(undefined) })

describe('skälet när Z03 stoppas', () => {
  const prepare = async (error?: unknown) => {
    const data = new FormData(); data.set('request_id', id(9))
    if (error) io.queue.mockRejectedValue(error); else io.queue.mockResolvedValue(undefined)
    return prepareSwitchOutboundAction({ error: 'förra försöket' }, data)
  }

  it.each([
    ['prodat_new_agreement_brp_held', 'registered_brp_not_approved', 'Balansansvarig är registrerad men inte godkänd.'],
    ['prodat_new_agreement_requested_method_held', 'unique_authentic_new_agreement_requested_method_declaration', 'Begärd mätmetod'],
    ['customer_masterdata_source_held', 'registered_masterdata_revoked', 'Kunduppgifterna ur avtalet är återkallade.'],
    ['customer_masterdata_source_held', 'same_authentic_signed_masterdata_customer_contract', 'Registrera kundens uppgifter ur det nya avtalet'],
  ])('%s:%s visas i klartext utan koder', async (prefix, code, text) => {
    const result = await prepare(Error(heldBasisMessage(prefix, [code])))
    expect(result?.error).toContain(text)
    expect(result?.error).not.toContain('_')
    expect(io.trace).not.toHaveBeenCalled()
  })

  it('en egen svensk text visas som den är', async () => {
    expect(await prepare(Error('Switch request hittades inte'))).toEqual({ error: 'Switch request hittades inte' })
  })

  it.each([['ett databasfel', Object.assign(Error('relation "hemlig" does not exist'), { code: '42P01' })], ['en okänd kod', Error('customer_masterdata_source_held:okand_kod')], ['något annat än ett fel', 'sträng']])('%s loggas och visas utan tekniska uppgifter', async (_name, error) => {
    expect(await prepare(error)).toEqual({ error: 'Utskicket kunde inte förberedas. Försök igen, eller kontakta drift om felet kvarstår.' })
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

describe('sidantalet för ett hävningsoriginal', () => {
  const read = async (mimeType: string) => {
    const artifact = { data: { status: 'archived', companyId: company, artifactId, sourceHash: sha, scopeHash: sha, missing: [], mimeType }, error: null }
    const answer = async (name: string) => name === 'ediel_supply_rescission_page_count_v1' ? { data: 4, error: null } : artifact
    io.sessionRpc.mockImplementation(answer); io.serviceRpc.mockImplementation(answer)
    const response = await GET(new NextRequest(`http://localhost/api/ediel/supply-rescission-sources/${artifactId}`), { params: Promise.resolve({ artifactId }) })
    expect(response.status).toBe(200)
    return response.json()
  }
  const counted = () => io.serviceRpc.mock.calls.filter(([name]) => name === 'ediel_supply_rescission_page_count_v1')

  it('följer med en PDF och läses i inloggningens bolag', async () => {
    expect(await read('application/pdf')).toMatchObject({ artifactId, pageCount: 4 })
    expect(counted()).toEqual([['ediel_supply_rescission_page_count_v1', { p_company_id: company, p_artifact_id: artifactId }]])
  })

  it('läses inte för en textfil', async () => {
    expect(await read('text/plain')).not.toHaveProperty('pageCount')
    expect(counted()).toEqual([])
  })
})
