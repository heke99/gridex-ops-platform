// Rättningarna i TypeScript som inte behöver databasens funktioner. Alla uppgifter är påhittade.
import { beforeEach, describe, expect, it, vi } from 'vitest'

type Row = Record<string, unknown>
const h = vi.hoisted(() => ({
  tables: {} as Record<string, Row[]>, errors: {} as Record<string, { code?: string; message: string }>,
  writes: [] as Array<{ table: string; kind: string; values?: unknown }>, rpc: vi.fn(), offers: vi.fn(),
  context: {} as Row, z13: vi.fn(), provider: { verifyDomain: vi.fn(), findDomainByName: vi.fn(), createDomain: vi.fn() },
}))
vi.mock('server-only', () => ({}))
vi.mock('next/cache', () => ({ revalidatePath: vi.fn() }))
vi.mock('next/headers', () => ({ cookies: async () => ({ get: () => undefined }), headers: async () => new Headers() }))
vi.mock('next/navigation', () => ({
  redirect: (to: string) => { throw Object.assign(new Error(`redirect:${to}`), { digest: `NEXT_REDIRECT;${to}` }) },
}))
vi.mock('@/lib/supabase/service', () => {
  const from = (table: string) => {
    const filters: Array<(row: Row) => boolean> = []
    let kind = 'select', values: Row | Row[] | undefined, one = false
    const run = () => {
      if (h.errors[table]) return { data: null, count: null, error: h.errors[table] }
      const all = (h.tables[table] ??= [])
      const hit = all.filter((row) => filters.every((f) => f(row)))
      if (kind !== 'select') h.writes.push({ table, kind, values })
      if (kind === 'insert') { const added = [values].flat().map((v, i) => ({ id: `n${all.length + i}`, ...(v as Row) })); all.push(...added); return { data: one ? added[0] : added, error: null, count: null } }
      if (kind === 'update') hit.forEach((row) => Object.assign(row, values))
      if (kind === 'delete') h.tables[table] = all.filter((row) => !hit.includes(row))
      return { data: one ? hit[0] ?? null : hit, count: hit.length, error: null }
    }
    const value = (row: Row, column: string) => column.includes('->>') ? (row[column.split('->>')[0]] as Row | undefined)?.[column.split('->>')[1]] : row[column]
    const q: Record<string, unknown> = {
      select: () => q, order: () => q, limit: () => q, range: () => q,
      eq: (c: string, v: unknown) => { filters.push((row) => value(row, c) === v); return q },
      neq: (c: string, v: unknown) => { filters.push((row) => c.includes('.') || value(row, c) !== v); return q },
      in: (c: string, v: unknown[]) => { filters.push((row) => v.includes(value(row, c))); return q },
      or: () => q, is: () => q, gte: () => q, lt: () => q, gt: () => q, lte: () => q, not: () => q, contains: () => q, ilike: () => q,
      insert: (v: Row) => { kind = 'insert'; values = v; return q }, update: (v: Row) => { kind = 'update'; values = v; return q },
      upsert: (v: Row) => { kind = 'update'; values = v; if (!(h.tables[table] ??= []).length) h.tables[table].push({ id: 'ny' }); return q },
      delete: () => { kind = 'delete'; return q },
      single: () => { one = true; return q }, maybeSingle: () => { one = true; return q },
      then: (resolve: (r: unknown) => unknown, reject: (e: unknown) => unknown) => Promise.resolve().then(run).then(resolve, reject),
    }
    return q
  }
  return { supabaseService: { from, rpc: h.rpc } }
})
vi.mock('@/lib/supabase/server', () => ({ createSupabaseServerClient: async () => ({
  auth: { getUser: async () => ({ data: { user: { id: 'u1', email: 'u@person.test' } }, error: null }) },
  rpc: async (name: string, args: Row) => name === 'canonical_authenticated_tenant_context' ? { data: h.context, error: null } : h.rpc(name, args),
}) }))
vi.mock('@/lib/ediel/orchestrator', () => ({ prepareAndQueueEdielZ13: h.z13 }))
vi.mock('@/lib/operations/businessActions/actionPreflight', () => ({ actionPreflight: async () => ({ ok: true, companyId: 'c1', siteId: 's', meteringPointId: 'm' }) }))
vi.mock('@/lib/email/providers', () => ({ getEmailProvider: () => h.provider }))
vi.mock('@/lib/website/publicContracts', () => ({ listPublicContractOffers: h.offers, publicContractResponse: (o: unknown) => o }))
vi.mock('@/lib/integrations/tenantContext', () => ({ loadExternalTenantContext: vi.fn() }))
vi.mock('@/lib/integrations/tenantWebsiteReadiness', () => ({ reconcileTenantWebsiteCapabilities: async () => ({ complete_tenant_website_ready: true, blockers: [], warnings: [] }) }))

