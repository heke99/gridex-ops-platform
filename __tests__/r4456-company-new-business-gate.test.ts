// r4456: NY.68, R5.18, NY.34
// Den riktiga koden kring spärren: gränssnittet, formulären som förr hävde Under test, adminvyn och
// sändningens hantering av databasens nej. Databasen är hela schemat i PGlite. Inget sänds.
import type { PGlite } from '@electric-sql/pglite'
import React from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest'
import { applyForwardMigration } from './helpers/forwardMigration'
import { pgliteServiceClient } from './helpers/pgliteServiceClient'

const io = vi.hoisted(() => ({ db: null as unknown as PGlite, actor: '', send: vi.fn() }))
vi.mock('server-only', () => ({}))
vi.mock('@/lib/supabase/service', () => ({ supabaseService: pgliteServiceClient(() => io.db) }))
vi.mock('@/lib/admin/guards', () => ({ requirePlatformAdminActionAccess: async () => ({ userId: io.actor }), requirePlatformAdminAccess: async () => ({ userId: io.actor, email: 'admin@person.test' }) }))
vi.mock('@/components/admin/AdminHeader', () => ({ default: () => null }))
vi.mock('next/cache', () => ({ revalidatePath: vi.fn() }))
vi.mock('next/navigation', () => ({ unstable_rethrow: () => undefined, redirect: (url: string) => { throw new Error(url) } }))

