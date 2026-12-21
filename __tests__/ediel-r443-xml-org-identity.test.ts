import { beforeEach, expect, it, vi } from 'vitest'
import { parseActorRegistryXml } from '@/lib/actor-registry/parseActorRegistryXml'
import { planGridOwnerReconciliation, type GridOwnerRow } from '@/lib/actor-registry/gridOwnerReconciliation'
import { applyActorRegistryRecords, carryForwardTxtRegistryFacts, importActorRegistryXml } from '@/lib/actor-registry/importActorRegistry'

const { rpc, insert } = vi.hoisted(() => ({ rpc: vi.fn(), insert: vi.fn() }))
vi.mock('@/lib/supabase/service', () => ({ supabaseService: { rpc, from: () => ({ insert }) } }))

const actor = '00000000-0000-4000-8000-000000000001'
const source = (org: string) =>
  '<Market Code="EL" Country="SE"><Company><Name>Example</Name>' +
  '<Identifiers><Key Type="EdielId">11111</Key><Key Type="OrgNo">' +
  org +
  '</Key></Identifiers>' +
  '<EDIFACTDetails Type="PRODAT"><PartyId>11111</PartyId><InterchangePartyId>11111</InterchangePartyId>' +
  '<CommunicationAddress Type="SMTP">test@example.invalid</CommunicationAddress></EDIFACTDetails></Company></Market>'
const run = (org: string) => importActorRegistryXml({ xml: source(org), uploadedBy: actor })
const reply = { importRunId: 'run', totalRecords: 1, routeIds: ['route'] }
const current = (orgNumber: string, edielId = '11111') => ({
  actorId: 'legal',
  edielId,
  orgNumber,
  roles: [],
  routes: [],
  market: 'EL',
  name: 'Example',
})
function registry(actors: ReturnType<typeof current>[]) {
  rpc.mockImplementation(async (name: string) => {
    if (name === 'ediel_read_actor_registry_batch_v1') return { data: null }
    if (name === 'ediel_read_registry_preview_snapshot_v1')
      return { data: { snapshotHash: 'a'.repeat(64), actors } }
    if (name === 'ediel_apply_actor_registry_v1') return { data: reply }
    throw new Error('unexpected RPC')
  })
}
beforeEach(() => {
  rpc.mockReset()
})
it.each(['123456-7890', 'AB123456-7890', '1234567890'])(
  'keeps the existing exact XML value %s',
  async (org) => {
    registry([current(org)])
    await run(org)
    const apply = rpc.mock.calls.filter(([name]) => name === 'ediel_apply_actor_registry_v1')
    expect(apply).toHaveLength(1)
    expect(apply[0][1].p_records[0].orgNumber).toBe(org)
    expect(Buffer.from(apply[0][1].p_source_base64, 'base64').toString()).toBe(source(org))
  },
)
it.each(['1234567890', '123456-7890'])('rejects a different legal number before applying %s', async (org) => {
  registry([current('223456-7890')])
  await expect(run(org)).rejects.toThrow('ediel_registry_legal_org_conflict')
  expect(rpc.mock.calls.map(([name]) => name)).not.toContain('ediel_apply_actor_registry_v1')
})
it('never takes the spelling from a different Ediel ID', async () => {
  registry([current('123456-7890', '22222')])
  await run('123456-7890')
  expect(rpc.mock.calls.at(-1)?.[1].p_records[0].orgNumber).toBe('1234567890')
})
it('does not reparse or reinterpret an immutable successful batch', async () => {
  rpc.mockResolvedValue({ data: { ...reply, reusedExistingRun: true } })
  await run('123456-7890')
  expect(rpc.mock.calls.map(([name]) => name)).toEqual(['ediel_read_actor_registry_batch_v1'])
})

vi.mock('next/cache', () => ({ revalidatePath: vi.fn() }))
vi.mock('@/lib/admin/guards', () => ({ requirePlatformAdminActionAccess: async () => ({ userId: actor }) }))
vi.mock('@/lib/audit/actionLogger', () => ({ logAdminActionAndUsage: vi.fn() }))
vi.mock('@/lib/ediel/security/expisoftCertificateDirectory', () => ({}))

