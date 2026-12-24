import { expect, it, vi } from 'vitest'
import { readFreshEdielSendValidationSources } from '@/lib/ediel/production/sendValidationSources'
import { EdifactEnvelopeCodec } from '@/lib/ediel/core/edifactEnvelopeCodec'
import type { EdielMessageRow } from '@/lib/ediel/types'

const rpc = vi.hoisted(() => vi.fn())
vi.mock('@/lib/supabase/service', () => ({ supabaseService: { rpc } }))
const company = '10000000-0000-4000-8000-000000000001', sourceId = '20000000-0000-4000-8000-000000000001', ackId = '30000000-0000-4000-8000-000000000001'
const evidence = () => ({ rulePackId: '40000000-0000-4000-8000-000000000001', messageProfileId: '50000000-0000-4000-8000-000000000001', profileKey: 'DB:ACTUAL:SOURCE', version: 'original-opaque-version', sourceHash: 'a'.repeat(64), snapshot: { profileKey: 'DB:ACTUAL:SOURCE', profileVersionId: '50000000-0000-4000-8000-000000000001', version: 'original-opaque-version', checksum: 'a'.repeat(64), rulePack: { id: '40000000-0000-4000-8000-000000000001', source_hash:'a'.repeat(64), family: 'UTILTS', guide_version: '25-A-3', guide_revision: '3' }, messageProfile: { id:'50000000-0000-4000-8000-000000000001', rule_pack_id:'40000000-0000-4000-8000-000000000001' }, guideSources:[] } })

it.each([
  ['E31', 'production', '23-DDK-E31-S', 'DDK', '312', true],
  ['E31', 'test', '23-DDQ-E31-S', 'DDK', '312', true],
  // The owner decided (R44.5.6, SV.06): E31-T to a supplier alone is received like other E31.
  ['E31', 'production', '23-DDQ-E31-T', 'DDQ', '312', false],
  ['E31', 'production', '23-DDQ-E31-T', 'DDK', '312', true],
  ['S01', 'production', '23-DDK-S01-S', 'DDK', '312', true],
  ['S01', 'test', '23-DDK-S01-S', 'DDK', '312', false],
  ['E31', 'production', '23-DDQ-E31-S', 'DDQ', '312', false],
  ['E31', 'production', '23-DDK-E31-S', 'DDK', '313', false],
] as const)('checks persisted source before sending queued %s %s %s %s BGM %s', async (code, environment, app, role, bgm, held) => {
  const raw = EdifactEnvelopeCodec.encode({
    sender: '90001', receiver: '90002', interchangeReference: 'SOURCE', applicationReference: app,
    environment, acknowledgementRequest: true,
    messages: [{ messageReference: 'ORIG', messageTypeToken: 'UTILTS:D:02B:UN:E5SE5A', businessSegments: [
      'BGM+' + code + '::260+ORIGINALDOC+9+AB', 'NAD+MS+54321:SVK:260', 'NAD+MR+12345:SVK:260',
      'NAD+' + role, 'IDE+24+ORIGINALT', 'NAD+DDK+77777:SVK:260',
    ] }],
  })
  const ackRaw = EdifactEnvelopeCodec.encode({
    sender: '90002', receiver: '90001', interchangeReference: 'ACK', applicationReference: app,
    environment, acknowledgementRequest: false,
    messages: [{ messageReference: 'ACKM', messageTypeToken: 'APERAK:D:04A:UN:E5SE5A', businessSegments: [
      'BGM+' + bgm + '+ACKDOC+9', 'DTM+137:202609301200:203', 'DTM+735:?+0100:406',
      'DOC+' + code + '::260+ORIGINALDOC', 'NAD+MS+12345:SVK:260', 'NAD+MR+54321:SVK:260',
      'ERC+' + (bgm === '312' ? '100' : '41') + '::260', 'RFF+DM:ACKT', 'RFF+ACW:ORIGINALT',
    ] }],
  })
  const original = { id: sourceId, company_id: company, environment, direction: 'inbound',
    message_standard: 'edifact', message_family: 'UTILTS', message_code: code, raw_payload: raw }
  const ack = { id: ackId, company_id: company, environment, direction: 'outbound', status: 'queued',
    message_standard: 'edifact', message_family: 'APERAK', message_code: 'APERAK', raw_payload: ackRaw,
    ack_outcome: 'negative', related_message_id: 'untrusted' } as unknown as EdielMessageRow
  rpc.mockResolvedValueOnce({ data: { version: 1, ackMessage: { ...ack, related_message_id: sourceId },
    sourceMessage: original, sourceRulePackEvidence: evidence() }, error: null })
  const check = readFreshEdielSendValidationSources(ack, 'operator')
  if (held) await expect(check).rejects.toThrow('utilts_settlement_recipient_review')
  else expect((await check).ackSourceQualification?.sourceMessage.id).toBe(sourceId)
  expect(rpc).toHaveBeenLastCalledWith('ediel_read_outbound_ack_source_rule_pack_basis_v1', {
    p_company_id: company, p_environment: environment, p_ack_message_id: ackId,
  })
})
