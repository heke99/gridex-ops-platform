// r4456: V03, V07, VD-02, J10, J11
// ediel-rule: PRODAT-VERSION-SAND, PRODAT-VERSION-MOTTAG, UTILTS-VERSION
import { existsSync } from 'node:fs'
import { beforeAll, expect, it } from 'vitest'
import { resolveCanonicalRuntimeDecision } from '@/lib/ediel/core/runtimeDecision'
import { buildAperakDraft, buildUtiltsErrDraft } from '@/lib/ediel/ack'
import { canonicalRegisteredEdielGuideScopes } from '@/lib/ediel/rulebook/canonicalEdielFacade'
import { prodatInboundVersionDecision } from '@/lib/ediel/rulebook/versionSelector'
import { segmentComposite, tokenizeEdifact } from '@/lib/ediel/core/edifactTokenizer'
import { permissionAckMessage } from './fixtures/prodat-permission-ack'
import { energyHandoffMessage } from './helpers/utiltsObservationHandoff'
import { readMigration } from './helpers/canonicalPgliteSchema'
import { insertMigrationReferenceRows } from './helpers/migrationReferenceRows'
import { applyPendingMigrations } from './helpers/pendingMigrations'
import { applyForwardMigration, isCaptured, topLevelStatements } from './helpers/forwardMigration'
import { ruleEditionBlock } from './helpers/smodeDb'
import {
  A,
  B,
  C,
  at,
  db,
  query,
  setupLateValueScope,
  apply,
  inbound,
  openPermission,
  state,
} from './helpers/lateValueScope'

setupLateValueScope([
  '20270120190001_late_grant_set',
  '20270120190002_late_periodic_reason',
  '20270120190003_renewed_periodic_reason',
  '20270120190004_periodic_customer_change',
])
const march = '2027-03-31T21:59:59.999Z',
  april = '2027-03-31T22:00:00Z'
function z14(day: string, association: string) {
  const m = permissionAckMessage()
  m.raw_payload = m
    .raw_payload!.replace('+S+R+', '+12345:14+54321:14+')
    .replace('260917', day.slice(2))
    .replace('202609171200', day + '1200')
    .replace('E2SE6A', association)
  m.created_at = m.message_received_at = day.slice(0, 4) + '-' + day.slice(4, 6) + '-' + day.slice(6) + 'T10:00:00Z'
  return m
}
const value = async <T>(expr: string, args: unknown[] = []) =>
  (await query<{ v: T }>('select (' + expr + ') as v', args))[0].v
const header = (raw: string) => {
  const wire = tokenizeEdifact(raw)
  return segmentComposite(
    wire.segments.find((t) => t.tag === 'UNH'),
    2,
    wire.una,
  )
}
type Projection = { registeredGuideScopes: ReturnType<typeof canonicalRegisteredEdielGuideScopes> }
const projection = async () =>
  value<Projection>(
    "select projection from gridex_ediel_ack_guide.editions where projection ? 'registeredGuideScopes' order by installed_at desc,source_version limit 1",
  )
const validate = (reply: string, source: string, guide: Projection) =>
  value<boolean>('gridex_ediel_ack_guide.validate_v1($1,$2,$3)', [reply, source, guide])
const planned = (wire: string, raw: string, guide: Projection) =>
  value<boolean>('gridex_ediel_ack_guide.validate_prodat_planned_v1($1,$2,$3,$4)', [
    wire,
    raw,
    guide,
    JSON.stringify([{ id: '735123456789012345', li: 'CASE:A+B?C' }]),
  ])
const validators = () =>
  query<{ name: string; body: string }>(`select proname name,prosrc body from pg_proc
  where pronamespace='gridex_ediel_ack_guide'::regnamespace and proname in
    ('validate_before_registered_responses_v1','validate_prodat_planned_v1') order by proname`)
const subtype = '20270120602000_ediel_prodat_receive_every_subtype.sql'
const profile = '20270120625002_prodat_reply_profile.sql'
let prior: Projection, current: Projection
let before: Awaited<ReturnType<typeof validators>>
beforeAll(async () => {
  at(march)
  await db.exec(ruleEditionBlock(readMigration('20261231800000_ediel_rule_edition_energy_sharing_wrong_recipient.sql')))
  // På samlingsgrenen ingår även 21.0:s planerade svar och sparade läsningar.
  if (existsSync('supabase/migrations/' + subtype) && !isCaptured(subtype)) {
    await insertMigrationReferenceRows(db, ['public.ediel_rule_packs', 'public.ediel_rule_pack_sources'], isCaptured)
    await applyPendingMigrations(db, '20270120602000')
    await applyForwardMigration(db, subtype)
  }
  const existing = topLevelStatements(
    readMigration('20261021052940_ediel_swedish_utilts25a5_registry_and_source_editions.sql'),
  ).filter((s) => s.startsWith('INSERT INTO gridex_ediel_ack_guide.'))
  for (const sql of existing) await db.exec(sql)
  prior = await projection()
  await applyForwardMigration(db, '20270120625001_prodat_27a_registered_guide')
  before = await validators()
  await applyForwardMigration(db, profile)
  current = await projection()
}, 120000)

