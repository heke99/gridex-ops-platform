// r4456: V03, J10, J11, TR.27–30, A-BLANK-CRLF
import type { PGlite } from '@electric-sql/pglite'
import { afterAll, beforeAll, expect, it, vi } from 'vitest'
import { applyForwardMigration } from './helpers/forwardMigration'
import { insertMigrationReferenceRows } from './helpers/migrationReferenceRows'
import { pgliteServiceClient } from './helpers/pgliteServiceClient'
import { companies, quietly, NETWORK, receive, smtpEnvironment, startSupplyReceptionStack } from './helpers/supplyReceptionStack'

const io = vi.hoisted(() => ({ db: null as unknown as PGlite }))
const delivery = vi.hoisted(() => vi.fn(async () => { throw new Error('external_delivery_forbidden') }))
vi.mock('nodemailer', () => ({ default: { createTransport: () => ({ sendMail: delivery }) } }))
vi.mock('server-only', () => ({}))
vi.mock('@/lib/supabase/service', () => {
  const client = pgliteServiceClient(() => io.db)
  return { supabaseService: { from: client.from, rpc: (name: string, args?: Record<string, unknown>) => {
    const reply = client.rpc(name, args)
    return Object.assign(reply, { abortSignal: () => reply })
  } } }
})

import { permissionAckMessage } from './fixtures/prodat-permission-ack'
import { buildAperakDraft } from '@/lib/ediel/ack'
import { getEdielMessageById } from '@/lib/ediel/db'
import { resolveCanonicalRuntimeDecisionWithRegistry, readReceivedCanonicalProdatApplicationObjects } from '@/lib/ediel/core/runtimeDecision'
import { recordReceivedSourceValidation } from '@/lib/ediel/core/receivedSourceValidationLedger'
import { captureFreshEdielSourceRulePackEvidence } from '@/lib/ediel/core/sourceRulePackEvidence'
import { approveEdielInboundCase, createOrUpdateInboundProdatCase } from '@/lib/ediel/inboundCases'

beforeAll(async () => {
  for (const [k, v] of Object.entries(smtpEnvironment)) vi.stubEnv(k, v)
  io.db = await startSupplyReceptionStack(async db => {
    await applyForwardMigration(db, '20270120602000_ediel_prodat_receive_every_subtype')
    await insertMigrationReferenceRows(db, ['gridex_ediel_retention.record_class_catalog'], file => file.startsWith('20261004205603_'))
    const readers = () => db.query(`select oid, proowner, proacl, proconfig, prosecdef, provolatile, proisstrict
      from pg_proc where oid in (
        'gridex_ack_authority.prodat_original_edition_v1(text,text)'::regprocedure,
        'gridex_prodat_object_batch.raw_segments_v1(text)'::regprocedure,
        'gridex_prodat_object_batch.require_wire_projection_v1(text,jsonb,jsonb,text,uuid)'::regprocedure
      ) order by oid`)
    const before = (await readers()).rows
    expect(before).toHaveLength(3)
    await applyForwardMigration(db, '20270120640001_shared_grid_owner_scope')
    await applyForwardMigration(db, '20270120641001_prodat_original_spacing')
    expect((await readers()).rows).toEqual(before)
  })
  await quietly(io.db, `insert into permissions(key,name,is_active) values ('customers.write','customers.write',true) on conflict do nothing;
    insert into user_permissions(user_id,company_id,permission_id,permission_key,effect,status,is_active)
    select user_id,company_id,p.id,p.key,'allow','active',true from company_memberships cross join permissions p where p.key='customers.write'`)
  const process = 'supplier_switch_confirmation'
  await io.db.query(`insert into ediel_message_profiles(rule_pack_id,message_code,transaction_subtype,direction,business_process,profile_key,profile,is_enabled)
    select id,'Z04','L','inbound',$1,'PRODAT:Z04:L:26.A:r3',$2::jsonb,true from ediel_rule_packs where family='PRODAT' and guide_version='26.A'`,
  [process, JSON.stringify({
    family: 'PRODAT', source: 'canonical-db-rule-pack', senderRole: 'grid_owner', messageCode: 'Z04', guideVersion: '26.A',
    receiverRole: 'supplier', businessEvent: 'confirm_supplier_change', guideRevision: '3', semanticSource: 'Swedish PRODAT 26.A',
    businessProcess: process, canonicalDirection: 'inbound', transactionSubtype: 'L', reasonForTransaction: 'Z22',
    semanticHardeningVersion: '2026-08-22.prodat-26a.v1',
  })])
  await io.db.query(`insert into ediel_runtime_capabilities(rule_pack_id,message_code,transaction_subtype,direction,parser_ready,validator_ready,ack_ready,state_machine_ready)
    select id,'Z04','L','inbound',true,true,true,true from ediel_rule_packs where family='PRODAT' and guide_version='26.A'`)
}, 300000)
afterAll(async () => {
  vi.unstubAllEnvs()
  await io.db?.close()
  expect(delivery).not.toHaveBeenCalled()
})

