// Hela kedjan från nätägarregistrets fil till beslutet att få sända, på hela schemat och genom de riktiga funktionerna:
// granskad fil, publicering, certifikatkontroll, spärrlistor, godkännande, bolagens vägar och certifikatprövningen vid sändning.
// Utfärdare, certifikat, spärrlistor och katalog är påhittade och finns bara i provet. Inget meddelande sänds.
import { execFileSync } from 'node:child_process'
import { createHash, X509Certificate } from 'node:crypto'
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import type { PGlite } from '@electric-sql/pglite'
import { afterAll, afterEach, beforeAll, expect, it, vi } from 'vitest'
import { AGENT_CLIENTS, BUILD, createProductionActivationDatabase, prepareAgentClients } from './helpers/productionActivationDatabase'
import { APPROVER, SHARED_ADDRESS, seed, uid } from './helpers/newBusinessGateDatabase'
import { isCaptured, topLevelStatements } from './helpers/forwardMigration'
import { applyPendingMigrations } from './helpers/pendingMigrations'
import { pgliteServiceClient } from './helpers/pgliteServiceClient'

const io = vi.hoisted(() => ({ db: null as unknown as PGlite, search: vi.fn(), company: '', noLogin: false }))
const who = () => ({ userId: APPROVER, companyId: io.company, isAdmin: true, isPlatformAdmin: true, roles: ['super_admin'] })
vi.mock('server-only', () => ({}))
vi.mock('next/cache', () => ({ revalidatePath: () => undefined }))
vi.mock('ldapts', () => ({ Client: class { search = io.search; async unbind() {} } }))
vi.mock('@/lib/admin/guards', () => ({ requirePlatformAdminActionAccess: async () => { if (io.noLogin) throw Error('login_required'); return who() }, requirePlatformAdminAccess: async () => who() }))
vi.mock('@/lib/supabase/service', () => ({ supabaseService: pgliteServiceClient(() => io.db) }))
vi.mock('@/lib/ediel/ruleEditionReadiness', async original => ({ ...await original<object>(), readEdielRuleEditionReadiness: async () => ({ status: 'match', message: 'ok' }) }))

const [A, B] = AGENT_CLIENTS
const host = 'sodir01.expisoft.se', address = 'nat@motpart.example', moved = 'ny@motpart.example', receiver = '34001', actor = uid(7001)
const versions = ['v2', 'v3'] as const
type Version = typeof versions[number]
const sha = (value: Buffer) => createHash('sha256').update(value).digest('hex')

const stamp = (minutes: number) => new Date(Date.now() + minutes * 60_000).toISOString().replace(/[-:T]|\.\d+/g, '')

function issuer(v: Version) {
  const org = v === 'v2' ? 'Steria AB' : 'Expisoft AB', cwd = mkdtempSync(join(tmpdir(), 'send-chain-'))
  const run = (...args: string[]) => execFileSync('openssl', args, { cwd, stdio: 'pipe', timeout: 60_000 })
  const write = (file: string, text: string) => writeFileSync(join(cwd, file), text, { mode: 0o600 })
  try {
    run('req', '-x509', '-newkey', v === 'v2' ? 'rsa:2048' : 'rsa:4096', '-nodes', '-keyout', 'issuer.key', '-out', 'issuer.pem', '-days', '30', v === 'v2' ? '-sha1' : '-sha256',
      '-subj', `/C=SE/O=${org}/CN=EDIEL CA ${v}`, '-addext', 'basicConstraints=critical,CA:TRUE', '-addext', 'keyUsage=critical,keyCertSign,cRLSign')
    write('serial', '1000\n'); write('index', '')
    write('ca.cnf', ['[ca]', 'default_ca=main', '[main]', 'database=index', 'new_certs_dir=.', 'certificate=issuer.pem', 'private_key=issuer.key',
      'serial=serial', 'default_days=10', 'default_crl_days=1', 'default_md=sha256', 'policy=policy', '[policy]', 'commonName=supplied', 'emailAddress=supplied'].join('\n'))
    write('ext', ['basicConstraints=critical,CA:FALSE', 'keyUsage=critical,keyEncipherment', 'extendedKeyUsage=emailProtection', `certificatePolicies=1.2.752.54.9.2.16.${v === 'v3' ? 2 : 1}`].join('\n'))
    const issue = (name: string, mail: string) => {
      run('req', '-new', '-newkey', 'rsa:2048', '-nodes', '-keyout', name + '.key', '-out', name + '.csr', '-subj', `/CN=Prov ${v}/emailAddress=${mail}`)
      run('ca', '-config', 'ca.cnf', '-batch', '-in', name + '.csr', '-out', name + '.pem', '-notext', '-extfile', 'ext')
    }
    issue('leaf', address); issue('next', moved)
    // Den senare listan är nyare än den första, som hos utfärdaren.
    const list = (minutes: number) => { run('ca', '-config', 'ca.cnf', '-gencrl', '-crl_lastupdate', stamp(minutes), '-crl_nextupdate', stamp(1440), '-out', 'list'); return run('crl', '-in', 'list', '-outform', 'DER') }
    const clean = list(0), pem = (file: string) => new X509Certificate(readFileSync(join(cwd, file)))
    const root = pem('issuer.pem'), leaf = pem('leaf.pem'), next = pem('next.pem')
    for (const name of ['leaf', 'next']) run('ca', '-config', 'ca.cnf', '-revoke', name + '.pem')
    return { dn: `cn=EDIEL CA ${v},o=${org},c=SE`, root, leaf, next, clean, revoked: list(0.1) }
  } finally { rmSync(cwd, { recursive: true, force: true }) }
}

