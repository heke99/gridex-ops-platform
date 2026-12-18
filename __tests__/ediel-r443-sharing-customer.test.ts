import { escapeEdifactValue } from '@/lib/ediel/core/edifactSerializer'
import { buildProdatDateSegments } from '@/lib/ediel/prodat/render/dateSegments'
import { prodatDateValue } from '@/lib/ediel/prodat/prodatDateFields'
import { tokenizeEdifact } from '@/lib/ediel/core/edifactTokenizer'
import { prodatPartySegment } from '@/lib/ediel/prodat/render/segments'
import { prodatPartyValue } from '@/lib/ediel/prodat/prodatPartyFields'
import { prodatReferenceValues } from '@/lib/ediel/prodat/prodatReferenceFields'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { prepareCustomerMasterdataSource } from '@/lib/ediel/production/customerMasterdataSource'
import { prepareSharingCustomerSource, reviewSharingCustomer, reviewSharingDocument, type SharingCustomerScope, type SharingDocument } from '@/lib/ediel/energySharing/customerReview'

const rpc = vi.hoisted(() => vi.fn())
const archive = vi.hoisted(() => ({ actor: vi.fn(), read: vi.fn(), patch: {} as Record<string, unknown> }))
vi.mock('@/lib/ediel/services/authorization', () => ({ assertEdielTenantActor: archive.actor }))
vi.mock('@/lib/supabase/service', () => ({ supabaseService: { rpc, from: (table: string) => {
  const filters: Record<string, unknown> = {}
  const query = {
    select: () => query,
    eq: (key: string, value: unknown) => { filters[key] = value; return query },
    is: (key: string, value: unknown) => { filters[key] = value; return query },
    maybeSingle: async () => {
      const response = archive.read(table, filters)
      if (response) return response
      return { error: null, data: { ...filters, id: uuid(45), updated_at: at, status: 'active', start_date: '2027-04-01', end_date: null,
        ediel_metering_point_id: filters.normalized_metering_point_id, ...archive.patch } }
    },
  }
  return query
} } }))
const uuid = (n: number) => '00000000-0000-4000-8000-' + String(n).padStart(12, '0')
const at = '2027-03-31T22:00:00Z'
const customer = { actorUserId: uuid(3), companyId: uuid(1), customerId: uuid(2), environment: 'test' as const }
const evidence = { role: 'DGI', partyAndMandateVerified: true, communicationVerified: true,
  permissionBasisVerified: true, endUserVerified: true, disclosureAllowed: true, personalIdAgreed: false,
  source: 'verified-case', sourceContextId: uuid(4), sourceDigest: 'a'.repeat(64) }
const allowed = { status: 'matches', canSend: false, grantAccess: false, externalCode: null }
const held = { ...allowed, status: 'investigate' }
const org = 'NAD+UD+5560362138:SE1:260++Exempel?+Test???? AB+++++SE'
const person = 'NAD+UD+196011112775:SE2:260++Test:Anna+++++FI'

async function source(individual = false, change = {}, customerId = customer.customerId, actorUserId = customer.actorUserId, generic = false, point = '735123456789012345') {
  rpc.mockResolvedValueOnce({ error: null, data: {
    status: 'authorized', companyId: customer.companyId, environment: customer.environment, customerId, asOf: at, sourceKind: 'registered_customer_address',
    sourceReference: 'test', sourceContextId: uuid(4), sourceDigest: evidence.sourceDigest,
    customerIdentity: { id: individual ? '196011112775' : '5560362138', qualifier: individual ? 'SE2' : 'SE1', agency: '260' },
    endUserMasterdata: { nameParts: individual ? ['Test', 'Anna'] : ['Exempel+Test?? AB'],
      streetParts: ['Synthetic Street 1'], city: 'Test City', postalCode: '12345', country: individual ? 'FI' : 'SE' },
    ...change,
  } })
  const input = { ...customer, customerId, actorUserId, asOf: at, point }
  return generic ? prepareCustomerMasterdataSource(input) : prepareSharingCustomerSource(input)
}
beforeEach(() => {
  rpc.mockReset()
  archive.actor.mockReset()
  archive.read.mockReset()
  archive.patch = {}
})

