import { describe, expect, it, vi } from 'vitest'
import type { MailboxRow, RouteProfileRow } from '@/lib/ediel/productionReadiness.part-1'
import { getCompanyProductionReadiness } from '@/lib/ediel/productionReadiness.part-2'

const db = vi.hoisted(() => ({ from: vi.fn(), mailboxFilter: vi.fn(), recipient: vi.fn(), rpc: vi.fn() }))
vi.mock('@/lib/ediel/security/outboundRecipientCertificate', async original => ({
  ...await original<typeof import('@/lib/ediel/security/outboundRecipientCertificate')>(),
  resolveOutboundRecipientCertificate: db.recipient,
}))
vi.mock('@/lib/supabase/service', () => ({ supabaseService: {
  from: db.from,
  rpc: async (...call: unknown[]) => { db.rpc(...call); return { data: { id: 'snapshot', configuration_hash: 'hash' }, error: null } },
} }))
vi.mock('@/lib/ediel/actorTesting', () => ({ ACTOR_TEST_CASES: [] }))
vi.mock('@/lib/ediel/certificationEvidence', () => ({ getEdielCertificationEvidenceReadiness: async () => ({ ready: true, missing: [], items: [] }) }))
vi.mock('@/lib/ediel/operations/runtimeHealth', () => ({ getLatestSystemClockHealth: async () => null }))
vi.mock('@/lib/ediel/ruleEditionReadiness', () => ({ readEdielRuleEditionReadiness: async () => ({ status: 'match' }) }))

const owner = '10000000-0000-4000-8000-000000000001'
const address = 'transport@example.invalid'
const box: MailboxRow = {
  id: 'box', company_id: owner, is_shared_platform_mailbox: false, environment: 'production',
  is_active: true, email_address: address, mailbox_name: 'Gridex transport',
}
const shared: MailboxRow = { ...box, id: 'shared', company_id: null, is_shared_platform_mailbox: true }
const profile: RouteProfileRow = {
  is_enabled: true,
  id: 'route', company_id: owner, environment: 'production', is_active: true, message_family: 'PRODAT',
  receiver_source: 'selected_metering_point_grid_owner', mailbox_id: box.id, mailbox: box.mailbox_name,
}

async function readiness(boxes: MailboxRow[], route: Partial<RouteProfileRow> = {}, companyAddress: string | null = address, count = boxes.length,
  extra: { brps?: Record<string, unknown>[]; actor?: Record<string, unknown>; actors?: Record<string, unknown>[]; utilts?: RouteProfileRow } = {}) {
  db.recipient.mockClear()
  db.from.mockClear()
  db.mailboxFilter.mockClear()
  db.from.mockImplementation((table: string) => {
    // Return even unrelated rows so the local scope check must defend itself too.
    const rows = table === 'ediel_mailboxes' ? boxes : table === 'ediel_route_profiles'
      ? [{ ...profile, ...route }, ...(extra.utilts ? [extra.utilts] : [])]
      : table === 'ediel_brp_settings' ? extra.brps ?? []
      : table === 'ediel_actor_settings' ? extra.actors ?? (extra.actor ? [extra.actor] : []) : []
    return {
      data: rows, error: null, count: table === 'ediel_mailboxes' ? count : rows.length,
      select() { return this }, eq() { return this }, order() { return this }, gt() { return this },
      in() { return this }, limit() { return this },
      or(filter: string) { if (table === 'ediel_mailboxes') db.mailboxFilter(filter); return this },
      maybeSingle: () => ({ data: { id: owner, production_mailbox: companyAddress }, error: null }),
    }
  })
  return getCompanyProductionReadiness(owner)
}