let db: PGlite, ca: Record<Version, ReturnType<typeof issuer>>
const rows = async <T = Record<string, unknown>>(sql: string, args: unknown[] = []) => (await db.query<T>(sql, args)).rows
const company = (name: string, id: string, org: string, routes: string) => `<Company><Name>${name}</Name><Role>Netowner</Role>
  <Identifiers><Key Type="EdielId">${id}</Key><Key Type="OrgNo">${org}</Key></Identifiers>${routes}</Company>`
const details = (family: string, id: string, mail: string, sub = '') => `<EDIFACTDetails Type="${family}"><PartyId>${id}</PartyId><InterchangePartyId>${id}</InterchangePartyId>
  <CommunicationAddress Type="SMTP">${mail}</CommunicationAddress>${sub}</EDIFACTDetails>`
const file = (mail: string, minutes: number) => `<CompanyListMessage><Header GeneratedAt="${new Date(Date.now() - minutes * 60_000).toISOString()}"/><Market Code="EL" Country="SE">
  ${company('Vinterbergets Elnät', receiver, '5560011234', details('PRODAT', receiver, mail, '<SubAddress>PRODAT</SubAddress>') + details('UTILTS', receiver, mail))}
</Market></CompanyListMessage>`

/** Superadmin läser in filen, godkänner den, ser ändringarna och publicerar dem. */
async function publish(xml: string) {
  const archive = await import('@/lib/actor-registry/registryReviewArchive')
  const id = await archive.archiveReview(APPROVER, Buffer.from(xml))
  const { item } = await archive.readReview(APPROVER, id)
  await archive.approveReviewedFile(APPROVER, { previewId: id, sourceSha256: item.sourceSha256, snapshotSha256: item.snapshotSha256, planSha256: item.planSha256 })
  const { previewElectricityChanges } = await import('@/lib/actor-registry/previewElectricityChanges')
  const preview = await previewElectricityChanges(APPROVER, id)
  const { confirmElectricityChanges } = await import('@/lib/actor-registry/confirmElectricityChanges')
  return confirmElectricityChanges(APPROVER, id, preview.approval!.reference)
}
const registry = () => rows(`select message_family family,communication_address address,registry_market market,status,is_verified verified,auto_send_allowed send from platform_actor_routes where party_id='${receiver}' order by registry_market nulls first,1`)
const review = async () => (await import('@/lib/ediel/registrySendApproval')).readSendReview(APPROVER)
const fetchLists = async (change: Partial<Record<Version, Buffer>> = {}) => (await import('@/lib/ediel/security/crl/issuerLists'))
  .fetchIssuerLists(async ({ dn }) => { const v = dn.includes('v2') ? 'v2' : 'v3'; return [change[v] ?? ca[v].clean] })