beforeEach(() => {
  h.offers.mockReset().mockResolvedValue([])
  h.tables = {}; h.errors = {}; h.writes = []; h.rpc.mockReset(); h.z13.mockReset()
  for (const f of Object.values(h.provider)) f.mockReset()
  h.context = { authorized: true, user_id: 'u1', is_platform_admin: false, selected_company_id: null, roles: ['white_label_platform_admin'], permissions: ['whitelabel.read'] }
  vi.resetModules(); vi.unstubAllGlobals(); vi.unstubAllEnvs()
})

describe('okända tal visas inte som noll', () => {
  it('PROD-235: läsfel och saknad tabell ger inget tal, en tom tabell ger noll', async () => {
    const { safeCount } = await import('@/lib/launch/readiness')
    h.errors.saknas = { code: '42P01', message: 'relation does not exist' }; h.errors.trasig = { code: '57014', message: 'timeout' }
    h.tables.tom = []
    expect(await safeCount('saknas')).toBeNull()
    await expect(safeCount('trasig')).rejects.toMatchObject({ code: '57014' })
    expect(await safeCount('tom')).toBe(0)
  })
  it('GDX-03: ansökningar som inte gick att läsa skiljs från inga ansökningar', async () => {
    const { listFailedWebsiteApplications } = await import('@/lib/legal/legalReadinessOverview')
    expect(await listFailedWebsiteApplications()).toMatchObject({ available: true, total: 0 })
    h.errors.website_customer_applications = { code: '42703', message: 'x' }
    expect(await listFailedWebsiteApplications()).toMatchObject({ available: false })
  })
})

describe('PROD-309: plattformsmedlem utan bolag', () => {
  const guards = () => import('@/lib/admin/guards')
  const member = (status = 'active') => { h.tables.white_label_platform_memberships = [{ id: 'w', user_id: 'u1', status, white_label_platforms: { status: 'active' } }] }
  it('släpps in på plattformens sida men inte på ett bolags sida eller åtgärd', async () => {
    member()
    h.context.permissions = ['whitelabel.read', 'customers.read']
    const g = await guards()
    expect(await g.requireAdminPageAccess({ anyOf: ['whitelabel.read'] })).toMatchObject({ userId: 'u1', companyId: null })
    await expect(g.requireAdminPageAccess(['customers.read'])).rejects.toThrow('redirect:/login')
    await expect(g.requireAdminAccess()).rejects.toThrow('redirect:/login')
    await expect(g.requireAdminActionAccess(['whitelabel.read'])).rejects.toThrow('pausat')
  })
  it('ett avslutat medlemskap släpper inte in', async () => {
    member('removed')
    await expect((await guards()).requireAdminPageAccess(['whitelabel.read'])).rejects.toThrow('redirect:/login')
  })
  it('medlem utan läsrätt nekas', async () => {
    member(); h.context.permissions = ['annat.read']
    await expect((await guards()).requireAdminPageAccess(['whitelabel.read'])).rejects.toThrow('redirect:/no-access')
  })
})

