// r443: D43.1, D43.5, R21 (R44.3 rad 145, 149, 298)
// Granskning av delivery2, punkt 2: sändningskontrollen (validateRulebookMessageWithRegistry och den
// kanoniska meddelandepolicyn) får bolagets eget aktiveringsbevis, läst ur bolagets lagrade post med
// bolags- och miljöfilter, aldrig ur anroparens indata. Utan bevis, med annat bolags bevis, före
// 2027-04-01 00:00 svensk tid eller med återkallat bevis förblir S19 stängt.
import { beforeEach, describe, expect, it, vi } from 'vitest'

type Filter = [string, string, unknown]
const io = vi.hoisted(() => ({ rows: [] as Record<string, unknown>[], reads: [] as Array<{ table: string, filters: Array<[string, string, unknown]> }> }))
vi.mock('@/lib/supabase/service', () => {
  const builder = (table: string) => {
    const filters: Filter[] = []
    const result = () => {
      io.reads.push({ table, filters })
      if (table !== 'ediel_energy_sharing_s_activations') return { data: [], error: null }
      return { data: io.rows.filter(row => filters.every(([op, column, value]) =>
        op === 'eq' ? row[column] === value : op === 'is' ? row[column] === value : true)), error: null }
    }
    const chain: Record<string, unknown> = {}
    for (const method of ['select', 'order', 'limit', 'in', 'neq', 'gt', 'lt', 'gte', 'lte', 'not', 'or', 'match', 'filter'])
      chain[method] = () => chain
    chain.eq = (column: string, value: unknown) => { filters.push(['eq', column, value]); return chain }
    chain.is = (column: string, value: unknown) => { filters.push(['is', column, value]); return chain }
    chain.maybeSingle = async () => ({ data: null, error: null })
    chain.single = async () => ({ data: null, error: null })
    chain.then = (resolve: (value: unknown) => unknown, reject?: (error: unknown) => unknown) => Promise.resolve(result()).then(resolve, reject)
    return chain
  }
  return { supabaseService: { from: (table: string) => builder(table), rpc: async () => ({ data: null, error: null }) } }
})

import { renderSModeProdat, type SModeRenderInput } from '@/lib/ediel/energySharing/sModeRender'
import { validateRulebookMessageWithRegistry } from '@/lib/ediel/rulebook/validator'
import { resolveCanonicalMessagePolicy } from '@/lib/ediel/core/messagePolicy'
import { companyEnergySharingActivationFromRows } from '@/lib/ediel/energySharing/companyActivation'
import { resolveSwedishProdatCustomerIdentity } from '@/lib/ediel/prodat/customerIdentity'
import type { EdielCapabilityActivation } from '@/lib/ediel/core/futureCapabilityPolicy'
import type { EdielMessageRow } from '@/lib/ediel/types'

const A = '00000000-0000-4000-8000-0000000000a1', B = '00000000-0000-4000-8000-0000000000b2'
const BEFORE = '2027-03-31T21:59:59Z', MIDNIGHT = '2027-03-31T22:00:00Z', AFTER = '2027-04-02T08:00:00Z'
const row = (over: Record<string, unknown> = {}) => ({ id: 'act-a', company_id: A, environment: 'test', revoked_at: null, effective_from: '2027-04-01',
  dgi_ediel_id: '21660', role: 'DGI', purpose: 'energy_sharing', quarter_metering_ref: 'syntetisk-kvart', tested_families: ['PRODAT', 'APERAK'],
  tested_messages: ['Z13', 'Z14', 'Z15', 'Z18'], edition: 'P27', tested_association_code: 'E2SE7A', ...over })
const renderActivation: EdielCapabilityActivation = companyEnergySharingActivationFromRows([row() as never], { companyId: A, environment: 'test' }, '2027-04-02')
const customer = { ...resolveSwedishProdatCustomerIdentity({ org_number: '5560360793' }), name: 'Syntetisk Kund AB', country: 'SE' } as SModeRenderInput['customer']
const Z18S = { 207: '21660', 208: '54321', 209: '735999999999999001', 223: 'S19', 226: 'OWN-Z18S-LI', 260: 'TES',
  324: 'B77', 325: 'PERMISSION-1', 327: '202706010000' } as Record<string, string>
