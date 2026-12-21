// r443: R25, J13 (R44.3 rad 302)
// Löptiden för bolagets eget systemcertifikat genom det schemalagda jobbet och den riktiga
// adminåtgärden. Tabellen kommer ur schema.sql och certifikaten är äkta X.509 med syntetiska
// uppgifter. Ersatta portar: transport, inloggning och jobbets övriga prövningar.
import type { PGlite } from '@electric-sql/pglite'
import forge from 'node-forge'
import { afterAll, afterEach, beforeAll, beforeEach, expect, it, vi } from 'vitest'
import { asUser, callRpc, companyA, companyB, createRuleReviewDb, migration, operatorA, operatorB, tableFromSchema, uid, type Row } from './helpers/ruleReviewDb'

const port = vi.hoisted(() => ({ db: null as PGlite | null, user: '', company: '' }))
vi.mock('next/cache', () => ({ revalidatePath: vi.fn() }))
vi.mock('next/navigation', () => ({ redirect: (url: string) => { throw new Error(`redirect:${url}`) } }))
vi.mock('@/lib/supabase/service', () => ({ supabaseService: {
  rpc: (name: string, args: Row) => callRpc(port.db!, name, args, ['gridex_system_certificate_candidates_v1']),
  from: (table: string) => {
    const where: [string, unknown][] = []
    let columns = ''
    const query = { select: (list: string) => { columns = list; return query }, eq: (column: string, value: unknown) => { where.push([column, value]); return query },
      maybeSingle: async () => ({ data: JSON.parse(JSON.stringify((await port.db!.query(`SELECT ${columns} FROM ${table} WHERE ${where.map(([column], i) => `${column} = $${i + 1}`).join(' AND ')}`, where.map(([, value]) => value))).rows[0] ?? null)), error: null }) }
    return query
  } } }))
vi.mock('@/lib/admin/guards', () => ({ requireAdminActionAccess: async () => ({ userId: port.user, companyId: port.company }) }))
vi.mock('@/lib/tenant/scope', () => ({ requireOperationalCompanyId: async () => port.company }))
vi.mock('@/lib/ediel/operations/producerMandates', () => ({ reexamineProducerCases: async () => null }))
vi.mock('@/lib/ediel/operations/sharingStartReviews', () => ({ sweepSharingStarts: async () => null, documentSharingStartReceipt: vi.fn() }))
vi.mock('@/lib/metering/meteringDeadlineReviews', () => ({ runMeteringDeadlineReviews: async () => null, documentMeteringReview: vi.fn() }))

import { documentRuleReviewAction } from '@/app/admin/ediel/rule-reviews/actions'
import { recordSystemCertificateIssue, systemCertificateLifetime } from '@/lib/ediel/operations/systemCertificateReviews'
import { runRuleReviewSweep } from '@/lib/ediel/reviews/ruleReviewSweep'
import { parsePublicCertificate } from '@/lib/ediel/security/certificateCdp'

let keys: forge.pki.rsa.KeyPair
function certificate(notBefore: string, notAfter: string, ca = false) {
  const cert = forge.pki.createCertificate()
  cert.publicKey = keys.publicKey; cert.serialNumber = '0a1b'
  cert.validity.notBefore = new Date(notBefore); cert.validity.notAfter = new Date(notAfter)
  const name = [{ name: 'commonName', value: 'Syntetisk part' }]
  cert.setSubject(name); cert.setIssuer(name)
  if (ca) cert.setExtensions([{ name: 'basicConstraints', cA: true }])
  cert.sign(keys.privateKey, forge.md.sha256.create())
  return forge.pki.certificateToPem(cert)
}

let db: PGlite
beforeAll(async () => {
  keys = forge.pki.rsa.generateKeyPair({ bits: 1024, e: 0x10001 })
  db = port.db = await createRuleReviewDb()
  await db.exec(tableFromSchema('ediel_certificates'))
  await db.exec(migration('20261223200600_system_certificate_reviews.sql'))
}, 60_000)
afterAll(async () => { await db.close() })
beforeEach(async () => {
  vi.useFakeTimers({ toFake: ['Date'], now: new Date('2027-02-01T10:00:00Z') })
  port.user = operatorA; port.company = companyA; await db.exec('BEGIN')
})
afterEach(async () => { await db.exec('ROLLBACK'); vi.useRealTimers() })

const own = uid(61)
const store = (id: string, company: string | null, pem: string, usage = 'inbound_private') => db.query(`INSERT INTO ediel_certificates
  (id, company_id, certificate_fingerprint, secret_reference, environment, usage, public_certificate_pem) VALUES ($1,$2,'x','x','production',$3,$4)`, [id, company, usage, pem])
const reviews = async () => (await db.query<Row>(`SELECT id, company_id, subject_key, status, due_on, due_at, outcome, locked_facts, documentation, responsible_user_id FROM ediel_rule_reviews ORDER BY company_id`)).rows
const document = async (id: unknown, issuedOn: string) => {
  const data = new FormData()
  for (const [key, value] of Object.entries({ review_id: String(id), issued_on: issuedOn, reference: 'expisoft-besked-1' })) data.set(key, value)
  try { await documentRuleReviewAction(data) } catch (error) { return (error as Error).message }
  throw Error('åtgärden ska avslutas med redirect')
}