beforeAll(async () => {
  for (const [key, value] of Object.entries({ ...BUILD, EDIEL_SMTP_FROM: SHARED_ADDRESS, EDIEL_SMTP_HOST: 'smtp.example.invalid', EDIEL_SMTP_PORT: '465',
    EDIEL_SMTP_USER: SHARED_ADDRESS, EDIEL_SMTP_PASS: 'prov', EDIEL_CRL_ALLOWED_HOSTS: host })) vi.stubEnv(key, value)
  ca = { v2: issuer('v2'), v3: issuer('v3') }
  io.company = A.company
  io.search.mockImplementation(async (dn: string, options: { filter: string }) => {
    const v = versions.find(key => ca[key].dn.toLowerCase() === dn.toLowerCase())
    if (v) return { searchEntries: [{ dn, 'cACertificate;binary': ca[v].root.raw, 'certificateRevocationList;binary': ca[v].clean }], searchReferences: [] }
    const mail = [address, moved].find(value => options.filter === `(mail=${value})`)
    return { searchEntries: mail ? versions.map(key => ({ dn: `cn=${key}`, mail, 'userCertificate;binary': ca[key][mail === moved ? 'next' : 'leaf'].raw })) : [], searchReferences: [] }
  })
  db = io.db = await createProductionActivationDatabase()
  await prepareAgentClients(db)
  // Schemaexporten har tabeller men inga klassificeringsrader. Kör migreringens egen rad.
  const addressChange = '20270120680226_recipient_address_change.sql'
  if (isCaptured(addressChange)) {
    const statements = topLevelStatements(readFileSync('supabase/migrations/' + addressChange, 'utf8'))
      .filter(sql => /INSERT INTO public\.platform_table_classification/i.test(sql))
    expect(statements).toHaveLength(1)
    await db.exec(statements[0])
  }
  await applyPendingMigrations(db, '99999999999999')
  // Som i produktion: två godkända utfärdare och en äldre aktör vars vägar saknar marknad. Certifikaten är hämtade från katalogen.
  const time = (value: string) => new Date(value).toISOString()
  await seed(db, `
    update companies set lifecycle_status='active' where id in ('${A.company}','${B.company}');
    insert into platform_market_actors(id,name,status) select distinct i.actor_id,'Bolag '||i.identifier_value,'active' from platform_actor_identifiers i where not exists(select from platform_market_actors a where a.id=i.actor_id);
    insert into platform_market_actors(id,name,legal_name,org_number,status,match_status,visible_to_tenants,source) values('${actor}','Vinterbergets Elnät','Vinterbergets Elnät','5560011234','active','verified',true,'xml_import');
    insert into platform_actor_roles(actor_id,actor_role,is_active) values('${actor}','grid_owner',true);
    insert into platform_actor_identifiers(actor_id,identifier_type,identifier_value,is_verified,source) values('${actor}','EdielId','${receiver}',true,'xml_import');
    insert into grid_owners(id,name,owner_code,ediel_id,org_number,platform_market_actor_id,actor_registry_status) values('${uid(7101)}','Vinterbergets Elnät','${receiver}','${receiver}','5560011234','${actor}','verified');
    ${(['PRODAT', 'UTILTS'] as const).map((family, i) => `insert into platform_actor_routes(id,actor_id,environment,message_family,status,is_verified,auto_send_allowed,communication_type,communication_address,party_id,interchange_party_id,subaddress,source)
      values('${uid(7201 + i)}','${actor}','production','${family}','active',true,true,'SMTP','${address}','${receiver}','${receiver}',${i ? 'null' : "'PRODAT'"},'xml_import');`).join('')}
    ${versions.map(v => `insert into platform_actor_certificates(actor_id,ediel_id,environment,purpose,status,certificate_type,source,fingerprint_sha256,valid_from,valid_to,raw_certificate_pem,metadata)
      values('${actor}','${receiver}','production','encryption','valid','smime','expisoft_ldap','${sha(ca[v].leaf.raw)}','${time(ca[v].leaf.validFrom)}','${time(ca[v].leaf.validTo)}','${ca[v].leaf}','{"lookupEmail":"${address}"}');
    insert into gridex_certificate_trust.ca_root_decisions(environment,version,root_der,root_sha256,source_reference,valid_from,valid_to,verified_by,verified_at,approved_at)
      values('production','${v}',decode('${ca[v].root.raw.toString('base64')}','base64'),'${sha(ca[v].root.raw)}','synthetic','${time(ca[v].root.validFrom)}','${time(ca[v].root.validTo)}','${APPROVER}',now(),now());`).join('')}`)
}, 600_000)
afterAll(async () => { vi.unstubAllEnvs(); await db?.close() })

