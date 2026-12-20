import { prodatCustomerNadSegment } from '@/lib/ediel/prodat/render/segments'
import { buildProfiledProdatSegments } from '@/lib/ediel/prodat/builders/profileRenderer'
import { prodatReferenceValues } from '@/lib/ediel/prodat/prodatReferenceFields'
import * as requirements from '@/lib/ediel/rulebook/faltkrav'
import { describe, expect, it, vi } from 'vitest'
import { buildProdatMessage, type BuildProdatMessageInput } from '@/lib/ediel/prodat/buildProdat'
import { tokenizeEdifact } from '@/lib/ediel/core/edifactTokenizer'
import { selectedAddressFact, selectedInvoiceeFact } from './fixtures/prodat-ud'

function message(referenceDate: string, point = '735123456789012345'): BuildProdatMessageInput {
  return {
    companyId: 'company', role: 'supplier', businessCode: 'Z03', transactionSubtype: 'L',
    environment: 'test', referenceDate,
    sender: { edielId: '12345' }, receiver: { edielId: '54321' },
    legalSenderId: '22222', legalReceiverId: '44444',
    meteringPoint: { id: point, gridArea: 'TES' }, brp: { edielId: '77777' },
    references: { documentReference: 'DOC', LI: 'LINREF', ANJ: 'AUTH', XA: '5560000000' },
    dates: { messageDate: referenceDate.replaceAll('-', '') + '0845', contractStartDate: '202705010000' },
    codedAttributes: { Z13: 'Z22', Z04: 'Z03' },
    customer: { id: 'USER', idAgency: '89', name: 'Alfa', country: 'SE' },
    dependentConditionFacts: {
      market: 'electricity',
      endUserAddressObjects: [selectedAddressFact(point, 'company', '9', 'USER')],
      invoiceeObjects: [selectedInvoiceeFact(point, 'company', '9', 'USER')],
    },
  }
}

const parts = (input: BuildProdatMessageInput) => tokenizeEdifact(buildProdatMessage(input).rawEdifact)
describe.each(['2027-03-31', '2027-04-01'])('PRODAT on %s', day => {
  it('uses the profile even when an override was provided (F311)', () => {
    const input = message(day)
    expect(buildProdatMessage(input).applicationReference).toBe('23-DDQ-PRODAT')
    expect(buildProdatMessage({ ...input, applicationReference: '23-DDQ-PRODAT' }).applicationReference).toBe('23-DDQ-PRODAT')
    expect(() => parts({ ...input, applicationReference: '23-DGI-PRODAT' })).toThrow(/Application Reference/)
  })
})

const z18: BuildProdatMessageInput = {
  companyId: 'company', role: 'energy_service_company', businessCode: 'Z18', transactionSubtype:'V',
  environment: 'test', referenceDate: '2027-04-01',
  sender: {edielId:'12345'}, receiver: {edielId:'54321'},
  legalSenderId:'22222', legalReceiverId:'44444',
  meteringPoint: {id:'735123456789012345', gridArea:'TES'},
  dates: {messageDate:'202704010845',permissionTimestamp:'202704010845',permissionEndDate:'202705010000'},
  codedAttributes:{Z13:'S17',Z25:'B79'}, references:{LI:'CASE-ALPHA',Z09:'PERMISSION'},
  customer:{id:'001',idAgency:'89',name:'Synthetic',country:'SE'},
  dependentConditionFacts: {market: 'electricity'},
}
it('builds a Z18 with the DGI profile', () => {
  expect(buildProdatMessage(z18).applicationReference).toBe('23-DGI-PRODAT')
})
it('rejects DDQ for a DGI profile', () => {
  expect(() => parts({...z18, applicationReference:'23-DDQ-PRODAT'})).toThrow(/Application Reference/)
})
it('writes the canonical Z18 reference on the wire and keeps the agent separate', () => {
  const built = buildProdatMessage({...z18, applicationReference: ' 23-dgi-prodat '})
  const segments = tokenizeEdifact(built.rawEdifact).segments
  expect(segments.find(s => s.tag === 'UNB')?.raw.split('+')[7]).toBe('23-DGI-PRODAT')
  expect(segments.find(s => s.tag === 'UNB')?.raw.split('+')[2]).toMatch(/^12345(:|$)/)
  expect(segments.some(s => s.raw.startsWith('NAD+FR+22222:'))).toBe(true)
  expect(segments.some(s => s.raw.startsWith('NAD+DO+44444:'))).toBe(true)
})
it('rejects a missing legal sender independently of a correct reference', () => {
  expect(() => parts({...z18, legalSenderId:' ', applicationReference:'23-DGI-PRODAT'})).toThrow('prodat_legal_sender_required:Z18')
})
it('rejects an unsupported code before accepting an explicit reference', () => {
  expect(() => parts({...z18, businessCode:'Z99', applicationReference:'23-DGI-PRODAT'})).toThrow(/Z99/)
})

