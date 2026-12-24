// r4456: NY.53, NY.58
import { beforeEach, expect, it, vi } from 'vitest'
import { saveAgentMandateAction, setTransportAgentStatusAction } from '@/app/admin/ediel/ombud/actions'
import { agentMandateGaps } from '@/lib/ediel/tenant/transportAgentAgreement'

const mocks = vi.hoisted(() => ({ rpc: vi.fn(), audit: vi.fn(), guard: vi.fn() }))
vi.mock('@/lib/admin/guards', () => ({ requirePlatformAdminActionAccess: mocks.guard }))
vi.mock('next/navigation', () => ({ redirect: (url: string) => { throw Error(decodeURIComponent(url)) } }))
vi.mock('next/cache', () => ({ revalidatePath: vi.fn() }))
vi.mock('@/lib/supabase/service', () => ({
  supabaseService: { rpc: mocks.rpc, from: () => ({ insert: mocks.audit }) },
}))

const id = (n: number) => '00000000-0000-4000-8000-00000000000' + n
function form(n: number) {
  const data = new FormData()
  data.set('company_id', id(n))
  data.set('relation_id', id(n + 3))
  data.set('reason', 'Avslut')
  return data
}

beforeEach(() => {
  vi.clearAllMocks()
  mocks.guard.mockResolvedValue({ userId: id(9) })
  mocks.audit.mockResolvedValue({ error: null })
})

it('visar vilka uppgifter som saknas även med EDI-avtal och Svk-godkännande', () => {
  const agreement = {
    edi_agreement_reference: 'A', edi_agreement_signed_on: '2026-01-01', mandate_roles: ['DDQ'],
    svk_approved_on: '2026-02-01', svk_approval_reference: 'B',
  }
  expect(agentMandateGaps({ ...agreement, processing_reference: ' ', mandate_functions: null }))
    .toEqual(['biträdesavtal', 'funktioner'])
  expect(agentMandateGaps({ ...agreement, processing_reference: 'C', mandate_functions: 'Mätvärden' })).toEqual([])
})

it('sparar underlag per bolag med första dagen utanför uppdraget i svensk tid', async () => {
  for (const n of [1, 2]) {
    const data = form(n)
    data.set('processing_reference', ' Avtal ' + n)
    data.set('mandate_functions', 'Funktion ' + n)
    data.set('valid_to', n === 1 ? '2027-07-01' : '2027-12-01')
    mocks.rpc.mockResolvedValueOnce({ data: id(n + 3), error: null })
    await expect(saveAgentMandateAction(data)).rejects.toThrow('status=ok')
    expect(mocks.rpc).toHaveBeenNthCalledWith(n, 'gridex_admin_set_agent_mandate_v1', {
      p_company_id: id(n), p_relation_id: id(n + 3), p_actor_user_id: id(9),
      p_processing_reference: 'Avtal ' + n, p_functions: 'Funktion ' + n,
      p_valid_to: n === 1 ? '2027-06-30T22:00:00.000Z' : '2027-11-30T23:00:00.000Z',
    })
    expect(mocks.audit).toHaveBeenNthCalledWith(n, expect.objectContaining({ company_id: id(n), entity_id: id(n + 3) }))
  }
})

it('avvisar ett ogiltigt slutdatum innan något sparas', async () => {
  const data = form(1)
  data.set('valid_to', '2027-02-29')
  await expect(saveAgentMandateAction(data)).rejects.toThrow('status=error')
  expect(mocks.rpc).not.toHaveBeenCalled()
})

it('kräver skäl och låter databasen kontrollera aktör, mandat och bevis vid aktivering', async () => {
  const data = form(2)
  data.set('enabled', 'true')
  data.set('reason', '  ')
  await expect(setTransportAgentStatusAction(data)).rejects.toThrow('Ange skäl')
  expect(mocks.rpc).not.toHaveBeenCalled()
  data.set('reason', ' Nytt uppdrag ')
  mocks.rpc.mockResolvedValueOnce({ error: { message: 'agent_activation_forbidden' } })
  await expect(setTransportAgentStatusAction(data)).rejects.toThrow('superadmin')
  expect(mocks.audit).not.toHaveBeenCalled()
  mocks.rpc.mockResolvedValueOnce({ data: { changed: true, agtRequired: true }, error: null })
  await expect(setTransportAgentStatusAction(data)).rejects.toThrow('Ombudet är aktiverat. Ny AGT')
  expect(mocks.rpc).toHaveBeenCalledWith('gridex_admin_set_ediel_transport_agent_status_v1',
    { p_enabled: true, p_company_id: id(2), p_relation_id: id(5), p_reason: 'Nytt uppdrag', p_actor_user_id: id(9) })
  expect(mocks.audit).toHaveBeenCalledWith(expect.objectContaining({ company_id: id(2), entity_id: id(5), actor_user_id: id(9) }))
  data.set('enabled', 'false')
  mocks.rpc.mockResolvedValueOnce({ data: { changed: true, agtRequired: true }, error: null })
  await expect(setTransportAgentStatusAction(data)).rejects.toThrow('status=ok')
  expect(mocks.rpc).toHaveBeenCalledWith('gridex_admin_set_ediel_transport_agent_status_v1',
    expect.objectContaining({ p_enabled: false, p_company_id: id(2), p_relation_id: id(5) }))
})

it('kräver plattformsbehörighet även för Gridex', async () => {
  mocks.guard.mockRejectedValueOnce(Error('Åtkomst nekad'))
  await expect(saveAgentMandateAction(form(3))).rejects.toThrow('Åtkomst nekad')
  expect(mocks.rpc).not.toHaveBeenCalled()
})

