import { renderToStaticMarkup } from 'react-dom/server'
import { beforeEach, expect, it, vi } from 'vitest'
import { classifyCanonicalInboundAck } from '@/lib/ediel/ack/inboundAckOutcome'
import { parseEdifactPayload } from '@/lib/inbound-mail/edielEmailParser'

const io = vi.hoisted(() => ({ guard: vi.fn(), load: vi.fn(), platform: false }))
vi.mock('@/lib/admin/guards', () => ({ requireAdminPageKeyAccess: io.guard, isPlatformAdminContext: () => io.platform }))
vi.mock('@/lib/tenant/scope', () => ({ getOperationalCompanyScope: vi.fn() }))
vi.mock('@/lib/ediel/db', () => ({ getEdielMessageById: io.load }))
vi.mock('@/lib/ediel/ack/interchangeFile', () => ({ readFileAcknowledgement: async () => null }))
vi.mock('@/lib/supabase/service', () => ({ supabaseService: {} }))
vi.mock('@/lib/supabase/tenantQuery', () => ({ tenantSelect: vi.fn() }))
vi.mock('@/components/admin/AdminHeader', () => ({ default: () => null }))
vi.mock('next/navigation', () => ({ notFound: () => { throw new Error('not_found') } }))

import Page from '@/app/admin/messages/[id]/page'

function reply(type = 'CONTRL:2:2:UN', lines = ['UCI+REF+12345+54321+4'],
  options: { test?: boolean; senderSub?: string; receiverSub?: string; application?: string } = {}) {
  const suffix = (sub?: string) => sub ? ':' + sub : ''
  const unb = 'UNB+UNOC:3+54321:ZZ' + suffix(options.senderSub) + '+12345:ZZ' + suffix(options.receiverSub)
    + '+261222:1200+I2++' + (options.application ?? '') + (options.test ? '++++1' : '')
  const raw = [unb, 'UNH+1+' + type,
    ...lines, 'UNT+' + (lines.length + 2) + '+1', "UNZ+1+I2'"].join("'")
  const parsed = parseEdifactPayload(raw)
  const canonicalAck = classifyCanonicalInboundAck(parsed)
  const tenantResolution = { status: 'resolved', companyId: 'company-a', receiverSubaddress: parsed.receiverSubAddress }
  const err = parsed.messageFamily === 'UTILTS_ERR'
  return {
    id: 'm', company_id: 'company-a', direction: 'inbound', environment: 'production', test_flag: 1,
    resolved_company_id: 'company-a', message_standard: 'edifact', interchange_reference: parsed.interchangeReference,
    sender_ediel_id: parsed.senderEdielId, receiver_ediel_id: parsed.receiverEdielId,
    sender_sub_address: parsed.senderSubAddress, receiver_sub_address: parsed.receiverSubAddress,
    message_family: parsed.messageFamily, message_code: parsed.messageCode, status: 'failed',
    processing_status: err ? 'failed' : 'manual_review', business_match_status: 'matched',
    tenant_resolution_status: 'tenant_resolved', ack_outcome: 'negative',
    ...(parsed.messageFamily === 'CONTRL' ? { contrl_status: 'rejected', syntax_check_status: 'failed' }
      : { functional_check_status: 'failed', ...(err ? { utilts_err_status: 'received' } : { aperak_status: 'rejected' }) }),
    raw_payload: raw, parsed_payload: { ...parsed, tenantResolution, canonicalAck },
    validation_report: { status: err ? 'parsed_by_batch_7a1_inbound_mail_engine' : 'canonical_ack_classified', tenantResolution, canonicalAck },
  }
}

beforeEach(() => {
  io.platform = false
  io.guard.mockReset().mockResolvedValue({ companyId: 'company-a' })
  io.load.mockReset()
})
const view = async (message = {}) => {
  io.load.mockResolvedValue(message)
  return renderToStaticMarkup(await Page({ params: Promise.resolve({ id: 'm' }) }))
}

it('requires task access before any lookup and rejects another company', async () => {
  io.guard.mockRejectedValueOnce(new Error('denied'))
  await expect(view(reply())).rejects.toThrow('denied')
  expect(io.guard).toHaveBeenCalledWith('operations.tasks')
  expect(io.load).not.toHaveBeenCalled()
  await expect(view({ ...reply(), company_id: 'company-b' })).rejects.toThrow('not_found')
  expect(io.load).toHaveBeenCalledWith('m', { companyId: 'company-a' })
})

it('explains a negative file receipt without exposing protocol evidence or authorising another dispatch', async () => {
  const html = await view(reply())
  expect(html).toContain('avvisat den överförda filen')
  expect(html).toContain('Skicka inte om')
  expect(html).not.toMatch(/CONTRL|UCI|54321|12345|<form|<button/)
})

it('shows negative technical lines in a closed disclosure only to platform admins', async () => {
  io.platform = true
  const html = await view(reply('APERAK:D:96A:UN:E2SE6A', ['BGM++R1+34', 'ERC+100', 'ERC+41']))
  expect(html).toContain('behandlat meddelandet')
  expect(html).toContain('obligatorisk uppgift som saknas')
  expect(html).not.toContain('avvisat hela')
  expect(html).toMatch(/<details><summary[^>]*>Visa raderna[^]*?<code[^>]*>ERC\+41<\/code>/)
  expect(html).not.toMatch(/<code[^>]*>ERC\+100<\/code>|<details open/)
})