it.each([undefined, null, '', '  ', ' 44444'])('requires an explicit legal recipient in production for %j', legalReceiverId => {
  expect(() => parts({...z18, environment:'production', legalReceiverId})).toThrow('prodat_legal_receiver_required:Z18')
})
it('keeps the legal recipient distinct from the production transport endpoint', () => {
  const segments = parts({...z18, environment:'production'}).segments
  expect(segments.find(s => s.tag === 'UNB')?.raw.split('+')[3]).toMatch(/^54321(:|$)/)
  expect(segments.some(s => s.raw.startsWith('NAD+DO+44444:'))).toBe(true)
})

describe.each(['2027-03-31', '2027-04-01'])('PRODAT sender and contract references on %s', day => {
  it('keeps sender reference between legal parties and escapes it (F315)', () => {
    const input = message(day)
    const value = "A+B:C?D'E"
    const wire = parts({ ...input, references: { ...input.references, XA: value } })
    expect(prodatReferenceValues('315', wire.segments, wire.una)).toEqual([value])
    const raw = wire.segments.map(s => s.raw)
    const i = raw.findIndex(s => s.startsWith('RFF+XA:'))
    expect(raw[i - 1]).toMatch(/^NAD\+FR\+22222/)
    expect(raw[i + 1]).toMatch(/^NAD\+DO\+44444/)
    expect(raw.indexOf('RFF+LI:LINREF')).toBeGreaterThan(raw.findIndex(s => s.startsWith('LIN+')))
  })

  it('emits the object balance responsible party only once per object (F262)', () => {
    const wire = parts({ ...message(day), registers: [{ annualConsumption: '10' }] })
    expect(wire.segments.filter(s => s.raw.startsWith('NAD+Z02')).map(s => s.raw)).toEqual(['NAD+Z02+77777:160:SVK'])
  })

  it('rejects invalid sender reference placement, alias and length', () => {
    const input = message(day)
    expect(() => parts({ ...input, objects: [input] })).toThrow(/XA/)
    expect(() => parts({ ...input, references: { xa: '123' } })).toThrow(/XA/)
    expect(() => parts({ ...input, references: { XA: '1'.repeat(36) } })).toThrow(/XA/)
    expect(() => parts({ ...input, businessCode: 'Z01' })).toThrow(/XA/)
  })

  it('writes one F315 per message, with one F308 for each selected object', () => {
    const first = message(day)
    const second = message(day, '735999260731000007')
    const wire = parts({
      ...first, brp: { edielId: '00000' },
      objects: [
        { ...first, references: { LI: 'ONE', ANJ: 'AUTH1', VC: 'FIRST' } },
        { ...second, references: { LI: 'TWO', ANJ: 'AUTH2', VC: 'SECOND' }, brp: { edielId: '88888' } },
      ],
      dependentConditionFacts: {
        market: 'electricity',
        endUserAddressObjects: [first, second].flatMap(x => x.dependentConditionFacts?.endUserAddressObjects ?? []),
        invoiceeObjects: [first, second].flatMap(x => x.dependentConditionFacts?.invoiceeObjects ?? []),
      },
    })
    expect(wire.segments.map(s => s.raw).filter(s => /^(RFF\+XA|RFF\+VC|LIN\+|NAD\+Z02)/.test(s))).toEqual([
      'RFF+XA:5560000000', 'LIN+1++735123456789012345:::9', 'RFF+VC:FIRST', 'NAD+Z02+77777:160:SVK',
      'LIN+2++735999260731000007:::9', 'RFF+VC:SECOND', 'NAD+Z02+88888:160:SVK',
    ])
  })

  it('omits blank F315 and counts the decoded value before escaping', () => {
    const input = message(day)
    for (const XA of ['   ', 'X'.repeat(31) + "+:?'"]) {
      const wire = parts({ ...input, references: { ...input.references, XA } })
      expect(prodatReferenceValues('315', wire.segments, wire.una)).toEqual(XA.trim() ? [XA] : [])
    }
  })

  function request(code: 'Z03' | 'Z08', qualifier: string, value: string): BuildProdatMessageInput {
    const input = message(day)
    return {
      ...input, businessCode: code, transactionSubtype: code === 'Z08' ? 'LK' : 'L',
      dates: code === 'Z08'
        ? { messageDate: input.dates?.messageDate, contractEndDate: '202705010000' } : input.dates,
      codedAttributes: code === 'Z08' ? { Z13: 'Z23' } : input.codedAttributes,
      references: { documentReference: 'DOC', LI: 'LINREF', ...(code === 'Z03' ? { ANJ: 'AUTH' } : {}), [qualifier]: value },
    }
  }

  it.each([
    ['Z03', 'VC', '308'], ['Z08', 'VC', '308'], ['Z08', 'MG', '224'], ['Z03', 'LI', '226'],
  ] as const)('round trips 35 characters and holds 36 for %s %s F%s', (code, qualifier, field) => {
    const value = 'A'.repeat(31) + "+:?'"
    const wire = parts(request(code, qualifier, value))
    expect(prodatReferenceValues(field, wire.segments, wire.una)).toEqual([value])
    expect(() => parts(request(code, qualifier, 'X'.repeat(36)))).toThrow(/RFF/)
  })
  it.each(['Z02','Z06','Z08','ANJ','Z09','Z07'] as const)('checks the same limit for %s before rendering', qualifier => {
    const max = qualifier === 'Z07' ? 25 : 35
    expect(() => parts(request('Z03', qualifier, 'X'.repeat(max + 1)))).toThrow(/RFF/)
  })

  it.each([['MG','224'],['Z02','225'],['Z07','319'],['Z09','325'],['Z06','240'],['Z08','320']])(
    'blocks forbidden Z03L %s F%s even with short values', (qualifier, field) => {
      expect(() => parts(request('Z03', qualifier, '123'))).toThrow('F' + field)
    })

  it('rejects header F308 when an explicit object list is supplied', () => {
    const input = request('Z03', 'VC', 'GLOBAL')
    expect(() => parts({ ...input, objects: [request('Z03', 'VC', 'LOCAL')] })).toThrow(/F308/)
  })

  it('rejects embedded control characters without echoing the reference', () => {
    expect(() => parts(request('Z03', 'VC', 'a\nb'))).toThrow('PRODAT RFF har ogiltig längd eller otillåtna styrtecken.')
  })

  it('does not render a contract reference for Z04', () => {
    expect(() => parts({ ...message(day), businessCode: 'Z04', references: { LI: 'LINREF', VC: 'CONTRACT' } })).toThrow(/F308/)
  })

  it.each([' vc ', 'Vc', 'VC '])('rejects a second spelling %j of an object reference', key => {
    const input = request('Z03', 'VC', 'LOCAL')
    expect(() => parts({ ...input, references: { ...input.references, [key]: 'OTHER' } })).toThrow(/RFF/)
  })

  it.each(['\nTEST', 'TEST\r', 'TEST\u0000'])('rejects controls before normalization for XA and VC, case %#', value => {
    for (const qualifier of ['XA', 'VC']) {
      expect(() => parts(request('Z03', qualifier, value))).toThrow(/RFF/)
    }
  })

  it.each(['AB','ABCD','A B'])('requires three characters for grid area %s', gridArea => {
    const input = message(day)
    expect(() => parts({ ...input, meteringPoint: { ...input.meteringPoint, gridArea } })).toThrow(/RFF/)
    expect(() => parts(request('Z03','Z05',gridArea))).toThrow(/RFF/)
  })
})

