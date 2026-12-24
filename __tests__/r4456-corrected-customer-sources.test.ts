// r4456: PB.03, NY.53, NY.63, SV.07
// Godkända kunduppgifter ur avtalet går att rätta, förnya och återkalla, och ett utdrag ur en PDF
// intygas alltid. Proven går mot hela databasen i PGlite, med appens roller och inloggning. Inget sänds.
import type { PGlite } from '@electric-sql/pglite'
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it } from 'vitest'
import {
  A, approvedBrp, archiveContractSource, archiveRescission, B, base64, call, createRegisteredSupplyDatabase, GRID, marketMidnight, masterdataClaims, must, ORIGINAL, OTHER_BRP, pagedPdf, pdf,
  registerTermination, reviewContractSource, reviewRescission, revokeBrp, seedContract, seedRunningSupply, stockholmDay, type Archived, type Caller, type Tenant,
} from './helpers/registeredSupplyBasisFixture'

let db: PGlite
beforeAll(async () => { db = await createRegisteredSupplyDatabase() }, 300_000)
afterAll(async () => { await db?.close() })
beforeEach(async () => { await db.exec('begin') })
afterEach(async () => { await db.exec('rollback') })

const ORIGIN = '26700000-0000-4000-8000-00000000a001'
const start = stockholmDay(14)
const changed = stockholmDay(-5)
async function tamper(statement: string, params: unknown[] = []) {
  await db.exec('set local session_replication_role = replica')
  await db.query(statement, params)
  await db.exec('set local session_replication_role = origin')
}