import { applyActorTestMigrations } from './helpers/pendingMigrations'
import EdielReadinessPage from '@/app/admin/ediel/readiness/page'
import NewBusinessSection from '@/app/admin/ediel/readiness/NewBusinessSection'
import { saveAgtReadinessAction } from '@/app/admin/ediel/readiness/actions'
import { approvePortalStatusAction, markTestCompanyAction, registerPortalStatusAction, savePortalSystemAction, setNewBusinessGateAction, unmarkTestCompanyAction } from '@/app/admin/ediel/readiness/newBusinessActions'
import { saveSimpleSystemTestCompanySetupAction } from '@/app/admin/ediel/system-tests/actions.part-1'
import { resolveCanonicalActorContext } from '@/lib/ediel/core/actorRegistry'
import { resolveCanonicalOutboundContext } from '@/lib/ediel/core/kernelLegacy'
import { evaluateEdielEnvironmentGate } from '@/lib/ediel/testing/environmentGate'
import { readNewBusinessOverview, readTestCompanies } from '@/lib/tenant/edielPortalStatus'
import { invalidateEdielAgtReadiness } from '@/lib/ediel/testing/retestInvalidation'
import {
  assertCompanyNewBusinessAllowed, CompanyNewBusinessBlockedError, edielNewBusinessRefusal, getCompanyNewBusinessDecision, getEdielMessageNewBusinessDecision,
  type NewBusinessQuestion,
} from '@/lib/tenant/newBusinessGate'
import {
  APPROVER, CLIENT_A, CLIENT_B, GRIDEX, PLATFORM_ADMIN, REGISTRAR, SHARED_ADDRESS, approveFully, createNewBusinessDatabase, approve, evidence, message, register, saveSystem, seed, setGate, uid,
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
const decide = (companyId: string) => getCompanyNewBusinessDecision({ companyId, actorRole: 'supplier', action: 'contract_sign' })
const changeAddress = () => io.db.query(`update ediel_mailboxes set email_address='ny@plattform.test' where id='${uid(41)}'`)

beforeAll(async () => {
  io.db = await createNewBusinessDatabase()
  await applyActorTestMigrations(io.db)
  await applyForwardMigration(io.db, '20270101100000_new_business_waits_for_actor_test')
  await applyForwardMigration(io.db, '20270101110000_new_business_gate_lists_every_stopped_company')
}, 300_000)
afterAll(async () => { await io.db.close() })
beforeEach(async () => {
  await seed(io.db, `delete from ediel_agt_readiness; delete from ediel_retest_invalidations; delete from audit_logs; delete from ediel_messages; delete from ediel_actor_settings; delete from ediel_route_profiles; delete from communication_routes; delete from ediel_mailboxes where id<>'${uid(41)}';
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
    await expect(getEdielMessageNewBusinessDecision({ companyId: CLIENT_A, messageId })).rejects.toThrow('company_new_business_message_unknown')
  })

  // Spärren är på och inget är godkänt för PRODAT. Ett felaktigt anrop ska aldrig ge ett ja. Typerna nekar det redan i koden.
  const send = { companyId: GRIDEX, actorRole: 'supplier', action: 'ediel_send' } as const, sign = { companyId: GRIDEX, actorRole: 'supplier', action: 'contract_sign' } as const
  const invalid: Array<[string, NewBusinessQuestion, string]> = [
    // @ts-expect-error koden är ihopskriven med varianten
    ['kod och variant ihopskrivna, Z03L', { ...send, message: { code: 'Z03L' } }, 'company_new_business_message_code_invalid'],
    // @ts-expect-error koden är ihopskriven med varianten
    ['kod och variant ihopskrivna, Z08H', { ...send, message: { code: 'Z08H' } }, 'company_new_business_message_code_invalid'],
    // @ts-expect-error Z05 är ingen ny affär, så frågan är fel ställd
    ['en kod utanför spärren', { ...send, message: { code: 'Z05' } }, 'company_new_business_message_code_invalid'],
    // @ts-expect-error tom kod
    ['tom kod vid sändning', { ...send, message: { code: '' } }, 'company_new_business_message_code_invalid'],
    // @ts-expect-error meddelandet krävs
    ['sändning utan meddelande', { ...send }, 'company_new_business_message_code_invalid'],
    // @ts-expect-error nya affärer avgörs av PRODAT
    ['UTILTS med Z03 L', { ...send, messageFamily: 'UTILTS', message: { code: 'Z03', variant: 'L' } }, 'company_new_business_family_invalid'],
    // @ts-expect-error avtal har inget meddelande
    ['avtal med koden Z05', { ...sign, message: { code: 'Z05' } }, 'company_new_business_message_not_allowed'],
    // @ts-expect-error avtal har inget meddelande
    ['avtal med tom kod', { ...sign, message: { code: '' } }, 'company_new_business_message_not_allowed'],
    // @ts-expect-error avtal avgörs av PRODAT
    ['avtal med UTILTS när bara UTILTS är godkänd', { ...sign, messageFamily: 'UTILTS' }, 'company_new_business_family_invalid'],
    // @ts-expect-error okänd åtgärd
    ['okänd åtgärd', { ...sign, action: 'contract_signed' }, 'company_new_business_action_unknown'],
    // @ts-expect-error okänd roll
    ['okänd roll', { ...sign, actorRole: 'grid_owner' }, 'company_new_business_input_invalid'],
    ['inget bolag', { ...sign, companyId: '' }, 'company_new_business_company_required'],
    ['okänt bolag', { ...sign, companyId: uid(999) }, 'company_new_business_company_unknown'],
  ]
  it.each(invalid)('nekar ett felaktigt anrop: %s', async (_name, question, expected) => {
    await seed(io.db, 'delete from ediel_agt_readiness')
    await approveFully(io.db, [GRIDEX], 'UTILTS')
    await setGate(io.db, true, ALL)
    for (const ask of [getCompanyNewBusinessDecision, assertCompanyNewBusinessAllowed]) {
      const error = await ask(question).catch((caught: unknown) => caught)
      expect(error).toBeInstanceOf(Error)
      expect((error as Error).message).toBe(expected)
      expect(error).not.toBeInstanceOf(CompanyNewBusinessBlockedError)
    }
    // Samma fel när spärren är av. Annars syns felet först den dagen den slås på.
    await setGate(io.db, false)
    await expect(getCompanyNewBusinessDecision(question)).rejects.toThrow(expected)
  })

  it('läser koden utan mellanslag och stora bokstäver', async () => {
    await seed(io.db, 'delete from ediel_agt_readiness')
    await setGate(io.db, true, ALL)
    for (const code of [' Z03', 'Z03 ', 'z03']) {
      expect(await getCompanyNewBusinessDecision({ ...send, message: { code: code as 'Z03', variant: ' l ' as 'L' } }), code).toMatchObject({ outcome: 'stoppa', proceed: false })
    }
  })

  it.each([['null', 'null'], ['proceed som text', `{"proceed":"true","outcome":"tillåt"}`], ['okänt svar', `{"proceed":true,"outcome":"ja"}`]])('ett oläsbart svar är aldrig ett ja: %s', async (_name, answer) => {
    const [{ definition }] = await rows<{ definition: string }>(`select pg_get_functiondef(p.oid) definition from pg_proc p where proname='company_new_business_decision_v1'`)
    const header = definition.slice(0, definition.indexOf('AS $function$')).replace('LANGUAGE plpgsql', 'LANGUAGE sql')
    try {
      await io.db.exec(`${header} AS $$ select '${answer}'::jsonb $$`)
      await expect(assertCompanyNewBusinessAllowed(sign)).rejects.toThrow('company_new_business_decision_invalid')
    } finally { await io.db.exec(definition) }
  })

  it('känner bara igen databasens exakta nej', () => {
    expect(edielNewBusinessRefusal({ code: 'GX168', message: 'ediel_new_business_stopped', hint: 'Ediel-adressen har ändrats. Nytt aktörstest krävs.' }))
      .toBe('ediel_new_business_stopped: Ediel-adressen har ändrats. Nytt aktörstest krävs. Nya affärer får inte sändas.')
    for (const hint of [undefined, null, '', 7]) expect(edielNewBusinessRefusal({ code: 'GX168', message: 'ediel_new_business_stopped', hint })).toBe('ediel_new_business_stopped: Bolagets aktörstest är inte godkänt. Nya affärer får inte sändas.')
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

  it.each([[undefined, 'Fyll i vilken godkännandeversion'], ['vet ej', 'den beteckning som står i Edielportalen']])('bolaget blir inte klart utan en riktig version (%s)', async (version, message) => {
    io.actor = PLATFORM_ADMIN
    const before = await rows(`select current_approval_version, readiness_status from ediel_agt_readiness where company_id='${CLIENT_A}'`)
    await expect(saveAgtReadinessAction(form({ companyId: CLIENT_A, actorRole: 'supplier', messageFamily: 'PRODAT', ...(version ? { currentApprovalVersion: version } : {}), testResourceConfirmed: 'on', edielPortalLoginConfirmed: 'on', applicationSystemSelected: 'on', ediSystemSelected: 'on' }))).rejects.toThrow(message)
    expect(await rows(`select current_approval_version, readiness_status from ediel_agt_readiness where company_id='${CLIENT_A}'`)).toEqual(before)
  })

  it('formuläret går att spara för ett godkänt bolag utan att ändra godkännandet', async () => {
    io.actor = PLATFORM_ADMIN
    await saveAgtReadinessAction(form({ companyId: CLIENT_A, actorRole: 'supplier', messageFamily: 'PRODAT' }))
    expect((await decide(CLIENT_A)).status).toBe('approved')
  })

  it('förberedelsen av ett systemtest lämnar Under test kvar', async () => {
    await changeAddress()
    io.actor = PLATFORM_ADMIN
    const saved = await saveSimpleSystemTestCompanySetupAction(form({ companyId: CLIENT_A, actorRole: 'supplier', setupPackage: 'tgt_ddq_prodat_utilts', encryptionMode: 'none', edielId: '11001', mailbox: 'test@bolag.test' })).catch((error: Error) => error.message)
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
    // Statusen visas på svenska, inte som databasens kod.
    for (const [status, text] of [['not_ready', 'Förberedelserna för aktörstestet är inte klara.'], ['blocked', 'Förberedelserna för aktörstestet är stoppade.']]) {
      await seed(io.db, `update ediel_agt_readiness set readiness_status='${status}'`)
      const { blockingIssues } = await evaluateEdielEnvironmentGate({ companyId: CLIENT_A, actorRole: 'supplier', messageFamily: 'PRODAT', environmentType: 'agt_test' })
      expect(blockingIssues).toContain(text)
      expect(blockingIssues.join()).not.toMatch(/not_ready|blocked/)
    }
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
    return renderToStaticMarkup(React.createElement(NewBusinessSection, { overview, testCompanies: await readTestCompanies(user), feedback }))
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
    expect(html).toContain('Raden för elhandlare gäller elavtal')
    expect(html).toContain('Jämför först adressen som mejlen verkligen sänds från med Ediel-adressen i Edielportalen.')
    expect(html.match(/name="acknowledgedCompanyIds"/g)).toHaveLength(2)
    expect(html).toContain('Saknas: portalens status Godkänd med bevis, godkännande av en superadmin.')
    expect(renderToStaticMarkup(React.createElement(NewBusinessSection, { overview: null, testCompanies: null, feedback: null }))).toContain('Uppgifterna kunde inte läsas.')
  })

  it('en superadmin godkänner det registrerade beviset, och sidan visar vem', async () => {
    await changeAddress()
    await age()
    const values = { ...proof(CLIENT_A), portalStatusAt: await swedishNow() }
    expect(await outcome(registerPortalStatusAction, proof(CLIENT_A), REGISTRAR)).toBe('ediel_portal_status_date_in_future')
    expect(await outcome(registerPortalStatusAction, { ...values, edielAddress: SHARED_ADDRESS }, REGISTRAR)).toBe('ediel_portal_evidence_identity_mismatch')
    expect(await outcome(registerPortalStatusAction, values, REGISTRAR)).toBe('registered')
    expect(await render(PLATFORM_ADMIN)).toContain('En superadmin måste godkänna beviset.')
    expect(await render(PLATFORM_ADMIN)).not.toContain('Godkänn beviset')
    const shown = await render(APPROVER)
    expect(shown.match(/Godkänn beviset/g)).toHaveLength(1)
    // Datumet är angivet av den som registrerade. Den som godkänner ska jämföra det med beviset.
    expect(shown).toMatch(/är angivet av Person ett\. Kontrollera det mot beviset/)
    const evidenceRegisteredAt = /name="evidenceRegisteredAt" value="([^"]+)"/.exec(shown)![1]
    const approval = { companyId: CLIENT_A, actorRole: 'supplier', messageFamily: 'PRODAT', evidenceRegisteredAt }
    expect(await outcome(approvePortalStatusAction, approval, PLATFORM_ADMIN)).toBe('ediel_portal_approval_requires_super_admin')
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

  it('en superadmin markerar ett testbolag, sidan visar vem, och historiken finns kvar när markeringen tas bort', async () => {
    const company = uid(950), values = { companyId: company, reason: 'Vårt eget provbolag' }
    await seed(io.db, `insert into companies(id,name,status,is_active) values('${company}','Provbolaget','active',true)`)
    try {
      expect(await render(APPROVER)).toMatch(/name="acknowledgedCompanyIds"[^>]*950"/)
      expect(await render(PLATFORM_ADMIN)).not.toContain('Markera som testbolag')
      expect(await outcome(markTestCompanyAction, values, PLATFORM_ADMIN)).toBe('ediel_test_company_requires_super_admin')
      expect(await outcome(markTestCompanyAction, { ...values, companyId: CLIENT_A }, APPROVER)).toBe('ediel_test_company_has_production')
      expect(await outcome(markTestCompanyAction, { ...values, companyId: 'x' }, APPROVER)).toBe('ediel_test_company_missing')
      expect(await outcome(markTestCompanyAction, values, APPROVER)).toBe('test_company_marked')
      const shown = await render(APPROVER)
      expect(shown).toContain('Markerat av Person tva')
      expect(shown).toContain('Vårt eget provbolag')
      expect(shown).not.toMatch(/name="acknowledgedCompanyIds"[^>]*950"/)
      expect(await render(PLATFORM_ADMIN)).not.toContain('Ta bort markeringen')
      const markId = /name="markId" value="([^"]+)"/.exec(shown)![1]
      await seed(io.db, `update companies set production_ediel_id='99950' where id='${company}'`)
      expect(await render(APPROVER)).toContain('Markeringen gäller inte.')
      expect(await outcome(unmarkTestCompanyAction, { companyId: company, markId }, PLATFORM_ADMIN)).toBe('ediel_test_company_requires_super_admin')
      expect(await outcome(unmarkTestCompanyAction, { companyId: company, markId }, REGISTRAR)).toBe('test_company_unmarked')
      const after = await render(APPROVER)
      expect(after).toContain('Inget bolag är markerat som testbolag.')
      expect(after).toMatch(/Borttagna markeringar.*Provbolaget: markerat av Person tva.*Borttaget av Person ett/)
    } finally { await seed(io.db, `delete from gridex_ediel_readiness.company_test_marks where company_id='${company}'; delete from companies where id='${company}'`) }
  })

  it('en länk som inte är https visas som text', async () => {
    await seed(io.db, `update ediel_agt_readiness set evidence_reference='javascript:alert(1)' where company_id='${GRIDEX}'`)
    expect(await render()).not.toContain('href="javascript')
  })

  it('säger vad ett systembyte kräver', async () => {
    await seed(io.db, `delete from ediel_agt_readiness where company_id='${CLIENT_A}'`)
    await register(io.db, CLIENT_A, { change: { evidenceReference: 'bevis/väntar' } })
    expect(await render()).toContain('Byter du system krävs både ett nytt systemtest (TGT) och ett nytt aktörstest (AGT).')
  })

  it('tiden i formuläret är svensk tid, sommar som vinter, och ett klockslag som inte finns nekas', async () => {
    const register_ = async (portalStatusAt: string) => {
      await seed(io.db, `delete from ediel_agt_readiness where company_id='${CLIENT_A}'`)
      return outcome(registerPortalStatusAction, { company: `${CLIENT_A}|supplier`, messageFamily: 'PRODAT', portalStatus: 'under_test', portalStatusAt }, REGISTRAR)
    }
    for (const [local, stored] of [['2025-01-15T13:30', '2025-01-15T12:30:00.000Z'], ['2025-07-01T14:30', '2025-07-01T12:30:00.000Z']]) {
      expect(await register_(local)).toBe('registered')
      const [{ at }] = await rows<{ at: string }>(`select portal_status_at at from ediel_agt_readiness where company_id='${CLIENT_A}'`)
      expect(new Date(at).toISOString()).toBe(stored)
    }
    // Klockan ställs fram över 02:30 i mars och passerar 02:30 två gånger i oktober.
    for (const local of ['2025-03-30T02:30', '2025-10-26T02:30', '15/1 2025', '']) expect(await register_(local), local).toBe('ediel_portal_status_input_invalid')
  })

  it('sidan visar status på svenska, inte databasens koder', async () => {
    io.actor = PLATFORM_ADMIN
    await seed(io.db, `update ediel_agt_readiness set readiness_status='portal_ready' where company_id='${GRIDEX}'; update ediel_agt_readiness set needs_retest=true, invalidated_at=now() where company_id='${CLIENT_A}'`)
    const html = renderToStaticMarkup(await EdielReadinessPage({ searchParams: Promise.resolve({}) }))
    for (const words of ['Status: Under test', 'Status: Förberedelserna är klara', 'Status: Förberedelserna är inte klara', 'elhandlare · Avtalsärenden']) expect(html).toContain(words)
    expect(html).not.toMatch(/needs_retest|portal_ready|not_ready/)
  })
})

describe('hela vägen: subadressen från bolagets avsändarinställning', () => {
  const ROUTE = uid(401), PROFILE = uid(402), SETTING = uid(403)
  const resolve = () => resolveCanonicalOutboundContext({ companyId: CLIENT_A, environment: 'production', requestType: 'supplier_switch', preferredRouteId: ROUTE, receiverEdielId: '91101', applicationReference: '23-DDQ-PRODAT' })
  /** Avsändaren tas från den riktiga upplösningen, och filen prövas av den riktiga spärren. Äldre kontroller i sändningen svarar ja här. */
  const send = async (id: number, code: string, variant: string) => {
    const route = await resolve()
    expect(route.senderEdielId).toBe('54321')
    return prepareFile(id, code, variant, route.senderSubAddress ?? undefined)
  }
  const prepareFile = async (id: number, code: string, variant: string, subaddress?: string) => {
    const messageId = await message(io.db, id, CLIENT_A, { code, variant, subaddress })
    return io.db.query('select gridex_ediel_transport.mutate_v1($1)', [JSON.stringify({ action: 'prepare', companyId: CLIENT_A, messageId, environment: 'production', binding: { from: SHARED_ADDRESS } })])
      .then(() => null, (error: unknown) => error)
  }
  let original = ''
  beforeAll(async () => {
    original = (await rows<{ definition: string }>(`select pg_get_functiondef('gridex_ediel_transport.mutate_before_new_business_v1(jsonb)'::regprocedure) definition`))[0].definition
    await io.db.exec(`create or replace function gridex_ediel_transport.mutate_before_new_business_v1(p_input jsonb) returns jsonb language sql security definer set search_path to 'pg_catalog' as $$ select '{"proceed":true}'::jsonb $$`)
    await seed(io.db, `insert into tenant_ediel_profiles(company_id,environment,market,is_enabled,valid_from) values ('${CLIENT_A}','production','electricity',true,'2026-01-01')`)
  })
  afterAll(async () => { await io.db.exec(original); await seed(io.db, `delete from tenant_ediel_profiles where company_id='${CLIENT_A}'`) })
  beforeEach(async () => {
    await seed(io.db, `delete from ediel_agt_readiness where company_id='${CLIENT_A}';
      insert into communication_routes(id,company_id,route_name,target_system,route_scope,environment_type,is_active) values ('${ROUTE}','${CLIENT_A}','Rutt','ediel','supplier_switch','production',true);
      insert into ediel_route_profiles(id,company_id,communication_route_id,environment,is_enabled,is_active,message_family,sender_sub_address) values ('${PROFILE}','${CLIENT_A}','${ROUTE}','production',true,true,'PRODAT','SUB');
      insert into ediel_actor_settings(id,company_id,actor_name,actor_ediel_id,ediel_id,actor_role,role,market_roles,environment,is_active,sender_sub_address,sender_subaddress) values ('${SETTING}','${CLIENT_A}','A','11001','11001','supplier','supplier','["supplier"]','production',true,'SUB','SUB')`)
    await saveSystem(io.db)
    await register(io.db, CLIENT_A, { change: { unbEdielId: '54321:SUB', evidenceReference: 'bevis/sub' } })
    await approve(io.db, CLIENT_A)
    await setGate(io.db, true, ALL)
  })

  it('beviset med subadressen godtas, filen släpps, och en ändrad inställning stoppar nästa fil', async () => {
    expect((await resolve()).senderSubAddress).toBe('SUB')
    expect(await send(410, 'Z03', 'L')).toBeNull()
    await io.db.query(`update ediel_actor_settings set sender_subaddress_prodat='NY' where id='${SETTING}'`)
    await expect(resolve()).rejects.toThrow('route_sender_subaddress_mismatch')
    // Pröva kortets ändring ensam innan även vägens ändring kan återkalla beviset.
    expect(await prepareFile(413, 'Z03', 'L', 'NY')).toMatchObject({ code: 'GX168', message: 'ediel_new_business_stopped' })
    expect(await decide(CLIENT_A)).toMatchObject({ status: 'under_test', deadlineAt: expect.any(String) })
    await io.db.query(`update ediel_route_profiles set sender_sub_address='NY' where id='${PROFILE}'`)
    expect((await resolve()).senderSubAddress).toBe('NY')
    expect(await send(411, 'Z03', 'L')).toMatchObject({ code: 'GX168', message: 'ediel_new_business_stopped' })
    expect(await decide(CLIENT_A)).toMatchObject({ status: 'under_test', deadlineAt: expect.any(String) })
  })

  it('aktören väljer familjens värde och reservvärde, men vägen stoppar underadress på UTILTS', async () => {
    const actor = (family: 'PRODAT' | 'UTILTS') => resolveCanonicalActorContext('production', CLIENT_A, 'supplier', family)
    const metering = () => resolveCanonicalOutboundContext({ companyId: CLIENT_A, environment: 'production',
      requestType: 'meter_values', preferredRouteId: ROUTE, receiverEdielId: '91101', applicationReference: '23-DDQ-E66-T' })
    await io.db.query(`update ediel_actor_settings set sender_subaddress_prodat='PSUB', sender_subaddress_utilts='USUB' where id='${SETTING}'`)
    expect((await actor('PRODAT')).senderSubAddress).toBe('PSUB')
    expect((await actor('UTILTS')).senderSubAddress).toBe('USUB')
    await expect(resolve()).rejects.toThrow('route_sender_subaddress_mismatch')
    await io.db.query(`update ediel_route_profiles set sender_sub_address='PSUB' where id='${PROFILE}'`)
    expect((await resolve()).senderSubAddress).toBe('PSUB')
    await io.db.query(`update communication_routes set route_scope='meter_values' where id='${ROUTE}'`)
    await io.db.query(`update ediel_route_profiles set message_family='UTILTS', sender_sub_address='USUB' where id='${PROFILE}'`)
    await expect(metering()).rejects.toThrow('route_sender_subaddress_mismatch')
    await io.db.query(`update ediel_actor_settings set sender_subaddress_utilts=null where id='${SETTING}'`)
    expect((await actor('UTILTS')).senderSubAddress).toBe('SUB')
    await io.db.query(`update ediel_route_profiles set sender_sub_address='SUB' where id='${PROFILE}'`)
    await expect(metering()).rejects.toThrow('route_sender_subaddress_mismatch')
    await io.db.query(`update ediel_actor_settings set sender_subaddress=null, sender_sub_address=null where id='${SETTING}'`)
    await expect(metering()).rejects.toThrow('route_sender_subaddress_mismatch')
    await io.db.query(`update ediel_route_profiles set sender_sub_address=null where id='${PROFILE}'`)
    expect((await metering()).senderSubAddress).toBeNull()
    expect((await actor('PRODAT')).senderSubAddress).toBe('PSUB')
    expect(await rows('select id from ediel_messages union all select id from ediel_outbox')).toEqual([])
  })

  it('motstridiga aktörsfält stoppas även om det ena fältet matchar vägen', async () => {
    await io.db.query(`update ediel_actor_settings set sender_sub_address='GAMMAL' where id='${SETTING}'`)
    expect((await resolveCanonicalActorContext('production', CLIENT_A, 'supplier', 'PRODAT')).senderSubAddress).toBe('SUB')
    await expect(resolve()).rejects.toThrow('route_sender_subaddress_mismatch')
    await io.db.query(`update ediel_route_profiles set sender_sub_address=null where id='${PROFILE}'`)
    await expect(resolve()).rejects.toThrow('route_sender_subaddress_mismatch')
  })

  it('avvikande väg stoppas före filbygge och en äldre fil med samma avvikelse sätter Under test', async () => {
    await io.db.query(`update ediel_route_profiles set sender_sub_address='RUTT' where id='${PROFILE}'`)
    await expect(resolve()).rejects.toThrow('route_sender_subaddress_mismatch')
    await expect(send(412, 'Z13', 'V')).rejects.toThrow('route_sender_subaddress_mismatch')
    expect(await rows('select id from ediel_messages union all select id from ediel_outbox')).toEqual([])
    expect(await prepareFile(412, 'Z13', 'V', 'RUTT')).toMatchObject({ code: 'GX168', message: 'ediel_new_business_stopped' })
    expect(await decide(CLIENT_A)).toMatchObject({ status: 'under_test', deadlineAt: expect.any(String) })
    expect(await rows('select id from ediel_outbox')).toEqual([])
  })

  it('i testmiljön får vägens egen underadress fortfarande gå före aktörens', async () => {
    await io.db.exec('begin')
    try {
      await seed(io.db, `
        update ediel_actor_settings set environment='test' where id='${SETTING}';
        update communication_routes set environment_type='bilateral_test' where id='${ROUTE}';
        update ediel_route_profiles set environment='test',sender_sub_address='RUTT' where id='${PROFILE}';
        insert into tenant_ediel_profiles(company_id,environment,market,is_enabled,valid_from) values ('${CLIENT_A}','test','electricity',true,'2026-01-01');
        insert into tenant_actor_identifiers(id,company_id,environment,actor_id,identifier_type,identifier_value,valid_from) values ('${uid(420)}','${CLIENT_A}','test','${uid(23)}','EdielId','11001','2026-01-01');
        insert into tenant_actor_roles(company_id,environment,actor_id,role_code,valid_from) values ('${CLIENT_A}','test','${uid(23)}','electricity_supplier','2026-01-01');`)
      expect((await resolveCanonicalActorContext('test', CLIENT_A, 'supplier', 'PRODAT')).senderSubAddress).toBe('SUB')
      const route = await resolveCanonicalOutboundContext({ companyId: CLIENT_A, environment: 'test',
        requestType: 'supplier_switch', preferredRouteId: ROUTE, receiverEdielId: '91101', applicationReference: '23-DDQ-PRODAT' })
      expect(route.senderSubAddress).toBe('RUTT')
      expect(await rows('select id from ediel_messages union all select id from ediel_outbox')).toEqual([])
    } finally { await io.db.exec('rollback') }
  })
})
