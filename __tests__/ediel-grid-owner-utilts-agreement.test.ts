// Aktuell E73-kontroll mot hela schemat. Endast lokala provbolag och provcertifikat.
import type { PGlite } from '@electric-sql/pglite'
import { afterAll, afterEach, beforeAll, beforeEach, expect, it, vi } from 'vitest'
import { applyForwardMigration } from './helpers/forwardMigration'
import { begin, CLIENT_A, EDIEL_ID, GRIDEX, OUTSIDER, PLATFORM_ADMIN, rollback, SHARED_ADDRESS, uid } from './helpers/newBusinessGateDatabase'
import {
  CERTIFICATE, createQuarantineDatabase, NETWORK, NETWORK_ADDRESS, OWNER, PROFILE, profileRow,
  registerVerifiedNetwork, release, ROUTE,
} from './helpers/quarantinedUtiltsRoutes'
import { createSyntheticEdielRecipientFixture } from './helpers/syntheticEdielRecipientFixture'
import { prepareNetworkTransport } from './helpers/utiltsRouteTransportMigration'

import { pgliteServiceClient } from './helpers/pgliteServiceClient'
import { approveRouteProfileForProduction } from '@/lib/ediel/routeProfileProductionReadiness'

const io = vi.hoisted(() => ({ client: null as ReturnType<typeof pgliteServiceClient> | null, directory: vi.fn() }))
vi.mock('@/lib/supabase/service', () => ({ get supabaseService() { return io.client } }))
vi.mock('@/lib/ediel/security/expisoftCertificateDirectory', () => ({ fetchReceiverCertificatesFromExpisoft: io.directory }))
vi.mock('server-only', () => ({}))

let db: PGlite
const company = CLIENT_A, profile = PROFILE[company], certId = CERTIFICATE[company]
const agreement = {
  company_id: company, grid_owner_id: OWNER, sender_ediel_id: EDIEL_ID[company],
  receiver_ediel_id: NETWORK, agreement_reference: 'E73/2026-1',
}
const one = async <T>(query: string, args: unknown[] = []) => (await db.query<{ v: T }>(query, args)).rows[0].v

beforeAll(async () => {
  db = await createQuarantineDatabase()
  await prepareNetworkTransport(db)
  const snapshot = () => one(`select jsonb_build_array(
    (select jsonb_agg(to_jsonb(p) order by p.id) from ediel_route_profiles p),
    (select jsonb_agg(to_jsonb(r) order by r.id) from communication_routes r),
    (select count(*) from ediel_messages), (select count(*) from gridex_ediel_transport.attempts)) v`)
  const before = await snapshot()
  await applyForwardMigration(db, '20270120679142_grid_owner_utilts_agreement')
  expect(await snapshot()).toEqual(before)
}, 240_000)
beforeEach(async () => {
  await begin(db)
  await registerVerifiedNetwork(db, company)
  await db.query("insert into tenant_ediel_profiles(company_id,environment,market,is_enabled,valid_from) values ($1,'production','electricity',true,'2026-01-01')", [company])
  await db.query("update ediel_actor_settings set production_send_lock_enabled=true, first_production_send_approved=true where company_id=$1", [company])
  await db.query("update ediel_route_profiles set metadata=metadata||'{\"production_send_lock_status\":\"locked\"}' where id=$1", [profile])
  const nested = { ...db, query: db.query.bind(db), transaction: async (run: (tx: unknown) => unknown) => {
    await db.exec('savepoint call; set local role service_role')
    try {
      const result = await run({ exec: async () => undefined, query: db.query.bind(db) })
      await db.exec('reset role; release savepoint call')
      return result
    } catch (error) {
      await db.exec('rollback to savepoint call; reset role')
      throw error
    }
  } } as unknown as PGlite
  io.client = pgliteServiceClient(() => nested)
  for (const [name, value] of Object.entries({
    EDIEL_SMTP_HOST: 'smtp.example.invalid', EDIEL_SMTP_PORT: '465',
    EDIEL_SMTP_FROM: SHARED_ADDRESS, EDIEL_SMTP_USER: SHARED_ADDRESS, EDIEL_SMTP_PASS: 'synthetic',
  })) vi.stubEnv(name, value)
  await db.exec(`grant usage on schema auth to authenticated;
    update auth.users set email_confirmed_at=now() where id in ('${PLATFORM_ADMIN}','${OUTSIDER}');
    insert into auth.sessions(id,user_id) values ('${uid(858)}','${PLATFORM_ADMIN}'),('${uid(859)}','${OUTSIDER}');
    insert into company_memberships(company_id,user_id,membership_role,status,is_active)
     values ('${company}','${OUTSIDER}','company_admin','active',true)`)
})
afterEach(() => { vi.unstubAllEnvs(); return rollback(db) })
afterAll(() => db?.close())