it('PROD-47: a read-only view uses the saved snapshot and writes nothing', async () => {
  await readiness([box])
  expect(db.rpc).toHaveBeenCalledWith('canonical_capture_ediel_configuration_snapshot', expect.anything())
  db.rpc.mockClear()
  const read = db.from.getMockImplementation()!
  db.from.mockImplementation((table: string) => table === 'ediel_configuration_snapshots'
    ? { ...read(table), maybeSingle: () => ({ data: { id: 'saved', configuration_hash: 'saved-hash' }, error: null }) }
    : read(table))
  await getCompanyProductionReadiness(owner, { readOnly: true })
  expect(db.rpc).not.toHaveBeenCalledWith('canonical_capture_ediel_configuration_snapshot', expect.anything())
})

describe('production mailbox binding in the readiness dashboard', () => {
  it('accepts a wizard label and a separately bound shared address while the receiver is dynamic', async () => {
    const result = await readiness([shared], { mailbox_id: shared.id }, address.toUpperCase())
    expect(result.summary.productionMailboxId).toBe(shared.id)
    expect(result.passedChecks).toContainEqual(expect.objectContaining({ code: 'production_mailbox_exists' }))
    expect(db.mailboxFilter).toHaveBeenCalledWith(`company_id.eq."${owner}",and(company_id.is.null,is_shared_platform_mailbox.eq.true)`)
  })

  it('accepts an owned ID and a unique exact address if the ID is absent', async () => {
    expect((await readiness([box], {}, null)).summary.productionMailboxId).toBe(box.id)
    expect((await readiness([box], { mailbox_id: null, mailbox: address.toUpperCase() }, null)).summary.productionMailboxId).toBe(box.id)
  })

  it.each([
    ['foreign owner marked shared', [{ ...box, company_id: 'other', is_shared_platform_mailbox: true }], {}, address],
    ['ownerless private row', [{ ...box, company_id: null }], {}, address],
    ['inactive', [{ ...box, is_active: false }], {}, address],
    ['test environment', [{ ...box, environment: 'test' }], {}, address],
    ['label without a usable address', [{ ...box, email_address: null }], {}, null],
    ['missing route ID target', [shared], {}, address],
    ['route ID and conflicting route email', [box], { mailbox: 'other@example.invalid' }, address],
    ['route ID and stale company email', [box], {}, 'other@example.invalid'],
    ['unbound shared mailbox', [shared], { mailbox_id: null, mailbox: null }, null],
    ['ambiguous address even with an ID', [shared, box], {}, address],
    ['ambiguous address with reversed row order', [box, shared], {}, address],
  ] satisfies [string, MailboxRow[], Partial<RouteProfileRow>, string | null][])('blocks %s', async (_title, rows, route, companyAddress) => {
    const result = await readiness(rows.map(row => ({ ...row, certificate_id: 'untrusted', last_polled_at: '2026-01-01' })), route, companyAddress)
    expect(result.summary.productionMailboxId).toBeNull()
    expect(result.summary.latestPollAt).toBeNull()
    expect(result.blockingIssues).toContainEqual(expect.objectContaining({ code: 'production_mailbox_missing' }))
    expect(db.from).not.toHaveBeenCalledWith('ediel_certificates')
  })

  it('distinguishes a separate original CONTRL address from an ambiguous second company registration', async () => {
    const original = { ...box, id: 'original', email_address: 'contrl@example.invalid' }
    expect((await readiness([original, box])).summary.productionMailboxId).toBe(box.id)
    expect((await readiness([{ ...original, email_address: address }, box])).summary.productionMailboxId).toBeNull()
  })

  it('does not infer uniqueness from an incomplete result', async () => {
    expect((await readiness([box], {}, address, 2)).summary.productionMailboxId).toBeNull()
  })
})