describe.each(['2027-03-31', '2027-04-01'])('PRODAT object identity on %s', day => {
  it.each(['li', 'Li', ' LI', 'LI ', 'z05', ' Z05', 'z07', 'L\nI', 'Z\u000005'])('holds noncanonical RFF qualifier %j', qualifier => {
    const input = message(day)
    expect(() => parts({ ...input, references: { ...input.references, [qualifier]: 'ABC' } })).toThrow(/RFF|edifact_character_not_unoc/)
  })
  it.each(['TES', 'ABC'])('prevents dual F260 sources including %s on a single LIN', value => {
    const input = message(day)
    expect(() => parts({ ...input, references: { ...input.references, Z05: value } })).toThrow(/RFF/)
  })
  it('retains the single Z05 reference when there is no competing area on the point', () => {
    const input = message(day)
    const wire = parts({ ...input, meteringPoint: { ...input.meteringPoint, gridArea: null },
      references: { ...input.references, Z05: 'ABC' } })
    expect(prodatReferenceValues('260', wire.segments, wire.una)).toEqual(['ABC'])
  })
  it.each(['R'.repeat(35) + ' ', ' ABC', 'ABC\n', '\tABC'])('never shortens F226 before validating %j', value => {
    const input = message(day)
    expect(() => parts({ ...input, references: { ...input.references, LI: value } })).toThrow(/RFF/)
  })
})


