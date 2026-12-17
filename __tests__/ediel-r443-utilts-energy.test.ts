import { expect, it } from 'vitest'
import { energyHandoffMessage } from './helpers/utiltsObservationHandoff'
import { recountEdifactUnt } from './helpers/recountEdifactUnt'
import { runUtiltsRuntimeForMessage } from '@/lib/ediel/utiltsEngine'
import { resolveCanonicalEdielPolicy } from '@/lib/ediel/rulebook/canonicalEdielPolicy'
import { supportedUtiltsConsumptionIdentity } from '@/lib/ediel/utilts/consumptionIdentity'
import { compareUtiltsStructure } from '@/lib/ediel/utilts/structuralComparison'
import { comparisonInput, structureVersion, utiltsStructureWire } from './helpers/structuralComparisonFixtures'
const reference = 'GRIDEX2607E66001'
const point = '735999260731000007'
const area = "LOC+239+TES:SVK:260'"
const source = "LOC+232+AAA:SVK:260'"
const sink = "LOC+233+BBB:SVK:260'"
const kind = "CCI+++E12::260'\nCAV+E17::260'"
const unit = "MEA+AAZ++KWH'"
type Code = 'E66' | 'S07'
type Profile = 'DDQ' | 'DGI'
function energy(code: Code, profile: Profile) {
  const role = profile === 'DGI' ? 'DGI' : 'DDQ'
  const msg = energyHandoffMessage('2026-10-21', 'tenant-energy', 'test', 'inbound')
  const application_reference = '23-' + role + '-' + code + '-T'
  const raw = msg
    .raw_payload!.replace('23-DDQ-E66-T', application_reference)
    .replace('NAD+DDQ', 'NAD+' + role)
    .replace('STS+7++E88::260', role === 'DGI' || code === 'S07' ? 'STS+7++E23::260' : 'STS+7++E88::260')
    .replace('BGM+E66::260', code === 'S07' ? 'BGM+S07:SVK:260' : 'BGM+E66::260')
    .replace('MKS+23+E02::260', code === 'S07' ? 'MKS+23+E03::260' : 'MKS+23+E02::260')
  const canonicalPolicy = resolveCanonicalEdielPolicy({
    family: 'UTILTS',
    messageCode: code,
    direction: msg.direction,
    referenceDate: '2026-10-21',
    applicationReference: application_reference,
    mode: 'parse',
  })
  const run = (body: string) =>
    runUtiltsRuntimeForMessage(
      { ...msg, message_code: code, application_reference, raw_payload: recountEdifactUnt(body) },
      { canonicalPolicy, guideOnly: true },
    )
  return { run, raw }
}
const pair = (raw: string) => raw.replace(area, source + '\n' + sink).replace('CAV+E17', 'CAV+E20')
const fields = [
  ['054-1-15', '209'],
  ['054-1-16', '533'],
  ['054-1-17', '260a'],
  ['055-1-04', '260b'],
  ['055-1-05', '260c'],
  ['056-1-08', '245'],
  ['056-1-11', '508'],
  ['057-1-04', '264'],
  ['057-1-05', '226'],
  ['057-1-11', '527'],
  ['058-1-04', '224', 'E66'],
] as const
for (const code of ['E66', 'S07'] as const) {
  for (const [key, field, only] of fields) {
    if (only && code !== only) continue
    if (code === 'S07' && ['533', '245', '508', '226'].includes(field)) continue
    it('FK-U-F-' + key + '/' + code, ({ task }) => {
      const profiles: Profile[] = code === 'E66' ? ['DDQ', 'DGI'] : ['DDQ']
      const evidence: unknown[] = []
      Object.assign(task.meta, { code, field, evidence })
      if (code === 'S07') {
        expect(() =>
          resolveCanonicalEdielPolicy({
            family: 'UTILTS',
            messageCode: code,
            direction: 'outbound',
            referenceDate: '2026-10-21',
            applicationReference: '23-DDQ-S07-T',
            mode: 'parse',
          }),
        ).toThrow('utilts_supplier_outbound_not_allowed:S07')
        Object.assign(task.meta, { outbound: 'utilts_supplier_outbound_not_allowed:S07' })
      }
      for (const profile of profiles) {
        if (field === '527' || field === '224') {
          const build = (ids: string[], meter = 'OLD') =>
            utiltsStructureWire({
              point,
              code,
              ids,
              meter,
              reason: profile === 'DGI' || code === 'S07' ? 'E23' : 'E88',
            })
              .replace('23-DDQ-E66-S', '23-' + profile + '-' + code + '-S')
              .replace('NAD+DDQ', 'NAD+' + profile)
              .replace('BGM+S07::260', 'BGM+S07:SVK:260')
              .replace('MKS+23+E02', code === 'S07' ? 'MKS+23+E03' : 'MKS+23+E02')
          const version = structureVersion()
          version.wire.object.objectId = point
          const check = (body: string) => compareUtiltsStructure(comparisonInput(recountEdifactUnt(body), [version]))
          const body = build(['201', '202'])
          const ok = check(body)
          const conflict = check(field === '527' ? build(['201', '203']) : build(['201', '202'], 'OTHER'))
          const absent = check(body.replace(field === '527' ? "RFF+AES:201'" : "RFF+MG:OLD'", ''))
          evidence.push({
            profile,
            ok: ok.status,
            conflict: conflict.status,
            codes: conflict.codes,
            absent: absent.status,
          })
          expect(ok.status).toBe('matched')
          expect(conflict).toMatchObject({ status: 'mismatch', codes: [field === '527' ? 'E62' : 'E61'] })
          // U pp.58,91,132. Only E66 is covered here for F224. F527 applies to both codes.
          expect(absent).toMatchObject({ status: 'unavailable', codes: [] })
          continue
        }
        const msg = energy(code, profile)
        const run = msg.run
        const raw =
          field === '245'
            ? msg.raw
                .replace('202607010015:719', '202607010030:719')
                .replace('202607010020:203', '202607010040:203')
                .replace('UNT+', "SEQ++2'\nQTY+136:100'\nDTM+597:202607010015:203'\nUNT+")
            : msg.raw
        const check = (body: string) =>
          run(body)
            .validation.issues.filter((i) => i.aperakFieldCode === field)
            .map((i) => [i.aperakErcCode, i.referenceNumber, i.code])
        const good = run(raw)
        evidence.push({ profile, base: good.validation.issues.map((i) => i.code) })
        expect(good.validation.issues).toEqual([])
        if (field === '226') {
          for (const ref of ['RFF+TN:P', 'RFF+TN:PRODAT', 'RFF+ZZZ:UNKNOWN']) {
            const outcome = run(raw.replace(unit, unit + '\n' + ref + "'"))
            expect(outcome.validation.issues.filter((i) => i.aperakFieldCode === field)).toEqual([])
            expect(outcome.transactionDispositions.map((d) => d.disposition)).toEqual(['accepted'])
            evidence.push([ref, outcome.transactionDispositions.map((d) => d.disposition)])
          }
          continue
        }
        const object = raw.replace('LOC+172', 'LOC+175')
        if (field === '533' || field === '209') {
          expect(supportedUtiltsConsumptionIdentity(raw, 0)).toEqual({ transactionId: reference, point })
          expect(supportedUtiltsConsumptionIdentity(object, 0)).toBeNull()
          expect(supportedUtiltsConsumptionIdentity(raw.replace("::9'\nLOC+239", "::89'\nLOC+239"), 0)).toBeNull()
          if (code === 'E66') expect(check(object)).toEqual([])
        }
        if (field.startsWith('260')) expect(run(pair(raw)).validation.issues).toEqual([])
        const bad = {
          '209': raw.replace(point, '735999260731000008'),
          '533': object.replace(point, '735999260731000008'),
          '260a': pair(raw).replace(sink, sink + '\n' + area),
          '260b': pair(raw).replace(source, ''),
          '260c': pair(raw).replace(sink, ''),
          '245': raw.replace("DTM+324:202607010000202607010030:719'", ''),
          '508': raw.replace("DTM+354:15:806'", ''),
          '264': raw.replace(unit, ''),
        }[field]
        const invalid = check(bad)
        expect(run(bad).transactionDispositions[0].disposition).toBe('guide_rejected')
        evidence.push({ invalid })
        expect(invalid).toContainEqual([
          ['209', '533', '260a'].includes(field) ? '42' : '41',
          reference,
          expect.any(String),
        ])
        if (field === '260a')
          expect(check(raw.replace('TES:SVK:260', 'TOOLONG:SVK:260'))).toContainEqual([
            '42',
            reference,
            'UTILTS_GRID_AREA_COMPONENT_INVALID',
          ])
      }
    })
  }
}
it('refuses ambiguous or malformed transaction references before attributing consumption', () => {
  const { raw } = energy('E66', 'DDQ')
  for (const v of [' '.repeat(2), 'X'.repeat(36), 'TX ']) {
    expect(supportedUtiltsConsumptionIdentity(raw.replace(reference, v), 0), v).toBeNull()
  }
  for (const v of ['X'.repeat(35), ' OWN', 'A B']) {
    expect(supportedUtiltsConsumptionIdentity(raw.replace(reference, v), 0)).toEqual({ transactionId: v, point })
  }
})
it('prevents malformed IDE from selecting the register inventory even for a matching point', () => {
  const version = structureVersion()
  version.wire.object.objectId = point
  const raw = utiltsStructureWire({ point })
  const check = (v: string) =>
    compareUtiltsStructure(comparisonInput(raw.replace('IDE+24+TX', 'IDE+24+' + v), [version]))
  expect(check('TX')).toMatchObject({ status: 'matched' })
  expect(check('T'.repeat(36))).toMatchObject({ status: 'unavailable', codes: [] })
})