it('förklarar att ett avslutat uppdrag inte kan öppnas igen', async () => {
  mocks.rpc.mockResolvedValueOnce({ data: null, error: { message: 'agent_mandate_ended' } })
  await expect(saveAgentMandateAction(form(1))).rejects.toThrow('Uppdraget har redan avslutats.')
  expect(mocks.audit).not.toHaveBeenCalled()
})

it('visar första möjliga bytesdag från databasen',async()=>{
  const {saveStartNoticeAction} = await import('@/app/admin/ediel/ombud/actions')
  const data = form(1)
  data.set('notice_on','2027-01-01')
  mocks.rpc.mockResolvedValueOnce({error:{message:'agent_first_possible_day 2027-01-15'}})
  await expect(saveStartNoticeAction(data)).rejects.toThrow('Första möjliga bytesdag är 2027-01-15')
})

it('sparar endast bolagets bevis när ombudets uppgifter inte ändras',async()=>{
  const {saveEvidenceAction} = await import('@/app/admin/ediel/ombud/actions')
  const data = form(1)
  data.set('assignment_reference','Eget')
  mocks.rpc.mockResolvedValueOnce({error:null})
  await expect(saveEvidenceAction(data)).rejects.toThrow('status=ok')
  expect(mocks.rpc).toHaveBeenCalledWith('gridex_admin_set_agent_evidence_v1',{
    p_company_id:id(1),p_relation_id:id(4),p_actor_user_id:id(9),p_evidence:{assignment_reference:'Eget'},
  })
})

it('kvitterar uppgiften bara för valt bolag och uppdrag',async()=>{
  const {completeHandoverAction} = await import('@/app/admin/ediel/ombud/actions')
  mocks.rpc.mockResolvedValueOnce({error:null})
  const data=form(2)
  data.append('case_id',id(6))
  data.append('case_id',id(7))
  await expect(completeHandoverAction(data)).rejects.toThrow('status=ok')
  expect(mocks.rpc).toHaveBeenCalledWith('gridex_complete_agent_handover_v2',{
    p_company_id:id(2),p_relation_id:id(5),p_actor_user_id:id(9),p_open_case_ids:[id(6),id(7)],
  })
})

it('kräver ny läsning om ärendelistan har ändrats',async()=>{
  const {completeHandoverAction} = await import('@/app/admin/ediel/ombud/actions')
  mocks.rpc.mockResolvedValueOnce({error:{message:'agent_handover_changed'}})
  await expect(completeHandoverAction(form(2))).rejects.toThrow('Ärendelistan har ändrats')
})

it('sparar publiceringsdagen på bolaget och byter avtal utan att tömma gemensamma bevis',async()=>{
  const {savePublicationAction,saveTransportAgentAgreementAction}=await import('@/app/admin/ediel/ombud/actions')
  const data=form(1)
  data.set('published_on','2026-03-20')
  mocks.rpc.mockResolvedValueOnce({error:null})
  await expect(savePublicationAction(data)).rejects.toThrow('status=ok')
  expect(mocks.rpc).toHaveBeenCalledWith('gridex_admin_set_agent_publication_v1',{
    p_company_id:id(1),p_published_on:'2026-03-20',p_actor_user_id:id(9),
  })
  mocks.rpc.mockResolvedValueOnce({error:{message:'agent_active_evidence_required'}})
  await expect(saveTransportAgentAgreementAction(data)).rejects.toThrow('Ett aktivt uppdrag')
  expect(mocks.rpc.mock.calls[1][0]).toBe('gridex_admin_set_ediel_transport_agent_agreement_v2')
  expect(mocks.rpc.mock.calls[1][1]).not.toHaveProperty('p_svk_approved_on')
})

it('visar aktivering för rätt bolag bara när mandatet gäller och det gemensamma godkännandet finns', async () => {
  const { renderToStaticMarkup } = await import('react-dom/server')
  const { Evidence } = await import('@/app/admin/ediel/ombud/evidence')
  const base = {
    edi_agreement_reference: 'A', edi_agreement_signed_on: '2025-01-01', mandate_roles: ['electricity_supplier'],
    svk_approved_on: null, svk_approval_reference: null, processing_reference: 'B', mandate_functions: 'Byte',
    valid_from: '2025-02-01T00:00:00Z', valid_to: null as string | null,
  }
  async function render(allowed = true, mandate = base, proof = { svk_approved_on: '2025-01-03', svk_approval_reference: 'C', gaps: [] as string[] }) {
    mocks.rpc.mockResolvedValueOnce({ data: proof }).mockResolvedValueOnce({ data: null })
    return renderToStaticMarkup(await Evidence({
      company: id(1), relation: id(4), start: '2025-02-01', enabled: false, mandate, allowed,
    }))
  }
  const ready = await render()
  expect(ready).toContain('Aktivera ombudet')
  expect(ready).toContain('name="enabled" value="true"')
  expect(ready).toContain('name="reason"')
  expect(ready).toContain(`name="company_id" value="${id(1)}"`)
  expect(await render(false)).not.toContain('Aktivera ombudet')
  expect(await render(true, { ...base, valid_from: '2099-01-01T00:00:00Z' })).not.toContain('Aktivera ombudet')
  expect(await render(true, { ...base, valid_to: '2025-02-02T00:00:00Z' })).not.toContain('Aktivera ombudet')
  expect(await render(true, { ...base, mandate_functions: ' ' })).not.toContain('Aktivera ombudet')
  expect(await render(true, base, { svk_approved_on: '', svk_approval_reference: '', gaps: [] })).not.toContain('Aktivera ombudet')
  expect(await render(true, base, { svk_approved_on: '2025-01-03', svk_approval_reference: 'C', gaps: ['BRP'] })).not.toContain('Aktivera ombudet')
})
