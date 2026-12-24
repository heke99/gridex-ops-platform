// r4456: PM.02, PM.08, NY.63
// Ett sparat och granskat förslag blir ett utkast när handläggaren trycker. Inget skickas.
import { beforeEach, expect, it, vi } from 'vitest'
import { reviewProductionProposal } from '@/components/admin/production/proposalActions'
import { draftHindrance } from '@/lib/production/proposalDraft'
const id = (n: number) => '20000000-0000-4000-8000-' + String(n).padStart(12, '0')
const io = vi.hoisted(() => ({ guard: vi.fn(), company: vi.fn(), getUser: vi.fn(), rpc: vi.fn(), z09d: vi.fn(), z09b: vi.fn() }))
vi.mock('@/lib/admin/guards', () => ({ requireCompanyOperationalActionAccess: io.guard }))
vi.mock('@/lib/tenant/scope', () => ({ requireOperationalCompanyId: io.company }))
vi.mock('@/lib/supabase/server', () => ({ createSupabaseServerClient: async () => ({ auth: { getUser: io.getUser }, rpc: io.rpc }) }))
vi.mock('@/lib/supabase/service', () => ({ supabaseService: { rpc: io.rpc } }))
vi.mock('@/lib/ediel/flows/prodatProductionContract', () => ({ prepareAndQueueProductionContractZ09: io.z09d }))
vi.mock('@/lib/ediel/flows/prodatBrpChange', () => ({ prepareAndQueueBrpChangeZ09: io.z09b }))

type Saved = { selection: Record<string, string>; fingerprint: string; digest: string }
const actor = id(5), signed = id(70), brp = id(71), digest = 'b'.repeat(64)
let store: { saved: Saved | null; reserved: { messageId: string | null } | undefined; fingerprint: string; now: string; at: string; saves: number }
function facts(company: string, choice: Record<string, string>) {
  const common = { companyId: company, customerId: id(2), pointId: 'P', siteId: id(6), meteringPointId: id(3), status: 'authorized', environment: 'production',
    brpEdielId: '12345', sourceReference: 'ref', gridArea: 'TES', sourceDigest: digest }
  const basis = choice.kind === signed ? { ...common, eventId: signed, eventKind: 'signed', contractId: 'contract', boundaryAt: store.at }
    : choice.kind === brp ? { ...common, eventId: brp, effectiveAt: store.at, brpActorId: 'actor', registryGroundId: 'ground', registrySha256: 'a'.repeat(64) }
      : choice.kind ? { status: 'authorized', brpEdielId: '12345' } : undefined
  return { companyId: company, customerId: id(2), siteId: id(6), pointId: id(3), point: 'P', now: store.now, fingerprint: store.fingerprint, brp: '12345',
    events: [{ id: signed, kind: 'signed', day: '2027-03-01' }, { id: brp, kind: 'brp', day: '2027-03-01' }], messages: [], consumption: [], basis,
    previous: store.saved, ...(choice.kind && store.reserved ? { reserved: store.reserved } : {}) }
}
function run(entries: Record<string, string>, company = id(1)) {
  const form = new FormData()
  for (const [key, value] of Object.entries(entries)) form.set(key, value)
  return reviewProductionProposal({ companyId: company, customerId: id(2), pointId: id(3) }, {}, form)
}
/** Granskar och sparar som handläggaren gör. */
async function save(selection: Record<string, string>, company = id(1)) {
  const plan = await run({ ...selection, action: 'preview' }, company)
  expect(plan.fingerprint, plan.status).toBeTruthy()
  return run({ ...selection, action: 'save', confirm: 'yes', fingerprint: plan.fingerprint!, digest: plan.digest! }, company)
}
const start = { kind: signed, origin: 'obligation' }
beforeEach(() => {
  vi.resetAllMocks()
  store = { saved: null, reserved: undefined, fingerprint: 'a'.repeat(64), now: '2027-01-02T09:00:00Z', at: '2027-02-28T23:00:00Z', saves: 0 }
  io.getUser.mockResolvedValue({ data: { user: { id: actor } } })
  io.guard.mockImplementation(async (company: string) => ({ companyId: company, userId: actor }))
  let active = ''
  io.guard.mockImplementation(async (company: string) => { active = company; return { companyId: company, userId: actor } })
  io.company.mockImplementation(async () => active)
  io.rpc.mockImplementation(async (_name: string, args: { p_company: string; p_choice: Record<string, string>; p_expected: string | null; p_digest: string | null }) => {
    if (args.p_digest) { store.saves += 1; store.saved = { selection: args.p_choice, fingerprint: args.p_expected!, digest: args.p_digest } }
    return { data: facts(args.p_company, args.p_choice) }
  })
  for (const build of [io.z09d, io.z09b]) build.mockResolvedValue({ status: 'draft', message: { id: id(90) } })
})

