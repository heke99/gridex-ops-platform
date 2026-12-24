// r4456: NY.53, NY.54, NY.58
// Samma brevlåda efter två uttryckliga beslut. Ingen transport lämnar provet.
import { applyForwardMigration } from './helpers/forwardMigration'
import { A as tenant, BRP, OTHER_GRID, approvedBrp, call, must } from './helpers/registeredSupplyBasisFixture'
import { seed } from './helpers/newBusinessGateDatabase'
import { NextRequest } from 'next/server'
import { afterAll, beforeAll, expect, it, vi } from 'vitest'
import { createNativeRestStack } from './helpers/nativeRestStack'
import { A, ACTOR, ADDRESS, AGENT, AGENT_ACTOR, B, file, id, ID_A, ID_B, MEMBER_A, MEMBER_B, prepareSharedAddress, prodat, sharedAddress, SMTP_ENV } from './helpers/sharedAddressStack'

const stack = createNativeRestStack()
const inbox = vi.hoisted(() => ({ sources: [] as Array<{ uid: number; source: Buffer }> }))
const delivery = vi.hoisted(() => vi.fn(async () => { throw new Error('external_delivery_forbidden') }))
vi.mock('nodemailer', () => ({ default: { createTransport: () => ({ sendMail: delivery }) } }))
vi.mock('server-only', () => ({}))
vi.mock('next/headers', () => ({ cookies: async () => stack.cookieStore }))
vi.mock('next/cache', () => ({ revalidatePath: vi.fn() }))
vi.mock('@/lib/ediel/automationActor', () => ({ resolveConfiguredEdielAutomationActorId: async () => 'a2210000-0000-4000-8000-000000000013' }))
vi.mock('@/lib/inbound-mail/normalSwitchBirthProfile', () => ({ resolveNormalSwitchBirthProfile: async () => null }))
vi.mock('@/lib/inbound-mail/edielMailboxPoller.part-2', async importOriginal => {
  const actual = await importOriginal<typeof import('@/lib/inbound-mail/edielMailboxPoller.part-2')>()
  return { ...actual, pollEdielMailbox: async ({ mailbox: box }: Parameters<typeof actual.pollEdielMailbox>[0]) => {
    const stored: string[] = []
    for (const { uid, source } of inbox.sources.splice(0)) stored.push((await actual.storeMailboxFetchMessage({ mailbox: box, message: { uid, internalDate: new Date(Date.now() - 60_000 + uid * 1000), source },
      transport: { accountScope: 'c'.repeat(64), folder: 'INBOX', uidValidity: 1 } })).id)
    return { mailboxId: box.id, mailboxName: box.mailbox_name, companyId: box.company_id, environment: box.environment, outcome: 'complete', fetched: stored.length, stored: stored.length, deduped: 0, errors: [], inboundEmailMessageIds: stored, dedupedInboundEmailMessageIds: [] }
  } }
})