describe('Actor, family and recipient certificate on the production route', () => {
  const role = { company_id: owner, environment: 'production', is_active: true, id: 'actor', mailbox: address }
  const fixed = {
    sender_ediel_id: '11000', receiver_source: 'fixed_counterparty', receiver_ediel_id: '22000',
    receiver_certificate_id: 'recipient', receiver_subaddress: 'PRODAT', smtp_to: 'network@example.invalid',
    encryption_mode: 'smime',
  }

  it('binds ESCO to its own address when the supplier has a different mailbox', async () => {
    const result = await readiness([box], { actor_setting_id: role.id }, 'supplier@example.invalid', 1,
      { actor: { ...role, actor_role: 'esco' } })
    expect(result.summary.productionMailboxId).toBe(box.id)
  })
  it('does not replace a missing or inconsistent actor with the company address', async () => {
    for (const actor of [undefined, { ...role, actor_role: 'supplier', mailbox: 'other@example.invalid' }]) {
      const result = await readiness([box], { actor_setting_id: role.id }, address, 1, { actor })
      expect(result.summary.productionMailboxId).toBeNull()
    }
  })
  it('blocks an invalid UTILTS binding even when the primary PRODAT binding passes', async () => {
    const result = await readiness([box], {}, address, 1,
      { utilts: { ...profile, id: 'secondary', message_family: 'UTILTS', mailbox_id: 'missing' } })
    expect(result.summary.productionMailboxId).toBe(box.id)
    expect(result.blockingIssues).toContainEqual(expect.objectContaining({ code: 'production_mailbox_missing' }))
  })
  it('never promotes an unverified recipient certificate ID or a private mailbox certificate', async () => {
    db.recipient.mockRejectedValueOnce(new Error('synthetic scope mismatch'))
    const result = await readiness([{ ...box, certificate_id: 'private' }], fixed)
    expect(result.passedChecks.some(check => check.code === 'production_certificate_active')).toBe(false)
    expect(result.blockingIssues).toContainEqual(expect.objectContaining({ code: 'production_recipient_certificate_missing' }))
    const missing = await readiness([{ ...box, certificate_id: 'private' }], { ...fixed, receiver_certificate_id: null })
    expect(missing.blockingIssues).toContainEqual(expect.objectContaining({ code: 'production_recipient_certificate_missing' }))
    expect(db.recipient).not.toHaveBeenCalled()
    expect(db.from).not.toHaveBeenCalledWith('ediel_certificates')
  })
  it('uses the outbound certificate authority for the fixed counterparty and exact company scope', async () => {
    db.recipient.mockResolvedValueOnce({ id: 'recipient' })
    const result = await readiness([box], fixed)
    expect(db.recipient).toHaveBeenCalledWith(expect.objectContaining({
      companyId: owner, certificateId: 'recipient', ownEdielId: '11000', receiverEdielId: '22000',
      receiverSubaddress: 'PRODAT', environment: 'production', certificateEnvironment: 'production',
      messageFamily: 'PRODAT', smtpTo: 'network@example.invalid',
    }))
    expect(result.passedChecks).toContainEqual(expect.objectContaining({ code: 'production_certificate_active' }))
  })
})