/** Schemalagd körning utan inloggning. Timgränsen mellan två försök hoppas över i provet. */
const register = async () => {
  await db.exec(`update gridex_certificate_trust.recipient_checks set started_at=started_at-interval '2 hours',finished_at=finished_at-interval '2 hours'`)
  const { runRecipientChecks } = await import('@/lib/ediel/security/publishedRecipientRun')
  io.noLogin = true
  try { return await runRecipientChecks() } finally { io.noLogin = false }
}
const states = (value: Awaited<ReturnType<typeof review>>) => value!.items.map(item => [item.family, item.reason ?? item.state])
const approveList = async () => {
  const list = await review()
  return (await import('@/lib/ediel/registrySendApproval')).approveSendReview(APPROVER, { planId: list!.planId, listSha256: list!.listSha256 })
}
const night = async () => (await import('@/lib/ediel/operations/actorAutoReadiness')).runFullActorAutoReadiness()
type Route = { company: string; id: string; channel: string; family: string; to: string; application: string | null }
const open = () => rows<Route>(`select p.company_id company,p.id,p.communication_route_id channel,p.message_family family,p.receiver_email "to",p.application_reference application
  from ediel_route_profiles p join communication_routes c on c.id=p.communication_route_id
  where p.receiver_ediel_id='${receiver}' and p.environment='production' and p.message_family in ('PRODAT','UTILTS') and p.is_enabled and p.is_active and c.is_active and p.is_production_ready order by 1,4`)
async function attest(id: string) {
  const { readProductionAttestation, finishProductionApproval } = await import('@/lib/ediel/productionAttestation')
  const view = await readProductionAttestation(id, APPROVER), selection = ['supplier|PRODAT', 'supplier|UTILTS']
  await rows(`select public.ediel_attest_production_v1($1,$2,$3,$4,'{}','{}',null)`, [APPROVER, id, selection, `v2:${view.digest}`])
  return finishProductionApproval({ companyId: id, actorUserId: APPROVER, selection, heldDigest: null })
}
/** Samma prövningar som sändningen gör före krypteringen. Inget meddelande skapas. */
async function sendDecision(route: Route) {
  const { requireRegistryDispatchSource } = await import('@/lib/actor-registry/registryMarketSource')
  const source = await requireRegistryDispatchSource({ companyId: route.company, communicationRouteId: route.channel, routeProfileId: route.id,
    environment: 'production', messageFamily: route.family, applicationReference: route.application })
  expect(source.wire.address).toBe(route.to)
  const { evaluateRouteProfileProductionReadiness } = await import('@/lib/ediel/routeProfileProductionReadiness')
  const checked = await evaluateRouteProfileProductionReadiness({ routeProfileId: route.id })
  const [{ allowed }] = await rows<{ allowed: boolean }>(`select allowed from canonical_tenant_operation_decision($1,'ediel.production.send')`, [route.company])
  if (route.family === 'UTILTS') return { blockers: checked.blockers.map(item => item.code), allowed, certificates: [] }
  const { resolveOutboundRecipientCertificate } = await import('@/lib/ediel/security/outboundRecipientCertificate')
  const found = await resolveOutboundRecipientCertificate({ companyId: route.company, routeProfileId: route.id, receiverEdielId: receiver, receiverSubaddress: 'PRODAT',
    messageFamily: 'PRODAT', businessCode: 'Z03', environment: 'production', smtpTo: route.to })
  const { assertCrlAllowsEncryptedSend } = await import('@/lib/ediel/security/crl/crlSendGate')
  const decision = await assertCrlAllowsEncryptedSend({ message: { id: uid(9999), company_id: route.company, environment: 'production', message_family: 'PRODAT', message_code: 'Z03' },
    receiverEdielId: receiver, receiverSubaddress: 'PRODAT', smtpTo: route.to, actorUserId: APPROVER, requireAuthority: true,
    verifiedRecipients: found.recipientCertificates.map(item => item.trustEvidence), skippedRecipients: found.skippedCertificates })
  await decision!.assertStillCurrent!()
  return { blockers: checked.blockers.map(item => item.code), allowed, certificates: found.recipientCertificates.map(item => item.fingerprintSha256!.replaceAll(':', '').toLowerCase()).sort() }
}
const leaves = (kind: 'leaf' | 'next') => versions.map(v => sha(ca[v][kind].raw)).sort()
const families = async () => (await open()).map(route => [route.company, route.family, route.to])
const expectOpen = async (mail: string) => expect(await families()).toEqual([[A.company, 'PRODAT', mail], [A.company, 'UTILTS', mail]])
afterEach(async () => {
  for (const table of ['ediel_messages', 'ediel_message_intents', 'ediel_outbox', 'outbound_requests']) expect(await rows('select 1 from ' + table), table).toEqual([])
})