async function asRole<T>(user: string, role: 'authenticated' | 'service_role', session: string, action: () => Promise<T>) {
  await db.exec(`savepoint action; set local row_security=on; set local role ${role};
    set local request.jwt.claims='${JSON.stringify({ role, sub: user, session_id: session })}'`)
  try {
    const result = await action()
    await db.exec('reset role; release savepoint action')
    return result
  } catch (error) {
    await db.exec('rollback to savepoint action; release savepoint action')
    throw error
  }
}
const admin = <T>(action: () => Promise<T>) => asRole(PLATFORM_ADMIN, 'authenticated', uid(858), action)
const service = <T>(action: () => Promise<T>) => asRole(PLATFORM_ADMIN, 'service_role', uid(858), action)
const member = <T>(action: () => Promise<T>) => asRole(OUTSIDER, 'authenticated', uid(859), action)
const register = (editor: string, terms: unknown = agreement) =>
  db.query(`update public.ediel_route_profiles set transport_security_mode='required_encrypted',
    certificate_id=$1, receiver_certificate_id=$1, certificate_required=true, encryption_mode='smime',
    signing_mode='none', tls_required=true, allow_unencrypted_production=false,
    updated_by=$4, security_policy_status='not_checked',
    metadata=metadata||jsonb_build_object('bilateral_utilts_smime',$2::jsonb) where id=$3 returning id`,
  [certId, JSON.stringify(terms), profile, editor])
const clear = () => db.query(`update public.ediel_route_profiles set metadata=metadata-'bilateral_utilts_smime',
  updated_by=$1 where id=$2 returning id`, [PLATFORM_ADMIN, profile])

async function recipient() {
  const cert = createSyntheticEdielRecipientFixture({ subjectEmail: NETWORK_ADDRESS })
  try {
    await db.query(`insert into public.ediel_certificates(id,company_id,certificate_fingerprint,secret_reference,scope,
      environment,usage,purpose,owner_ediel_id,status,valid_from,valid_to,source,public_certificate_pem)
      values ($1,$2,$3,'','company','production','outbound_recipient','encryption',$4,'active',now()-interval '1 day',
        now()+interval '3 days','expisoft_ldap',$5)`, [certId, company, cert.fingerprint, NETWORK, cert.leafPem])
    return { fingerprint: cert.fingerprint, ca: cert.anchorPem, crl: cert.cleanCrl }
  } finally { cert.dispose() }
}

it('kräver plattformsadmin i egen session och ett entydigt avtal på en stängd profil', async () => {
  await recipient()
  const denied = 'ediel_grid_owner_agreement_admin_required'
  await expect(service(() => register(PLATFORM_ADMIN))).rejects.toThrow(denied)
  await expect(member(() => register(OUTSIDER))).rejects.toThrow(denied)
  await expect(admin(() => register(OUTSIDER))).rejects.toThrow(denied)
  expect((await asRole(PLATFORM_ADMIN, 'authenticated', uid(859), () => register(PLATFORM_ADMIN))).rows).toEqual([])
  for (const terms of [null, { ...agreement, grid_owner_id: uid(990) }, { ...agreement, company_id: GRIDEX },
    { ...agreement, sender_ediel_id: EDIEL_ID[GRIDEX] }, { ...agreement, receiver_ediel_id: '99999' },
    { ...agreement, extra: true }, { ...agreement, agreement_reference: 17 }, { ...agreement, agreement_reference: ' ' }]) {
    await expect(admin(() => register(PLATFORM_ADMIN, terms))).rejects.toThrow('ediel_grid_owner_agreement_scope_required')
  }
  await db.query("update ediel_route_profiles set production_mode='live', is_production_ready=true where id=$1", [profile])
  await expect(admin(() => register(PLATFORM_ADMIN))).rejects.toThrow('ediel_grid_owner_agreement_disabled_required')
  await db.query("update ediel_route_profiles set production_mode='disabled', is_production_ready=false where id=$1", [profile])
  expect((await admin(() => register(PLATFORM_ADMIN))).rows).toEqual([{ id: profile }])
  await expect(service(clear)).rejects.toThrow(denied)
  await expect(member(clear)).rejects.toThrow(denied)
  await expect(service(() => db.query('delete from ediel_route_profiles where id=$1', [profile])))
    .rejects.toThrow('ediel_grid_owner_agreement_end_required')
  expect((await admin(clear)).rows).toEqual([{ id: profile }])
  expect(await one(`select count(*)::int v from ediel_route_history where route_profile_id=$1
    and snapshot->'metadata' ? 'bilateral_utilts_smime' and created_by=$2`, [profile, PLATFORM_ADMIN])).toBeGreaterThan(0)
})

