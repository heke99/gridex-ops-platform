// r4456: NY.68, R5.18, NY.34
// Den riktiga koden kring spärren: gränssnittet, formulären som förr hävde Under test, adminvyn och
// sändningens hantering av databasens nej. Databasen är hela schemat i PGlite. Inget sänds.
import type { PGlite } from '@electric-sql/pglite'
import React from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest'
import { pgliteServiceClient } from './helpers/pgliteServiceClient'

const io = vi.hoisted(() => ({ db: null as unknown as PGlite, actor: '', send: vi.fn() }))
vi.mock('server-only', () => ({}))
vi.mock('@/lib/supabase/service', () => ({ supabaseService: pgliteServiceClient(() => io.db) }))
vi.mock('@/lib/admin/guards', () => ({ requirePlatformAdminActionAccess: async () => ({ userId: io.actor }) }))
vi.mock('next/cache', () => ({ revalidatePath: vi.fn() }))
vi.mock('next/navigation', () => ({ redirect: (url: string) => { throw new Error(url) } }))

import NewBusinessSection from '@/app/admin/ediel/readiness/NewBusinessSection'
import { saveAgtReadinessAction } from '@/app/admin/ediel/readiness/actions'
import { approvePortalStatusAction, registerPortalStatusAction, savePortalSystemAction, setNewBusinessGateAction } from '@/app/admin/ediel/readiness/newBusinessActions'
import { saveSimpleSystemTestCompanySetupAction } from '@/app/admin/ediel/system-tests/actions.part-1'
import { evaluateEdielEnvironmentGate } from '@/lib/ediel/testing/environmentGate'
import { readNewBusinessOverview } from '@/lib/tenant/edielPortalStatus'
import { invalidateEdielAgtReadiness } from '@/lib/ediel/testing/retestInvalidation'
import {
  assertCompanyNewBusinessAllowed, CompanyNewBusinessBlockedError, edielNewBusinessRefusal, getCompanyNewBusinessDecision, getEdielMessageNewBusinessDecision,
} from '@/lib/tenant/newBusinessGate'
import {
  APPROVER, CLIENT_A, CLIENT_B, GRIDEX, PLATFORM_ADMIN, REGISTRAR, SHARED_ADDRESS, approveFully, createNewBusinessDatabase, evidence, message, seed, setGate, uid,
} from './helpers/newBusinessGateDatabase'

const ALL = [GRIDEX, CLIENT_A, CLIENT_B]
const rows = async <T>(sql: string) => (await io.db.query<T>(sql)).rows
const form = (values: Record<string, string | string[] | null>) => {
  const data = new FormData()
  for (const [key, value] of Object.entries(values)) for (const item of [value].flat()) if (item !== null) data.append(key, item)
  return data
}
/** Koden som sidan visar efter att formuläret har skickats. */
const outcome = async (action: (data: FormData) => Promise<void>, values: Parameters<typeof form>[0], actor: string) => {
  io.actor = actor
  try { await action(form(values)) } catch (error) { return new URL((error as Error).message, 'https://ops.test').searchParams.get('nyaAffarer') }
  return 'ingen omdirigering'
}
const decide = (companyId: string, messageFamily: 'PRODAT' | 'UTILTS' = 'PRODAT') => getCompanyNewBusinessDecision({ companyId, actorRole: 'supplier', action: 'contract_sign', messageFamily })
const changeAddress = () => io.db.query(`update ediel_mailboxes set email_address='ny@plattform.test' where id='${uid(41)}'`)

beforeAll(async () => { io.db = await createNewBusinessDatabase() }, 300_000)
afterAll(async () => { await io.db.close() })
beforeEach(async () => {
  await seed(io.db, `delete from ediel_agt_readiness; delete from ediel_retest_invalidations; delete from audit_logs; delete from ediel_messages; delete from ediel_mailboxes where id<>'${uid(41)}';
    update ediel_mailboxes set email_address='${SHARED_ADDRESS}';
    update ediel_new_business_gate_settings set enforcement_enabled=false, prodat_system_name=null, prodat_system_version=null, utilts_system_name=null, utilts_system_version=null`)
  await approveFully(io.db, ALL)
})