describe('kunduppgifter ur avtalet', () => {
  type Claims = Omit<Partial<typeof masterdataClaims>, 'validTo'> & { street?: string; validTo?: string | null }
  const claims = ({ street, ...changes }: Claims = {}) => ({ ...masterdataClaims, ...changes, ...(street ? { endUserMasterdata: { ...masterdataClaims.endUserMasterdata, streetParts: [street] } } : {}) })
  const archive = (changes: Claims = {}, t: Tenant = A) => must(archiveContractSource(db, t, 'masterdata_declaration', claims(changes)))
  const approve = async (changes: Claims = {}, t: Tenant = A) => {
    const archived = await archive(changes, t)
    expect(await must(reviewContractSource(db, t, archived))).toMatchObject({ status: 'authorized' })
    return archived
  }
  type Basis = { status: string; missing?: string[]; sourceDigest?: string; endUserMasterdata?: { streetParts: string[] } }
  const basis = (at: string, t: Tenant = A) => must(call<Basis>(db, 'service_role', 'ediel_prepare_customer_masterdata_v1', { p_company_id: t.company, p_customer_id: t.customer, p_actor_user_id: t.registrar, p_as_of: at, p_environment: 'test' }))
  /** Gatan som gäller den dagen, eller koden för det som saknas. */
  const applies = async (day = start, t: Tenant = A) => { const row = await basis(marketMidnight(day), t); return row.status === 'authorized' ? row.endUserMasterdata!.streetParts[0] : row.missing!.join() }
  const revoke = (artifact: Archived, changes: Record<string, unknown> = {}, caller: Caller = 'service_role') =>
    call<{ status: string }>(db, caller, 'ediel_revoke_customer_masterdata_source_v1', { p_company_id: A.company, p_actor_user_id: A.registrar, p_artifact_id: artifact.artifactId, p_reason: 'Fel adress', ...changes })
  const read = (artifact: Archived) => must(call<{ status: string; replacedFrom: string | null; stoppedFrom: string | null; missing: string[]; sourceId: string | null }>(db, { user: A.registrar }, 'ediel_read_contract_original_source_v1', { p_company_id: A.company, p_actor_user_id: A.registrar, p_artifact_id: artifact.artifactId }))
  const REVOKED = 'registered_masterdata_revoked'
  const CONTRACT = 'same_authentic_signed_masterdata_customer_contract'
  const NONE = 'source_qualified_customer_identity_registered_address_at_requested_time'

  beforeEach(async () => { await approvedBrp(db, A) })

  it('en rättad version med samma startdag ersätter den felaktiga, och det som var förberett gäller inte längre', async () => {
    const wrong = await approve({ street: 'Felgatan 1' })
    const before = await basis(marketMidnight(start))
    const corrected = await approve({ street: 'Rättgatan 2', sourceVersion: '1, rättad' })
    expect(await applies()).toBe('Rättgatan 2')
    expect((await basis(marketMidnight(start))).sourceDigest).not.toBe(before.sourceDigest)
    expect(await read(wrong)).toMatchObject({ status: 'authorized', replacedFrom: expect.stringContaining('2025-12-31T23:00:00') })
    expect(await read(corrected)).toMatchObject({ status: 'authorized', replacedFrom: null })
  })

  it('en ny adress gäller från och med sin startdag och den förra till dess', async () => {
    await approve({ street: 'Gamla gatan 1' })
    await approve({ street: 'Nya gatan 2', sourceVersion: '2', validFrom: marketMidnight(changed) })
    expect(await applies(stockholmDay(-6))).toBe('Gamla gatan 1')
    expect((await basis(new Date(Date.parse(marketMidnight(changed)) - 1000).toISOString())).endUserMasterdata?.streetParts).toEqual(['Gamla gatan 1'])
    expect(await applies(changed)).toBe('Nya gatan 2')
    expect(await applies(start)).toBe('Nya gatan 2')
  })

  it('kundens nya avtal ersätter det gamla', async () => {
    await approve({ street: 'Provgatan 1' })
    const next: Tenant = { ...A, contract: '26700000-0000-4000-8000-000000001f00', agreement: Buffer.from('%PDF-1.4 syntetiskt nytt avtal') }
    await tamper(`update public.customer_contracts set status = 'terminated' where id = $1`, [A.contract])
    await db.exec('set local session_replication_role = replica'); await seedContract(db, next); await db.exec('set local session_replication_role = origin')
    expect(await applies()).toBe(CONTRACT)
    await approve({ street: 'Provgatan 1', sourceReference: 'Avtal v2' }, next)
    expect(await applies()).toBe('Provgatan 1')
  })

  it('två versioner som väntade samtidigt ger en gällande: den som godkändes sist', async () => {
    const [first, second] = [await archive({ street: 'Första gatan 1' }), await archive({ street: 'Andra gatan 2', sourceVersion: '2' })]
    for (const [artifact, street] of [[second, 'Andra gatan 2'], [first, 'Första gatan 1']] as const) {
      expect(await must(reviewContractSource(db, A, artifact))).toMatchObject({ status: 'authorized' })
      expect(await applies()).toBe(street)
    }
  })

  it('en rättelse och en återkallelse ändrar varken den gamla raden eller det som redan är sänt', async () => {
    await approve({ street: 'Felgatan 1' })
    const message = '26700000-0000-4000-8000-00000000a002'
    await tamper(`insert into public.ediel_messages(id, company_id, direction, message_family, message_code, environment, customer_id, site_id, metering_point_id, raw_payload, immutable_payload_hash, immutable_rendered_at)
      values ($1, $2, 'outbound', 'PRODAT', 'Z03', 'test', $3, $4, $5, 'syntetiskt Z03 med Felgatan 1', $6, now())`, [message, A.company, A.customer, A.site, A.point, 'a'.repeat(64)])
    const saved = async () => (await db.query(`select (select to_jsonb(m) from public.ediel_messages m where m.id = $1) as message, (select jsonb_agg(to_jsonb(d) order by d.approved_at) -> 0 from gridex_customer_masterdata.signed_declarations d) as declaration`, [message])).rows
    const before = await saved()
    const corrected = await approve({ street: 'Rättgatan 2', sourceVersion: '2' })
    await must(revoke(corrected))
    expect(await saved()).toEqual(before)
    expect((await db.query(`select 1 from gridex_customer_masterdata.signed_declarations`)).rows).toHaveLength(2)
  })

  it('en ny version tar inte över innan en annan person har godkänt den', async () => {
    await approve({ street: 'Gamla gatan 1' })
    const next = await archive({ street: 'Nya gatan 2', sourceVersion: '2' })
    expect(await applies()).toBe('Gamla gatan 1')
    expect((await reviewContractSource(db, A, next, A.registrar)).error?.message).toBe('contract_intake_independent_exact_hash_bound_review_required')
    expect(await applies()).toBe('Gamla gatan 1')
  })

  it.each([['samma', masterdataClaims.validFrom], ['en senare', marketMidnight(stockholmDay(-5))]])('återkallas versionen med %s startdag börjar den äldre inte gälla, bara en som godkänns efteråt', async (_name, validFrom) => {
    const older = await approve({ street: 'Gamla gatan 1' })
    const newer = await approve({ street: 'Nya gatan 2', sourceVersion: '2', validFrom })
    // Registrerad före återkallelsen men godkänd efter den: två personer har tagit ställning med vetskap om den.
    const third = await archive({ street: 'Tredje gatan 3', sourceVersion: '3', validFrom })
    expect(await must(revoke(newer))).toMatchObject({ status: 'revoked' })
    expect(await applies()).toBe(REVOKED)
    expect(await read(newer)).toMatchObject({ status: 'revoked', sourceId: null, missing: [] })
    expect(await read(older)).toMatchObject({ replacedFrom: null, stoppedFrom: expect.any(String) })
    expect(await must(reviewContractSource(db, A, third))).toMatchObject({ status: 'authorized' })
    expect(await applies()).toBe('Tredje gatan 3')
  })

  it('en återkallad version stoppar bara dagarna från dess start', async () => {
    await approve({ street: 'Gamla gatan 1' })
    await must(revoke(await approve({ street: 'Nya gatan 2', sourceVersion: '2', validFrom: marketMidnight(changed) })))
    expect(await applies(stockholmDay(-6))).toBe('Gamla gatan 1')
    for (const day of [changed, start]) expect(await applies(day)).toBe(REVOKED)
  })

  it('en version som godkänns efter återkallelsen gäller även om den börjar tidigare än den återkallade', async () => {
    await approve({ street: 'Gamla gatan 1' })
    await must(revoke(await approve({ street: 'Nya gatan 2', sourceVersion: '2', validFrom: marketMidnight(changed) })))
    const third = await approve({ street: 'Tredje gatan 3', sourceVersion: '3', validFrom: marketMidnight(stockholmDay(-10)) })
    for (const day of [stockholmDay(-10), changed, start]) expect(await applies(day)).toBe('Tredje gatan 3')
    expect(await read(third)).toMatchObject({ status: 'authorized', replacedFrom: null })
  })

  it('en återkallad version visas inte som ersättare, utan som dagen då den förra slutar gälla', async () => {
    const first = await approve({ street: 'Gamla gatan 1' })
    const second = await approve({ street: 'Nya gatan 2', sourceVersion: '2', validFrom: marketMidnight(changed) })
    const day = new Date(marketMidnight(changed)).toISOString().slice(0, 19)
    expect(await read(first)).toMatchObject({ replacedFrom: expect.stringContaining(day), stoppedFrom: null })
    await must(revoke(second))
    expect(await read(first)).toMatchObject({ status: 'authorized', replacedFrom: null, stoppedFrom: expect.stringContaining(day) })
    expect(await read(second)).toMatchObject({ status: 'revoked' })
    const third = await approve({ street: 'Rätta gatan 3', sourceVersion: '3', validFrom: marketMidnight(changed) })
    expect(await read(first)).toMatchObject({ replacedFrom: expect.stringContaining(day), stoppedFrom: null })
    expect(await read(third)).toMatchObject({ replacedFrom: null, stoppedFrom: null })
  })

  it('börjar ersättaren efter den återkallade visas dagen då den förra slutar gälla', async () => {
    const first = await approve({ street: 'Gamla gatan 1' })
    await must(revoke(await approve({ street: 'Fel gata 2', sourceVersion: '2', validFrom: marketMidnight(stockholmDay(-10)) })))
    await approve({ street: 'Nya gatan 3', sourceVersion: '3', validFrom: marketMidnight(changed) })
    expect(await read(first)).toMatchObject({ replacedFrom: null, stoppedFrom: expect.stringContaining(new Date(marketMidnight(stockholmDay(-10))).toISOString().slice(0, 19)) })
    expect(await applies(stockholmDay(-7))).toBe(REVOKED)
    expect(await applies()).toBe('Nya gatan 3')
  })

  it('en återkallad äldre version påverkar inte den som gäller', async () => {
    const older = await approve({ street: 'Gamla gatan 1' })
    await approve({ street: 'Nya gatan 2', sourceVersion: '2' })
    await must(revoke(older))
    expect(await applies()).toBe('Nya gatan 2')
  })

  it('när den enda versionen är återkallad stoppas uppgiften med skälet', async () => {
    await must(revoke(await approve()))
    expect(await applies()).toBe(REVOKED)
  })

  it('en version som har gått ut lämnar inte tillbaka till en äldre', async () => {
    await approve({ street: 'Gamla gatan 1' })
    await approve({ street: 'Nya gatan 2', sourceVersion: '2', validFrom: marketMidnight(changed), validTo: marketMidnight(start) })
    expect(await applies(stockholmDay(13))).toBe('Nya gatan 2')
    expect(await applies(start)).toBe(NONE)
  })

  it('en version med tidigare startdag eller samma versionsnamn läggs inte in', async () => {
    await approve({ street: 'Gamla gatan 1' })
    for (const changes of [{ sourceVersion: '2', validFrom: '2025-12-01T00:00:00+01:00' }, { street: 'Nya gatan 2' }]) {
      const archived = await archive(changes)
      expect(await must(reviewContractSource(db, A, archived))).toMatchObject({ status: 'held', missing: ['current_exact_native_domain_relation'] })
    }
    expect(await applies()).toBe('Gamla gatan 1')
  })

  it('en startdag i framtiden godtas, och den förra versionen gäller till dess', async () => {
    const old = await approve({ street: 'Gamla gatan 1' })
    await approve({ street: 'Nya gatan 2', sourceVersion: '2', validFrom: marketMidnight(start) })
    expect(await applies(stockholmDay(13))).toBe('Gamla gatan 1')
    expect(await applies(start)).toBe('Nya gatan 2')
    expect(Date.parse((await read(old)).replacedFrom!)).toBe(Date.parse(marketMidnight(start)))
  })

  it('en rad utan arkiverat och granskat original får fortfarande inte överlappa', async () => {
    await approve()
    const copy = (from: string) => db.query(`insert into gridex_customer_masterdata.signed_declarations(company_id, customer_id, environment, contract_id, contract_revision, contract_hash, agreement_original, agreement_sha256, valid_from, valid_to, customer_identity, end_user_masterdata, source_reference, source_version, source_original, source_sha256, approved_by, approved_at)
      select company_id, customer_id, environment, contract_id, contract_revision, contract_hash, agreement_original, agreement_sha256, $1, null, customer_identity, end_user_masterdata, source_reference, 'direkt', source_original, source_sha256, approved_by, statement_timestamp() from gridex_customer_masterdata.signed_declarations`, [from])
    await expect(copy(marketMidnight(start))).rejects.toMatchObject({ code: '23514', message: 'customer_masterdata_declaration_validity_overlaps' })
  })

  it('en ogranskad uppgift kan tas tillbaka och kan sedan inte godkännas', async () => {
    const archived = await archive()
    expect(await must(revoke(archived))).toMatchObject({ status: 'withdrawn' })
    expect(await read(archived)).toMatchObject({ status: 'revoked' })
    expect((await reviewContractSource(db, A, archived)).data?.status).not.toBe('authorized')
    expect(await applies()).toBe(NONE)
  })

  it('en återkallad uppgift kan inte godkännas igen', async () => {
    const archived = await approve()
    await must(revoke(archived))
    expect((await reviewContractSource(db, A, archived)).data?.status).not.toBe('authorized')
    expect(await applies()).toBe(REVOKED)
  })

  it('återkallelsen sparar vem, när och varför, i båda registren och i loggen', async () => {
    const archived = await approve()
    await must(revoke(archived, { p_actor_user_id: A.reviewer, p_reason: '  Kunden har flyttat  ' }))
    const row = { source_reference: 'Kunden har flyttat', actor_user_id: A.reviewer }
    expect((await db.query(`select source_reference, actor_user_id from gridex_customer_masterdata.revocations`)).rows).toEqual([row])
    expect((await db.query(`select source_reference, actor_user_id from gridex_contract_source_intake.revocations where target_kind = 'artifact'`)).rows).toEqual([row])
    expect((await db.query(`select actor_user_id, company_id, metadata from public.audit_logs where action = 'ediel.contract_original.revoked'`)).rows).toEqual([
      { actor_user_id: A.reviewer, company_id: A.company, metadata: expect.objectContaining({ kind: 'masterdata_declaration', sourceHash: archived.sourceHash, reason: 'Kunden har flyttat' }) }])
  })

  it('bara det egna bolaget, med behörighet och ett skäl, kan återkalla, och bara en gång', async () => {
    const archived = await approve()
    const code = async (changes: Record<string, unknown>, caller: Caller = 'service_role') => (await revoke(archived, changes, caller)).error
    expect(await code({ p_company_id: B.company, p_actor_user_id: B.registrar })).toMatchObject({ message: 'contract_intake_artifact_scope_required' })
    expect(await code({ p_actor_user_id: B.registrar })).toMatchObject({ code: '42501' })
    for (const reason of ['', '   ', null, 'x'.repeat(2001)]) expect(await code({ p_reason: reason })).toMatchObject({ message: 'contract_intake_revocation_reason_required' })
    for (const caller of ['anon', { user: A.registrar }] as Caller[]) expect(await code({}, caller)).toMatchObject({ code: '42501' })
    await db.exec('savepoint permission')
    await db.query(`update public.user_permissions set is_active = false where user_id = $1 and permission_key in ('contracts.write', 'customers.write')`, [A.registrar])
    expect(await code({})).toMatchObject({ code: '42501' })
    await db.exec('rollback to savepoint permission')
    expect(await applies()).toBe('Provgatan 1')
    await must(revoke(archived))
    expect(await code({})).toMatchObject({ message: 'contract_intake_already_revoked' })
  })

  it('gäller bara kunduppgifter, inte andra uppgifter ur avtalet', async () => {
    const method = await must(archiveContractSource(db, A, 'contract_requested_method', { previousDeclarationId: null, requestedMethod: 'Z04', sourceReference: 'Avtal v1', sourceVersion: '1' }))
    expect((await revoke(method)).error?.message).toBe('contract_intake_artifact_scope_required')
  })

  it('en skyddad kunds uppgifter återkallas bara av den som får hantera skyddade kunder', async () => {
    const archived = await approve()
    await db.exec(`create or replace function gridex_protected_customers.is_protected_v1(p_company_id uuid, p_customer_id uuid) returns boolean language sql stable as $f$ select true $f$`)
    expect((await revoke(archived)).error).toMatchObject({ code: '42501', message: 'protected_customer_handler_required' })
  })

  it('ett annat bolags version påverkar inte vårt', async () => {
    await approvedBrp(db, B)
    await approve({ street: 'Vår gata 1' })
    await approve({ street: 'Deras gata 2', sourceVersion: '2' }, B)
    expect([await applies(), await applies(start, B)]).toEqual(['Vår gata 1', 'Deras gata 2'])
  })
})

