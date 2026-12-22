// r443: C07
// Rad 141. Förnyelseärendet öppnas och förs fram genom certifikatsidans åtgärd mot verklig
// SQL (hela GEN-schemat i PGlite) med riktiga X.509-certifikat skapade i provet.
import type { PGlite } from '@electric-sql/pglite'
import forge from 'node-forge'
import { beforeAll, beforeEach, describe, expect, it, vi } from 'vitest'
import { renewalOrderWindow } from '@/lib/ediel/operations/transitions166'
import { addCalendarDays, currentStockholmCalendarDate, stockholmDateTimeInputValue } from '@/lib/time/stockholm'
import { createFullCanonicalDatabase } from './helpers/fullCanonicalSchemaDatabase'
import { pgliteServiceClient, prepareServiceRole } from './helpers/pgliteServiceClient'

const id = (n: number) => `00000000-0000-4000-8000-${String(n).padStart(12, '0')}`
const COMPANY = id(1), OTHER = id(2), ADMIN = id(10), OPERATOR = id(11), STRANGER = id(12)
const OLD = id(20), NEW = id(21), WRONG = id(22), OVERLAP = id(23), LATE = id(24), SHARED = id(25), FOREIGN = id(26), RECIPIENT = id(27)
const io = vi.hoisted(() => ({ db: null as unknown as PGlite, guard: { userId: '', companyId: '', isPlatformAdmin: true } }))
class Redirect extends Error {}
vi.mock('server-only', () => ({}))
vi.mock('next/cache', () => ({ revalidatePath: vi.fn() }))
vi.mock('next/navigation', () => ({ redirect: (url: string) => { throw new Redirect(url) } }))
vi.mock('@/lib/supabase/service', () => ({ supabaseService: pgliteServiceClient(() => io.db) }))
vi.mock('@/lib/admin/guards', () => ({ requireAdminActionAccess: async () => io.guard }))
vi.mock('@/lib/ediel/security/crlSourceProposals', () => ({ decideCrlSourceProposal: vi.fn() }))
vi.mock('@/lib/admin/crlSourceProposalsRunNow', () => ({ runCrlSourceProposalsForCompany: vi.fn() }))

import { saveCertificateRenewalAction } from '@/app/admin/ediel/certificate-trust/certificates/actions'
import { readCertificateRenewals } from '@/lib/ediel/security/certificateRenewal'
import { applyForwardMigration } from './helpers/forwardMigration'

const DAY = 86_400_000, NOW = Date.now()
const keys = forge.pki.rsa.generateKeyPair({ bits: 1024, e: 0x10001 })
let serial = 1
function certificate(email: string | null, from: number, to: number) {
  const cert = forge.pki.createCertificate()
  cert.publicKey = keys.publicKey
  cert.serialNumber = String(serial += 1).padStart(4, '0')
  cert.validity.notBefore = new Date(NOW + from * DAY)
  cert.validity.notAfter = new Date(NOW + to * DAY)
  cert.setSubject([{ name: 'commonName', value: 'Gridex' }])
  cert.setIssuer([{ name: 'commonName', value: 'EDIEL CA' }])
  if (email) cert.setExtensions([{ name: 'subjectAltName', altNames: [{ type: 1, value: email }] }])
  cert.sign(keys.privateKey, forge.md.sha256.create())
  return forge.pki.certificateToPem(cert)
}
const rows = async <T,>(sql: string) => (await io.db.query<T>(sql)).rows
const seed = (sql: string) => io.db.exec(`set session_replication_role = replica; ${sql}; set session_replication_role = origin;`)
async function submit(values: Record<string, string>) {
  const data = new FormData()
  for (const [key, value] of Object.entries(values)) data.set(key, value)
  try { await saveCertificateRenewalAction(data) } catch (error) {
    if (error instanceof Redirect) return new URL(error.message, 'https://ops.test').searchParams.get('renewal')
    throw error
  }
  return null
}
const minute = (offset = 0) => stockholmDateTimeInputValue(new Date(Math.floor(Date.now() / 60_000 + offset) * 60_000))
const open = (patch: Record<string, string> = {}) => submit({ step: 'open', certificateId: OLD, handlerEmail: 'drift@example.test', edition: '24.A r7', address: 'ediel@example.test', nextAddress: 'ediel@example.test', ...patch })
const cases = () => rows<Record<string, string | null>>('select * from ediel_certificate_renewal_cases order by certificate_id')
const caseOf = async (certificateId: string) => (await cases()).find(row => row.certificate_id === certificateId)!