describe('PROD-320: nätägaravtal utan signering eller underlag', () => {
  const find = async (row: Row) => {
    h.tables.grid_owner_access_agreements = [{ id: 'a', company_id: 'c', grid_owner_id: 'g', agreement_scope: 'metering_access', status: 'active', valid_from: null, valid_to: null, ...row }]
    const { resolveGridOwnerAgreementReference } = await import('@/lib/routes/agreementReferenceResolver')
    return resolveGridOwnerAgreementReference({ companyId: 'c', gridOwnerId: 'g', routeScope: 'metering_access', requireActiveAgreement: true })
  }
  it.each([
    [{}], [{ signed_at: '2026-01-01' }], [{ external_agreement_number: 'A1' }], [{ signed_at: '2099-01-01', document_id: 'd' }], [{ signed_at: '2026-01-01', external_agreement_number: ' ' }],
  ])('gäller men ger en varning: %j', async (row) => {
    expect(await find(row)).toMatchObject({ status: 'resolved', agreement: { id: 'a' }, evidenceWarning: expect.stringContaining('saknar signeringsdag eller underlag') })
  })
  it.each([[{ document_id: 'd' }], [{ document_path: 'p' }], [{ external_agreement_number: 'A1' }]])('komplett avtal ger ingen varning: %j', async (row) => {
    expect(await find({ signed_at: '2026-01-01T10:00:00Z', ...row })).toMatchObject({ status: 'resolved', evidenceWarning: null })
  })
  it('uppgiften kan fyllas i utan att avtalet i övrigt ändras', async () => {
    await find({ agreement_reference: 'R' })
    h.context = { ...h.context, is_platform_admin: true }
    const { completeGridOwnerAgreementEvidenceAction: save } = await import('@/app/admin/agreements/grid-owners/actions')
    const form = new FormData(); form.set('id', 'a'); form.set('signed_at', '2026-01-02')
    await expect(save(form)).rejects.toThrow('avtalsnummer')
    form.set('external_agreement_number', 'A1'); await save(form)
    expect(h.tables.grid_owner_access_agreements[0]).toMatchObject({ signed_at: '2026-01-02', external_agreement_number: 'A1', status: 'active', agreement_reference: 'R' })
  })
})

describe('PROD-317: nekad begäran går att göra om', () => {
  const input = { actorUserId: 'u', customerId: 'k', switchRequestId: 's', startDate: '2025-01-01', endDate: '2025-12-31' }
  it('nyckeln släpps vid nekande men ligger kvar när begäran köats', async () => {
    const { requestHistoricalMeteringAccess: ask } = await import('@/lib/operations/businessActions/requestHistoricalMeteringAccess')
    h.z13.mockRejectedValue(new Error('nekad'))
    await expect(ask(input)).rejects.toThrow('nekad')
    expect(h.tables.ediel_dedupe_keys).toEqual([])
    h.z13.mockResolvedValue({ id: 'm' })
    expect(await ask(input)).toMatchObject({ ok: true, message: { id: 'm' } })
    expect(h.tables.ediel_dedupe_keys).toHaveLength(1)
  })
})

