import { parseMeteringObservations } from '@/lib/ediel/utilts/meteringObservationParser'
import { parseUtilts } from '@/lib/ediel/utilts/parseUtilts'

import { tokenizeEdifact } from '@/lib/ediel/core/edifactTokenizer'
import { canonicalUtiltsTransactions, utiltsPhysicalQuantityQuality } from '@/lib/ediel/utilts/canonicalObservationScope'

import { sendEdielMessageViaSmtp } from '@/lib/ediel/transport/index.part-2'
import { expect, it, vi } from 'vitest'
const attempt = vi.hoisted(() => ({ route: vi.fn(), accepted: vi.fn() }))
vi.mock('@/lib/ediel/transport/acceptedProjection', () => ({ readAcceptedEdielTransportProjection: attempt.accepted }))
vi.mock('@/lib/ediel/production/sendValidationSources', () => ({ readFreshEdielSendValidationSources: attempt.route }))

vi.mock('@/lib/ediel/transport/productionRecipient', () => ({ assertNoConfiguredPortalRecipient: vi.fn() }))

it.each([
  ['quarter', 'E66', '15:806', "QTY+136:0'STS+8+21'", true],
  ['hour', 'E66', '60:806', "QTY+136:7'STS+8+21'", true],
  ['monthly', 'E66', '1:802', "QTY+136:7'STS+8+21'", true],
  ['exact', 'E66', '15:806', "QTY+136:21'", false],
  ['estimate', 'E66', '15:806', "QTY+136:7'STS+8+56'", false],
  ['missing', 'E66', '15:806', "QTY+136:NULL'STS+8+46'", false],
  ['missing without status', 'E66', '15:806', "QTY+136:NULL'", true],
  ['reading with energy status', 'E66', '15:806', "QTY+220:2'STS+8+56'", true],
  ['conflicting statuses', 'E66', '15:806', "QTY+136:7'STS+8+56'STS+8+21'", true],
  ['status before quantity', 'E66', '15:806', "STS+8+21'QTY+136:7'", true],
  ['status before second observation quantity', 'E66', '15:806', "QTY+136:7'SEQ++2'STS+8+21'QTY+136:8'", true],
  ['malformed status', 'E66', '15:806', "QTY+136:7'STS+8+56:21'", true],
  ['other family', 'S07', '15:806', "QTY+136:7'STS+8+21'", false],
] as const)('E66 settlement F520 checks a queued original before transport / %s', async (_, code, res, qty, hold) => {
  attempt.route.mockReset().mockRejectedValue(new Error('synthetic route boundary'))
  attempt.accepted.mockReset().mockResolvedValue(null)
  const raw_payload = "UNB+UNOC:3+1+2+261214:1200+I'UNH+1+UTILTS:D:02B:UN:E5SE5A'BGM+" + code +
    "::260+M'IDE+24+T1'LIN+++8716867000030:::9'DTM+354:" + res + "'MEA+AAZ++KWH'SEQ++1'" +
    qty + "UNT+" + (8 + qty.split("'").length - 1) + "+1'UNZ+1+I'"
  const message = { id: 'm', company_id: 'a', environment: 'production', receiver_email: 'one@example.invalid',
    direction: 'outbound', message_standard: 'edifact', message_family: 'UTILTS', message_code: 'S03',
    parsed_payload: { settlementMethod: 'Z32' }, raw_payload }
  await expect(sendEdielMessageViaSmtp(message as unknown as Parameters<typeof sendEdielMessageViaSmtp>[0],
    { actorUserId: 'staff' })).rejects.toThrow(hold ? /E66.*(dygnsavräkning|kvalitets)/ : 'synthetic route boundary')
  expect(attempt.accepted).toHaveBeenCalledOnce()
  expect(attempt.route).toHaveBeenCalledTimes(hold ? 0 : 1)
})