it.each(['TX', 'OTHER'])('selects only the requested unique IDE when the second reference is %s', second => {
  const version = structureVersion()
  version.wire.object.objectId = point
  const body = utiltsStructureWire({ point })
  const original = body.slice(body.indexOf('IDE+24+TX'), body.indexOf('UNT+'))
  const extra = original.replace('IDE+24+TX', 'IDE+24+' + second).replace('RFF+MG:OLD', 'RFF+MG:OTHER')
  const raw = recountEdifactUnt(body.replace('UNT+', extra + 'UNT+'))
  const check = (transactionIndex: number) =>
    compareUtiltsStructure({ ...comparisonInput(raw, [version]), transactionIndex })
  for (const index of [-1, 0.5, 2]) {
    expect(supportedUtiltsConsumptionIdentity(raw, index)).toBeNull()
    expect(check(index)).toMatchObject({ status: 'unavailable', codes: [], selected: [] })
  }
  if (second === 'TX') {
    for (const index of [0, 1]) {
      expect(supportedUtiltsConsumptionIdentity(raw, index)).toBeNull()
      expect(check(index)).toMatchObject({ status: 'unavailable', reason: 'structural_transaction_ambiguous', codes: [], selected: [] })
    }
  } else {
    expect(supportedUtiltsConsumptionIdentity(raw, 0)).toEqual({ transactionId: 'TX', point })
    expect(supportedUtiltsConsumptionIdentity(raw, 1)).toEqual({ transactionId: second, point })
    expect(check(0)).toMatchObject({ transactionId: 'TX', status: 'matched', codes: [] })
    expect(check(1)).toMatchObject({ transactionId: second, status: 'mismatch', codes: ['E61'] })
  }
})
