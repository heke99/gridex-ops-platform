// r4456: V03, V07, VD-02, J10, J11
// ediel-rule: PRODAT-VERSION-SAND, PRODAT-VERSION-MOTTAG, UTILTS-VERSION
import { beforeAll, expect, it } from 'vitest'
import { buildAperakDraft, buildUtiltsErrDraft } from '@/lib/ediel/ack'
import { canonicalRegisteredEdielGuideScopes } from '@/lib/ediel/rulebook/canonicalEdielFacade'
import { prodatInboundVersionDecision } from '@/lib/ediel/rulebook/versionSelector'
import { segmentComposite, tokenizeEdifact } from '@/lib/ediel/core/edifactTokenizer'
import { permissionAckMessage } from './fixtures/prodat-permission-ack'
import { energyHandoffMessage } from './helpers/utiltsObservationHandoff'
import { readMigration } from './helpers/canonicalPgliteSchema'
import { applyForwardMigration, topLevelStatements } from './helpers/forwardMigration'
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
let prior: Projection, current: Projection
beforeAll(async () => {
  at(march)
  await db.exec(ruleEditionBlock(readMigration('20261231800000_ediel_rule_edition_energy_sharing_wrong_recipient.sql')))
  const existing = topLevelStatements(
    readMigration('20261021052940_ediel_swedish_utilts25a5_registry_and_source_editions.sql'),
  ).filter((s) => s.startsWith('INSERT INTO gridex_ediel_ack_guide.'))
  for (const sql of existing) await db.exec(sql)
  prior = await projection()
  await applyForwardMigration(db, '20270120625001_prodat_27a_registered_guide')
  await applyForwardMigration(db, '20270120625002_prodat_reply_profile')
  current = await projection()
}, 120000)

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
  expect(await validate(reply.rawPayload!, sourceMessage.raw_payload!, prior)).toBe(true)
  expect(await validate(reply.rawPayload!, sourceMessage.raw_payload!, current)).toBe(true)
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
  const planned = (wire: string) =>
    value<boolean>('gridex_ediel_ack_guide.validate_prodat_planned_v1($1,$2,$3,$4)', [
      wire,
      source.raw_payload,
      current,
      JSON.stringify([{ id: '735123456789012345', li: 'CASE:A+B?C' }]),
    ])
  const attempts = [
    ack.replace('270402:', '270331:'),
    ack.replace('E2SE7A', 'E2SE6A'),
    ack.replace(':96A:', ':97A:'),
    ack.replace('ERC+100', 'ERC+999'),
    ack.replace('12345:14', '10000:14'),
  ]
  for (const wire of [ack, ...attempts]) {
    expect(await validate(wire, source.raw_payload!, current)).toBe(wire === ack)
    expect(await planned(wire)).toBe(wire === ack)
  }
  expect(new Set(attempts.concat(ack)).size).toBe(6)
})