describe('gränssnittet som avtal, portal, API och kundtjänst anropar', () => {
  it('ger rätt svar när spärren är av, och stoppar först när den är på', async () => {
    await changeAddress()
    const input = { companyId: CLIENT_A, actorRole: 'supplier', action: 'contract_sign' } as const
    expect(await assertCompanyNewBusinessAllowed(input)).toMatchObject({ outcome: 'stoppa', status: 'under_test', enforced: false, proceed: true, deadlineAt: expect.any(String) })
    await setGate(io.db, true, ALL)
    const error = await assertCompanyNewBusinessAllowed(input).catch((caught: unknown) => caught)
    expect(error).toBeInstanceOf(CompanyNewBusinessBlockedError)
    expect(error).toMatchObject({ code: 'company_new_business_blocked', message: 'Ediel-adressen har ändrats. Nytt aktörstest krävs.', decision: { companyId: CLIENT_A, proceed: false } })
  })

  it('släpper ett godkänt bolag när spärren är på', async () => {
    await setGate(io.db, true)
    expect(await assertCompanyNewBusinessAllowed({ companyId: GRIDEX, actorRole: 'electricity_supplier', action: 'contract_sign' })).toMatchObject({ outcome: 'tillåt', enforced: true, proceed: true })
  })

  it('svarar handlägg för undantagen och läser ett färdigt meddelande', async () => {
    await changeAddress()
    expect((await getCompanyNewBusinessDecision({ companyId: GRIDEX, actorRole: 'supplier', action: 'ediel_send', message: { code: 'Z08', variant: 'H' } })).outcome).toBe('handlägg')
    const messageId = await message(io.db, 301, GRIDEX, { code: 'Z03', variant: 'C' })
    expect((await getEdielMessageNewBusinessDecision({ companyId: GRIDEX, messageId })).outcome).toBe('handlägg')
    await expect(getEdielMessageNewBusinessDecision({ companyId: CLIENT_A, messageId })).rejects.toMatchObject({ message: 'company_new_business_message_unknown' })
  })

  it('nekar en fråga utan bolag, roll eller meddelandekod', async () => {
    await expect(getCompanyNewBusinessDecision({ companyId: '', actorRole: 'supplier', action: 'contract_sign' })).rejects.toThrow('company_new_business_company_required')
    await expect(getCompanyNewBusinessDecision({ companyId: GRIDEX, actorRole: 'supplier', action: 'ediel_send' })).rejects.toThrow('company_new_business_message_required')
    await expect(getCompanyNewBusinessDecision({ companyId: GRIDEX, actorRole: 'grid_owner' as 'supplier', action: 'contract_sign' })).rejects.toMatchObject({ code: '22023' })
  })

  it('känner bara igen databasens exakta nej', () => {
    expect(edielNewBusinessRefusal({ code: 'GX168', message: 'ediel_new_business_stopped', hint: 'x' })).toBe('ediel_new_business_stopped: Bolagets aktörstest är inte godkänt. Nya affärer får inte sändas.')
    expect(edielNewBusinessRefusal({ code: 'GX168', message: 'ediel_new_business_handler_required' })).toContain('handläggare')
    for (const other of [null, new Error('ediel_new_business_stopped'), { code: 'P0001', message: 'ediel_new_business_stopped' }, { code: 'GX168', message: 'annat' }]) expect(edielNewBusinessRefusal(other)).toBeNull()
  })
})