describe.each(['Z13S', 'Z18S'] as const)('%s restricted UD review', profile => {
  const scope: SharingCustomerScope = { ...customer, at, profile, principal: '12345', counterpart: '54321',
    point: '735123456789012345', reference: 'LI1' }
  const proof = { ...evidence, scope: { ...scope } }
  it('checks point scope before requesting customer details', async () => {
    expect(await source()).toBeTruthy()
    expect(archive.actor).toHaveBeenCalledWith({ companyId: customer.companyId, actorUserId: customer.actorUserId, permission: 'metering.read' })
    expect(archive.read).toHaveBeenCalledWith('metering_points', {
      company_id: customer.companyId, customer_id: customer.customerId, normalized_metering_point_id: scope.point,
      is_test_data: true, archived_at: null, closed_at: null,
    })
    expect(archive.read.mock.invocationCallOrder[0]).toBeLessThan(rpc.mock.invocationCallOrder[0])
  })
  it.each([{ customer_id: uuid(7) }, { company_id: uuid(8) }, { is_test_data: false },
    { normalized_metering_point_id: 'other' }, { ediel_metering_point_id: 'other' }, { status: 'closed' },
    { closed_at: at }, { archived_at: at }, { start_date: null }, { start_date: '2027-04-02' },
    { end_date: '2027-03-31' }, { start_date: '2027-02-29' }])('holds incompatible point %j before customer RPC', async patch => {
    archive.patch = patch
    expect(await source()).toBeNull()
    expect(rpc).not.toHaveBeenCalled()
  })
  it.each([{ customer_id: uuid(7) }, { id: uuid(46) }, { updated_at: '2027-03-31T22:00:00.000001Z' },
    { status: 'connected' }, { archived_at: at }])('holds a point changed during preparation %j', async patch => {
    archive.read.mockReturnValueOnce(undefined).mockImplementationOnce(() => { archive.patch = patch })
    expect(await source()).toBeNull()
    expect(rpc).toHaveBeenCalledTimes(1)
    expect(archive.read.mock.invocationCallOrder[1]).toBeGreaterThan(rpc.mock.invocationCallOrder[0])
  })
  it('holds a revoked meter read during preparation', async () => {
    archive.actor.mockResolvedValueOnce(undefined).mockRejectedValueOnce(Error('revoked'))
    expect(await source()).toBeNull()
    expect(rpc).toHaveBeenCalledTimes(1)
    expect(archive.read).toHaveBeenCalledTimes(1)
  })
  it('holds a returned multiple-row error before customer RPC', async () => {
    archive.read.mockReturnValueOnce({ data: null, error: { message: 'multiple rows' } })
    expect(await source()).toBeNull()
    expect(rpc).not.toHaveBeenCalled()
  })
  it('holds an uncertain end day at Stockholm midnight', async () => {
    archive.patch = { end_date: '2027-04-01' }
    expect(await source()).toBeNull()
    expect(rpc).not.toHaveBeenCalled()
  })
  it('accepts an inventory period covering the entire review day', async () => {
    archive.patch = { end_date: '2027-04-02' }
    expect(await source()).toBeTruthy()
  })
  it('holds ambiguous point lookup without requesting personal data', async () => {
    archive.read.mockImplementationOnce(() => { throw Error('multiple rows') })
    expect(await source()).toBeNull()
    expect(rpc).not.toHaveBeenCalled()
  })
  it('holds a denied meter read before looking up a point', async () => {
    archive.actor.mockRejectedValueOnce(Error('denied'))
    expect(await source()).toBeNull()
    expect(archive.read).not.toHaveBeenCalled()
    expect(rpc).not.toHaveBeenCalled()
  })
  it('rejects invalid actor input before requesting personal data', async () => {
    expect(await prepareSharingCustomerSource({ ...customer, point: scope.point, asOf: at, actorUserId: ' ' })).toBeNull()
    expect(rpc).not.toHaveBeenCalled()
  })
  it('binds the actor sent to the RPC even when the caller changes it during preparation', async () => {
    const original = await source()
    rpc.mockResolvedValueOnce({ data: { ...original }, error: null })
    const input = { ...customer, point: scope.point, asOf: at }
    const pending = prepareSharingCustomerSource(input)
    input.actorUserId = uuid(87)
    const projection = await pending
    expect(rpc).toHaveBeenLastCalledWith('ediel_prepare_customer_masterdata_v1',
      expect.objectContaining({ p_actor_user_id: scope.actorUserId }))
    expect(reviewSharingCustomer(scope, org, proof, projection)).toEqual(allowed)
    const changed = { ...scope, actorUserId: input.actorUserId }
    expect(reviewSharingCustomer(changed, org, { ...proof, scope: changed }, projection)).toEqual(held)
    expect(projection).not.toHaveProperty('actorUserId')
  })
  it('keeps the original actor if a source object is reused for another actor', async () => {
    const original = await source()
    rpc.mockResolvedValueOnce({ data: original, error: null })
    expect(await prepareSharingCustomerSource({ ...customer, point: scope.point, actorUserId: uuid(87), asOf: at })).toBeNull()
    expect(reviewSharingCustomer(scope, org, proof, original)).toEqual(allowed)
  })
  it('does not rebind a returned projection to a new point', async () => {
    const original = await source()
    rpc.mockResolvedValueOnce({ data: original, error: null })
    expect(await prepareSharingCustomerSource({ ...customer, asOf: at, point: '735123456789012346' })).toBeNull()
    expect(reviewSharingCustomer(scope, org, proof, original)).toEqual(allowed)
  })
  it('holds a different point even if both proposed scopes agree', async () => {
    const changed = { ...scope, point: '735123456789012346' }
    expect(reviewSharingCustomer(changed, org, { ...proof, scope: changed }, await source())).toEqual(held)
  })
  it('holds a shifted receipt even if both scopes adopt its microsecond', async () => {
    const changed = { ...scope, at: '2027-03-31T22:00:00.000001Z' }
    const projection = await source(false, { asOf: changed.at })
    expect(reviewSharingCustomer(changed, org, { ...proof, scope: changed }, projection)).toEqual(held)
  })
  it('matches only the qualified customer without exposing address details', async () => {
    const projection = await source()
    expect(reviewSharingCustomer(scope, org, proof, projection)).toEqual(allowed)
    expect(reviewSharingCustomer(scope, org, proof, { ...projection })).toEqual(held)
    expect(reviewSharingCustomer(scope, org, null, projection)).toEqual(held)
    expect(rpc).toHaveBeenCalledTimes(1)
  })
  it.each(Object.keys(scope))('requires the same %s', async key => {
    const other = { ...scope, [key]: 'other' }
    expect(reviewSharingCustomer(scope, org, { ...proof, scope: other }, await source())).toEqual(held)
  })
  it.each(['companyId', 'customerId', 'environment', 'at'])('binds source %s separately', async key => {
    const other = { ...scope, [key]: key === 'environment' ? 'production' : key === 'at' ? '2027-04-02T00:00:00Z' : uuid(7) }
    expect(reviewSharingCustomer(other, org, { ...proof, scope: other }, await source())).toEqual(held)
  })
  it.each(['partyAndMandateVerified', 'communicationVerified', 'permissionBasisVerified', 'endUserVerified',
    'disclosureAllowed', 'source', 'sourceDigest', 'sourceContextId', 'role'])('checks %s', async key => {
    expect(reviewSharingCustomer(scope, org, { ...proof, [key]: false }, await source())).toEqual(held)
  })
  it.each([
    org.replace('UD', 'IV'), org + "'" + org, org.replace('SE1', 'SE2'), org.replace('260', '89'),
    org.replace('5560362138', '5560362139'), org.replace('AB', 'XX'), org.replace('+++++', '+Street++++'),
    org.replace('+++++', '++City+++'), org.replace('+++++', '++++12345+'), org.slice(0, -2), org.slice(0, -2) + 'FI',
  ])('holds discrepant UD sample %#', async segment => {
    expect(reviewSharingCustomer(scope, segment, proof, await source())).toEqual(held)
  })
  it('checks personal identity agreement separately and compares both names', async () => {
    const projection = await source(true)
    const agreed = { ...proof, personalIdAgreed: true }
    expect(reviewSharingCustomer(scope, person, proof, projection)).toEqual(held)
    expect(reviewSharingCustomer(scope, person, agreed, projection)).toEqual(allowed)
    expect(reviewSharingCustomer(scope, person.replace('Test:Anna', 'Anna:Test'), agreed, projection)).toEqual(allowed)
    expect(reviewSharingCustomer(scope, person.replace(':Anna', ''), agreed, projection)).toEqual(held)
  })
  it('preserves microseconds and accepts the same instant in a different zone', async () => {
    const different = await source(false, { asOf: '2027-03-31T22:00:00.000001Z' })
    expect(reviewSharingCustomer(scope, org, proof, different)).toEqual(held)
    const same = await source(false, { asOf: '2027-04-01T00:00:00+02:00' })
    expect(reviewSharingCustomer(scope, org, proof, same)).toEqual(allowed)
  })
  it.each(['ZZ', 'XX', 'EU', 'UK', 'AN', 'SU'])('holds unassigned or withdrawn country %s even when both inputs agree', async country => {
    const projection = await source(false, { endUserMasterdata: { nameParts: ['Test AB'], streetParts: ['Street'],
      postalCode: '12345', city: 'Test City', country } })
    expect(reviewSharingCustomer(scope, 'NAD+UD+5560362138:SE1:260++Test AB+++++' + country, proof, projection)).toEqual(held)
  })
  it('holds a matching source with invalid checksum', async () => {
    const projection = await source(false, { customerIdentity: { id: '5560362139', qualifier: 'SE1', agency: '260' } })
    expect(reviewSharingCustomer(scope, org.replace('2138', '2139'), proof, projection)).toEqual(held)
  })
})