beforeAll(async () => {
  io.db = await createFullCanonicalDatabase()
  await prepareServiceRole(io.db)
  await applyForwardMigration(io.db, '20261223330000_ediel_certificate_renewal_cases')
  const cert = (certId: string, company: string | null, pem: string, usage = 'sender_signing') =>
    `('${certId}',${company ? `'${company}'` : 'null'},'${certId}','vault://hidden','production','${usage}','${pem}')`
  await seed(`insert into auth.users(id,email) values ('${ADMIN}','admin@example.test'),('${OPERATOR}','drift@example.test'),('${STRANGER}','annan@example.test');
    insert into user_profiles(id,email,full_name,user_status) values ('${ADMIN}','admin@example.test','Admin','active'),('${OPERATOR}','drift@example.test','Drift','active'),('${STRANGER}','annan@example.test','Annan','active');
    insert into admin_users(user_id,role,is_active) values ('${ADMIN}','super_admin',true);
    insert into companies(id,name) values ('${COMPANY}','A'),('${OTHER}','B');
    insert into company_memberships(company_id,user_id,status,is_active,accepted_at,role_key) values ('${COMPANY}','${OPERATOR}','active',true,now(),'operations'),('${OTHER}','${STRANGER}','active',true,now(),'operations');
    insert into ediel_certificates(id,company_id,certificate_fingerprint,secret_reference,environment,usage,public_certificate_pem) values
      ${[cert(OLD, COMPANY, certificate('ediel@example.test', -300, 60)), cert(NEW, COMPANY, certificate('ediel@example.test', -1, 400)), cert(WRONG, COMPANY, certificate('fel@example.test', -1, 400)),
    cert(OVERLAP, COMPANY, certificate('ediel@example.test', -200, 90)), cert(LATE, COMPANY, certificate('ediel@example.test', -300, 10)), cert(SHARED, null, certificate(null, -300, 60)),
    cert(FOREIGN, OTHER, certificate('ediel@example.test', -300, 60)), cert(RECIPIENT, COMPANY, certificate('ediel@example.test', -300, 60), 'outbound_recipient')].join(',')}`)
}, 240_000)
beforeEach(async () => {
  vi.spyOn(console, 'error').mockImplementation(() => undefined)
  io.guard = { userId: ADMIN, companyId: COMPANY, isPlatformAdmin: true }
  await seed('delete from ediel_certificate_renewal_cases; delete from audit_logs')
}, 30_000)

