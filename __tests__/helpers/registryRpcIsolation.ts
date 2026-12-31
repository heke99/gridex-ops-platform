import type { PGlite } from '@electric-sql/pglite'
import { expect } from 'vitest'
import { UNKNOWN_ID, outcomeKey, type IsolationProbe, type Outcome, type Signature } from './companyIsolationProbe'
import { COMPANY, MEMBER, PLATFORM_ADMIN, fixedId, type Side, type RowOverrides, type Row } from './twoCompanySeedGraph'

// The job is platform-wide. The other seven entry points require the service
// and a current platform administrator. Neither a member nor a company can
// authorize the other company, even with its own valid receipt.
const register = 'ediel_register_recipient_candidates_v1'
const lookup = 'ediel_registry_recipient_lookup_v1'
const project = 'ediel_registry_recipient_lookup_projection_v1'
const bind = 'ediel_register_recipient_lookup_v1'
const preview = 'ediel_registry_recipient_preview_v1'
const single = 'ediel_registry_recipient_row_v1'
const receipt = 'ediel_registry_recipient_receipt_v1'
const refresh = 'gridex_refresh_actor_certificate_statuses'
export const registryRpcs = [register, lookup, project, bind, preview, single, receipt, refresh]
const receiver = '70101'
const direction = (side: Side) => ({
  company: COMPANY[side], route: fixedId(side, 'recipient-route'), plan: fixedId(side, 'recipient-plan'),
  search: fixedId(side, 'recipient-search'), evidence: (side === 'A' ? '1' : '2').repeat(64),
})
function inputs(name: string, side: Side): Row {
  if (name === refresh) return { p_run_type: 'certificate_refresh' }
  const q = direction(side)
  const base = { p_actor_user_id: PLATFORM_ADMIN, p_company_id: q.company }
  if (name === preview) return { ...base, p_plan_id: q.plan, p_offset: 8 }
  if (name === single || name === receipt) return { ...base, p_receiver: receiver }
  const scope = { ...base, p_route_id: q.route, p_receiver: receiver }
  if (name === lookup) return { ...scope, p_existing: q.search }
  if (name === project) return { ...scope, p_family: 'PRODAT', p_snapshot: null, p_expected: null }
  if (name === register || name === bind) return { ...scope, p_evidence_sha256: q.evidence, p_verified: null }
  throw new Error('Unclassified registry RPC')
}
export const registrySeeds: RowOverrides = {
  'gridex_certificate_trust.registry_recipient_registrations': side => {
    const q = direction(side)
    const at = '2026-12-01T00:00:00Z'
    return {
      receiver_ediel_id: receiver, actor_id: fixedId(side,'recipient-actor'), company_id: q.company,
      route_id: q.route, plan_id: q.plan, registered_by: PLATFORM_ADMIN, recorded_at: at, checked_at: at,
      evidence_sha256: q.evidence, source_sha256: '3'.repeat(64), wire_sha256: '4'.repeat(64),
      search_id: q.search, file_decision_id: fixedId(side,'recipient-file'),
      leaves: side === 'A' ? [{}] : [{},{}], lists: [{}], binding_sha256: '5'.repeat(64),
    }
  },
}
function noChange(outcome: Outcome) {
  expect(outcome.leaked).toBe(false)
  expect(outcome.touchedB).toEqual([])
  expect(outcome.writes).toEqual([])
}
function denied(outcome: Outcome, admin = false) {
  noChange(outcome)
  expect(outcome.error).toMatch(admin ? /^42501 ca_root_super_admin_required *$/ : /^42501 /)
  expect(outcome.result).toBe('null')
}
async function checkInventory(db: PGlite, probe: IsolationProbe, signature: Signature) {
  // The job has no actor, tenant or route parameter. Prove it updates an
  // expired platform certificate and its journal only, with no tenant writes.
  const cert = fixedId('A', 'inventory-check')
  const args = inputs(refresh, 'A')
  await db.query(`insert into public.platform_actor_certificates
    (id,environment,ediel_id,fingerprint_sha256,status,valid_from,valid_to)
    values ($1,'test','70101',repeat('1',64),'valid',now()-interval '2 days',now()-interval '1 day')`,[cert])
  const result = await probe.call(signature,'service_role',args,[])
  expect(result.error).toBeNull()
  expect(result.touchedB).toEqual([])
  expect(result.leaked).toBe(false)
  expect(JSON.parse(result.result)).toMatchObject({ok:true,certificates_refreshed:expect.any(Number)})
  expect(JSON.parse(result.result).certificates_refreshed).toBeGreaterThan(0)
  expect(result.writes.some(row => row.startsWith('+public.platform_actor_readiness_runs ') && row.includes('"status": "completed"'))).toBe(true)
  expect(result.writes.some(row => row.startsWith('+public.platform_actor_certificates ') && row.includes('"ediel_id": "70101"') && row.includes('"status": "expired"'))).toBe(true)
  for (const write of result.writes) expect(write).toMatch(/^[+-]public\.platform_actor_(readiness_runs|certificates) /)
  expect((await db.query('select status from public.platform_actor_certificates where id=$1',[cert])).rows).toEqual([{status:'valid'}])
  // A tenant UUID in the only input can never select a company. The job
  // accepts run kinds only. Reject known and absent IDs identically.
  const invalid = (id: string) => probe.call(signature,'service_role',{p_run_type:id},[id])
  const foreign = await invalid(COMPANY.B), unknown = await invalid(UNKNOWN_ID)
  for (const outcome of [foreign,unknown]) {
    noChange(outcome)
    expect(outcome.error).toMatch(/^23514 .*platform_actor_readiness_runs_run_type_check/)
  }
  expect(outcomeKey(foreign)).toEqual(outcomeKey(unknown))
  return {own: result, probes: [{label:'p_run_type (id är ingen körningstyp)', foreign, unknown}], company: null}
}