describe('production route declarations', () => {
  const fixed = { sender_ediel_id: '11000', receiver_source: 'fixed_counterparty', receiver_ediel_id: '22000',
    receiver_certificate_id: 'recipient', receiver_email: 'recipient@example.invalid', encryption_mode: 'smime' }
  it.each([
    { is_test_route: true }, { is_production_route: false }, { environment_type: 'agt_test' },
    { transport_environment: 'test' }, { certificate_environment: 'test' },
  ])('rejects a contradictory profile before checking its certificate %j', async changes => {
    db.recipient.mockResolvedValue({ id: 'recipient' })
    const result = await readiness([box], { ...fixed, ...changes })
    expect(result.summary.hasProductionProdatRoute).toBe(false)
    expect(result.summary.productionMailboxId).toBeNull()
    expect(db.recipient).not.toHaveBeenCalled()
  })
  it('verifies a registered manual receiver without making it a dynamic recipient', async () => {
    db.recipient.mockResolvedValue({ id: 'recipient' })
    const result = await readiness([box], { ...fixed, receiver_source: 'manual_superadmin_only' })
    expect(db.recipient).toHaveBeenCalledWith(expect.objectContaining({
      companyId: owner, receiverEdielId: fixed.receiver_ediel_id, smtpTo: fixed.receiver_email,
      certificateId: fixed.receiver_certificate_id, environment: 'production',
    }))
    expect(result.passedChecks).toContainEqual(expect.objectContaining({ code: 'production_certificate_active' }))
    expect(result.passedChecks.some(check => check.code === 'production_recipient_certificate_resolved_at_send')).toBe(false)
  })
  it('does not treat a manual receiver without an ID as dynamic', async () => {
    const result = await readiness([box], { receiver_source: 'manual_superadmin_only' })
    expect(result.passedChecks.some(check => check.code === 'production_recipient_certificate_resolved_at_send')).toBe(false)
  })
  it('resolves a fixed registered address but never silently chooses between contradictory addresses', async () => {
    db.recipient.mockResolvedValue({ id: 'recipient' })
    await readiness([box], fixed)
    expect(db.recipient).toHaveBeenCalledWith(expect.objectContaining({ smtpTo: fixed.receiver_email }))
    const result = await readiness([box], { ...fixed, smtp_to: 'different@example.invalid' })
    expect(db.recipient).not.toHaveBeenCalled()
    expect(result.blockingIssues).toContainEqual(expect.objectContaining({ code: 'production_recipient_certificate_missing' }))
  })
})

describe('registered sender on the primary production route', () => {
  const actor = { id: 'sender', company_id: owner, environment: 'production', is_active: true, actor_ediel_id: '99001' }
  const route = { sender_ediel_id: '99001', actor_setting_id: actor.id }
  it.each(['PRODAT', 'UTILTS'])('accepts empty addresses for %s without requiring a receiver subaddress', async message_family => {
    const result = await readiness([box], { ...route, message_family }, address, 1, { actor })
    expect(result.passedChecks).toContainEqual(expect.objectContaining({ code: 'subaddress_known' }))
    expect(result.warnings.map(x => x.code)).not.toContain('subaddress_missing')
    expect(result.summary.senderSubAddress).toBeNull()
  })
  it.each([
    [{ sender_subaddress: 'OTHER' }, {}],
    [{ own_subaddress: 'OTHER' }, {}],
    [{ sender_ediel_id: null, sender_subaddress: 'OTHER' }, {}],
    [{}, { sender_subaddress_prodat: 'OTHER' }],
    [{ actor_setting_id: 'different' }, {}],
  ])('does not let a receiver address hide mismatched senders %j', async (profile, settings) => {
    const result = await readiness([box], { ...route, receiver_subaddress: 'REMOTE', ...profile }, address, 1, { actor: { ...actor, ...settings } })
    expect(result.blockingIssues).toContainEqual(expect.objectContaining({ code: 'sender_subaddress_mismatch' }))
    expect(result.passedChecks.map(x => x.code)).not.toContain('subaddress_known')
  })
  it('checks the separately bound metering route even with a valid primary sender', async () => {
    const utilts = { ...profile, ...route, id: 'metering', message_family: 'UTILTS', own_subaddress: 'OTHER' }
    const result = await readiness([box], route, address, 1, { actor, utilts })
    expect(result.blockingIssues).toContainEqual(expect.objectContaining({ code: 'sender_subaddress_mismatch', label: expect.stringContaining('UTILTS') }))
  })
  it('accepts a matching service profile with no sender address and a named recipient', async () => {
    const service = { ...actor, actor_role: 'energy_service_company', role: 'energy_service_company' }
    const result = await readiness([box], { ...route, receiver_subaddress: 'REMOTE' }, address, 1, { actor: service })
    expect(result.passedChecks).toContainEqual(expect.objectContaining({ code: 'subaddress_known' }))
    expect(result.summary.senderSubAddress).toBeNull()
    expect(result.summary.receiverSubAddress).toBe('REMOTE')
  })
  const supplier = { ...actor, ediel_id: actor.actor_ediel_id, actor_role: 'supplier' }
  const esco = { ...supplier, id: 'service', actor_role: 'energy_service_company' }
  const serviceRoute = { ...route, actor_setting_id: esco.id, application_reference: '23-DGI-PRODAT' }
  it.each([true, false])('uses the service binding regardless of order, service first %s', async first => {
    const actors = first ? [esco, supplier] : [supplier, esco]
    const result = await readiness([box], serviceRoute, address, 1, { actors })
    expect(result.passedChecks).toContainEqual(expect.objectContaining({ code: 'subaddress_known' }))
    const wrong = await readiness([box], { ...serviceRoute, actor_setting_id: supplier.id }, address, 1, { actors })
    expect(wrong.blockingIssues).toContainEqual(expect.objectContaining({ code: 'sender_subaddress_mismatch' }))
  })
  it('never pairs a service process with a lone supplier sharing its Ediel ID', async () => {
    const result = await readiness([box], { ...serviceRoute, actor_setting_id: supplier.id }, address, 1, { actor: supplier })
    expect(result.blockingIssues).toContainEqual(expect.objectContaining({ code: 'sender_subaddress_mismatch' }))
  })
  it.each([
    { own_ediel_id: '99002' },
    { application_reference: '23-DDQ-PRODAT' },
  ])('stops inconsistent secondary metering routes %j', async patch => {
    const utilts = { ...profile, id: 'secondary', message_family: 'UTILTS', actor_setting_id: supplier.id, ...patch }
    const result = await readiness([box], serviceRoute, address, 1, { actors: [supplier, esco], utilts })
    expect(result.blockingIssues).toContainEqual(expect.objectContaining({ code: 'sender_subaddress_mismatch', label: expect.stringContaining('UTILTS') }))
    expect(result.passedChecks.filter(x => x.code === 'subaddress_known')).toHaveLength(1)
  })
})