it('jobbet gör det egna certifikatet synligt och gissar inget utfärdande', async () => {
  await store(own, companyA, certificate('2027-01-06T00:00:00Z', '2032-01-05T00:00:00Z'))
  await store(uid(62), companyA, certificate('2027-01-06T00:00:00Z', '2032-01-05T00:00:00Z'), 'outbound_recipient')
  await store(uid(63), null, certificate('2027-01-06T00:00:00Z', '2032-01-05T00:00:00Z'))
  expect((await runRuleReviewSweep({ actorUserId: null })).systemCertificates).toEqual({ reviewed: 1, failed: 0 })
  expect(await reviews()).toMatchObject([{ company_id: companyA, status: 'watch', due_on: null, due_at: null,
    outcome: { result: 'certificate_issue_not_proven', nominalYears: null, authorizesUse: false, canSend: false },
    locked_facts: { notBefore: '2027-01-06T00:00:00.000Z', notAfter: '2032-01-05T00:00:00.000Z' } }])
  expect((await runRuleReviewSweep({ actorUserId: null })).systemCertificates).toEqual({ reviewed: 0, failed: 0 })
  expect(await reviews()).toHaveLength(1)
})

it.each([['2027-01-06', 5], ['2027-01-07', 2]])('utfärdat %s ger %i års nominell löptid och oförändrad giltighet', async (issuedOn, years) => {
  await store(own, companyA, certificate('2027-01-06T00:00:00Z', '2032-01-05T00:00:00Z'))
  await runRuleReviewSweep({ actorUserId: null })
  const before = (await db.query('SELECT * FROM ediel_certificates')).rows
  expect(await document((await reviews())[0].id, issuedOn)).toBe('redirect:/admin/ediel/rule-reviews?ok=1')
  const expected = { status: 'observed', responsible_user_id: operatorA, documentation: { issuedOn, reference: 'expisoft-besked-1' },
    outcome: { result: 'certificate_lifetime_reviewed', nominalYears: years, notBefore: '2027-01-06T00:00:00.000Z', notAfter: '2032-01-05T00:00:00.000Z', authorizesUse: false } }
  expect(await reviews()).toMatchObject([expected])
  expect((await db.query('SELECT * FROM ediel_certificates')).rows).toEqual(before)
  // En senare körning behåller det registrerade utfärdandet.
  await db.exec(`UPDATE ediel_certificates SET updated_at = now() + interval '1 hour'`)
  expect((await runRuleReviewSweep({ actorUserId: null })).systemCertificates).toEqual({ reviewed: 1, failed: 0 })
  expect(await reviews()).toMatchObject([expected])
})

it('ett utfärdande efter giltighetens slut går till en person och ett framtida avvisas', async () => {
  await store(own, companyA, certificate('2021-01-06T00:00:00Z', '2026-01-05T00:00:00Z'))
  await runRuleReviewSweep({ actorUserId: null })
  const [{ id }] = await reviews()
  expect(await document(id, '2027-02-02')).toContain('ediel_rule_review_invalid')
  expect(await document(id, '2026-02-30')).toContain('ediel_rule_review_invalid')
  expect(await document(id, '2026-01-06')).toContain('ok=1')
  expect(await reviews()).toMatchObject([{ status: 'action_required', outcome: { result: 'certificate_issue_not_consistent', nominalYears: null } }])
})

it('ett annat bolag når varken prövningen eller certifikatet', async () => {
  await store(own, companyA, certificate('2027-01-06T00:00:00Z', '2032-01-05T00:00:00Z'))
  await runRuleReviewSweep({ actorUserId: null })
  const [{ id }] = await reviews()
  port.user = operatorB; port.company = companyB
  expect(await document(id, '2027-01-06')).toContain('ediel_rule_review_not_found')
  await expect(recordSystemCertificateIssue({ companyId: companyB, certificateId: own, actorUserId: operatorB, issue: { issuedOn: '2027-01-06', reference: 'x' } }))
    .rejects.toThrow('ediel_rule_review_not_found')
  expect(await asUser(db, operatorB, async () => (await db.query('SELECT id FROM ediel_rule_reviews')).rows)).toEqual([])
  expect(await reviews()).toMatchObject([{ status: 'watch', documentation: {} }])
})

it('certifikatsidan kan registrera utfärdandet direkt, och ett rotcertifikat prövas inte', async () => {
  await store(own, companyA, certificate('2027-01-20T00:00:00Z', '2029-01-19T00:00:00Z'))
  await recordSystemCertificateIssue({ companyId: companyA, certificateId: own, actorUserId: operatorA, issue: { issuedOn: '2027-01-20', reference: 'leverans-3' } })
  expect(await reviews()).toMatchObject([{ status: 'observed', outcome: { nominalYears: 2 } }])
  const lifetime = (ca: boolean) => systemCertificateLifetime({ ownerId: 'platform', environment: 'production', certificateId: own,
    certificate: parsePublicCertificate(certificate('2027-01-20T00:00:00Z', '2029-01-19T00:00:00Z', ca)), issue: { issuedOn: '2027-01-20', reference: 'x' } })
  expect(lifetime(false)).toMatchObject({ nominalYears: 2, notAfter: '2029-01-19T00:00:00.000Z' })
  expect(lifetime(true)).toBeNull()
})