describe.each(['Z13S', 'Z18S'] as const)('%s document review', profile => {
  async function example(): Promise<SharingDocument> {
    const principal = '12345', counterpart = '54321', documentId = 'M1'
    const lines: SharingDocument['lines'][number][] = []
    const fields: SharingDocument['fields'][number][] = []
    for (const index of [1, 2]) {
      const point = '73512345678901234' + index, reference = 'R' + index
      const scope = { ...customer, customerId: uuid(10 + index), principal, counterpart, profile, point, reference, at }
      const individual = index === 2
      const context = { sourceContextId: uuid(4 + index), sourceDigest: String(index).repeat(64) }
      const projection = await source(individual, context, scope.customerId, customer.actorUserId, false, point)
      lines.push({
        projection,
        customer: { ...evidence, ...context, scope, personalIdAgreed: individual },
        transaction: {
          ...context, documentId, actorUserId: customer.actorUserId, customerId: scope.customerId,
          scope: { tenant: customer.companyId, principal, counterpart, point, reference, environment: 'test' },
          profile, at, edition: 'P27', role: 'DGI', source: 'original-' + index, original: 'Z13S',
          purpose: 'energy_sharing', quarter: true, partyAndMandateVerified: true, communicationVerified: true,
          permissionBasisVerified: true, direction: 'E17', agreement: 'A' + index, grid: 'AAA',
          schedule: { frequency: 'W', product: '8716867000030' }, permission: 'P' + index,
          customerKind: individual ? 'individual' : 'legal_entity', customerPurpose: individual ? 'B71' : null,
          requested: '202704010000', fixedEnd: null, relationStart: '202704010000', decisionTime: '202704010000',
          termination: { reason: 'B79', time: '202705010000', status: 'A75' },
        },
      })
      fields.push({
        311: '23-DGI-PRODAT', 312: 'E2SE7A', 202: profile.slice(0, 3), 203: documentId,
        204: '9', 205: '202703312300', 206: '1', 313: 'AB', 314: String(index),
        207: principal, 208: counterpart, 226: reference, 223: 'S19', Elanvändare: individual ? person : org,
        ...(profile === 'Z13S'
          ? { 217: 'Z04', 222: 'W', 261: 'A' + index, 302: '202704010000', 506: '8716867000030', 513: 'E17',
              ...(individual ? { 323: 'B71' } : {}) }
          : { 209: point, 260: 'AAA', 324: 'B79', 325: 'P' + index, 327: '202705010000' }),
      })
    }
    return { actorUserId: customer.actorUserId, companyId: customer.companyId, environment: 'test', principal, counterpart, profile, documentId,
      at, createdAt: at, messageFunction: '9', fields, lines }
  }

  it.each(['document', 'transaction', 'customer', 'projection', 'generic', 'absent'])(
    'holds a mismatched actor on %s without granting any rights', async change => {
      const doc = await example()
      const line = doc.lines[1]
      const other = uuid(87)
      if (change === 'document') doc.actorUserId = other
      if (change === 'transaction') line.transaction.actorUserId = other
      if (change === 'customer') line.customer.scope.actorUserId = other
      if (change === 'absent') {
        doc.actorUserId = ''
        for (const item of doc.lines) item.transaction.actorUserId = item.customer.scope.actorUserId = ''
      }
      if (change === 'projection' || change === 'generic') {
        const { customerId, sourceContextId, sourceDigest } = line.transaction
        line.projection = await source(true, { sourceContextId, sourceDigest }, customerId,
          change === 'projection' ? other : customer.actorUserId, change === 'generic', line.transaction.scope.point)
      }
      expect(reviewSharingDocument(doc)).toEqual(held)
    })
  it('holds duplicate F226 across distinct cases even when both proofs repeat the reference', async () => {
    const doc = await example()
    const { transaction, customer } = doc.lines[1]
    doc.fields[1][226] = transaction.scope.reference = customer.scope.reference = 'R1'
    expect(reviewSharingDocument(doc)).toEqual(held)
  })
  it('holds a second UD group submitted under an internal register alias', async () => {
    const doc = await example()
    Object.assign(doc.fields[1], { END_USER_GROUP: org })
    expect(reviewSharingDocument(doc)).toEqual(held)
  })
  // P27 pp. 44, 50, 80. Only date and reference fragments, never a sendable envelope.
  if (profile === 'Z13S') it.each([205, 206, 302, 321, 261, 226])(
    'round-trips F%s and holds a mismatched second case', async field => {
      const doc = await example()
      const { transaction, customer } = doc.lines[1]
      transaction.fixedEnd = '202705010000'
      transaction.requested = '202704020000'
      transaction.agreement = 'A+2:ref?'
      transaction.scope.reference = customer.scope.reference = 'R+2:ref?'
      const fields = doc.lines.map(({ transaction: proof }, index) => {
        const { header, line } = buildProdatDateSegments('Z13', 'S', {
          reportStartDate: proof.requested, reportEndDate: proof.fixedEnd,
        }, new Date(doc.createdAt))
        expect(header).toEqual(['DTM+137:202703312300:203', 'DTM+ZZZ:1:805'])
        expect(line).toEqual(index === 0 ? ['DTM+90:202704010000:203']
          : ['DTM+90:202704020000:203', 'DTM+91:202705010000:203'])
        const parts = [...header, 'LIN+' + (index + 1), ...line,
          'RFF+ANJ:' + escapeEdifactValue(proof.agreement), 'RFF+LI:' + escapeEdifactValue(proof.scope.reference)]
        const { segments, una } = tokenizeEdifact(parts.join("'") + "'")
        const row = { ...doc.fields[index] }
        for (const key of [205, 206, 302, 321]) {
          const value = prodatDateValue(String(key), segments, una)
          if (key === 321 && index === 0) expect(value).toBeNull()
          else row[key] = value ?? ''
        }
        for (const key of [261, 226]) {
          const values = prodatReferenceValues(String(key), segments, una)
          expect(values).toHaveLength(1)
          row[key] = values[0]
        }
        return row
      })
      expect(reviewSharingDocument({ ...doc, fields })).toEqual(allowed)
      if (field === 321) delete fields[1][321]
      else if (field === 205) fields[1][205] = '202703312259'
      else fields[1][field] = field === 206 ? '2' : fields[0][field]
      expect(reviewSharingDocument({ ...doc, fields })).toEqual(held)
    })
  it.each(['21660', '22222'])('keeps transport %s separate from F207/F208 and checks F226 per LIN', async transport => {
    const doc = await example()
    const first = doc.lines[0]
    const reference = 'R'.repeat(29) + 'A+B:1?'
    first.transaction.scope.reference = first.customer.scope.reference = reference
    const raw = [
      'UNB+UNOC:3+' + transport + ':ZZ+33333:ZZ+270401:0000+I1++23-DGI-PRODAT',
      'UNH+1+PRODAT:D:97A:UN:E2SE7A', 'BGM+' + profile.slice(0, 3) + '+M1+9+AB',
      prodatPartySegment('FR', '12345'), prodatPartySegment('DO', '54321'),
      'LIN+1', 'RFF+LI:' + 'R'.repeat(29) + 'A?+B?:1??', 'LIN+2', 'RFF+LI:R2',
      'UNT+9+1', 'UNZ+1+I1',
    ].join("'") + "'"
    const { segments, una } = tokenizeEdifact(raw)
    const sender = prodatPartyValue('207', segments, una)
    const recipient = prodatPartyValue('208', segments, una)
    const references = prodatReferenceValues('226', segments, una)
    expect([sender, recipient]).toEqual(['12345', '54321'])
    expect(references).toEqual([reference, 'R2'])
    const fields = doc.fields.map((row, i) => ({ ...row, 207: sender!, 208: recipient!, 226: references[i] }))
    expect(reviewSharingDocument({ ...doc, fields })).toEqual(allowed)
    for (const patch of [{ 207: transport }, { 208: '33333' }, { 226: references[1] }]) {
      expect(reviewSharingDocument({ ...doc, fields: [{ ...fields[0], ...patch }, fields[1]] })).toEqual(held)
    }
  })
  // Matching signed and proposed identifiers still have to survive EDIFACT serialization.
  it.each([203, 207, 208, 226, ...(profile === 'Z13S' ? [261] : [209, 260, 325])])(
    'holds F%s with embedded controls even if both sources agree', async field => {
      const doc = await example()
      const value = 'A\nB'
      for (const [i, line] of doc.lines.entries()) {
        const { transaction, customer } = line
        doc.fields[i][field] = value
        if (field === 203) doc.documentId = transaction.documentId = value
        if (field === 207) doc.principal = transaction.scope.principal = customer.scope.principal = value
        if (field === 208) doc.counterpart = transaction.scope.counterpart = customer.scope.counterpart = value
        if (field === 209) transaction.scope.point = customer.scope.point = value
        if (field === 226) transaction.scope.reference = customer.scope.reference = value
        if (field === 260) transaction.grid = value
        if (field === 261) transaction.agreement = value
        if (field === 325) transaction.permission = value
      }
      expect(reviewSharingDocument(doc)).toEqual(held)
    })
  it.each([207, 208])('holds padded F%s before a party serializer could silently trim it', async field => {
    const doc = await example()
    const key = field === 207 ? 'principal' : 'counterpart'
    doc[key] += ' '
    for (const [i, line] of doc.lines.entries()) {
      doc.fields[i][field] = line.transaction.scope[key] = line.customer.scope[key] = doc[key]
    }
    expect(reviewSharingDocument(doc)).toEqual(held)
  })
  it.each([35, 36])('counts decoded F226 including EDIFACT separators at length %s', async length => {
    const doc = await example()
    const value = 'R'.repeat(length - 6) + 'A+B:1?'
    const line = doc.lines[1]
    doc.fields[1][226] = line.transaction.scope.reference = line.customer.scope.reference = value
    expect(reviewSharingDocument(doc)).toEqual(length === 35 ? allowed : held)
  })
  if (profile === 'Z18S') it('holds a three-character grid area containing whitespace', async () => {
    const doc = await example()
    doc.fields[1][260] = doc.lines[1].transaction.grid = 'A B'
    expect(reviewSharingDocument(doc)).toEqual(held)
  })
  it('uses the Swedish edition date and fixed UTC+1 document minute for both objects', async () => {
    const doc = await example()
    expect(reviewSharingDocument(doc)).toEqual(allowed)
    expect(rpc).toHaveBeenCalledTimes(2)
  })
  it.each([202, 203, 204, 205, 206, 207, 208, 223, 226, 311, 312, 313, 314, 'Elanvändare'] as const)(
    'holds missing field %s in the second row', async key => {
      const doc = await example()
      delete doc.fields[1][key]
      expect(reviewSharingDocument(doc)).toEqual(held)
    })
  it.each([{ 205: '202704010000' }, { 206: '2' }, { 207: '21660' }, { 208: '21660' }, { 311: '23-DDQ-PRODAT' },
    { 312: 'E2SE6A' }, { 313: 'NA' }, { 314: '1' }, { 314: '3' }, { 226: 'R1' }, { 203: 'M2' },
    { 227: 'other' }, { 228: 'other' }, { 316: 'SE' }, { 301: 'unverified' }, { 204: '5' }])(
    'holds conflicting or unverified data %j', async patch => {
      const doc = await example()
      Object.assign(doc.fields[1], patch)
      expect(reviewSharingDocument(doc)).toEqual(held)
    })
  it.each(profile === 'Z13S' ? [217, 222, 261, 302, 323, 506, 513] : [209, 260, 324, 325, 327])(
    'checks profile field %s in the second row before matching the document', async field => {
      const doc = await example()
      delete doc.fields[1][field]
      expect(reviewSharingDocument(doc)).toEqual(held)
    })
  it.each(['sourceContextId', 'sourceDigest', 'customerId', 'documentId', 'profile', 'at', 'role'])(
    'holds independent transaction evidence mismatch %s', async key => {
      const doc = await example()
      Object.assign(doc.lines[1].transaction, { [key]: 'other' })
      expect(reviewSharingDocument(doc)).toEqual(held)
    })
  it.each(['tenant', 'principal', 'counterpart', 'point', 'reference', 'environment'])(
    'binds each transaction scope key %s', async key => {
      const doc = await example()
      Object.assign(doc.lines[1].transaction.scope, { [key]: 'other' })
      expect(reviewSharingDocument(doc)).toEqual(held)
    })
  it('allows absent F204 or a supported replacement only when backed by the document', async () => {
    const doc = await example()
    for (const row of doc.fields) delete row[204]
    const { messageFunction, ...withoutFunction } = doc
    expect(messageFunction).toBe('9')
    expect(reviewSharingDocument(withoutFunction)).toEqual(allowed)
    for (const row of doc.fields) row[204] = '5'
    expect(reviewSharingDocument({ ...doc, messageFunction: '5' })).toEqual(allowed)
  })
  it('accepts 999 SG8 groups and holds the 1000th even though F314 allows six digits', async () => {
    const doc = await example()
    const original = doc.lines[0]
    const lines = []
    for (let index = 0; index < 1000; index++) {
      const point = '73512345678901' + String(index + 1).padStart(4, '0')
      const reference = 'R' + (index + 1)
      const { sourceContextId, sourceDigest, customerId } = original.transaction
      lines.push({
        projection: await source(false, { sourceContextId, sourceDigest }, customerId, customer.actorUserId, false, point),
        transaction: { ...original.transaction, scope: { ...original.transaction.scope, point, reference } },
        customer: { ...original.customer, scope: { ...original.customer.scope, point, reference } },
      })
    }
    const fields = lines.map(({ transaction }, index) => ({
      ...doc.fields[0], 314: String(index + 1), 226: transaction.scope.reference,
      ...(profile === 'Z18S' ? { 209: transaction.scope.point } : {}),
    }))
    expect(reviewSharingDocument({ ...doc, lines: lines.slice(0, 999), fields: fields.slice(0, 999) })).toEqual(allowed)
    expect(reviewSharingDocument({ ...doc, lines, fields })).toEqual(held)
  })
  it('binds F321 or F326 to its independently recorded time when present', async () => {
    const doc = await example()
    if (profile === 'Z13S') {
      doc.fields[1][321] = '202705010000'
      expect(reviewSharingDocument(doc)).toEqual(held)
      doc.lines[1].transaction.fixedEnd = '202705010000'
    } else {
      doc.fields[1][326] = '202704010001'
      expect(reviewSharingDocument(doc)).toEqual(held)
      doc.fields[1][326] = '202704010000'
    }
    expect(reviewSharingDocument(doc)).toEqual(allowed)
  })
  it('holds a missing line, a different document, or a customer transferred from another point', async () => {
    const doc = await example()
    expect(reviewSharingDocument({ ...doc, fields: doc.fields.slice(0, 1) })).toEqual(held)
    expect(reviewSharingDocument({ ...doc, fields: [], lines: [] })).toEqual(held)
    expect(reviewSharingDocument({ ...doc, companyId: uuid(55) })).toEqual(held)
    expect(reviewSharingDocument({ ...doc, createdAt: '2027-03-31T22:00:01Z' })).toEqual(held)
    expect(reviewSharingDocument({ ...doc, documentId: 'other' })).toEqual(held)
    const [first, second] = doc.lines
    doc.fields[1].Elanvändare = doc.fields[0].Elanvändare
    expect(reviewSharingDocument({ ...doc, lines: [first, { ...second, customer: first.customer, projection: first.projection }] })).toEqual(held)
    expect(reviewSharingDocument({ ...doc, lines: [first, { ...second, projection: first.projection,
      customer: { ...first.customer, scope: second.customer.scope } }] })).toEqual(held)
  })
  it('requires an independently matching purpose and customer classification', async () => {
    const doc = await example()
    doc.lines[1].transaction.customerKind = 'legal_entity'
    doc.lines[1].transaction.customerPurpose = null
    delete doc.fields[1][323]
    expect(reviewSharingDocument(doc)).toEqual(held)
  })
  it('stops on missing profile permission even when the independent UD fragment matches', async () => {
    const doc = await example()
    doc.lines[0].transaction.permissionBasisVerified = false
    expect(reviewSharingDocument(doc)).toEqual(held)
  })
})