it.each(['first', 'last', 'neither'] as const)(
  'E66 settlement F520 reads each original in a queued interchange with UNA / %s', async which => {
    attempt.route.mockReset().mockRejectedValue(new Error('synthetic route boundary'))
    attempt.accepted.mockReset().mockResolvedValue(null)
    const original = (ref: string, marked: boolean) =>
      'UNH;' + ref + ';UTILTS*D*02B*UN*E5SE5A~BGM;E66**260;M~IDE;24;T' + ref +
      '~LIN;;;8716867000030***9~DTM;354*15*806~MEA;AAZ;;KWH~SEQ;;1~QTY;136*5~' +
      (marked ? 'STS;8;21~UNT;10;' : 'UNT;9;') + ref + '~'
    const raw_payload = 'UNA*;.! ~UNB;UNOC*3;1;2;261214*1200;I~' +
      original('1', which === 'first') + original('2', which === 'last') + 'UNZ;2;I~'
    const message = { id: 'm', company_id: 'a', environment: 'production', receiver_email: 'one@example.invalid',
      direction: 'outbound', message_standard: 'edifact', message_family: 'UTILTS', message_code: 'E66', raw_payload }
    await expect(sendEdielMessageViaSmtp(message as unknown as Parameters<typeof sendEdielMessageViaSmtp>[0],
      { actorUserId: 'staff' })).rejects.toThrow(which === 'neither' ? 'synthetic route boundary' : /E66.*dygnsavräkning/)
    expect(attempt.route).toHaveBeenCalledTimes(which === 'neither' ? 1 : 0)
  },
)

it.each([
  ["STS+8+46'", '46'],
  ["DTM+324:20260101:102'STS+8+21'", '21'],
  ["RFF+Z13:A'STS+8+46'", 'utilts_quantity_quality_scope_unavailable'],
  ["STS+8+46:extra'", 'utilts_quantity_quality_unsupported'],
  ["STS+8+46'STS+8+21'", 'utilts_quantity_quality_ambiguous'],
  ["QTY+136:2'STS+8+21'", null],
] as const)('binds received E66 quality to the correct physical quantity for %s', (suffix, expected) => {
  const wire = tokenizeEdifact("IDE+24+A'SEQ++1'QTY+136:1'" + suffix)
  const obs = canonicalUtiltsTransactions(wire.segments, wire.una, 0)[0].observations[0]
  const read = () => utiltsPhysicalQuantityQuality(obs, obs.quantities[0], wire.una)
  if (expected?.startsWith('utilts_')) expect(read).toThrow(expected)
  else expect(read()).toBe(expected)
})

it('rejects orphan quality before the first physical quantity', () => {
  const wire = tokenizeEdifact("IDE+24+A'SEQ++1'STS+8+21'QTY+136:7'")
  const obs = canonicalUtiltsTransactions(wire.segments, wire.una, 0)[0].observations[0]
  expect(() => utiltsPhysicalQuantityQuality(obs, obs.quantities[0], wire.una))
    .toThrow('utilts_quantity_quality_scope_unavailable')
})

it.each([
  ["DTM+735:?+0100:406'", '', true],
  ['', '', false],
  ["DTM+735:?+0100:406'DTM+735:?+0200:406'", '', false],
  ['', "DTM+735:?+0200:406'", false],
  ["DTM+735:?+1500:406'", '', false],
] as const)('uses only the E66 header timezone %s / %s', (header, nested, valid) => {
  const raw = "UNH+1+UTILTS:D:02B:UN:E5SE5A'BGM+E66+M+9'" + header +
    "IDE+24+T1'LIN+++8716867000030:::9'DTM+324:202607010000202607010015:719'DTM+354:15:806'MEA+AAZ++KWH'SEQ++1'" + nested + "QTY+136:1'UNT+11+1'"
  const parsed = parseUtilts(raw)
  expect(parsed.messageCode).toBe('E66')
  const read = () => parseMeteringObservations(parsed)
  if (valid) expect(read()[0].periodStart).toBe('2026-06-30T23:00:00.000Z')
  else expect(read).toThrow('utilts_energy_timezone_scope_unavailable')
})

it.each([
  ['B','8716867000030','MWH',null,''],
  ['B','8716867000030','MWH','utilts_quantity_unit_unsupported',':MWH'],
  ['A','8716867000030','MWH','utilts_transaction_identity_ambiguous',''],
  ['','8716867000030','MWH','utilts_transaction_identity_ambiguous',''],
  ['B','8716867000047','KWH','utilts_energy_product_unsupported',''],
  ['B','8716867000030','','utilts_quantity_unit_unsupported',''],
  ['B','8716867000030','KWT','utilts_quantity_unit_unsupported',''],
] as const)('requires own E66 identity, active energy and unit for %s / %s / %s', (id,product,unit,error,inline) => {
  const tx = (reference:string, code:string, measure:string) =>
    "IDE+24+" + reference + "'LIN+++" + code + ":::9'DTM+324:202607010000202607010015:719'DTM+354:15:806'" +
    (measure ? "MEA+AAZ++" + measure + "'" : '') + "SEQ++1'QTY+136:1'"
  const parsed = parseUtilts("UNH+1+UTILTS:D:02B:UN:E5SE5A'BGM+E66+M+9'DTM+735:?+0100:406'" +
    tx('A','8716867000030','KWH') + tx(id,product,unit).replace("136:1", "136:1" + inline) + "UNT+18+1'")
  const read = () => parseMeteringObservations(parsed)
  if (error) expect(read).toThrow(error)
  else expect(read()).toMatchObject([{transactionReference:'A',unit:'KWH'},{transactionReference:'B',unit:'MWH'}])
})