it('ändrar bara jämförelseprofilen efter att källan har styrkts i båda kropparna', async () => {
  const after = await validators()
  expect(after).toHaveLength(2)
  const anchor = "IF cfg IS NULL OR a->'type' IS DISTINCT FROM cfg->'technicalProfile' THEN RETURN false;END IF;"
  const addition = `IF NOT is_utilts THEN
  DECLARE
   original_edition constant text:=gridex_ack_authority.prodat_original_edition_v1(gridex_received_sources.received_prodat_spacing_v1(p_source_raw),'PRODAT');
   stamp text;
  BEGIN
   IF original_edition IS NULL THEN RETURN false; END IF;
   SELECT seg#>>'{elements,4,0}' INTO STRICT stamp FROM jsonb_array_elements(tokens)seg WHERE seg->>'tag'='UNB';
   IF (stamp ~ '^(20)?[0-9]{6}$') IS NOT TRUE THEN RETURN false; END IF;
   CASE gridex_ediel_source_rules.prodat_send_edition_v1(
    make_date(2000+left(right(stamp,6),2)::int,left(right(stamp,4),2)::int,right(stamp,2)::int))
   WHEN '27.A:r1' THEN cfg:=jsonb_set(cfg,'{technicalProfile,4}','"E2SE7A"'::jsonb,false);
   WHEN '26.A:r3' THEN IF original_edition<>'26.A:r3' THEN RETURN false; END IF;
   ELSE RETURN false;
   END CASE;
  END;
 END IF;
 `
  for (const [i, { body }] of after.entries()) {
    expect(body.split(addition + anchor)).toHaveLength(2)
    expect(body.slice(0, body.indexOf(addition))).toContain('gridex_ack_authority.source_match_v1(a,s)')
    if (!isCaptured(profile)) expect(body.replace(addition, '')).toBe(before[i].body)
  }
})

it('publicerar samma guideurval som appen och behåller den gamla projektionen', async () => {
  expect(current.registeredGuideScopes).toEqual(canonicalRegisteredEdielGuideScopes())
  expect(current.registeredGuideScopes.filter((s) => s.guideVersion !== '27.A')).toEqual(prior.registeredGuideScopes)
  expect(
    await value<boolean>('exists(select from gridex_ediel_ack_guide.editions where projection=$1::jsonb)', [prior]),
  ).toBe(true)
})
it.each([
  ['2027-03-30T15:00:00Z', '2027-03-30', 'E2SE6A'],
  [march, '2027-03-31', 'E2SE6A'],
  [april, '2027-04-01', 'E2SE7A'],
  ['2027-03-31T23:59:59+01:00', '2027-04-01', 'E2SE7A'],
  ['2027-04-01T00:00:00+01:00', '2027-04-01', 'E2SE7A'],
  ['2027-04-02T10:00:00Z', '2027-04-02', 'E2SE7A'],
  ['2027-04-03T10:00:00Z', '2027-04-03', 'E2SE7A'],
  ['2027-04-14T21:59:59Z', '2027-04-14', 'E2SE7A'],
  ['2027-04-14T22:00:00Z', '2027-04-15', 'E2SE7A'],
])('svarsutgåvor och tvåveckorsgräns %s', async (instant, day, association) => {
  at(instant)
  const sourceMessage = z14('20270330', 'E2SE6A')
  const original = structuredClone(sourceMessage)
  const reply = buildAperakDraft({ sourceMessage, outcome: 'positive' })
  expect(reply.relatedMessageId).toBe(sourceMessage.id)
  expect(sourceMessage).toEqual(original)
  expect(header(reply.rawPayload!)).toEqual(['APERAK', 'D', '96A', 'UN', association])
  // UNB innehåller svarets egen svenska dag. En felaktig UNH får aldrig välja profil.
  for (const guide of [prior, current]) {
    expect(await validate(reply.rawPayload!, sourceMessage.raw_payload!, guide)).toBe(true)
    expect(await planned(reply.rawPayload!, sourceMessage.raw_payload!, guide)).toBe(true)
    const wrong = reply.rawPayload!.replace(association, association === 'E2SE6A' ? 'E2SE7A' : 'E2SE6A')
    expect(await validate(wrong, sourceMessage.raw_payload!, guide)).toBe(false)
    expect(await planned(wrong, sourceMessage.raw_payload!, guide)).toBe(false)
  }
  expect(await validate(reply.rawPayload!.replace(association, 'UNKNOWN'), sourceMessage.raw_payload!, current)).toBe(
    false,
  )
  for (const code of ['E2SE6A', 'E2SE7A']) {
    const source = z14(day.replaceAll('-', ''), code)
    expect(
      await value(
        "gridex_ediel_source_rules.prodat_send_wire_v1(($1::timestamptz at time zone 'Europe/Stockholm')::date, gridex_utilts_binding.wire_tokens_v1($2))",
        [instant, source.raw_payload],
      ),
    ).toBe(code === association)
    const accepts = code === 'E2SE6A' ? day < '2027-04-15' : day >= '2027-04-01'
    expect(prodatInboundVersionDecision({ referenceDate: day, version: code }).utfall.status).toBe(
      accepts ? 'pass' : 'fail',
    )
    expect(await value("gridex_ediel_rules.param('PRODAT-VERSION-MOTTAG','versioner',$1) ? $2", [instant, code])).toBe(
      accepts,
    )
  }
  const utilts = energyHandoffMessage('2027-03-30', A)
  const err = buildUtiltsErrDraft({
    sourceMessage: utilts,
    messageText: 'E51',
    relatedTransactionReference: 'GRIDEX2607E66001',
  })
  const ack = buildAperakDraft({ sourceMessage: utilts, outcome: 'positive' })
  expect(await value("gridex_ediel_rules.param('UTILTS-VERSION','anvisning',$1)", [instant])).toBe('25-A-5')
  expect(header(err.rawPayload!)).toEqual(['UTILTS', 'D', '02B', 'UN', 'E5SE5A'])
  expect(header(ack.rawPayload!)).toEqual(['APERAK', 'D', '04A', 'UN', 'E5SE5A'])
})