it.each([undefined, null, '  ', ' 2027-04-01 '])('selects one Stockholm day for UNH, F315 and F308 with date %j', referenceDate => {
  vi.useFakeTimers({ toFake: ['Date'] })
  vi.setSystemTime(new Date('2027-03-31T22:15:00Z'))
  const check = vi.spyOn(requirements, 'faltkrav')
  try {
    const input = message('2027-04-01')
    const references = { ...input.references, VC: 'CONTRACT' }
    const wire = parts({ ...input, references, referenceDate })
    const header = wire.segments.find(s => s.tag === 'UNH')?.raw
    expect(header).toContain('PRODAT:D:97A:UN:E2SE7A')
    for (const field of ['315', '308']) {
      expect(check).toHaveBeenCalledWith('PRODAT', 'Z03', field, { at: '2027-04-01' })
    }
  } finally {
    check.mockRestore()
    vi.useRealTimers()
  }
})

it.each([undefined, '27-DDQ-PRODAT', '23-DDQ-PRODAT'])('does not convert gas to electricity with reference %s', ref => {
  const input = message('2027-04-01')
  expect(() => parts({ ...input, applicationReference: ref,
    dependentConditionFacts: { ...input.dependentConditionFacts, market: 'gas' } })).toThrow(/gas/i)
})

it.each([null, ' ', '1'.repeat(36)])('rejects missing or oversized required balance identity %j before production output', edielId => {
  expect(() => parts({ ...message('2027-04-01'), environment: 'production', brp: { edielId } })).toThrow(/balance_responsible/)
})

it('never fills an object from a root BRP', () => {
  const input = message('2027-04-01')
  expect(() => parts({ ...input, environment: 'production',
    objects: [{ ...input, references: { LI: 'LINREF', ANJ: 'AUTH' }, brp: null }],
  })).toThrow(/balance_responsible/)
})

