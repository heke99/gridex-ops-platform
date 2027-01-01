import { selectRulebookVersion } from '@/lib/ediel/rulebook/versionSelector'
import { GRID, BRP } from './registeredSupplyBasisFixture'
import { ownerSourceWithInstallationStatus, OWNER } from './sourceOwnerFixtures'
import { EdifactEnvelopeCodec } from '@/lib/ediel/core/edifactEnvelopeCodec'
import { tokenizeEdifact, segmentComposite } from '@/lib/ediel/core/edifactTokenizer'
import { randomUUID } from 'node:crypto'
export function simulatedZ04(original: string, point: string, startDate: string, supplierId: string) {
  const environment = 'production'
  const envelope = EdifactEnvelopeCodec.decode(original)
  if (!envelope.receiver || !envelope.sender) throw Error('Avsändare och mottagare krävs för provsvaret')
  const li = original.match(/RFF\+LI:([^']+)/)![1]
  const selected = ownerSourceWithInstallationStatus('Z12')
    .raw_payload!.replaceAll(OWNER.external, point)
    .replaceAll('12345:160:SVK', GRID.ediel + ':160:SVK')
    .replaceAll('DO+54321:160:SVK', 'DO+' + supplierId + ':160:SVK')
    .replaceAll('11111:160:SVK', BRP.ediel + ':160:SVK')
    .replaceAll('CUSTOMER-1::89', '199001011239:SE2:260')
    .replaceAll('RFF+Z05:NET-1', 'RFF+Z05:' + GRID.area)
    .replaceAll('RFF+LI:CASE-1', 'RFF+LI:' + li)
    .replaceAll('202609171200', original.match(/DTM\+137:([0-9]+)/)![1])
    .replaceAll('Synthetic+Street+City', 'Kund:Syntetisk+Provgatan 2+Stockholm')
    .replaceAll('Street+Town', 'Provgatan 2+Stockholm')
    .replaceAll('202610010000', startDate.replaceAll('-', '') + '0000')
  const template = tokenizeEdifact(selected)
  const body = template.segments
    .filter((s) => !['UNA', 'UNB', 'UNH', 'UNT', 'UNZ'].includes(s.tag))
    .map((s, index, segments) => {
      if (s.tag === 'BGM') return 'BGM+Z04+' + randomUUID().replaceAll('-', '').slice(0, 20) + '+9+AB'
      if (s.tag === 'CAV' && segments[index - 1]?.tag === 'CCI') {
        const qualifier = segmentComposite(segments[index - 1], 2, template.una)[0]
        if (qualifier === 'Z04') return 'CAV+Z04'
        if (qualifier === 'Z15') return 'CAV+Z32'
        if (qualifier === 'Z14') return 'CAV+:::L639Q'
      }
      if (s.tag === 'NAD' && segmentComposite(s, 1, template.una)[0] === 'Z02') return s.raw + '+++++++SE'
      return s.raw
    })
  // Samma syntetiska entariffregister som i det lokala Z03L-provet.
  const refs = body.findIndex((s) => s.startsWith('RFF+'))
  if (refs < 0) throw Error('Raden saknar referenser')
  body.splice(refs, 0, 'CCI++Z02', 'CAV+:::1', 'CCI++Z05', 'CAV+:::6', 'CCI++Z16', 'CAV+:::101')
  return EdifactEnvelopeCodec.encode({
    sender: envelope.receiver,
    receiver: envelope.sender,
    senderQualifier: envelope.receiverQualifier,
    receiverQualifier: envelope.senderQualifier,
    senderSubAddress: envelope.receiverSubAddress,
    receiverSubAddress: envelope.senderSubAddress,
    applicationReference: '23-DDQ-PRODAT',
    acknowledgementRequest: true,
    environment,
    interchangeReference: randomUUID().replaceAll('-', '').slice(0, 14),
    messages: [
      {
        messageReference: randomUUID().replaceAll('-', '').slice(0, 14),
        messageTypeToken: selectRulebookVersion({ family: 'PRODAT', code: 'Z04' }).messageTypeToken,
        businessSegments: body,
      },
    ],
  })
}

export function mailboxSource(answer: string, address: string) {
  return Buffer.from(
    [
      'From: nat@prov.example.invalid',
      'To: ' + address,
      'Subject: ' + (answer.includes('UTILTS:') ? 'UTILTS' : 'PRODAT'),
      'Message-ID: <' + randomUUID() + '@prov.example.invalid>',
      'Date: ' + new Date().toUTCString(),
      'MIME-Version: 1.0',
      'Content-Type: application/EDIFACT; name="svar.edi"',
      'Content-Transfer-Encoding: base64',
      'Content-Disposition: attachment; filename="svar.edi"',
      '',
      Buffer.from(answer, 'latin1').toString('base64'),
      '',
    ].join('\r\n'),
    'latin1',
  )
}

export async function simulatedMeterDay(
  input: {
    companyId: string
    actorUserId: string
    customerId: string
    siteId: string
    pointId: string
    gridId: string
    external: string
    sender: string
    agent: string
  },
  date: string,
) {
  const { hourlyDayWire } = await import('./agentMeterDay')
  const [year, month, day] = date.split('-').map(Number)
  const { raw } = hourlyDayWire({ ...input, receiver: GRID.ediel }, year, month, day, () => '1', true, true, undefined, true)
  const businessSegments = tokenizeEdifact(raw)
    .segments.filter((s) => !['UNA', 'UNB', 'UNH', 'UNT', 'UNZ'].includes(s.tag))
    .map((s) => s.raw)
  return EdifactEnvelopeCodec.encode({
    sender: GRID.ediel,
    receiver: input.agent,
    senderQualifier: 'ZZ',
    receiverQualifier: 'ZZ',
    applicationReference: '23-DDQ-E66-T',
    acknowledgementRequest: true,
    environment: 'production',
    interchangeReference: randomUUID().replaceAll('-', '').slice(0, 14),
    messages: [{ messageReference: '1', messageTypeToken: 'UTILTS:D:02B:UN:E5SE5A', businessSegments }],
  })
}
