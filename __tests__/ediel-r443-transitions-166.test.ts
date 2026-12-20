import { expect, it } from 'vitest'
import { reviewMoveIn, reviewDelegation, reviewRenewal, reviewE66Product, reviewManualChange } from '@/lib/ediel/operations/transitions166'

const scope = { companyId:'A', environment:'test', legalPartyId:'DDQ', caseId:'case', objectId:'point' } as const
const event = (reference:string, at = '2027-06-30T22:00:00Z') => ({ ...scope, at, reference })

it('J04 distinguishes ordinary move-in from assignment and requires both agreements and supplier notice', () => {
  const input = { scenario:'ordinary', move:event('move'), networkContract:event('network'), supplyContract:event('supply'), sent:event('sent'), notice:event('notice') } as const
  expect(reviewMoveIn(scope,input)).toEqual({ status:'observed', date:'2027-07-01', message:'Z03LK', canSend:false })
  expect(reviewMoveIn(scope,{ ...input, notice:null })).toMatchObject({ status:'review', message:'Z03LK' })
  for (const patch of [{ networkContract:null },{ supplyContract:null },{ supplyContract:input.networkContract }]) {
    expect(reviewMoveIn(scope,{ ...input,...patch })).toMatchObject({ status:'review', message:null })
  }
  expect(reviewMoveIn(scope,{ ...input,networkContract:event('network','2028-01-01T00:00:00Z') }).status).toBe('held')
  expect(reviewMoveIn(scope,{ ...input,networkContract:event('network','2027-07-01T22:00:00Z') }).status).toBe('held')
  for (const sent of [input.networkContract,input.supplyContract]) {
    expect(reviewMoveIn(scope,{ ...input,sent }).status).toBe('held')
  }
  for (const notice of [input.networkContract,input.supplyContract,input.sent]) {
    expect(reviewMoveIn(scope,{ ...input,notice }).status).toBe('held')
  }
  for (const scenario of ['existingAssignment','balanceLoss'] as const) {
    expect(reviewMoveIn(scope,{ ...input,scenario }).status).toBe('outside')
  }
  expect(reviewMoveIn(scope,{ ...input,move:event('move','2027-06-30T21:59:59Z') }).status).toBe('outside')
  expect(reviewMoveIn(scope,{ ...input,notice:{ ...input.notice,companyId:'B' } }).status).toBe('held')
  expect(reviewMoveIn(scope,{ ...input,notice:event('notice','2027-07-01T22:00:00Z') }).status).toBe('review')
  const early = '2026-04-30T10:00:00Z'
  expect(reviewMoveIn(scope,{ ...input,supplyContract:event('supply',early),sent:event('sent',early) }).status).toBe('review')
  expect(reviewMoveIn(scope,{ ...input,notice:event('notice',early) }).status).toBe('held')
})

it('J12 retains the applicable regulation only on documented transfer and checks later decisions', () => {
  const input = { checked:event('checked'), regulation:'EIFS 2025:1', transfer:'Ei', applicable:true, amendment:'none' } as const
  expect(reviewDelegation(scope,input)).toBe('continue_review')
  for (const patch of [{ transfer:'' },{ applicable:false },{ amendment:'decided' as const },{ amendment:'unknown' as const },{ regulation:'other' }]) {
    expect(reviewDelegation(scope,{ ...input,...patch })).toBe('held')
  }
  expect(reviewDelegation(scope,{ ...input,checked:event('checked','2026-12-31T22:59:59Z') })).toBe('outside')
})

it('C07 keeps overlapping certificate orders in their own cases at the Stockholm deadline', () => {
  function renewal(caseId:string, certificate:string) {
    const own = { ...scope, caseId }
    const input = {
      reviewedAt:'2027-03-20T12:00:00Z', certificate, handler:'user', edition:'T', address:'a@example.org', nextAddress:'a@example.org',
      issued:{ ...own, reference:certificate, at:'2026-01-01T12:00:00Z' },
      expiresAt:'2027-04-01T12:00:00Z',
      opened:{ ...own, reference:caseId, at:'2027-03-17T10:00:00Z' },
      ordered:{ ...own, reference:'order-' + certificate, at:'2027-03-18T22:59:59Z' },
    }
    return { own, input }
  }
  const first = renewal('case-a','cert-a')
  const second = renewal('case-b','cert-b')
  for (const [current,other] of [[first,second],[second,first]] as const) {
    const { own,input } = current
    expect(reviewRenewal(own,input)).toMatchObject({
      status:'install_promptly', certificate:input.certificate, lastOrderDay:'2027-03-18', orderedOn:'2027-03-18',
    })
    expect(reviewRenewal(own,{ ...input, ordered:other.input.ordered })).toEqual({ status:'held' })
    expect(reviewRenewal(own,{ ...input, ordered:{ ...input.ordered, at:'2027-03-18T23:00:00Z' } }))
      .toMatchObject({ status:'escalate', orderedOn:'2027-03-19' })
  }
})