it.each(['preview', 'apply'])(
  'retains a blocking preview for an organisation conflict in %s mode',
  async (mode) => {
    const { importPlatformActorsAction } = await import('@/app/admin/ediel/actors/actions')
    registry([current('223456-7890')])
    insert.mockReset().mockImplementation(() => ({
      select: () => ({ single: async () => ({ data: { id: 'preview' } }) }),
    }))
    const form = new FormData()
    form.set('actorImportFile', new File([source('123456-7890').replace('<Identifiers>', '<Roles><Role>PowerSupplier</Role></Roles><Identifiers>')], 'companies.xml'))
    form.set('importMode', mode)
    form.set('confirmApply', 'IMPORTERA')
    if (mode === 'apply') await expect(importPlatformActorsAction(form)).rejects.toThrow('konflikt')
    else await importPlatformActorsAction(form)
    const preview = insert.mock.calls[0][0]
    expect(preview.safe).toBe(false)
    expect(preview.metadata.preview.conflicts).toBe(1)
    expect(preview.error_log).toContainEqual(
      expect.objectContaining({ issueType: 'identifier_conflict', severity: 'blocking' }),
    )
    expect(rpc.mock.calls.map(([name]) => name)).not.toContain('ediel_apply_actor_registry_v1')
  },
)

it('does not discard a legal prefix to fit a numeric-only record', async () => {
  registry([current('1234567890')])
  await expect(run('AB123456-7890')).rejects.toThrow('ediel_registry_legal_org_conflict')
  expect(rpc.mock.calls.map(([name]) => name)).not.toContain('ediel_apply_actor_registry_v1')
})

it('retains a new foreign prefix on the first import and on later snapshots', async () => {
  registry([])
  await run('AB123456-7890')
  expect(rpc.mock.calls.at(-1)?.[1].p_records[0].orgNumber).toBe('AB123456-7890')
})

it.each(['AB123456-7890', '123456-7890'])('keeps the existing legal spelling %s through TXT apply', async org => {
  registry([])
  const [record] = parseActorRegistryXml(source(''))
  const actors = carryForwardTxtRegistryFacts([{ ...record, orgNumber: null, raw: {} }], [current(org)])
  await applyActorRegistryRecords({ actors, sourceKind: 'companies_txt', sourceBytes: 'txt', actorUserId: actor })
  expect(rpc.mock.calls.at(-1)?.[1].p_records[0].orgNumber).toBe(org)
})

it('rejects a conflicting literal XML identifier without digits before writing', async () => {
  registry([current('223456-7890')])
  await expect(run('ABC')).rejects.toThrow('ediel_registry_legal_org_conflict')
  expect(rpc.mock.calls.map(([name]) => name)).not.toContain('ediel_apply_actor_registry_v1')
})

const owner: GridOwnerRow = {
  id: 'existing', name: 'Example', ediel_id: null, org_number: '123456-7890',
  communication_email: 'previous@example.invalid', default_prodat_subaddress: null, default_utilts_subaddress: null,
}
function reconcile(org: string, gridOwners: GridOwnerRow[], country = 'SE') {
  const actors = parseActorRegistryXml(source(org).replace('Country="SE"', 'Country="' + country + '"')
    .replace('<Identifiers>', '<Roles><Role>Netowner</Role></Roles><Identifiers>'))
  return planGridOwnerReconciliation({ actors, gridOwners, sourceKind: 'companies_xml' })
}
it.each([
  ['AB1234567890', owner],
  ['1234567890', { ...owner, org_number: 'AB1234567890' }],
  ['2234567890', { ...owner, ediel_id: '11111' }],
  ['2234567890', owner],
  ['ABC', owner],
] as const)('holds conflicting identity %s without linking, creating or changing contact details', (org, held) => {
  const plan = reconcile(org, [held])
  expect(plan.updates).toEqual([])
  expect(plan.creates).toEqual([])
  expect(plan.flags).toContainEqual(expect.objectContaining({ code: 'org_number_conflict' }))
})
it.each([['AB1234567890', 'SE'], ['1234567890', 'DK']])('never creates a Swedish owner from %s in %s', (org, country) => {
  const plan = reconcile(org, [], country)
  expect(plan.creates).toEqual([])
  expect(plan.flags.length).toBeGreaterThan(0)
})
it('accepts equivalent numeric spelling and preserves the contact update', () => {
  const plan = reconcile('1-234567890', [owner])
  expect(plan.updates).toMatchObject([{ matchedBy: 'org_number', patch: { communication_email: 'test@example.invalid' } }])
})