it('bevarar skyddsnivån och kräver både rätt certifikat och separat driftsgodkännande', async () => {
  const cert = await recipient()
  await admin(() => register(PLATFORM_ADMIN))
  expect(await release(db, company)).toMatchObject({ status: 'held', blockers: expect.arrayContaining(['transport_security_unverified']) })
  await db.query(`insert into gridex_certificate_trust.authority_versions(company_id,environment,receiver_ediel_id,
    register_version,original_reference,original_sha256,legal_authority_reference,process_authority_reference,
    owner_register_reference,valid_from,valid_to,recipient_fingerprints,anchors,intermediates,crls,publisher_role)
    values($1,'production',$2,'synthetic','test',repeat('a',64),'L','P','O',now()-interval '1 day',
      now()+interval '3 days',$3,$4,'[]',$5,'synthetic')`,
  [company, NETWORK, JSON.stringify([cert.fingerprint]), JSON.stringify([cert.ca]), JSON.stringify([cert.crl])])
  for (const other of [null, CERTIFICATE[GRIDEX]]) {
    expect(await release(db, company, { certificate: other })).toMatchObject({
      status: 'held', blockers: expect.arrayContaining(['transport_security_unverified']),
    })
    expect(await profileRow(db, company)).toMatchObject({ is_enabled: false, certificate_id: certId,
      receiver_certificate_id: certId, metadata: { bilateral_utilts_smime: agreement } })
  }
  expect(await release(db, company)).toEqual({ status: 'opened', blockers: [] })
  await expect(admin(clear)).rejects.toThrow('ediel_grid_owner_agreement_disabled_required')
  expect(await profileRow(db, company)).toMatchObject({
    is_enabled: true, is_production_ready: false, production_mode: 'disabled', certificate_id: certId,
    receiver_certificate_id: certId, encryption_mode: 'smime', transport_security_mode: 'required_encrypted',
    certificate_required: true, tls_required: true, metadata: { bilateral_utilts_smime: agreement },
  })

  // En syntetisk E73 genom samma SQL-kontroll som precis före sändning.
  const delivery = () => one<boolean>(`select gridex_ediel_readiness.grid_owner_e73_delivery_v1(
    jsonb_populate_record(null::public.ediel_messages,$1::jsonb),$2) v`, [JSON.stringify({
    company_id: company, direction: 'outbound', environment: 'production', message_family: 'UTILTS', message_code: 'E73',
    message_standard: 'edifact', test_flag: 0, grid_owner_id: OWNER, grid_owner_data_request_id: uid(863),
    sender_ediel_id: EDIEL_ID[GRIDEX], receiver_ediel_id: NETWORK, receiver_email: NETWORK_ADDRESS,
    application_reference: '23-DDQ-E66-S', communication_route_id: ROUTE[company], route_profile_id: profile,
  }), SHARED_ADDRESS])
  expect(await delivery()).toBe(false)
  const approval = await approveRouteProfileForProduction({ routeProfileId: profile, actorUserId: PLATFORM_ADMIN })
  expect(approval, JSON.stringify(approval.blockers)).toMatchObject({ ready: true, evidence: { encryptionMode: 'smime' } })
  expect(io.directory).not.toHaveBeenCalled()
  expect(await profileRow(db, company)).toMatchObject({ production_mode: 'live', is_production_ready: true,
    certificate_id: certId, receiver_certificate_id: certId, metadata: { bilateral_utilts_smime: agreement } })
  expect(await delivery()).toBe(true)
  await db.query('update ediel_route_profiles set tls_required=false where id=$1', [profile])
  expect(await delivery()).toBe(false)
  await db.query('update ediel_route_profiles set tls_required=true where id=$1', [profile])
  expect(await delivery()).toBe(true)
  await db.query('insert into gridex_certificate_trust.recipient_revocations(company_id,fingerprint_sha256) values($1,$2)',
    [company, cert.fingerprint])
  expect(await delivery()).toBe(false)
  expect(await one('select count(*)::int v from ediel_messages')).toBe(0)
})