it('publicerar filen och lämnar alla nya vägar stängda', async () => {
  await publish(file(address, 60))
  expect((await registry()).filter(row => row.market === 'EL')).toEqual(['PRODAT', 'UTILTS'].map(family => ({ family, address, market: 'EL', status: 'active', verified: true, send: false })))
  expect((await registry()).filter(row => row.market === null && (row.verified || row.send))).toEqual([])
}, 120_000)

it('kräver registrerat certifikat och båda spärrlistorna innan något kan godkännas', async () => {
  expect(states(await review())).toEqual([['PRODAT', 'certificate_missing'], ['UTILTS', 'issuer_lists_missing']])
  expect(await register()).toEqual({ checked: 1, held: 0, unclear: 0, stopped: 'idle' })
  expect(states(await review())).toEqual([['PRODAT', 'crl_missing'], ['UTILTS', 'issuer_lists_missing']])
  expect((await fetchLists()).map(item => item.ok)).toEqual([true, true])
  expect(states(await review())).toEqual([['PRODAT', 'ready'], ['UTILTS', 'ready']])
}, 120_000)

it('öppnar inget åt ett godkänt bolag förrän superadmin har godkänt nätägarens vägar', async () => {
  await seed(db, `delete from ediel_agt_readiness; delete from ediel_retest_invalidations;
    update companies set ediel_shared_transport_mode='shared_platform_mailbox' where id in ('${A.company}','${B.company}');
    insert into tenant_message_capabilities(company_id,environment,message_family,message_code,direction,is_enabled,valid_from) values ('${A.company}','production','UTILTS','E73','outbound',true,'2026-01-01') on conflict do nothing`)
  expect(await attest(A.company)).toMatchObject({ status: 'waiting' })
  await night()
  expect((await registry()).filter(row => row.send)).toEqual([]); expect(await families()).toEqual([])
  expect(await approveList()).toMatchObject({ status: 'approved' })
  expect(await families()).toEqual([])
  expect(await night()).toMatchObject({ ok: true, approvals: { activated: 1, failed: 0 } })
  await expectOpen(address)
}, 180_000)

it('kontrollen körs av servern, loggas som systemets och gäller alla bolag, även ett som skapas senare', async () => {
  expect(await rows(`select started_by,outcome,actor_user_id,checked_via_company_id is not null via from gridex_certificate_trust.recipient_checks`))
    .toEqual([{ started_by: 'schedule', outcome: 'checked', actor_user_id: APPROVER, via: true }])
  expect(await rows(`select actor_type,system_actor,actor_user_id,company_id,metadata->>'issuerApprovedBy' approver from audit_logs where action='registry_recipient_checked_automatically'`))
    .toEqual([{ actor_type: 'system', system_actor: 'ediel_recipient_check', actor_user_id: null, company_id: null, approver: APPROVER }])
  const later = uid(7901)
  await seed(db, `insert into companies(id,name,status,is_active,lifecycle_status) values('${later}','Senare bolag','active',true,'active')`)
  for (const id of [A.company, B.company, later]) {
    const [{ v }] = await rows<{ v: { platformShared: boolean; recipientFingerprints: string[] } }>('select gridex_certificate_trust.registered_read_v1($1,$2) v', [id, receiver])
    expect(v, id).toMatchObject({ platformShared: true }); expect([...v.recipientFingerprints].sort()).toEqual(leaves('leaf'))
  }
  await seed(db, `update companies set status='onboarding',is_active=false where id='${later}'`)
}, 60_000)