describe('bolagets avsändare', () => {
  const settings = { id: 's', company_id: 'c', domain: 'bolag.test', sender_email: 'info@bolag.test', provider_domain_id: 'p', verification_status: 'verified' }
  it('PROD-247: gamla domänens poster byts ut, oförändrade poster får bara ny status', async () => {
    const { checkDomainVerification } = await import('@/lib/email/domainVerification')
    h.tables.company_email_settings = [{ ...settings }]
    h.tables.company_email_dns_records = [{ id: 'gammal', company_id: 'c', email_setting_id: 's', record_type: 'TXT', name: 'gamla.test', value: 'v=spf1', status: 'verified' }]
    h.provider.verifyDomain.mockResolvedValue({ providerDomainId: 'p', status: 'verified', records: [{ type: 'CNAME', name: 'k.bolag.test', value: 'dkim', status: 'verified' }] })
    await checkDomainVerification('c')
    const names = () => h.tables.company_email_dns_records.map((row) => row.name).sort()
    expect(names()).toEqual(['_dmarc.bolag.test', 'bolag.test', 'k.bolag.test'])
    const ids = h.tables.company_email_dns_records.map((row) => row.id)
    await checkDomainVerification('c')
    expect(h.tables.company_email_dns_records.map((row) => row.id)).toEqual(ids)
  })
  it('PROD-246: namnbyte behåller verifieringen, adressbyte nollställer den', async () => {
    h.context = { ...h.context, is_platform_admin: true }
    h.tables.company_email_settings = [{ ...settings }]
    const { saveCompanyEmailSettingsAction: save } = await import('@/app/admin/companies/[id]/email-actions')
    const form = (values: Row) => { const f = new FormData(); for (const [k, v] of Object.entries({ company_id: 'c', sender_name: 'Nytt namn', sender_email: 'Info@bolag.test', domain: 'bolag.test', ...values })) f.set(k, String(v)); return f }
    await expect(save(form({}))).rejects.toThrow('redirect:')
    expect(h.tables.company_email_settings[0]).toMatchObject({ sender_name: 'Nytt namn', verification_status: 'verified', provider_domain_id: 'p' })
    await expect(save(form({ sender_email: 'ny@bolag.test' }))).rejects.toThrow('redirect:')
    expect(h.tables.company_email_settings[0]).toMatchObject({ verification_status: 'not_started', provider_domain_id: null })
  }, 30_000)
  it('PROD-105: vyn säger vad som saknas och databasens nekande översätts', async () => {
    const { signatureEmailBlocker, signatureEmailErrorMessage } = await import('@/lib/customer-contracts/signatureEmailReadiness')
    const row = { company_id: 'c', event_key: 'contract.confirmation_sent', enabled: true, template_active: true, can_send: true, domain_status: 'verified', sender_email: 'info@bolag.test' }
    h.tables.gridex_tenant_email_dispatch_readiness_v = [row]
    expect(await signatureEmailBlocker('c')).toBeNull()
    h.tables.gridex_tenant_email_dispatch_readiness_v = [{ ...row, domain_status: 'pending_dns' }]
    expect(await signatureEmailBlocker('c')).toContain('en verifierad domän')
    expect(await signatureEmailBlocker('annat')).toContain('kan inte skickas')
    expect(signatureEmailErrorMessage({ code: '55000', message: 'online_signature_tenant_legal_email_not_ready' })).not.toContain('_')
    expect(signatureEmailErrorMessage(new Error('annat'))).toBeNull()
  })
})

describe('PROD-42: klockan mäts mot en yttre tid', () => {
  const measure = async (date: string | null, reject = false) => {
    vi.stubEnv('NEXT_PUBLIC_SUPABASE_URL', 'https://service.test')
    vi.stubGlobal('fetch', vi.fn(async () => { if (reject) throw new Error('nät'); return new Response(null, { headers: date ? { date } : {} }) }))
    const { recordSystemClockHealth } = await import('@/lib/ediel/operations/runtimeHealth')
    return recordSystemClockHealth({ environmentType: 'production' })
  }
  it('rätt tid är frisk, fel tid är kritisk och utan svar blir det en varning', async () => {
    expect(await measure(new Date().toUTCString())).toMatchObject({ status: 'healthy', reference_source: 'external_http_date' })
    expect(await measure(new Date(Date.now() - 600_000).toUTCString())).toMatchObject({ status: 'critical' })
    expect(await measure(null, true)).toMatchObject({ status: 'warning', measured_offset_ms: null, reference_source: 'unavailable' })
  })
})

describe('PROD-42: driftkontrollens besked om klockan', () => {
  it.each([['warning', 'warnings'], ['healthy', 'passedChecks'], ['critical', 'blockingIssues']] as const)('%s hamnar i %s', async (status, list) => {
    h.tables.companies = [{ id: 'c', name: 'Bolaget', status: 'active' }]
    h.tables.ediel_configuration_snapshots = [{ id: 's', company_id: 'c', configuration_hash: 'a' }]
    h.rpc.mockResolvedValue({ data: { ready: true, blockers: [], warnings: [] }, error: null })
    vi.doMock('@/lib/ediel/operations/runtimeHealth', async (original) => ({ ...await original<object>(), getLatestSystemClockHealth: async () => ({ status }) }))
    try {
      const { getCompanyProductionReadiness } = await import('@/lib/ediel/productionReadiness')
      const result = await getCompanyProductionReadiness('c', { readOnly: true })
      const clock = [...result.warnings, ...result.passedChecks, ...result.blockingIssues].filter((item) => item.code.startsWith('time_sync'))
      expect(clock).toHaveLength(1)
      expect(result[list]).toContainEqual(clock[0])
    } finally { vi.doUnmock('@/lib/ediel/operations/runtimeHealth') }
  }, 30_000)
})