it.each([A, B, C])('Z14 med nya UNH till mars månads Z13 för %s, även efter omläsning', async (company) => {
  at(march)
  const permission = await openPermission({
    company,
    answered: false,
    envelope: { date: '270331', association: 'E2SE6A' },
  })
  at('2027-04-01T10:00:00Z')
  const message = await inbound('Z14', permission, [{ point: permission.points[0], reason: 'S17', status: 'A74' }], {
    date: '270401',
    association: 'E2SE7A',
  })
  const raw = await value<string>('select raw_payload from ediel_messages where id=$1 and company_id=$2', [
    message,
    company,
  ])
  expect(header(raw)).toEqual(['PRODAT', 'D', '97A', 'UN', 'E2SE7A'])
  expect(await apply(message, company)).toMatchObject({ applied: true, status: 'active', permissionId: permission.id })
  const initial = await state(permission)
  at('2027-04-03T10:00:00Z')
  expect(await apply(message, company)).toMatchObject({ idempotent: true })
  expect(await state(permission)).toEqual(initial)
})

it('behåller 26.A-underlag, tar emot 27.A och nekar okänd revision', async () => {
  const basis = async (guide: Projection, version: string, revision: string, association: string) => {
    const raw = z14(version === '26.A' ? '20270331' : '20270401', association).raw_payload
    const basis = {
      version: 'immutable',
      snapshot: {
        version: 'immutable',
        rulePack: { family: 'PRODAT', guide_version: version, guide_revision: revision },
      },
    }
    return query(
      "select gridex_ediel_ack_guide.require_registered_basis_v1(jsonb_populate_record(null::public.ediel_messages,jsonb_build_object('raw_payload',$1::text)),'national',$2,$3)",
      [raw, basis, guide],
    )
  }
  for (const guide of [prior, current]) await basis(guide, '26.A', '3', 'E2SE6A')
  await expect(basis(prior, '27.A', '1', 'E2SE7A')).rejects.toThrow('ediel_registered_original_guide_unavailable')
  await basis(current, '27.A', '1', 'E2SE7A')
  await expect(basis(current, '27.A', '2', 'E2SE7A')).rejects.toThrow('ediel_registered_original_guide_unavailable')
})

it('prövar båda APERAK-vägarna för ett 27.A-original och håller kvar källa, fält och tidsgräns', async () => {
  at('2027-04-02T10:00:00Z')
  const source = z14('20270401', 'E2SE7A')
  const ack = buildAperakDraft({ sourceMessage: source, outcome: 'positive' }).rawPayload!
  const attempts = [
    ack.replace('E2SE7A', 'OTHER'),
    ack.replace('E2SE7A', 'E2SE6A'),
    ack.replace(':96A:', ':97A:'),
    ack.replace('ERC+100', 'ERC+999'),
    ack.replace('12345:14', '10000:14'),
  ]
  for (const wire of [ack, ...attempts]) {
    expect(await validate(wire, source.raw_payload!, current)).toBe(wire === ack)
    expect(await planned(wire, source.raw_payload!, current)).toBe(wire === ack)
  }
  expect(new Set(attempts.concat(ack)).size).toBe(6)
  const premature = source.raw_payload!.replace('270401:', '270331:')
  expect(premature).not.toBe(source.raw_payload)
  expect(await validate(ack, premature, current)).toBe(false)
  expect(await planned(ack, premature, current)).toBe(false)
})