it('läsningen av en mottagare svarar som den tidigare funktionen', async () => {
  const text = (name: string) => readFileSync('supabase/migrations/' + name, 'utf8')
  const old = (source: string, name: string) => { const start = source.search(new RegExp(`CREATE (OR REPLACE )?FUNCTION public\\.${name}\\(`)); return source.slice(start, source.indexOf('END $$;', start) + 7) }
  await db.exec(old(text('20270120680222_existing_recipient_receipts.sql'), 'ediel_registry_recipient_preview_v1').replace('recipient_preview_v1', 'recipient_preview_old'))
  await db.exec(old(text('20270120679801_registry_recipient_row.sql'), 'ediel_registry_recipient_row_v1').replace('recipient_row_v1', 'recipient_row_old').replaceAll('recipient_preview_v1', 'recipient_preview_old'))
  await db.exec('set role postgres')
  const same = async (name: string, args: string) => {
    const read = async (suffix: string) => { await db.exec(`begin; select set_config('role','service_role',true)`); try { return (await rows<{ v: unknown }>(`select public.${name}_${suffix}(${args})-'startedAtMs'-'finishedAtMs' v`))[0].v } finally { await db.exec('rollback') } }
    await db.exec(`grant execute on all functions in schema public to service_role`)
    const now = await read('v1'); expect(now).toBeTruthy(); expect(now).toEqual(await read('old'))
  }
  await same('ediel_registry_recipient_row', `'${APPROVER}','${A.company}','${receiver}'`)
  await same('ediel_registry_recipient_preview', `'${APPROVER}','${A.company}',null,0`)
}, 60_000)

it('låter Z03 och E73 gå vidare till sändning, bara för det godkända bolaget', async () => {
  const [prodat, utilts] = await open()
  expect(await sendDecision(prodat)).toEqual({ blockers: [], allowed: true, certificates: leaves('leaf') })
  expect(await sendDecision(utilts)).toEqual({ blockers: [], allowed: true, certificates: [] })
  await expect(sendDecision({ ...prodat, company: B.company })).rejects.toThrow()
}, 60_000)

it('behåller vägarna när en ny fil har samma uppgifter', async () => {
  await publish(file(address, 40))
  await night()
  await expectOpen(address)
  const [prodat, utilts] = await open()
  expect(await sendDecision(prodat)).toMatchObject({ blockers: [], allowed: true })
  expect(await sendDecision(utilts)).toMatchObject({ blockers: [], allowed: true })
}, 180_000)

it('håller avtalsvägen stängd när adressen ändras utan godkänt certifikat, flyttar mätvärdena och öppnar allt när adressen är tillbaka', async () => {
  await publish(file(moved, 30))
  // Den gamla vägen stoppas utan att nattens kontroll av de andra vägarna och bolagen avbryts.
  expect(await night()).toMatchObject({ ok: true, routeProfiles: { errors: [] }, gridOwnerRoutes: { opened: 0, failed: 0, heldReasons: { new_address_not_approved_for_sending: 2 } } })
  // Inget får gå till den gamla adressen.
  expect((await open()).filter(route => route.family === 'PRODAT')).toEqual([])
  expect(states(await review())).toEqual([['PRODAT', 'certificate_address_changed'], ['UTILTS', 'ready']])
  expect(await approveList()).toMatchObject({ status: 'approved', count: 1 })
  expect(await night()).toMatchObject({ ok: true, gridOwnerRoutes: { opened: 1, failed: 0 } })
  expect(await families()).toEqual([[A.company, 'UTILTS', moved]])
  expect(await sendDecision((await open())[0])).toMatchObject({ blockers: [], allowed: true })
  const { readUnmovedGridOwnerRoutes } = await import('@/lib/ediel/verifiedGridOwnerRoutes')
  expect((await readUnmovedGridOwnerRoutes()).items).toEqual([{ receiver, family: 'PRODAT', reason: 'new_address_not_approved_for_sending', companies: 1 }])

  await publish(file(address, 20))
  await night()
  expect(states(await review())).toEqual([['PRODAT', 'ready'], ['UTILTS', 'ready']])
  expect(await approveList()).toMatchObject({ status: 'approved', count: 2 })
  // Mätvärdesvägen är tillbaka. Avtalsvägen stängdes av kontrollen och öppnas bara av en person.
  expect(await night()).toMatchObject({ ok: true, gridOwnerRoutes: { opened: 1, failed: 0, heldReasons: { closed_by_check: 1 } } })
  expect(await families()).toEqual([[A.company, 'UTILTS', address]])
  const [closed] = await rows<{ id: string }>(`select id from ediel_route_profiles where company_id=$1 and message_family='PRODAT' and environment='production' and receiver_ediel_id='${receiver}'`, [A.company])
  const { approveRouteProfileForProduction } = await import('@/lib/ediel/routeProfileProductionReadiness')
  expect(await approveRouteProfileForProduction({ routeProfileId: closed.id, actorUserId: APPROVER })).toMatchObject({ ready: true, blockers: [] })
  await expectOpen(address)
  expect((await readUnmovedGridOwnerRoutes()).items).toEqual([])
  const [prodat, utilts] = await open()
  expect(await sendDecision(prodat)).toEqual({ blockers: [], allowed: true, certificates: leaves('leaf') })
  expect(await sendDecision(utilts)).toMatchObject({ blockers: [], allowed: true })
}, 400_000)