describe('C07 förnyelseärende', () => {
  it('sparar ansvarig, beställning, adress, installation och efterkontroll i ordning', async () => {
    expect(await open()).toBe('saved')
    const opened = await caseOf(OLD)
    expect(opened).toMatchObject({ company_id: COMPANY, environment: 'production', handler_user_id: OPERATOR, edition: '24.A r7', address: 'ediel@example.test', status: 'open', review_status: 'order' })
    const [read] = await readCertificateRenewals({ companyId: COMPANY })
    expect(read).toMatchObject({ review: 'order', handler_email: 'drift@example.test', lastOrderDay: renewalOrderWindow(new Date(NOW + 60 * DAY).toISOString(), new Date().toISOString()).lastOrderDay })

    const caseId = String(opened.id)
    expect(await submit({ step: 'install', caseId, at: minute(), certificateId: NEW, followUpOn: currentStockholmCalendarDate() })).toBe('certificate_renewal_step_not_available')
    expect(await submit({ step: 'order', caseId, at: minute(), reference: '' })).toBe('certificate_renewal_invalid')
    expect(await submit({ step: 'order', caseId, at: minute(-60), reference: 'O-1' })).toBe('certificate_renewal_held')
    expect(await submit({ step: 'order', caseId, at: minute(), reference: 'O-1' })).toBe('saved')
    expect(await caseOf(OLD)).toMatchObject({ status: 'ordered', order_reference: 'O-1', review_status: 'install_promptly' })

    const install = { step: 'install', caseId, at: minute(), certificateId: NEW, followUpOn: addCalendarDays(currentStockholmCalendarDate(), 7) }
    expect(await submit({ ...install, certificateId: WRONG })).toBe('certificate_renewal_address_mismatch')
    expect(await submit({ ...install, certificateId: OLD })).toBe('certificate_renewal_replacement_invalid')
    expect(await submit({ ...install, certificateId: FOREIGN })).toBe('certificate_renewal_certificate_unknown')
    expect(await submit({ ...install, followUpOn: '2020-01-01' })).toBe('certificate_renewal_invalid')
    expect(await submit(install)).toBe('saved')
    expect(await caseOf(OLD)).toMatchObject({ status: 'installed', installed_certificate_id: NEW })
    expect(await submit({ step: 'follow_up', caseId, at: minute(), reference: 'Kontroll 3' })).toBe('saved')
    expect(await caseOf(OLD)).toMatchObject({ status: 'closed', follow_up_reference: 'Kontroll 3' })
    expect(await submit({ step: 'follow_up', caseId, at: minute(), reference: 'Kontroll 4' })).toBe('certificate_renewal_step_not_available')
    expect((await rows<{ action: string; company_id: string; actor_user_id: string }>('select action, company_id, actor_user_id from audit_logs order by created_at')).map(row => [row.action, row.company_id, row.actor_user_id])).toEqual(
      ['opened', 'order', 'install', 'follow_up'].map(step => [`ediel_certificate_renewal_${step}`, COMPANY, ADMIN]))
    expect(JSON.stringify([await cases(), await rows('select * from audit_logs')])).not.toMatch(/vault:|PRIVATE|BEGIN/)
  }, 30_000)

  it('håller överlappande certifikat i varsitt ärende, exakt ett per certifikat', async () => {
    expect((await Promise.all([open(), open(), open({ certificateId: OVERLAP })])).sort()).toEqual(['certificate_renewal_already_open', 'saved', 'saved'])
    expect((await cases()).map(row => row.certificate_id)).toEqual([OLD, OVERLAP])
    await submit({ step: 'order', caseId: String((await caseOf(OVERLAP)).id), at: minute(), reference: 'O-2' })
    expect((await cases()).map(row => [row.certificate_id, row.status])).toEqual([[OLD, 'open'], [OVERLAP, 'ordered']])
  }, 30_000)

  it('eskalerar en sen öppning och kräver ny beställning när adressen ändras', async () => {
    expect(await open({ certificateId: LATE })).toBe('saved')
    expect(await caseOf(LATE)).toMatchObject({ review_status: 'escalate' })
    expect(await open({ nextAddress: 'fel@example.test' })).toBe('saved')
    const moved = await caseOf(OLD)
    expect(moved).toMatchObject({ review_status: 'new_address_required', next_address: 'fel@example.test' })
    await submit({ step: 'order', caseId: String(moved.id), at: minute(), reference: 'O-3' })
    const install = { step: 'install', caseId: String(moved.id), at: minute(), followUpOn: currentStockholmCalendarDate() }
    expect(await submit({ ...install, certificateId: NEW })).toBe('certificate_renewal_address_mismatch')
    expect(await submit({ ...install, certificateId: WRONG })).toBe('saved')
  }, 30_000)

  it('stoppar saknad ansvarig, fel adress, främmande certifikat och obehöriga', async () => {
    expect(await open({ handlerEmail: '' })).toBe('certificate_renewal_held')
    expect(await open({ handlerEmail: 'annan@example.test' })).toBe('certificate_renewal_handler_unknown')
    expect(await open({ edition: '' })).toBe('certificate_renewal_held')
    expect(await open({ address: 'fel@example.test' })).toBe('certificate_renewal_address_mismatch')
    expect(await open({ certificateId: FOREIGN })).toBe('certificate_renewal_certificate_unknown')
    expect(await open({ certificateId: RECIPIENT })).toBe('certificate_renewal_certificate_unknown')
    io.guard = { userId: OPERATOR, companyId: COMPANY, isPlatformAdmin: true }
    expect(await open()).toBe('certificate_renewal_forbidden')
    io.guard = { userId: OPERATOR, companyId: COMPANY, isPlatformAdmin: false }
    await expect(open()).rejects.toThrow('superadmin')
    expect(await cases()).toEqual([])
  }, 30_000)

  it('delar bara plattformsgemensamma ärenden mellan bolag och är stängt för klientroller', async () => {
    expect(await open({ certificateId: SHARED, handlerEmail: 'admin@example.test' })).toBe('saved')
    expect(await open()).toBe('saved')
    expect((await readCertificateRenewals({ companyId: OTHER })).map(row => row.certificate_id)).toEqual([SHARED])
    io.guard = { userId: ADMIN, companyId: OTHER, isPlatformAdmin: true }
    expect(await submit({ step: 'handler', caseId: String((await caseOf(OLD)).id), handlerEmail: 'annan@example.test' })).toBe('certificate_renewal_case_unknown')
    expect(await rows(`select has_table_privilege('anon','ediel_certificate_renewal_cases','select') a, has_table_privilege('authenticated','ediel_certificate_renewal_cases','insert') b,
      has_function_privilege('authenticated','gridex_open_ediel_certificate_renewal_v1(uuid,uuid,uuid,text,timestamptz,timestamptz,text,text,text,text,timestamptz,text,uuid)','execute') c`)).toEqual([{ a: false, b: false, c: false }])
    const visible = async (user: string) => io.db.transaction(async tx => {
      await tx.exec(`select set_config('request.jwt.claims', '{"sub":"${user}","role":"authenticated"}', true);
        set local row_security = on; set local role authenticated`)
      return (await tx.query<{ n: number }>('select count(*)::int n from public.ediel_certificate_renewal_cases')).rows[0].n
    })
    expect(await visible(OPERATOR)).toBe(0)
    expect(await visible(STRANGER)).toBe(0)
  }, 30_000)
})