describe('PROD-269: gammalt plattformsval', () => {
  const id = (n: number) => `aa000000-0000-4000-8000-00000000000${n}`
  it('skickar värdet som visades och översätter krocken', async () => {
    h.context = { ...h.context, is_platform_admin: true }
    const { assignCompanyToWhiteLabelAction: assign } = await import('@/app/admin/platform/white-labels/actions')
    const form = new FormData(); form.set('company_id', id(1)); form.set('white_label_platform_id', id(2)); form.set('expected_white_label_platform_id', '')
    h.rpc.mockResolvedValue({ error: null })
    await assign(form)
    expect(h.rpc).toHaveBeenCalledWith('gridex_assign_company_to_whitelabel_checked_v1', { p_company_id: id(1), p_white_label_platform_id: id(2), p_expected_white_label_platform_id: null })
    h.rpc.mockResolvedValue({ error: { message: 'white_label_assignment_changed' } })
    await expect(assign(form)).rejects.toThrow('har ändrats sedan sidan öppnades')
  })
})

describe('webbplatsens nyckel', () => {
  const run = async () => (await import('@/lib/integrations/tenantWebsiteProvisioning')).provisionTenantWebsiteIntegration({
    companyId: 'c', actorUserId: 'u', idempotencyKey: 'n', allowedOrigins: ['https://bolag.test'], customerPortalUrl: 'https://portal.bolag.test' })
  const client = () => h.tables.integration_api_clients[0]
  beforeEach(() => {
    h.tables = { companies: [{ id: 'c', slug: 'bolag', branding: {}, customer_portal_url: 'https://gammal.test' }], integration_api_clients: [], tenant_website_installation_receipts: [{ id: 'r', company_id: 'c' }] }
    // Databasen svarar alltid client_ready när kunden redan finns, även efter ett fel.
    h.rpc.mockImplementation(async (name: string, args: Row) => {
      if (name === 'authenticate_integration_request_v1') return { data: { auth_outcome: 'allowed' }, error: null }
      const created = h.tables.integration_api_clients.length === 0
      if (created) h.tables.integration_api_clients.push({ id: 'k', company_id: 'c', key_prefix: args.p_key_prefix, secret_hash: args.p_secret_hash, metadata: { primary: true } })
      return { data: { api_client_id: 'k', client_created: created, tenant_reference: 't', receipt_id: 'r', installation_state: created ? 'credential_created' : 'client_ready' }, error: null }
    })
  })
  it('PROD-224: en nyckel som aldrig visades ersätts vid nästa försök, en visad nyckel rörs inte', async () => {
    h.offers.mockRejectedValueOnce(new Error('avbrott'))
    await expect(run()).rejects.toThrow('avbrott')
    const lost = client().key_prefix
    const second = await run()
    expect(second.credential?.keyPrefix).toBe(client().key_prefix)
    expect(client().key_prefix).not.toBe(lost)
    const delivered = client().key_prefix
    h.offers.mockRejectedValueOnce(new Error('avbrott'))
    await expect(run()).rejects.toThrow('avbrott')
    expect((await run()).credential).toBeNull()
    expect(client()).toMatchObject({ key_prefix: delivered, metadata: { primary: true, credential_delivery: 'delivered' } })
  })
  it('PROD-224: två samtidiga försök lämnar bara ut den nyckel som gäller', async () => {
    h.offers.mockRejectedValueOnce(new Error('avbrott'))
    await expect(run()).rejects.toThrow('avbrott')
    let release = () => {}
    const waiting = new Promise<void>((resolve) => { release = resolve })
    let paused = () => {}
    const reached = new Promise<void>((resolve) => { paused = resolve })
    h.offers.mockImplementationOnce(async () => { paused(); await waiting; return [] })
    const first = run(); await reached
    const second = await run()
    release()
    expect((await first).credential).toBeNull()
    expect(second.credential?.keyPrefix).toBe(client().key_prefix)
    expect(client().metadata).toMatchObject({ credential_delivery: 'delivered' })
  })
  it('PROD-224: en nyckel som hinner lämnas ut byts inte av ett samtidigt försök', async () => {
    h.offers.mockRejectedValueOnce(new Error('avbrott'))
    await expect(run()).rejects.toThrow('avbrott')
    const { supabaseService } = await import('@/lib/supabase/service') as unknown as { supabaseService: { from: (table: string) => { update: (value: Row) => unknown } } }
    const from = supabaseService.from, live = client().key_prefix
    supabaseService.from = (table) => {
      const query = from(table), update = query.update
      query.update = (value) => { if ('key_prefix' in value) client().metadata = { credential_delivery: 'delivered' }; return update(value) }
      return query
    }
    expect((await run()).credential).toBeNull()
    expect(client().key_prefix).toBe(live)
  })
  it('PROD-224: en äldre nyckel utan märkning antas vara i bruk', async () => {
    h.tables.integration_api_clients = [{ id: 'k', company_id: 'c', key_prefix: 'gammal', metadata: {} }]
    expect((await run()).credential).toBeNull()
    expect(client().key_prefix).toBe('gammal')
  })
  it('PROD-225: portaladressen ändras inte när bolaget nekas', async () => {
    h.rpc.mockResolvedValue({ data: null, error: { code: '23514', message: 'TENANT_NOT_OPERATIONALLY_READY' } })
    await expect(run()).rejects.toThrow('TENANT_NOT_OPERATIONALLY_READY')
    expect(h.tables.companies[0]).toMatchObject({ customer_portal_url: 'https://gammal.test', branding: {} })
    expect(h.tables.companies[0].branding).toEqual({})
    expect(h.tables.integration_api_clients).toEqual([])
  })
  it('PROD-225: ingen nyckel skapas när portaladressen inte kan sparas', async () => {
    h.errors.companies = { code: '42703', message: 'column does not exist' }
    await expect(run()).rejects.toBeDefined()
    expect(h.tables.integration_api_clients).toEqual([])
    expect(h.rpc).not.toHaveBeenCalledWith('gridex_provision_tenant_website_client_v1', expect.anything())
  })
  it('PROD-225: portaladressen sparas när bolaget godkänns', async () => {
    await run()
    expect(h.tables.companies[0].customer_portal_url).toBe('https://portal.bolag.test/')
  })
})