it('rejects E66 energy outside SEQ even when MEA is valid', () => {
  const parsed = parseUtilts("UNH+1+UTILTS:D:02B:UN:E5SE5A'BGM+E66+M+9'DTM+735:?+0100:406'" +
    "IDE+24+A'LIN+++8716867000030:::9'DTM+324:202607010000202607010015:719'DTM+354:15:806'MEA+AAZ++MWH'QTY+136:1:MWH'UNT+10+1'")
  expect(() => parseMeteringObservations(parsed)).toThrow('utilts_quantity_scope_unavailable')
})

it.each([
  ["DTM+354:15:806'", 'utilts_energy_period_scope_unavailable'],
  ["DTM+324:202607010000202607010015:719'", 'utilts_energy_resolution_scope_unavailable'],
  ["DTM+324:202607010000202607010015:719'DTM+354:15:806'", null],
] as const)('never borrows period, resolution or location for second E66 IDE %s', (dates, error) => {
  const prefix = "UNH+1+UTILTS:D:02B:UN:E5SE5A'BGM+E66+M+9'DTM+735:?+0100:406'" +
    "IDE+24+A'LOC+172+735999999999999999::9'LOC+239+ABC:SVK:260'LIN+++8716867000030:::9'DTM+324:202607010000202607010015:719'DTM+354:15:806'" +
    "MEA+AAZ++KWH'SEQ++1'QTY+136:1'" +
    "IDE+24+B'LIN+++8716867000030:::9'" + dates + "MEA+AAZ++KWH'SEQ++1'QTY+136:2'"
  const parsed = parseUtilts(prefix + "UNT+" + prefix.split("'").length + "+1'")
  const read = () => parseMeteringObservations(parsed)
  if (error) expect(read).toThrow(error)
  else expect(read()).toMatchObject([
    { meteringPointExternalId: '735999999999999999', gridAreaId: 'ABC' },
    { meteringPointExternalId: null, gridAreaId: null },
  ])
})

it.each([
  ["RFF+SE:M2'RFF+AES:R2'", 'M2', 'R2', false],
  ["", null, null, false],
  ["RFF+MG:M2'RFF+SE:M3'", null, null, true],
  ["RFF+AES:R2'RFF+AES:R3'", null, null, true],
  ["RFF+MG:M2'DTM+597:202607010000:203'RFF+AES:R2'", null, null, true],
] as const)('binds E66 register and meter to their own SEQ %s', (refs, meterNumber, registerCode, invalid) => {
  const body = "UNH+1+UTILTS:D:02B:UN:E5SE5A'BGM+E66+M+9'DTM+735:?+0100:406'" +
    "IDE+24+A'LIN+++8716867000030:::9'DTM+324:202607010000202607010030:719'DTM+354:15:806'MEA+AAZ++KWH'" +
    "SEQ++1'RFF+AES:R1'RFF+MG:M1'QTY+136:1'SEQ++2'" + refs + "QTY+136:2'"
  const parsed = parseUtilts(body + "UNT+" + body.split("'").length + "+1'")
  const read = () => parseMeteringObservations(parsed)
  if (invalid) expect(read).toThrow('utilts_observation_reference_ambiguous')
  else expect(read()).toMatchObject([{ meterNumber: 'M1', registerCode: 'R1' }, { meterNumber, registerCode }])
})

it('rejects conflicting meter identities on a reading before filtering for energy', () => {
  const body = "UNH+1+UTILTS:D:02B:UN:E5SE5A'BGM+E66+M+9'DTM+735:?+0100:406'" +
    "IDE+24+A'LIN+++8716867000030:::9'DTM+324:202607010000202607010015:719'DTM+354:15:806'MEA+AAZ++KWH'" +
    "SEQ++1'RFF+MG:M1'RFF+SE:M2'QTY+220:1'SEQ++2'QTY+136:2'"
  const parsed = parseUtilts(body + "UNT+" + body.split("'").length + "+1'")
  expect(() => parseMeteringObservations(parsed)).toThrow('utilts_observation_reference_ambiguous')
})