it('öppnar avtalsvägen till den nya adressen först när certifikatet är bytt, kontrollerat och godkänt på nytt', async () => {
  await publish(file(moved, 10))
  expect(await night()).toMatchObject({ ok: true, routeProfiles: { errors: [] } })
  expect((await open()).filter(route => route.family === 'PRODAT')).toEqual([])
  expect(states(await review())).toEqual([['PRODAT', 'certificate_address_changed'], ['UTILTS', 'ready']])
  const { changeRecipientAddress, readAddressChanges } = await import('@/lib/ediel/security/recipientAddressChange')
  const [change, ...more] = await readAddressChanges(APPROVER, A.company)
  expect(more).toEqual([]); expect(change.receiverEdielId).toBe(receiver)
  expect(await changeRecipientAddress(change)).toBe('changed')
  // Bytet är varken en kontroll eller ett godkännande.
  expect(states(await review())).toEqual([['PRODAT', 'registration_missing'], ['UTILTS', 'ready']])
  await night()
  expect((await open()).filter(route => route.family === 'PRODAT')).toEqual([])
  expect(await register()).toEqual({ checked: 1, held: 0, unclear: 0, stopped: 'idle' })
  expect(states(await review())).toEqual([['PRODAT', 'ready'], ['UTILTS', 'ready']])
  await night()
  expect((await open()).filter(route => route.family === 'PRODAT')).toEqual([])
  expect(await approveList()).toMatchObject({ status: 'approved', count: 2 })
  expect(await night()).toMatchObject({ ok: true, gridOwnerRoutes: { failed: 0 } })
  await expectOpen(moved)
  const [prodat, utilts] = await open()
  expect(await sendDecision(prodat)).toEqual({ blockers: [], allowed: true, certificates: leaves('next') })
  expect(await sendDecision(utilts)).toMatchObject({ blockers: [], allowed: true })
}, 400_000)

/** Bara den isolerade PostgreSQL-körningen har flera samtidiga sessioner. */
async function concurrentReturn(change: { key: string }) {
  const { secondSession, waitsForLock } = await import('../scripts/helpers/ownerRoutesPglite')
  const { lookupPublishedRecipientDirectory } = await import('@/lib/ediel/security/expisoftCertificateDirectory')
  const { supabaseService } = await import('@/lib/supabase/service')
  const result = await supabaseService.rpc('ediel_recipient_address_changes_v1' as never, { p_actor_user_id: APPROVER, p_company_id: A.company } as never)
  const [route] = result.data as unknown as { routeId: string }[]
  expect(await lookupPublishedRecipientDirectory({ companyId: A.company, routeId: route.routeId, receiverEdielId: receiver })).toMatchObject({ status: 'logged' })
  const one = await secondSession(), two = await secondSession()
  const pid = (await two.query<{ pid: number }>('select pg_backend_pid() pid')).rows[0].pid
  const press = async (session: typeof one) => (await session.query<{ v: { receiptId: string } }>(
    'select public.ediel_recipient_address_change_v1($1,$2,$3,$4) v', [APPROVER, A.company, receiver, change.key])).rows[0].v
  const begin = async () => { for (const session of [one, two]) await session.query('begin; set local role service_role') }

  // En verklig registerpublicering med nyare uppgifter håller låsen. Vid återställning måste bytet åter läsa A.
  const archive = await import('@/lib/actor-registry/registryReviewArchive')
  const id = await archive.archiveReview(APPROVER, Buffer.from(file(moved, 2)))
  const { item } = await archive.readReview(APPROVER, id)
  await archive.approveReviewedFile(APPROVER, { previewId: id, sourceSha256: item.sourceSha256, snapshotSha256: item.snapshotSha256, planSha256: item.planSha256 })
  const { prepareElectricityChanges } = await import('@/lib/actor-registry/previewElectricityChanges')
  const { input, preview } = await prepareElectricityChanges(APPROVER, id)
  const args = [APPROVER, id, JSON.stringify(input.p_recomputed_plan), JSON.stringify(input.p_records), preview.bindingSha256]
  await one.query('set role service_role')
  await one.query('select public.ediel_confirm_registry_changes_v1($1,$2,$3,$4,$5)', args)
  await begin()
  try {
    expect((await one.query('select public.ediel_commit_registry_changes_v1($1,$2,$3,$4,$5) v', args)).rows[0].v).toMatchObject({ published: true })
    const pending = press(two)
    await waitsForLock(db, pid)
    await one.query('rollback')
    expect((await pending).receiptId).toBeTruthy()
  } finally { await Promise.all([one.query('rollback'), two.query('rollback')]) }

  // Två samtidiga klick med samma underlag ska få samma kvitto och göra ett enda byte.
  await begin()
  try {
    const first = await press(one)
    const second = press(two)
    await waitsForLock(db, pid)
    await one.query('commit')
    expect(await second).toEqual(first)
    await two.query('commit')
    expect(await rows('select id from gridex_certificate_trust.recipient_address_changes where evidence_sha256=$1', [change.key])).toEqual([{ id: first.receiptId }])
  } finally { await Promise.all([one.query('rollback'), two.query('rollback')]) }
}