describe('driftsidans paneler', () => {
  it('PROD-55: jobb som gett upp visas med omstart, läsfel sägs ut och tom lista visar inget', async () => {
    const { renderToStaticMarkup } = await import('react-dom/server')
    const { provisioningJobPanel } = await import('@/app/admin/system-health/provisioningJobPanel')
    await expect(provisioningJobPanel()).rejects.toThrow('redirect:')
    h.context = { ...h.context, is_platform_admin: true }
    expect(await provisioningJobPanel()).toBeNull()
    h.tables.company_provisioning_jobs = [{ id: 'j', company_id: 'c', status: 'dead_letter', attempt_count: 5, dead_letter_at: null, companies: { name: 'Bolaget' } }, { id: 'x', company_id: 'c', status: 'completed', attempt_count: 1, companies: { name: 'Klart' } }]
    const html = renderToStaticMarkup(await provisioningJobPanel() as never)
    expect(html).toContain('Bolaget'); expect(html).toContain('Kör om'); expect(html).not.toContain('Klart')
    h.errors.company_provisioning_jobs = { message: 'x' }
    expect(renderToStaticMarkup(await provisioningJobPanel() as never)).toContain('kunde inte läsas')
  })
  it('PROD-55: omstart kräver skäl och plattformens administratör', async () => {
    const { requeueProvisioningJobAction: requeue } = await import('@/app/admin/system-health/provisioningJobActions')
    const form = (reason: string) => { const f = new FormData(); f.set('company_id', 'aa000000-0000-4000-8000-000000000001'); f.set('job_id', 'aa000000-0000-4000-8000-000000000002'); f.set('reason', reason); return f }
    await expect(requeue(null, form('Felet är rättat'))).rejects.toThrow('platform admin')
    h.context = { ...h.context, is_platform_admin: true }
    expect(await requeue(null, form(' '))).toMatchObject({ ok: false })
    expect(h.rpc).not.toHaveBeenCalled()
    h.rpc.mockResolvedValue({ data: { changed: true }, error: null })
    expect(await requeue(null, form('Felet är rättat'))).toMatchObject({ ok: true })
  })
})