it.each(['2027-03-31','2027-04-01'])('emits one BRP on the first Z04 register on %s', day => {
  const input = message(day)
  const registers = [
    { annualConsumption: '10', meterConstant: '1', meterDigitCount: '6', meterTimeFrame: '111' },
    { annualConsumption: '20', meterConstant: '3', meterDigitCount: '7', meterTimeFrame: '112' },
  ]
  const valid: BuildProdatMessageInput = { ...input, businessCode: 'Z04', references: { LI: 'CASE' }, registers,
    codedAttributes: { Z13: 'Z22' },
    dates: { contractStartDate: '202705010000', observationLength: '15', observationLengthFormat: '806' },
    dependentConditionFacts: { ...input.dependentConditionFacts, meterReadingsSentInUtilts: true, multipleMeterRegisters: true,
      registerObjects: [{ meteringPointId: '735123456789012345', identityAgency: '9', expectedRegisterCount: 2, meterReadingsSentInUtilts: true }] },
  }
  const wire = parts(valid)
  expect(prodatReferenceValues('260', wire.segments, wire.una)).toEqual(['TES'])
  expect(() => parts({ ...valid, references: { LI: 'CASE', Z07: '735999260731000007' } })).toThrow(/F319/)
  expect(() => parts({ ...valid, references: { LI: 'CASE', VC: 'AGREEMENT' } })).toThrow(/F308/)
  expect(wire.segments.filter(s => s.tag === 'LIN' || s.raw.startsWith('NAD+Z02')).map(s => s.tag)).toEqual(['LIN', 'NAD', 'LIN'])
})

it('separates incomplete segment fixtures from complete BRP evidence', () => {
  const input = message('2027-04-01')
  expect(buildProdatMessage({ ...input, brp: undefined }).balancePartyEvidence).toBe('missing')
  expect(buildProdatMessage(input).balancePartyEvidence).toBe('present')
  expect(() => parts({ ...input, brp: undefined, environment: 'unknown' })).toThrow(/balance_responsible/)
})

describe.each(['2027-03-31', '2027-04-01'])('F249 on %s', day => {
  it('keeps test dates separate from unqualified production dates', () => {
    const input = message(day)
    input.dates = { ...input.dates, birthDate: '20000229' }
    expect(buildProdatMessage(input).rawEdifact).toContain("DTM+329:20000229:102'")
    expect(buildProdatMessage({ ...input, environment: 'production' }).rawEdifact).not.toContain('DTM+329')
  })

  it.each([['E', 'E34'], ['F', 'E64'], ['G', 'E32']])('selects F249 for Z06%s by object reason', (subtype, reason) => {
    const result = buildProfiledProdatSegments({
      mode: 'test', generatedAt: new Date(day + 'T12:00:00Z'),
      context: {
        code: 'Z06', bgmReference: 'DOC', transactionReference: 'CASE', senderEdielId: '12345',
        legalSenderId: '12345', receiverEdielId: '54321', meterPointId: 'A', customerId: 'USER',
        customerIdAgency: '89', customerName: 'Example', customerCountry: 'SE', siteAddress: 'Site',
        reasonForTransaction: reason, birthDate: '20000229',
      },
    })
    expect(result.segments).toContain('CAV+' + reason)
    expect(result.segments.includes('DTM+329:20000229:102')).toBe(subtype === 'E')
  })
})

describe('F227 customer date at the NAD boundary', () => {
  it.each(['19000229', '20260230', '00000101', '20260431', '2000-02-29', '20000229X', ' 20000229', '20000229 '])(
    'rejects invalid date identity %s before serialization', id => {
      expect(() => prodatCustomerNadSegment({ customerName: 'Example', customerId: id, customerIdCodeListQualifier: '1', idAgency: '260' }))
        .toThrow('prodat_party_field_invalid')
    },
  )
  it('distinguishes a date from a grid-assigned numeric identifier', () => {
    expect(prodatCustomerNadSegment({ customerName: 'Example', customerId: '20000229', customerIdCodeListQualifier: '1', idAgency: '260' }))
      .toContain('NAD+UD+20000229:1:260')
    expect(prodatCustomerNadSegment({ customerName: 'Example', customerId: '19000229', idAgency: '89' })).toContain('NAD+UD+19000229::89')
  })
})