it('A → B → A återställer arkiverade rader men kräver ny kontroll och nytt godkännande före ordinarie sändningsbeslut', async () => {
  const { changeRecipientAddress, readAddressChanges } = await import('@/lib/ediel/security/recipientAddressChange')
  const [previous] = await open()
  expect(await sendDecision(previous)).toEqual({ blockers: [], allowed: true, certificates: leaves('next') })
  const archived = await rows("select id from ediel_certificates where owner_ediel_id=$1 and status='archived' order by id", [receiver])
  expect(archived).toHaveLength(2)
  await publish(file(address, 5))
  await night()
  await expect(sendDecision(previous)).rejects.toThrow()
  const [change] = await readAddressChanges(APPROVER, A.company)
  if (process.env.OWNER_ROUTES_NATIVE) await concurrentReturn(change)
  else expect(await changeRecipientAddress(change)).toBe('changed')
  expect(await rows("select id from ediel_certificates where owner_ediel_id=$1 and status='active' order by id", [receiver])).toEqual(archived)
  expect(states(await review())).toEqual([['PRODAT', 'ready'], ['UTILTS', 'ready']])
  await night()
  expect((await open()).filter(r => r.family === 'PRODAT')).toEqual([])
  await expect(sendDecision(previous)).rejects.toThrow()
  expect(await approveList()).toMatchObject({ status: 'approved', count: 2 })
  await night()
  await expectOpen(address)
  expect(await sendDecision((await open())[0])).toEqual({ blockers: [], allowed: true, certificates: leaves('leaf') })
}, 400_000)

it('nekar en annan person än superadmin att läsa och godkänna listan', async () => {
  const list = await review(), { readSendReview, approveSendReview } = await import('@/lib/ediel/registrySendApproval')
  for (const person of [A.handler, B.handler]) {
    await expect(readSendReview(person)).rejects.toThrow()
    await expect(approveSendReview(person, { planId: list!.planId, listSha256: list!.listSha256 })).rejects.toThrow()
  }
}, 30_000)

it('stoppar Z03 när mottagarens certifikat spärras, men inte E73', async () => {
  expect((await fetchLists({ v3: ca.v3.revoked })).map(item => item.ok)).toEqual([true, true])
  const [prodat, utilts] = await open()
  await expect(sendDecision(prodat)).rejects.toThrow()
  expect(await sendDecision(utilts)).toMatchObject({ blockers: [], allowed: true })
  expect(states(await review())).toEqual([['PRODAT', 'certificate_revoked'], ['UTILTS', 'approved']])
}, 60_000)

it('klassificerar adressbyten som gemensam plattformshistorik utan läsrätt för bolagen', async () => {
  const name = 'gridex_certificate_trust.recipient_address_changes'
  expect(await rows('select kind from platform_table_classification where table_name=$1', [name])).toEqual([{ kind: 'platform_shared' }])
  for (const role of ['anon', 'authenticated', 'service_role']) {
    expect(await rows("select has_table_privilege($1,$2,'select,insert,update,delete,truncate') as access", [role, name])).toEqual([{ access: false }])
  }
})