export async function checkRegistryRpc(db: PGlite, probe: IsolationProbe, signatures: Signature[], name: string) {
  expect(signatures).toHaveLength(1)
  const signature = signatures[0]
  expect(signature).toMatchObject({name,authenticated:false,service:true})
  const own = inputs(name,'A'), other = inputs(name,'B')
  expect(signature.names).toEqual(Object.keys(own))
  const rights = await db.query(`select p.proname from pg_proc p where p.pronamespace='public'::regnamespace
    and p.proname=$1 and has_function_privilege('service_role',p.oid,'execute')
    and not has_function_privilege('anon',p.oid,'execute')
    and not has_function_privilege('authenticated',p.oid,'execute')
    and not exists(select from aclexplode(coalesce(p.proacl,acldefault('f',p.proowner))) a
        where a.grantee=0 and a.privilege_type='EXECUTE')`,[name])
  expect(rights.rows).toEqual([{proname:name}])
  await db.exec('begin')
  try {
    denied(await probe.call(signature,'authenticated',own,[]))
    if (name === refresh) {
      return await checkInventory(db,probe,signature)
    }
    const call = (row: Row) => probe.call(signature,'service_role',row,[])
    const ownAsAdmin = await call(own)
    const foreign = await call({...own,p_actor_user_id:MEMBER.B})
    const unknown = await call({...own,p_actor_user_id:UNKNOWN_ID})
    const company = await call({...other,p_actor_user_id:MEMBER.A})
    for (const outcome of [foreign,unknown,company]) denied(outcome,true)
    expect(outcomeKey(foreign)).toEqual(outcomeKey(unknown))
    expect(outcomeKey(ownAsAdmin)).not.toEqual(outcomeKey(unknown))
    for (const user of [MEMBER.A,MEMBER.B,UNKNOWN_ID]) {
      for (const subject of [own,other,{...other,p_company_id:UNKNOWN_ID}]) {
        denied(await call({...subject,p_actor_user_id:user}),true)
      }
    }
    // A real known B identifier must not behave differently from a missing
    // identifier when presented in the scope of A. Repeat with A and B swapped.
    for (const [subject,foreign,count] of [[own,other,1],[other,own,2]] as const) {
      const registration = name === register || name === bind
      const table = 'gridex_certificate_trust.registry_recipient_registrations'
      // The authorized lookup of B's own receipt must return exactly B's
      // receipt id. No cross-company probe receives a redaction allowance.
      const current = subject === own ? ownAsAdmin :
        await probe.call(signature,'service_role',subject,registration ? [fixedId('B',table)] : [])
      noChange(current)
      if (name === register || name === bind) {
        expect(current.error).toBeNull()
        expect(JSON.parse(current.result)).toEqual({
          count,approved:false,sendAuthorized:false,
          registrationId: subject === own ? fixedId('A',table) : '<prövat>',
          recordedAt:'<tid>', evidenceSha256:'<kontrollsumma>',
        })
        const differentReceiver = await call({...subject,p_receiver:'70102'})
        noChange(differentReceiver)
        expect(differentReceiver.result).toBe('null')
        expect(differentReceiver.error).toBeNull()
      } else {
        expect(current.result).toBe('null')
        if (name === project) expect(current.error).toMatch(/^P0002 /)
        else expect(current.error).toBeNull()
      }
      const fields = Object.keys(subject).filter(k => subject[k] !== foreign[k])
      expect(fields).toContain('p_company_id')
      for (const key of fields) {
        const crossed = await call({...subject,[key]:foreign[key]})
        const absent = await call({...subject,[key]:key === 'p_evidence_sha256' ? '9'.repeat(64) : UNKNOWN_ID})
        noChange(crossed)
        noChange(absent)
        expect(outcomeKey(crossed)).toEqual(outcomeKey(absent))
        expect(crossed.result).toBe('null')
        if (name === project) expect(crossed.error).toMatch(/^P0002 /)
        else expect(crossed.error).toBeNull()
      }
    }
    await db.query('update public.admin_users set is_active=false where user_id=$1',[PLATFORM_ADMIN])
    denied(await call(own),true)
    return {own:ownAsAdmin, probes:[{label:'auth.users.id',foreign,unknown}], company}
  } finally { await db.exec('rollback') }
}