it.each([
  ["QTY+136:1'STS+8+56'QTY+136:2'", ['56', null]],
  ["QTY+136:1'QTY+136:2'STS+8+21'", [null, '21']],
  ["QTY+136:NULL'STS+8+46'QTY+136:2'", ['46', null]],
  ["QTY+136:1'STS+8+46'QTY+136:2'", null],
  ["QTY+136:NULL'QTY+136:2'", null],
  ["QTY+136:1'STS+8+56'STS+8+21'QTY+136:2'", null],
  ["STS+8+56'QTY+136:1'QTY+136:2'", null],
] as const)('projects only the quality belonging to each E66 quantity %s', (values, expected) => {
  const body = "UNH+1+UTILTS:D:02B:UN:E5SE5A'BGM+E66+M+9'DTM+735:?+0100:406'" +
    "IDE+24+A'LIN+++8716867000030:::9'DTM+324:202607010000202607010030:719'DTM+354:15:806'MEA+AAZ++KWH'SEQ++1'" + values
  const raw = body + "UNT+" + body.split("'").length + "+1'"
  const read = () => parseMeteringObservations(parseUtilts(raw))
  if (!expected) expect(read).toThrow(/utilts_quantity_quality_/)
  else {
    const rows = read()
    expect(rows.map(row => row.qualityStatus)).toEqual(expected)
    if (expected[0] === '46') expect(rows[0].quantity).toBeNull()
  }
})

it('reads STS with the original service characters and rejects temporary monthly quality', () => {
  const raw = "UNA*;,! ~UNH;1;UTILTS*D*02B*UN*E5SE5A~BGM;E66;M;9~DTM;735*+0100*406~" +
    "IDE;24;A~LIN;;;8716867000030***9~DTM;324*202607010000202608010000*719~DTM;354*1*802~" +
    "MEA;AAZ;;KWH~SEQ;;1~QTY;136*1~STS;8;56~UNT;12;1~"
  expect(parseMeteringObservations(parseUtilts(raw))[0].qualityStatus).toBe('56')
  expect(() => parseMeteringObservations(parseUtilts(raw.replace('STS;8;56', 'STS;8;21'))))
    .toThrow('utilts_quantity_quality_unsupported')
})

it.each(['ABC', '', '1e2', '0x10', '1,5', '9007199254740993', '1.0000000000000001'])('does not project invalid E66 decimal %s as a missing or exact value', value => {
  const raw = "UNH+1+UTILTS:D:02B:UN:E5SE5A'BGM+E66+M+9'DTM+735:?+0100:406'" +
    "IDE+24+A'LIN+++8716867000030:::9'DTM+324:202607010000202607010015:719'DTM+354:15:806'MEA+AAZ++KWH'" +
    "SEQ++1'QTY+136:" + value + "'UNT+11+1'"
  expect(() => parseMeteringObservations(parseUtilts(raw))).toThrow('utilts_decimal_invalid')
})

it.each([
  ['15:806', '136:500.0000', true],
  ['15:806', '136:500.123', false],
  ['1:802', '136:500.0', true],
  ['1:801', '220:10000.0', true],
  ['60:806', '136:500.0000', false],
] as const)('checks queued E66 precision before routing %s %s', async (step, qty, held) => {
  attempt.route.mockReset().mockRejectedValue(new Error('synthetic route boundary'))
  attempt.accepted.mockReset().mockResolvedValue(null)
  const raw_payload = "UNB+UNOC:3+1+2+261214:1200+I'UNH+1+UTILTS:D:02B:UN:E5SE5A'BGM+E66::260+M'" +
    "IDE+24+T1'LIN+++8716867000030:::9'DTM+354:" + step + "'MEA+AAZ++KWH'SEQ++1'QTY+" + qty + "'UNT+9+1'UNZ+1+I'"
  const message = { id: 'm', company_id: 'a', environment: 'production', receiver_email: 'one@example.invalid',
    direction: 'outbound', message_standard: 'edifact', message_family: 'UTILTS', message_code: 'E66', raw_payload }
  await expect(sendEdielMessageViaSmtp(message as unknown as Parameters<typeof sendEdielMessageViaSmtp>[0],
    { actorUserId: 'staff' })).rejects.toThrow(held ? /E66.*precisi/ : 'synthetic route boundary')
  expect(attempt.route).toHaveBeenCalledTimes(held ? 0 : 1)
})