const value = async (sql: string, args: unknown[] = []) =>
  (await io.db.query<{ v: unknown }>('select ' + sql + ' v', args)).rows[0].v

const edition = (raw: string, family = 'PRODAT') =>
  value('gridex_ack_authority.prodat_original_edition_v1($1,$2)', [raw, family])

it('resolves a 27.A Z04 source with a blank country for the physical APERAK scope', async () => {
  const raw = [
    'UNB+UNOC:3+11111:14+22222:14+270401:0000+I++23-DDQ-PRODAT',
    'UNH+M+PRODAT:D:97A:UN:E2SE7A', 'BGM+Z04+DOC+9', 'NAD+FR+11111:160:SVK', 'NAD+DO+22222:160:SVK',
    'LIN+1++TEST:::89', 'RFF+LI:A', 'NAD+UD+USER::89++Test+Street+Town++12345+  ', 'UNT+8+M', 'UNZ+1+I', '',
  ].join("'")
  const ack = [
    'UNB+UNOC:3+22222:14+11111:14+270401:0000+I++23-DDQ-PRODAT',
    'UNH+M+APERAK:D:96A:UN:E2SE7A', 'BGM+++34', 'RFF+ACW:DOC', 'NAD+FR+22222:160:SVK', 'NAD+DO+11111:160:SVK',
    'ERC+100::260', 'FTX+AAO+++OK', 'RFF+Z07:TEST', 'RFF+LI:A', 'UNT+10+M', 'UNZ+1+I', '',
  ].join("'")
  const objects = JSON.stringify([{ lineIndex: 0, id: 'TEST', li: 'A' }])
  const scope = (original: string) => value('gridex_ediel_ack_guide.prodat_outcomes_v2($1,$2,$3)', [ack, original, objects])
  expect(await edition(ack, 'APERAK')).toBe('27.A:r1')
  expect(await edition(raw, 'APERAK')).toBeNull()
  expect(await edition(raw)).toBe('27.A:r1')
  expect(await scope(raw)).toMatchObject([{ scope: 'object', outcome: 'positive' }])
  await expect(scope(raw.replace('270401:', '270331:'))).rejects.toThrow('ediel_prodat_ack_physical_scope_required')
  expect(await edition(raw.replace('E2SE7A', 'OTHER'))).toBeNull()
})

it('binds a reply to the original Z14 and the Swedish dispatch day', async () => {
  vi.useFakeTimers({ toFake: ['Date'], now: new Date('2027-04-01T10:00:00Z') })
  try {
    const sourceMessage = permissionAckMessage()
    const original = sourceMessage.raw_payload!.replace('+S+R+', '+12345:14+54321:14+')
      .replace('260917', '270401').replace('202609171200', '202704011200').replace('E2SE6A', 'E2SE7A')
    sourceMessage.raw_payload = original.replace('12345+SE', '12345+  ')
    expect(sourceMessage.raw_payload).not.toBe(original)
    sourceMessage.created_at = sourceMessage.message_received_at = new Date().toISOString()
    const ack = buildAperakDraft({ sourceMessage, outcome: 'positive' }).rawPayload!
    expect(ack).toContain('E2SE7A')
    const valid = (reply: string, raw: string) => value(`gridex_ediel_ack_guide.validate_v1($1,$2,
      (select projection from gridex_ediel_ack_guide.editions where projection ? 'registeredGuideScopes'
      order by installed_at desc,source_version limit 1))`, [reply, raw])
    const raw = sourceMessage.raw_payload
    expect(await valid(ack, original)).toBe(true)
    expect(await valid(ack, raw)).toBe(true)
    expect(await edition(raw)).toBe('27.A:r1')
    expect(await valid(ack.replace('E2SE7A', 'E2SE6A'), raw)).toBe(false)
    expect(await valid(ack.replace('270401:', '270331:'), raw)).toBe(false)
    expect(await valid(ack, raw.replace('270401:', '270331:'))).toBe(false)
    expect(await valid(ack, raw.replace('E2SE7A','OTHER'))).toBe(false)
  } finally { vi.useRealTimers() }
})