it('PROD-47: läsvyn skapar inget underlag för ett nytt bolag', async () => {
  await readiness([box])
  db.rpc.mockClear()
  const read = db.from.getMockImplementation()!
  db.from.mockImplementation((table: string) => table === 'ediel_configuration_snapshots'
    ? { ...read(table), maybeSingle: () => ({ data: null, error: null }) }
    : read(table))
  await expect(getCompanyProductionReadiness(owner, { readOnly: true })).rejects.toThrow('canonical_configuration_snapshot_missing')
  expect(db.rpc).not.toHaveBeenCalledWith('canonical_capture_ediel_configuration_snapshot', expect.anything())
})

it('PROD-136: svensk kalenderdag gäller för både aktör och balansansvarig, även på slutdagen', async () => {
  vi.useFakeTimers({ toFake: ['Date'] })
  try {
    vi.setSystemTime(new Date('2027-03-31T22:00:00Z'))
    const actor = { company_id: owner, environment: 'production', is_active: true,
      operations_contact_email: address, id: 'a', actor_role: 'supplier' }
    const brp = { ...actor, brp_ediel_id: '45555', is_default: true }
    for (const validity of [{ valid_to: '2027-03-31' }, { valid_from: '2027-04-02' }]) {
      const result = await readiness([box], {}, address, 1, { actor: { ...actor, ...validity }, brps: [{ ...brp, ...validity }] })
      expect(result.summary.operationsContactEmail).toBeNull()
      expect(result.summary.brpEdielId).toBeNull()
    }
    const today = { valid_from: '2027-04-01', valid_to: '2027-04-01' }
    const result = await readiness([box], {}, address, 1, {
      actor: { ...actor, ...today },
      brps: [{ ...brp, valid_to: '2027-03-31', brp_ediel_id: '99999' }, { ...brp, ...today, is_default: false }],
    })
    expect(result.summary.operationsContactEmail).toBe(address)
    expect(result.summary.brpEdielId).toBe('45555')
  } finally { vi.useRealTimers() }
})