describe('sparade formulär häver inte Under test', () => {
  const lifted = () => rows<{ needs_retest: boolean }>(`select needs_retest from ediel_agt_readiness where company_id='${CLIENT_A}' and message_family='PRODAT'`)

  it('formuläret på readiness-sidan sparar men lämnar Under test kvar', async () => {
    await changeAddress()
    io.actor = PLATFORM_ADMIN
    await saveAgtReadinessAction(form({ companyId: CLIENT_A, actorRole: 'supplier', messageFamily: 'PRODAT', currentApprovalVersion: '7', testResourceConfirmed: 'on', edielPortalLoginConfirmed: 'on', applicationSystemSelected: 'on', ediSystemSelected: 'on' }))
    expect(await rows(`select current_approval_version, readiness_status, needs_retest, retest_reason, invalidation_source from ediel_agt_readiness where company_id='${CLIENT_A}'`))
      .toEqual([{ current_approval_version: '7', readiness_status: 'portal_ready', needs_retest: true, retest_reason: 'Ediel-adressen har ändrats. Nytt aktörstest krävs.', invalidation_source: 'production_ediel_address_change' }])
    expect((await decide(CLIENT_A)).status).toBe('under_test')
  })

  it('formuläret går att spara för ett godkänt bolag utan att ändra godkännandet', async () => {
    io.actor = PLATFORM_ADMIN
    await saveAgtReadinessAction(form({ companyId: CLIENT_A, actorRole: 'supplier', messageFamily: 'PRODAT' }))
    expect((await decide(CLIENT_A)).status).toBe('approved')
  })

  it('förberedelsen av ett systemtest lämnar Under test kvar', async () => {
    await changeAddress()
    io.actor = PLATFORM_ADMIN
    const saved = await saveSimpleSystemTestCompanySetupAction(form({ companyId: CLIENT_A, actorRole: 'supplier', setupPackage: 'custom', edielId: '11001', mailbox: 'test@bolag.test' })).catch((error: Error) => error.message)
    expect(saved).toContain('/admin/ediel/system-tests')
    expect(await rows(`select readiness_snapshot->>'source' source, needs_retest from ediel_agt_readiness where company_id='${CLIENT_A}' and message_family='PRODAT'`))
      .toEqual([{ source: 'admin_ediel_system_tests_simple_setup', needs_retest: true }])
  })

  it('Under test hindrar inte att aktörstestet startar', async () => {
    await changeAddress()
    await seed(io.db, `update ediel_agt_readiness set test_resource_confirmed=true, ediel_portal_login_confirmed=true, application_system_selected=true, edi_system_selected=true, readiness_status='portal_ready'`)
    const gate = await evaluateEdielEnvironmentGate({ companyId: CLIENT_A, actorRole: 'supplier', messageFamily: 'PRODAT', environmentType: 'agt_test' })
    // Kravet på godkänt systemtest finns kvar.
    expect(gate.blockingIssues).toEqual(['TGT/systemkombination måste vara godkänd innan AGT kan starta.'])
    expect(gate.warnings.join()).toContain('Under test: Ediel-adressen har ändrats.')
  })

  it('en sparad rutt eller ett certifikat loggas men sätter inte Under test; andra anrop gör det', async () => {
    await invalidateEdielAgtReadiness({ companyId: CLIENT_A, sourceType: 'route_change', reason: 'x' })
    await invalidateEdielAgtReadiness({ companyId: CLIENT_A, sourceType: 'certificate_change', reason: 'x' })
    expect((await rows(`select 1 from ediel_retest_invalidations where company_id='${CLIENT_A}'`))).toHaveLength(2)
    expect(await lifted()).toEqual([{ needs_retest: false }])
    expect((await decide(CLIENT_A)).status).toBe('approved')
    await invalidateEdielAgtReadiness({ companyId: CLIENT_A, sourceType: 'manual', reason: 'Portalen kräver nytt test.' })
    expect(await decide(CLIENT_A)).toMatchObject({ status: 'under_test', message: 'Portalen kräver nytt test.' })
    expect((await decide(CLIENT_B)).status).toBe('approved')
  })
})