it('C07 separates renewal cases and uses actual expiry across DST without carrying key material', () => {
  const input = { reviewedAt:'2027-03-18T22:59:59Z', issued:event('cert','2026-01-01T12:00:00Z'), expiresAt:'2027-04-01T12:00:00Z',
    opened:event('case','2027-03-17T10:00:00Z'), ordered:event('order','2027-03-18T10:00:00Z'),
    certificate:'cert', handler:'user', edition:'T', address:'a@example.org', nextAddress:'a@example.org', privateKey:'fixture' }
  const plan = reviewRenewal(scope,input)
  expect(plan).toMatchObject({ status:'install_promptly', lastOrderDay:'2027-03-18', orderedOn:'2027-03-18', handler:'user', edition:'T', expiresAt:input.expiresAt })
  expect(plan).not.toHaveProperty('privateKey')
  expect(reviewRenewal(scope,{ ...input,ordered:null,reviewedAt:'2027-03-18T23:00:00Z' }).status).toBe('escalate')
  expect(reviewRenewal(scope,{ ...input,reviewedAt:'2027-03-18T09:59:59.999999Z' }).status).toBe('held')
  expect(reviewRenewal(scope,{ ...input,ordered:null,reviewedAt:'2027-03-17T09:59:59Z' }).status).toBe('held')
  expect(reviewRenewal(scope,{ ...input,reviewedAt:'2027-03-18' }).status).toBe('held')
  expect(reviewRenewal(scope,{ ...input,ordered:null }).status).toBe('order')
  expect(reviewRenewal(scope,{ ...input,reviewedAt:'2027-03-19T11:00:00Z',ordered:event('late','2027-03-19T10:00:00Z') }).status).toBe('escalate')
  expect(reviewRenewal(scope,{ ...input,opened:event('late','2027-03-18T09:00:00Z') }).status).toBe('escalate')
  expect(reviewRenewal(scope,{ ...input,nextAddress:'b@example.org' })).toMatchObject({ status:'new_address_required' })
  expect(reviewRenewal(scope,{ ...input,handler:'' }).status).toBe('held')
  expect(reviewRenewal(scope,{ ...input,issued:{ ...input.issued,reference:'cert2' } }).status).toBe('held')
})

it('E51 prohibits own E66 products requiring excluded F262 or F510 independently of other series', () => {
  for (const product of ['U108Q','UT304Q','UT305Q']) {
    const fields = product === 'U108Q' ? ['262'] : ['262','510']
    expect(reviewE66Product(product,'outbound')).toEqual({ status:'blocked', fields })
    expect(reviewE66Product(product,'inbound')).toEqual({ status:'review_keep_ack', fields })
  }
  expect(reviewE66Product('U1011Q','outbound').status).toBe('continue_checks')
  expect(reviewE66Product('unknown','outbound').status).toBe('held')
})

it('G24 binds a new manual control to one documented rule edition and profile before review', () => {
  const input = { recorded:event('change'), source:'document', rule:'B.Q22', profile:'Z03LK', edition:'P27',
    from:'2027-07-01', through:'2027-12-31', control:'new-control' }
  const check = (patch:Partial<typeof input>) => reviewManualChange(scope,'B.Q22','Z03LK','2027-07-01',{ ...input,...patch })
  expect(check({})).toBe('ready_for_review')
  for (const patch of [{ profile:'Z03L' },{ source:'' },{ edition:'' },{ rule:'B.Q3' },{ control:'' },
    { from:'2027-07-02' },{ through:'2027-06-30' },{ recorded:event('change','2027-07-01T22:00:00Z') }]) {
    expect(check(patch)).toBe('held')
  }
})