it.each([
  ['APERAK:D:96A:UN:E2SE6A', ['BGM++R1+27', 'ERC+42'], 'avvisat hela meddelandet'],
  ['APERAK:D:04A:UN:E5SE5A', ['BGM+313+R1+9', 'ERC+41'], 'rapporterat ett fel i mätvärdesmeddelandet'],
  ['UTILTS:D:02B:UN:E5SE5A', ['BGM+ERR+R1+9', 'STS+E01::260+41+E50::260'], 'Jämför perioden'],
] as const)('shows a correction check for %s without exposing raw data', async (type, lines, meaning) => {
  const html = await view(reply(type, [...lines]))
  expect(html).toContain(meaning)
  expect(html).not.toMatch(/ERC|STS|E50|APERAK|UTILTS/)
})

it('leaves the scope of a 313 open and shows the original IDE reference only to platform admins', async () => {
  const message = reply('APERAK:D:04A:UN:E5SE5A', [
    'BGM+313+ACKDOC+9', 'DTM+137:202612221200:203', 'DTM+735:?+0100:406',
    'DOC+E66::260+SOURCEDOC', 'NAD+MS+54321:SVK:260', 'NAD+MR+12345:SVK:260', 'NAD+DDQ',
    'ERC+41::260', 'FTX+AAO++209::260+MANDATORY FIELD MISSING', 'RFF+DM:ACKT', 'RFF+ACW:SERIE-2',
  ], { application: '23-DDQ-E66-T' })
  expect(message.parsed_payload.references.ACW).toEqual(['SERIE-2'])
  const tenant = await view(message)
  expect(tenant).toContain('Kontrollera om felet gäller en eller flera serier eller hela meddelandet.')
  expect(tenant).not.toMatch(/avvisat mätvärdesmeddelandet|avvisat hela|ACW|SERIE-2|APERAK/)
  io.platform = true
  const platform = await view(message)
  expect(platform).toMatch(/<details><summary[^>]*>Visa raderna[^]*?<code[^>]*>RFF\+ACW:SERIE-2<\/code>/)
  expect(platform).not.toMatch(/avvisat mätvärdesmeddelandet|avvisat hela|<details open/)
})

it('requires both subaddresses to agree with the original, row, stored reading and tenant resolution', async () => {
  const message = reply(undefined, undefined, { senderSub: 'S1', receiverSub: 'R1' })
  expect(await view(message)).toContain('avvisat den överförda filen')
  for (const patch of [
    { sender_sub_address: 'S2' }, { sender_sub_address: null }, { receiver_sub_address: 'R2' }, { receiver_sub_address: null },
    { parsed_payload: { ...message.parsed_payload, senderSubAddress: 'S2' } },
    { parsed_payload: { ...message.parsed_payload, receiverSubAddress: 'R2' } },
    { validation_report: { ...message.validation_report, tenantResolution: { ...message.validation_report.tenantResolution, receiverSubaddress: 'R2' } } },
  ]) expect(await view({ ...message, ...patch })).not.toContain('avvisat den överförda filen')
  expect(await view({ ...reply(), sender_sub_address: 'S1' })).not.toContain('avvisat den överförda filen')
})

it.each([{ senderSub: 'S1' }, { receiverSub: 'R1' }])('withholds UTILTS advice even if a forbidden subaddress agrees %#', async sub => {
  const aperak = reply('APERAK:D:04A:UN:E5SE5A', ['BGM+313+R1+9', 'ERC+41'], sub)
  const err = reply('UTILTS:D:02B:UN:E5SE5A', ['BGM+ERR+R1+9', 'STS+E01::260+41+E50::260'], sub)
  for (const message of [aperak, err]) expect(await view(message)).toContain('Det går inte att säkert förklara svaret')
})

it.each([
  { id: 'wrong' }, { company_id: null }, { direction: 'outbound' }, { ack_outcome: 'positive' },
  { ack_outcome: 'unknown' }, { status: 'constructor' }, { environment: 'test' }, { ack_status: 'unknown' }, { resolved_company_id: 'wrong' },
  { tenant_resolution_status: 'unknown' }, { parsed_payload: { tenantResolution: { companyId: 'company-b', status: 'resolved' } } },
  { validation_report: { ...reply().validation_report, inboundEnvironmentGate: { businessEffects: 'suppressed' } } },
])('withholds advice on an inapplicable or mismatched message %#', async patch => {
  io.platform = true
  expect(await view({ ...reply(), ...patch })).not.toContain('Granska motpartens svar')
})

it.each([
  reply(undefined, undefined, { test: true }), { ...reply(), sender_ediel_id: 'mismatch' },
  { ...reply(), contrl_status: 'accepted' }, { ...reply(), raw_payload: 'changed' },
  { ...reply(), business_match_status: 'business_unresolved' },
  { ...reply(), validation_report: { ...reply().validation_report, status: 'invalid_ack_manual_review' } },
  reply('CONTRL:2:2:UN', ['UCI+REF+12345+54321+4', 'UCI+REF+12345+54321+1']),
  reply('APERAK:D:96A:UN:E2SE6A', ['BGM++R1+27', 'ERC+100']),
  reply('APERAK:D:04A:UN:E5SE5A', ['BGM+313+R1+9', 'ERC+100']),
  reply('UTILTS:D:02B:UN:E5SE5A', ['BGM+ERR+R1+9', 'STS+E01::260+41+E99::260']),
  reply('UTILTS:D:02B:UN:E5SE5A', ['BGM+ERR+R1+9', 'STS+E01::260+41+E50::999']),
])('leaves contradictory or unknown evidence for manual review %#', async message => {
  const html = await view(message)
  expect(html).toContain('Det går inte att säkert förklara svaret')
  expect(html).not.toMatch(/Motparten har|ERA|E99/)
})