it.each([
  ['20270331', 'E2SE6A'],
  ['20270401', 'E2SE7A'],
])('negativt svar på Z14 från %s behåller felet i utgåvan för sändningsdagen', async (day, association) => {
  at('2027-04-02T10:00:00Z')
  const source = z14(day, association)
  source.raw_payload = source.raw_payload!.replace('CAV+A74', 'CAV+BAD')
  const plan = resolveCanonicalRuntimeDecision(source).responsePlan.find((p) => p.family === 'APERAK')
  expect(plan?.outcome).toBe('negative')
  const ack = buildAperakDraft({
    sourceMessage: source,
    outcome: 'negative',
    applicationErrors: plan?.applicationErrors,
  }).rawPayload!
  expect(header(ack)).toEqual(['APERAK', 'D', '96A', 'UN', 'E2SE7A'])
  expect(ack).toMatch(/ERC\+(40|41|42)/)
  expect(await validate(ack, source.raw_payload, current)).toBe(true)
  expect(await planned(ack, source.raw_payload, current)).toBe(true)
  const wrong = ack.replace('E2SE7A', 'E2SE6A')
  expect(await validate(wrong, source.raw_payload, current)).toBe(false)
  expect(await planned(wrong, source.raw_payload, current)).toBe(false)
})

it.each(['positive', 'negative'] as const)(
  '4.2d – behåller tidigare %s Z14-svar men nekar köat marskuvert i april',
  async (outcome) => {
    at(march)
    const source = z14('20270331', 'E2SE6A')
    if (outcome === 'negative') source.raw_payload = source.raw_payload!.replace('CAV+A74', 'CAV+BAD')
    const original = source.raw_payload!
    const plan = resolveCanonicalRuntimeDecision(source).responsePlan.find((p) => p.family === 'APERAK')
    expect(plan?.outcome).toBe(outcome)
    const envelope = () =>
      buildAperakDraft({ sourceMessage: source, outcome, applicationErrors: plan?.applicationErrors }).rawPayload!
    const reserve = (raw: string) =>
      value('gridex_ediel_ack_guide.require_prodat_scope_v1(jsonb_populate_record(null::public.ediel_messages,$1))', [
        JSON.stringify({ company_id: A, direction: 'outbound', message_family: 'APERAK', raw_payload: raw }),
      ])
    const pending = envelope()
    const codes = (raw: string) =>
      tokenizeEdifact(raw)
        .segments.filter((s) => s.tag === 'ERC')
        .map((s) => s.elements)
    expect(codes(pending)).toHaveLength(1)
    expect(await validate(pending, original, prior)).toBe(true)
    at(april)
    const renewed = envelope()
    expect(header(pending)[4]).toBe('E2SE6A')
    expect(header(renewed)[4]).toBe('E2SE7A')
    expect(codes(renewed)).toEqual(codes(pending))
    expect(source.raw_payload).toBe(original)
    await expect(reserve(pending)).rejects.toMatchObject({
      code: '23514',
      message: 'outbound_dispatch_prodat_edition_expired',
    })
    expect(await validate(pending, original, prior)).toBe(true)
    expect(await validate(renewed, original, current)).toBe(true)
    expect(await planned(renewed, original, current)).toBe(true)
    at(march)
    await expect(reserve(renewed)).rejects.toMatchObject({
      code: '23514',
      message: 'outbound_dispatch_prodat_edition_expired',
    })
  },
)

it('nekar okänd originalutgåva och saknad, dubblerad eller ogiltig svarsdag', async () => {
  at(april)
  const sourceMessage = z14('20270331', 'E2SE6A')
  const source = sourceMessage.raw_payload!
  const reply = buildAperakDraft({ sourceMessage, outcome: 'positive' }).rawPayload!
  const unb = reply.match(/UNB[^']*'/)![0]
  for (const [ack, original] of [
    [reply, source.replace('E2SE6A', 'OTHER')],
    [reply.replace('270401:', ':'), source],
    [reply.replace('270401:', '270230:'), source],
    [reply.replace(unb, unb + unb), source],
  ]) {
    expect(await validate(ack, original, current)).toBe(false)
    expect(await planned(ack, original, current)).toBe(false)
  }
})