import { POST } from '@/app/api/internal/inbound-mail/cron/route'
const s = sharedAddress(stack, inbox, request => POST(request as NextRequest))
const mandates = [[A, id(60), MEMBER_A], [B, id(61), MEMBER_B]]
beforeAll(async () => {
  for (const [key, value] of Object.entries(SMTP_ENV)) vi.stubEnv(key, value)
  await stack.start(async db => {
    await prepareSharedAddress(db)
    // Fixturens föraktiverade relationer ersätts med två påbörjade men inaktiva uppdrag.
    await seed(db, `
      update tenant_counterparty_relations set is_enabled=false, valid_from='2026-01-05',agent_start_notice_on='2025-12-01',
        mandate_scope='Elhandel', processing_reference='PUB', mandate_functions='Byten',svk_approved_on=null
        where company_id in ('${A}','${B}') and counterparty_actor_id='${AGENT_ACTOR}';
      insert into platform_market_actors(id,name,status,match_status) values ('${AGENT_ACTOR}','Ombud','active','verified');
      insert into permissions(key,name,is_active) select k,k,true from unnest(array['contracts.write','ediel.source.review']) k on conflict do nothing;
      ${mandates.map(([company, , reviewer]) => [ACTOR, reviewer].map(actor => `
        insert into user_permissions(user_id,company_id,permission_id,permission_key,effect,status,is_active)
          select '${actor}','${company}',id,key,'allow','active',true from permissions
            where key in ('communication.write','customers.write','contracts.write','ediel.source.review');`).join('')).join('')}
      ${[OTHER_GRID, BRP].map(actor => `
        insert into platform_market_actors(id,name,status,match_status) values ('${actor.actor}','Aktör ${actor.ediel}','active','verified');
        insert into platform_actor_identifiers(actor_id,identifier_type,identifier_value,is_verified) values ('${actor.actor}','EdielId','${actor.ediel}',true);
        insert into platform_actor_roles(actor_id,actor_role,is_active) values ('${actor.actor}','${actor === BRP ? 'balance_responsible' : 'grid_owner'}',true);`).join('')}
    `)
    await db.exec('set check_function_bodies=on')
    await applyForwardMigration(db, '20270120543100_agent_activation')
  })
}, 600_000)
afterAll(async () => { expect(delivery).not.toHaveBeenCalled(); vi.unstubAllEnvs(); await stack.stop() })

it('ingen automatisk aktivering, sedan ett eget svar per bolag och en enda filkvittens', async () => {
  const db = stack.db()
  const enabled = async () => (await s.rows<{ company_id: string }>(
    "select company_id from tenant_counterparty_relations where relation_type='ediel_transport_agent' and is_enabled order by company_id",
  )).map(row => row.company_id)
  expect(await enabled()).toEqual([])
  await db.exec('begin')
  for (const [company, relation, reviewer] of mandates) {
    for (const direction of ['consumption', 'production']) {
      await approvedBrp(db, { ...tenant, company, registrar: ACTOR, reviewer }, {
        environment: 'production', gridAreaCode: OTHER_GRID.area, dsoEdielId: OTHER_GRID.ediel, direction,
      })
    }
    const base = { p_company_id: company, p_actor_user_id: ACTOR }
    await must(call(db, 'service_role', 'gridex_admin_set_supplier_areas_v1', {
      ...base, p_environment: 'production', p_codes: [OTHER_GRID.area],
    }))
    const scope = { ...base, p_relation_id: relation }
    const shared = company === A ? {
      agent_edi_reference: 'EDI', agent_edi_signed_on: '2025-01-01', svk_approval_reference: 'Svk', svk_approved_on: '2025-01-01',
    } : {}
    const evidence = await must(call(db, 'service_role', 'gridex_admin_set_agent_evidence_v1', {
      ...scope, p_evidence: { ...shared, assignment_reference: company, assignment_signed_on: '2025-01-01',
        processing_signed_on: '2025-01-01', notice_reference: 'Anmälan' },
    }))
    expect(evidence.gaps).toEqual([])
    expect(await must(call(db, 'service_role', 'gridex_admin_set_ediel_transport_agent_status_v1', {
      ...scope, p_enabled: true, p_reason: 'Registrerat uppdrag',
    }))).toEqual({ relationId: relation, changed: true, enabled: true, agtRequired: true })
    expect(await enabled()).toEqual(company === A ? [A] : [A, B])
  }
  await db.exec('commit')
  s.deliver(file([prodat('1', ADDRESS), prodat('2', ID_A), prodat('3', ID_B)]))
  await s.runJob()
  const originals = await s.inbound()
  const answers = (await s.outbound()).filter(row => row.message_family === 'APERAK')
  expect(answers.map(row => row.company_id).sort()).toEqual([A, B, AGENT].sort())
  for (const [company, address] of [[A, ID_A], [B, ID_B], [AGENT, ADDRESS]]) {
    const reply = answers.find(row => row.company_id === company)!
    expect(reply.related_message_id).toBe(originals.find(row => row.company_id === company)?.id)
    expect(reply.raw_payload).toContain(`NAD+FR+${address}:`)
  }
  expect(await s.contrl()).toHaveLength(1)
}, 180_000)