// Same two-register example as the native object batch, with separate tenants
// for the control and for the receipt with blank country fields.
it.each([false, true])('applies both 26.A Z04L decisions, blank UD and IT country = %s', async blank => {
  const c = companies[Number(blank)]
  const doc = 'TESTREF' + Number(blank)
  const points = ['A12345678901234567', 'B12345678901234567']
  const country = blank ? '  ' : 'SE'
  const segments = [
    `UNH+${doc}+PRODAT:D:97A:UN:E2SE6A`, `BGM+Z04+${doc}+9+AB`, 'DTM+137:202610011200:203', 'DTM+ZZZ:1:805',
    `NAD+FR+${NETWORK}:160:SVK+++++++SE`, `NAD+DO+${c.ediel}:160:SVK+++++++SE`,
    ...points.flatMap((point, i) => [
      `LIN+${i+1}++${point}:::89`, 'DTM+92:202611010000:203', 'DTM+354:15:806', `QTY+31:${i+1}00:KWH`,
      'CCI++Z13', 'CAV+Z22', 'CCI++Z04', 'CAV+Z03', 'CCI++Z07', 'CAV+Z12', 'CCI++Z12', 'CAV+:::W',
      'CCI++Z15', 'CAV+Z32', 'CCI++Z14', 'CAV+:::L917:8716867000030', 'CCI++Z02', 'CAV+:::1',
      'CCI++Z05', 'CAV+:::6', 'CCI++Z16', 'CAV+:::201', `RFF+MG:METER-${i}`, 'RFF+Z05:TES', `RFF+LI:CASE-${i}`,
      `NAD+UD+CUSTOMER${i}::89++Synthetic ${i}+Testgatan+Teststad++12345+${country}`,
      `NAD+IT+${point}::89+++Testgatan+Teststad++12345+${country}`, 'NAD+Z02+99876:160:SVK',
    ]),
  ]
  const raw = [`UNA:+.? 'UNB+UNOC:3+${NETWORK}:14+${c.ediel}:14+261001:1200+${doc}++23-DDQ-PRODAT++1++1`,
    ...segments, `UNT+${segments.length+1}+${doc}`, `UNZ+1+${doc}`, ''].join("'")
  const sourceId = await receive(io.db, c, raw, new Date().toISOString(), 'L')
  const message = await getEdielMessageById(sourceId)
  expect(message).not.toBeNull()
  const actorUserId = c.actor
  const decision = await resolveCanonicalRuntimeDecisionWithRegistry(message!, { actorUserId })
  expect([decision.syntaxDecision, decision.applicationDecision, decision.functionalDecision])
    .toEqual(['accepted', 'accepted', 'accepted'])
  const application = readReceivedCanonicalProdatApplicationObjects(decision, message!)
  expect(application?.objects.map(o => [o.objectId, o.identityAgency, o.applicationDecision]))
    .toEqual(points.map(point => [point, '89', 'accepted']))
  const recorded = await recordReceivedSourceValidation({
    original: message!, validated: message!, resolvedCompanyId: c.id, decision,
  })
  expect(recorded.status).toBe('recorded')
  await captureFreshEdielSourceRulePackEvidence(c.id, sourceId)
  const inboundCase = await createOrUpdateInboundProdatCase({ actorUserId, message: message! })
  expect(inboundCase?.status).toBe('pending_review')
  const accepted = await approveEdielInboundCase({
    companyId: c.id, caseId: inboundCase!.id, actorUserId,
    objectDecisions: points.map(meteringPointId => ({ meteringPointId, identityAgency: '89', mode: 'create_new_customer' as const })),
  })
  expect(accepted.status).toBe('applied')
  expect(await value('(select count(*)::int from gridex_prodat_object_batch.graph_receipts where company_id=$1 and case_id=$2)',
    [c.id, inboundCase!.id])).toBe(2)
  expect(await value('(select raw_payload from ediel_messages where id=$1)', [sourceId])).toBe(raw)
})