it.each(['production', undefined] as const)('does not export F249 from a portal snapshot in mode %s', mode => {
  const result = buildProfiledProdatSegments({
    mode, generatedAt: new Date('2027-04-01T12:00:00Z'),
    portalSnapshot: { birthDate: '20000229' },
    context: {
      code: 'Z03', bgmReference: 'DOC', transactionReference: 'CASE', senderEdielId: '12345',
      legalSenderId: '12345', legalReceiverId: '54321', receiverEdielId: '54321', meterPointId: '735999888000000017',
      customerId: 'USER', customerIdAgency: '89', customerName: 'Example', customerCountry: 'SE',
      siteAddress: 'Site', reasonForTransaction: 'Z22', birthDate: '19881231', gridAreaId: 'TES',
      startDate: '2027-06-01', meteringMethod: 'Z03', powerOfAttorneyReference: 'POA', balanceResponsibleId: '11111',
    },
  })
  expect(result.segments).toContain('CAV+Z22')
  expect(result.segments.some(segment => segment.startsWith('DTM+329:'))).toBe(false)
})

it.each([' 20000229', '20000229 ', '19000229', '20000229'])('checks the original F227 snapshot %j', customerId => {
  const render = () => buildProfiledProdatSegments({
    mode: 'test', generatedAt: new Date('2027-04-01T12:00:00Z'),
    portalSnapshot: { customerId, customerIdCodeListQualifier: '1', customerIdAgency: '260' },
    context: {
      code: 'Z03', bgmReference: 'DOC', transactionReference: 'CASE', senderEdielId: '12345',
      legalSenderId: '12345', receiverEdielId: '54321', meterPointId: '735999888000000017',
      customerId: '19991231', customerIdAgency: '260', customerName: 'Example', customerCountry: 'SE',
      reasonForTransaction: 'Z22', gridAreaId: 'TES', startDate: '2027-06-01', meteringMethod: 'Z03',
      powerOfAttorneyReference: 'POA', balanceResponsibleId: '11111',
    },
  }).segments
  if (customerId === '20000229') expect(render().some(segment => segment.startsWith('NAD+UD+20000229:1:260+'))).toBe(true)
  else expect(render).toThrow('prodat_party_field_invalid')
})

describe.each(['2027-03-31', '2027-04-01'])('Z03L mandatory references on %s', day => {
  it.each([['LI', '226'], ['Z05', '260'], ['ANJ', '261']])('requires %s F%s independently per LIN', (key, field) => {
    const first = message(day)
    const second = message(day, '735999260731000007')
    const selected = [first, second].map((item, index) => ({
      ...item, meteringPoint: { ...item.meteringPoint, gridArea: null },
      references: { LI: 'CASE' + index, Z05: 'ABC', ANJ: 'AUTH' + index },
    }))
    for (const value of ['VALID', undefined, null, '   ']) {
      const current = selected[1]
      const references = value === 'VALID' ? current.references : { ...current.references, [key]: value }
      const build = () => buildProdatMessage({ ...first, objects: [selected[0], { ...current, references }],
        dependentConditionFacts: {
          market: 'electricity',
          endUserAddressObjects: selected.flatMap(x => x.dependentConditionFacts?.endUserAddressObjects ?? []),
          invoiceeObjects: selected.flatMap(x => x.dependentConditionFacts?.invoiceeObjects ?? []),
        },
      })
      if (value === 'VALID') expect(build().validation.ok).toBe(true)
      else expect(build).toThrow('RFF+' + key + ' F' + field + ' saknas på objekt 2')
    }
  })
})

describe.each(['2027-03-31', '2027-04-01'])('Z03L from the object reason on %s', day => {
  it.each([undefined, 'LK'])('holds missing F261 with subtype %j and Z22', transactionSubtype => {
    const input = message(day)
    expect(() => parts({ ...input, transactionSubtype, references: { LI: 'LINREF' } }))
      .toThrow('RFF+ANJ F261 saknas på objekt 1')
  })
})