it.each([
  ['bolag A, vintertid', id(1), '2027-01-02T09:00:00Z', '2027-02-28T23:00:00Z'], ['bolag B, vintertid', id(11), '2027-01-02T09:00:00Z', '2027-02-28T23:00:00Z'],
  ['bolag A, sommartid', id(1), '2027-06-02T09:00:00Z', '2027-07-31T23:00:00Z'], ['bolag B, sommartid', id(11), '2027-06-02T09:00:00Z', '2027-07-31T23:00:00Z'],
])('Z09D och Z09B blir utkast genom rätt byggare: %s', async (_name, company, now, at) => {
  Object.assign(store, { now, at })
  for (const [selection, build, other] of [[start, io.z09d, io.z09b], [{ kind: brp }, io.z09b, io.z09d]] as const) {
    build.mockClear(); other.mockClear()
    const saved = await save(selection, company)
    expect(saved.draftable).toBe(store.fingerprint)
    expect(build).not.toHaveBeenCalled()
    const draft = await run({ action: 'draft', fingerprint: saved.draftable! }, company)
    expect(draft).toMatchObject({ messageId: id(90), status: 'Utkastet är skapat. Inget har skickats. Öppna det och granska.' })
    expect(build).toHaveBeenCalledExactlyOnceWith({ companyId: company, eventId: selection.kind, actorUserId: actor, draftFor: { sourceDigest: digest, brpEdielId: '12345', at } })
    expect(other).not.toHaveBeenCalled()
    expect(JSON.stringify(draft)).not.toContain(digest)
  }
})
it('inget utkast utan sparat förslag, efter ändrat underlag eller för ett förslag som någon annan sparat', async () => {
  expect((await run({ action: 'draft', fingerprint: store.fingerprint })).status).toContain('Välj den händelse')
  const saved = await save(start)
  expect((await run({ action: 'draft' })).status).toContain('Gör om')
  expect((await run({ action: 'draft', fingerprint: 'c'.repeat(64) })).status).toContain('Gör om')
  store.fingerprint = 'd'.repeat(64)
  expect((await run({ action: 'draft', fingerprint: saved.draftable! })).status).toContain('Gör om')
  store.fingerprint = 'a'.repeat(64)
  store.saved = { ...store.saved!, digest: 'e'.repeat(64) }
  expect((await run({ action: 'draft', fingerprint: saved.draftable! })).status).toContain('Gör om')
  expect(io.z09d).not.toHaveBeenCalled()
})
it('en passerad frist stoppar utkastet', async () => {
  const saved = await save(start)
  store.now = '2027-03-20T09:00:00Z'
  const late = await run({ action: 'draft', fingerprint: saved.draftable! })
  expect(late.status).toMatch(/^Underlag saknas\./)
  expect(io.z09d).not.toHaveBeenCalled()
})
it.each([[{ kind: 'other', date: '2027-03-01' }, 'leverantörsbyte'], [{ kind: 'move', date: '2027-03-01' }, 'leverantörsbyte'],
  [{ kind: 'obligation', date: '2027-03-01' }, 'Registrera och godkänn'], [{ kind: signed, origin: 'Z03L' }, 'inget meddelande behövs'],
])('ett förslag utan registrerad händelse får inget utkast: %o', async (selection, text) => {
  const saved = await save(selection)
  expect(saved.status).toContain('sparat')
  expect(saved.draftable).toBeUndefined()
  expect((await run({ action: 'open' })).draftable).toBeUndefined()
  expect((await run({ action: 'draft', fingerprint: store.fingerprint })).status).toContain(text)
  expect(io.z09d).not.toHaveBeenCalled()
  expect(io.z09b).not.toHaveBeenCalled()
})
it('okänd kod blir ett ärende', () => {
  expect(draftHindrance({ events: [] }, { kind: 'x' }, { code: 'Z99', date: '', reason: '' })).toContain('ärende')
  expect(draftHindrance({ events: [{ id: brp, kind: 'brp', day: '' }] }, { kind: brp }, { code: 'Z09D', date: '', reason: '' })).not.toBeNull()
})
it('samma tryck igen öppnar det befintliga meddelandet, och ett avbrutet försök kan slutföras', async () => {
  const saved = await save(start), press = { action: 'draft', fingerprint: saved.draftable! }
  io.z09d.mockRejectedValueOnce(new Error('internal_route_detail'))
  const failed = await run(press)
  expect(failed.status).toContain('kunde inte skapas. Inget har skickats')
  expect(JSON.stringify(failed)).not.toContain('internal_route_detail')
  store.reserved = { messageId: null }
  expect((await run({ ...start, action: 'preview' })).status).toContain('redan ett påbörjat')
  expect((await run(press)).messageId).toBe(id(90))
  store.reserved = { messageId: id(90) }
  io.z09d.mockClear()
  expect(await run(press)).toMatchObject({ messageId: id(90), status: 'Händelsen har redan ett påbörjat meddelande. Öppna det.' })
  expect((await run({ action: 'open' })).messageId).toBe(id(90))
  expect(io.z09d).not.toHaveBeenCalled()
  expect(store.saves).toBe(1)
})
it('byggarens stopp visas utan interna koder', async () => {
  const saved = await save({ kind: brp }), press = { action: 'draft', fingerprint: saved.draftable! }
  for (const [missing, text] of [['production_reviewed_source_changed', 'Gör om'], ['z09b_month_start_required', 'första i en månad'], ['some_internal_code', 'räcker inte']]) {
    io.z09b.mockResolvedValueOnce({ status: 'held', missing: [missing] })
    const state = await run(press)
    expect(state.status).toContain(text)
    expect(state.messageId).toBeUndefined()
    expect(JSON.stringify(state)).not.toContain(missing)
  }
})
it('ett annat aktivt bolag eller en annan användare får inget', async () => {
  io.company.mockResolvedValueOnce(id(11))
  await expect(run({ action: 'draft' })).rejects.toThrow('scope')
  io.getUser.mockResolvedValueOnce({ data: { user: { id: id(8) } } })
  await expect(run({ action: 'draft' })).rejects.toThrow('operator')
  expect(io.rpc).not.toHaveBeenCalled()
})