describe('adminvyn', () => {
  const render = async (user = PLATFORM_ADMIN, feedback: string | null = null) => {
    const overview = await readNewBusinessOverview(user)
    return renderToStaticMarkup(React.createElement(NewBusinessSection, { overview, currentUserId: user, feedback }))
  }
  const proof = (company: string, change: Record<string, unknown> = {}) => {
    const values = evidence(company, { edielAddress: 'ny@plattform.test', evidenceReference: 'nytt', ...change })
    return { ...values, company: `${company}|supplier`, messageFamily: 'PRODAT', portalStatusAt: '2099-01-01T12:00' } as Record<string, string | null>
  }
  /** Ändringen gjordes i går, så att ett bevis med klockslag i svensk tid kan vara nyare. */
  const age = () => seed(io.db, `update ediel_agt_readiness set portal_status_at=portal_status_at-interval '2 days', invalidated_at=invalidated_at-interval '1 day'; update ediel_retest_invalidations set created_at=created_at-interval '1 day'`)
  const swedishNow = async () => (await rows<{ at: string }>(`select to_char((clock_timestamp()-interval '2 hours') at time zone 'Europe/Stockholm','YYYY-MM-DD"T"HH24:MI') at`))[0].at

  it('säger tydligt att spärren är av, vilka som skulle stoppas och vad som saknas', async () => {
    await seed(io.db, `delete from ediel_agt_readiness where company_id<>'${GRIDEX}'`)
    const html = await render()
    expect(html).toContain('Spärren är av. Nya affärer stoppas inte, även om bolaget inte är godkänt.')
    expect(html.match(/name="acknowledgedCompanyIds"/g)).toHaveLength(2)
    expect(html).toContain('Saknas: portalens status Godkänd med bevis, godkännande av en andra person.')
    expect(renderToStaticMarkup(React.createElement(NewBusinessSection, { overview: null, currentUserId: '', feedback: null }))).toContain('Uppgifterna kunde inte läsas.')
  })

  it('person 1 registrerar, person 2 godkänner, och sidan visar vem', async () => {
    await changeAddress()
    await age()
    const values = { ...proof(CLIENT_A), portalStatusAt: await swedishNow() }
    expect(await outcome(registerPortalStatusAction, proof(CLIENT_A), REGISTRAR)).toBe('ediel_portal_status_date_in_future')
    expect(await outcome(registerPortalStatusAction, { ...values, edielAddress: SHARED_ADDRESS }, REGISTRAR)).toBe('ediel_portal_evidence_identity_mismatch')
    expect(await outcome(registerPortalStatusAction, values, REGISTRAR)).toBe('registered')
    expect(await render(REGISTRAR)).toContain('Du registrerade beviset. En annan person måste godkänna det.')
    const shown = await render(APPROVER)
    expect(shown.match(/Godkänn beviset/g)).toHaveLength(1)
    // Datumet är person 1:s uppgift. Person 2 ska veta det och jämföra med beviset.
    expect(shown).toMatch(/är angivet av Person ett\. Kontrollera det mot beviset/)
    expect(await render(REGISTRAR)).not.toContain('är angivet av')
    const evidenceRegisteredAt = /name="evidenceRegisteredAt" value="([^"]+)"/.exec(shown)![1]
    const approval = { companyId: CLIENT_A, actorRole: 'supplier', messageFamily: 'PRODAT', evidenceRegisteredAt }
    expect(await outcome(approvePortalStatusAction, approval, REGISTRAR)).toBe('ediel_portal_approval_requires_second_person')
    expect(await outcome(approvePortalStatusAction, { ...approval, companyId: CLIENT_B }, APPROVER)).toBe('ediel_portal_status_nothing_to_approve')
    expect(await outcome(approvePortalStatusAction, approval, APPROVER)).toBe('approved')
    const html = await render(APPROVER, 'approved')
    expect(html).toContain('Beviset är godkänt.')
    expect(html).toContain('Person ett')
    expect(html).toContain('Person tva')
    expect((await decide(CLIENT_A)).outcome).toBe('tillåt')
    expect((await decide(CLIENT_B)).outcome).toBe('stoppa')
  })

  it('systemversionen och spärren sparas bara med giltiga uppgifter', async () => {
    expect(await outcome(savePortalSystemAction, { messageFamily: 'PRODAT', systemName: 'Gridex OPS', systemVersion: '' }, PLATFORM_ADMIN)).toBe('ediel_portal_system_invalid')
    expect(await outcome(savePortalSystemAction, { messageFamily: 'PRODAT', systemName: 'Gridex OPS', systemVersion: '2.0' }, PLATFORM_ADMIN)).toBe('system_saved')
    expect(await outcome(setNewBusinessGateAction, { enabled: 'true', reason: 'Nu är alla klara', acknowledgedCompanyIds: [GRIDEX] }, PLATFORM_ADMIN)).toBe('ediel_new_business_gate_unacknowledged_companies')
    expect(await outcome(setNewBusinessGateAction, { enabled: 'true', reason: 'Nej', acknowledgedCompanyIds: ALL }, PLATFORM_ADMIN)).toBe('ediel_new_business_gate_reason_required')
    expect(await outcome(setNewBusinessGateAction, { enabled: 'true', reason: 'Nu är alla klara', acknowledgedCompanyIds: ALL }, PLATFORM_ADMIN)).toBe('gate_enabled')
    expect(await render()).toContain('Spärren är på.')
  })

  it('en länk som inte är https visas som text', async () => {
    await seed(io.db, `update ediel_agt_readiness set evidence_reference='javascript:alert(1)' where company_id='${GRIDEX}'`)
    expect(await render()).not.toContain('href="javascript')
  })
})