describe('nätägaren prövas för varje riktning', () => {
  const network = async () => (await db.query<{ network: { status: string; blocker?: string } }>(`select gridex_brp_changes.supply_network_v1($1, 'test', $2, $3) as network`, [A.company, GRID.ediel, GRID.area])).rows[0].network
  const production = { direction: 'production', brpEdielId: OTHER_BRP.ediel, validFrom: stockholmDay(-5) }
  const roleLost = () => tamper(`update public.platform_actor_roles set is_active = false where actor_id = $1`, [OTHER_BRP.actor])

  it('en ändrad balansansvarig för produktion stoppar inte förbrukning', async () => {
    await approvedBrp(db, A)
    await approvedBrp(db, A, production)
    await roleLost()
    expect(await network()).toMatchObject({ status: 'authorized' })
  })

  it('utan någon giltig riktning stoppas nätägaren med skälet', async () => {
    const consumption = await approvedBrp(db, A)
    await approvedBrp(db, A, production)
    await roleLost()
    await revokeBrp(db, A, consumption.registrationId)
    expect(await network()).toMatchObject({ status: 'held', blocker: 'registered_brp_market_registry_changed' })
  })

  it('ett annat bolags uppgift prövas aldrig, varken när den styrker eller när den stoppar', async () => {
    const none = await network()
    await approvedBrp(db, B)
    expect(await network()).toEqual(none)
    expect(none).toMatchObject({ status: 'held' })
    expect(none.blocker).not.toBe('registered_brp_market_registry_changed')
  })

  it('ett annat bolags signerade nätkälla stänger inte vår registrerade väg', async () => {
    await approvedBrp(db, A)
    await tamper(`insert into gridex_network_registry_sources.artifacts(id, company_id, environment, network_actor_id, claims, claims_hash, source_bytes, source_hash, source_reference, source_version, submitted_by)
      values ($1, $2, 'test', $3, $4::jsonb, repeat('a', 64), 'x', repeat('b', 64), 'syntetisk', '1', $5)`, [ORIGIN, B.company, GRID.actor, JSON.stringify({ networkEdielId: GRID.ediel }), B.registrar])
    const origin = (company: string) => tamper(`insert into gridex_network_registry_sources.origins(id, artifact_id, review_id, company_id, environment, network_actor_id, registry_version) values ($1, $1, $1, $2, 'test', $3, '1')`, [ORIGIN, company, GRID.actor])
    await db.exec('savepoint origin')
    await origin(B.company)
    expect(await network()).toMatchObject({ status: 'authorized' })
    await db.exec('rollback to savepoint origin')
    // Samma källa i vårt eget bolag avgör ensam, som förut.
    await origin(A.company)
    expect((await network()).status).toBe('held')
  })

  it('en återkallad riktning räknas inte', async () => {
    await revokeBrp(db, A, (await approvedBrp(db, A)).registrationId)
    expect((await network()).status).toBe('held')
  })
})