const raw = renderSModeProdat({ code: 'Z18', fields: Z18S, customer, route: { senderEdielId: '21660', receiverEdielId: '54321' },
  documentReference: 'OWN-DOC', interchangeReference: 'OWN-UNB', messageReference: '1', environment: 'test',
  generatedAt: new Date(AFTER), activation: renderActivation }).raw

const message = (company = A, at = AFTER): EdielMessageRow => ({
  id: '00000000-0000-4000-8000-0000000000e1', company_id: company, environment: 'test', direction: 'outbound', message_family: 'PRODAT',
  message_code: 'Z18', message_standard: 'edifact', raw_payload: raw, parsed_payload: { requestedCapability: 'energy_sharing' },
  application_reference: '23-DGI-PRODAT', status: 'prepared', created_at: at, validation_report: {},
} as unknown as EdielMessageRow)

const validate = (msg: EdielMessageRow, at: string, extra: Record<string, unknown> = {}) => validateRulebookMessageWithRegistry({
  family: 'PRODAT', code: 'Z18', rawPayload: msg.raw_payload, parsedPayload: msg.parsed_payload, mode: 'send', direction: 'outbound',
  environment: 'test', companyId: msg.company_id, messageRow: msg, admissionAt: at, applicationReference: '23-DGI-PRODAT', ...extra,
} as never)
const held = (result: { issues: Array<{ code: string, description: string }> }) =>
  result.issues.some(issue => /activation|EDIEL_ENERGY_SHARING_HELD|TRANSACTION_REASON/.test(`${issue.code} ${issue.description}`))

beforeEach(() => { io.rows = []; io.reads = [] })

describe('S-läge i sändningskontrollen: bolagets eget bevis', { timeout: 30_000 }, () => {
  it('Z18S 2 april öppnas med bolagets bevis och läses med bolags- och miljöfilter', async () => {
    io.rows = [row()]
    const result = await validate(message(), AFTER)
    expect(held(result), JSON.stringify(result.issues)).toBe(false)
    const read = io.reads.find(entry => entry.table === 'ediel_energy_sharing_s_activations')!
    expect(read.filters).toEqual(expect.arrayContaining([['eq', 'company_id', A], ['eq', 'environment', 'test'], ['is', 'revoked_at', null]]))
  })

  it.each([
    ['utan bevis', [] as Record<string, unknown>[], A, AFTER],
    ['annat bolags bevis', [row({ company_id: B })], A, AFTER],
    ['återkallat bevis', [row({ revoked_at: '2027-04-01T10:00:00Z' })], A, AFTER],
    ['bevis från 3 april', [row({ effective_from: '2027-04-03' })], A, AFTER],
    ['2027-03-31 23:59:59 svensk tid', [row()], A, BEFORE],
  ])('stängt: %s', async (_label, rows, company, at) => {
    io.rows = rows
    expect(held(await validate(message(company, at), at))).toBe(true)
  })

  it('anroparens eget påstådda bevis används aldrig', async () => {
    const result = await validate(message(), AFTER, { capabilityActivation: renderActivation, [Symbol('companyEnergySharingActivation')]: renderActivation })
    expect(held(result)).toBe(true)
  })

  it('från 1 april 00:00 med bevis från 1 april', async () => {
    io.rows = [row()]
    expect(held(await validate(message(A, MIDNIGHT), MIDNIGHT))).toBe(false)
  })

  it('meddelandepolicyn tar beviset som sändningskontrollen läst; utan det stängd', () => {
    const msg = message()
    expect(() => resolveCanonicalMessagePolicy(msg, undefined, { admissionAt: AFTER })).toThrow(/activation|held/)
    expect(resolveCanonicalMessagePolicy(msg, undefined, { admissionAt: AFTER, capabilityActivation: renderActivation })).toBeTruthy()
  })
})