describe('utdrag ur ett hävningsoriginal (Z08H)', () => {
  async function archived(bytes: Buffer, mimeType = 'application/pdf') {
    const supply = await seedRunningSupply(db, A)
    await approvedBrp(db, A)
    await registerTermination(db, A, stockholmDay(0))
    return must(archiveRescission(db, A, supply, stockholmDay(0), undefined, { bytesBase64: base64(bytes), mimeType }))
  }
  const review = (artifact: Awaited<ReturnType<typeof archived>>, page: number | null, changes: Record<string, unknown> = {}) =>
    must(reviewRescission(db, A, artifact, A.reviewer, { ...(page === null ? {} : { sourceClauseAttestation: { page, confirmed: true } }), ...changes }))
  const ATTESTATION = 'registered_rescission_clause_attestation_required'
  const OUTSIDE = 'registered_rescission_clause_page_outside_original'

  it.each([['kod ur PDF-filen', pdf(ORIGINAL, true), 'endobj'], ['text som står i klartext', pagedPdf(ORIGINAL, 2), 'Avtalet hävs på grund av väsentligt kontraktsbrott.']])('%s räcker inte utan intyg', async (_name, bytes, quote) => {
    const artifact = await archived(bytes)
    expect(bytes.includes(quote)).toBe(true)
    expect(await review(artifact, null, { sourceClauseQuote: quote })).toMatchObject({ status: 'held', missing: [ATTESTATION] })
    expect(await review(artifact, 1)).toMatchObject({ status: 'authorized', missing: [] })
  })

  it('i en textfil prövas maskinellt och behöver inget intyg', async () => {
    const artifact = await archived(Buffer.from(ORIGINAL), 'text/plain')
    expect(await review(artifact, null, { sourceClauseQuote: 'Står inte i originalet.' })).toMatchObject({ status: 'held', missing: ['actual_original_legal_source_clause_required'] })
    expect(await review(artifact, null)).toMatchObject({ status: 'authorized', missing: [] })
    expect((await db.query(`select clause_attested_page from gridex_supply_rescission.reviews where decision = 'approved'`)).rows).toEqual([{ clause_attested_page: null }])
  })

  it('en PDF som har lämnats in som text godtas inte, inte ens när utdraget står i filen', async () => {
    const artifact = await archived(pagedPdf(ORIGINAL, 1), 'text/plain')
    for (const page of [null, 1]) expect(await review(artifact, page)).toMatchObject({ status: 'held', missing: ['actual_original_legal_source_clause_required'] })
  })

  it('en sida efter den sista godtas inte, den sista gör det', async () => {
    const artifact = await archived(pagedPdf(ORIGINAL, 2))
    expect(await review(artifact, 3)).toMatchObject({ status: 'held', missing: [OUTSIDE] })
    expect(await review(artifact, 2)).toMatchObject({ status: 'authorized' })
  })

  it('när sidantalet inte går att läsa säkert stoppas inte intyget', async () => {
    const artifact = await archived(pdf(ORIGINAL, true))
    expect(await review(artifact, 40)).toMatchObject({ status: 'authorized' })
  })

  it.each<[string, Buffer, number | null]>([
    ['en sida', pagedPdf('text', 1), 1], ['tolv sidor', pagedPdf('text', 12), 12],
    ['komprimerade objekt', pagedPdf('text', 2, '9 0 obj\n<< /Type /ObjStm >>\nendobj\n'), null], ['kryptering', pagedPdf('text', 2, 'trailer\n<< /Encrypt 9 0 R >>\n'), null],
    ['en senare ändring som tar bort en sida', Buffer.concat([pagedPdf('text', 2), Buffer.from('2 0 obj\n<< /Type /Pages /Kids [3 0 R] /Count 1 >>\nendobj\n%%EOF\n')]), null],
    ['fel antal i sidträdet', Buffer.from(pagedPdf('text', 2).toString().replace('/Count 2', '/Count 3')), null], ['ingen sida', pdf('text', false), null], ['en textfil', Buffer.from('text'), null],
  ])('sidantalet för %s', async (_name, bytes, expected) => {
    expect((await db.query<{ pages: number | null }>(`select gridex_supply_rescission.pdf_page_count_v1(decode($1, 'base64')) as pages`, [base64(bytes)])).rows[0].pages).toBe(expected)
  })
})

it('de interna funktionerna når varken klienter eller servernyckeln', async () => {
  const names = ['gridex_customer_masterdata.declaration_at_v1(uuid,uuid,text,timestamptz)', 'gridex_customer_masterdata.replaced_from_v1(uuid)', 'gridex_customer_masterdata.basis_v1(uuid,uuid,uuid,timestamptz,text,text,timestamptz,jsonb)',
    'gridex_brp_changes.supply_network_v1(uuid,text,text,text)', 'gridex_contract_source_intake.terminal_read_body_v1(uuid,uuid,uuid)', 'gridex_supply_rescission.pdf_page_count_v1(bytea)', 'gridex_supply_rescission.clause_basis_v1(gridex_supply_rescission.artifacts,jsonb)']
  const open = (await db.query(`select name, role from unnest($1::text[]) name cross join unnest(array['anon', 'authenticated', 'service_role']) role where has_function_privilege(role, name, 'execute')`, [names])).rows
  expect(open).toEqual([])
})
