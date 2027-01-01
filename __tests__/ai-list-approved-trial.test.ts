import { expect, it } from 'vitest'
import { CLIENT_A, CLIENT_B, createNewBusinessDatabase, OUTSIDER, PLATFORM_ADMIN, REGISTRAR, seed, uid } from './helpers/newBusinessGateDatabase'
import { applyForwardMigration } from './helpers/forwardMigration'

it('kräver rätt bolag, superadmin och fem giltiga kvitton för anläggningslistan', async () => {
  const db = await createNewBusinessDatabase()
  try {
    await applyForwardMigration(db,'20270120680653_ai_list_approved_trial.sql')
    // Endast i minnet. Ersätt inläsningen av driftmiljön och använd påhittade provkvitton.
    await db.exec(`CREATE OR REPLACE FUNCTION gridex_ediel_readiness.capture(p_company_id uuid, p_message_id uuid, p_legal_actor_id uuid, p_actor_role text,
      p_family text, p_code text, p_subtype text, p_assignment_id uuid, p_release_sha text, p_rulepack_hash text) RETURNS jsonb
      LANGUAGE sql AS $$ SELECT jsonb_build_object('scope',jsonb_build_object('companyId',p_company_id,'family',p_family,'code',p_code),
        'dependencyHash',repeat('a',64),'dependencies','{}'::jsonb) $$`)
    await seed(db,`insert into public.ediel_certification_evidence(company_id,environment,evidence_type,status,engine_schema_version,external_reference,
      evidence_document_reference,tested_at,valid_until,approved_by,approved_at,metadata)
      select '${CLIENT_A}','production',k,'passed','1','prov-'||k,'prov-dokument','2026-01-01 23:30:00+00','2099-12-01','${REGISTRAR}','2026-01-03',
        jsonb_build_object('edielScopedReadiness',jsonb_build_object('scope',jsonb_build_object('companyId','${CLIENT_A}','family','AI_LIST','code','AI'),
        'dependencyHash',repeat('a',64),'tests',jsonb_build_array(jsonb_build_object('testId','prov','sourceRevision','1','evidenceReference','ref',
        'capabilityFingerprint',repeat('b',64),'result','passed','payloadSha256',repeat('d',64)))))
      from unnest(array['AGT','TGT','LIVE_TENANT_INTEGRITY','RESTORE_REPLAY','SHADOW_PRODUCTION']) k`)
    const register = (actor:string,company=CLIENT_A,day='2026-01-02',ref='prov-AGT') => db.query<{id:string}>(
      "select ediel_register_ai_list_trial_v1($1,$2,$3,$4,repeat('b',64),repeat('c',64),repeat('a',64),$5,$6,'2099-01-01') as id",
      [company,actor,uid(511),uid(512),day,ref])
    const ready = async (company=CLIENT_A) => (await db.query<{ready:string}>(`select ediel_scoped_capability_readiness_v1(
      $1,$2,$3,'electricity_supplier','AI_LIST','AI',null,null,repeat('b',64),repeat('c',64))->>'ready' as ready`,
      [company,uid(511),uid(512)])).rows[0].ready
    await db.exec('set role authenticated')
    await expect(register(REGISTRAR)).rejects.toMatchObject({code:'42501'})
    await db.exec("reset role; set role service_role")
    for (const actor of [PLATFORM_ADMIN,OUTSIDER]) await expect(register(actor)).rejects.toMatchObject({code:'42501'})
    await expect(register(REGISTRAR,CLIENT_B)).rejects.toThrow('ai_list_evidence_missing')
    await expect(register(REGISTRAR,CLIENT_A,'2026-01-01')).rejects.toThrow('ai_list_evidence_missing')
    await expect(register(REGISTRAR,CLIENT_A,'2026-01-02','annan')).rejects.toThrow('ai_list_evidence_missing')
    await expect(register(REGISTRAR,CLIENT_A,'2099-01-01')).rejects.toThrow('ai_list_real_trial_required')
    expect(await ready()).toBe('false')
    // Ett allmänt giltigt kvitto i den äldre vägen öppnar aldrig listan på egen hand.
    await db.exec('reset role')
    await db.query(`select ediel_record_scoped_capability_evidence_v1($1,$2,$3,'electricity_supplier',
      'AI_LIST','AI',null,null,repeat('b',64),repeat('c',64),repeat('a',64),
      (select array_agg(id) from ediel_certification_evidence where company_id=$1),
      timestamp '2099-01-02' at time zone 'Europe/Stockholm')`,[CLIENT_A,uid(511),uid(512)])
    await db.exec('set role service_role')
    expect(await ready()).toBe('false')
    const first = await register(REGISTRAR)
    expect(first.rows[0].id).toBeTruthy()
    expect((await register(REGISTRAR)).rows).toEqual(first.rows)
    expect(await ready()).toBe('true')
    expect(await ready(CLIENT_B)).toBe('false')
    await db.exec('reset role')
    await seed(db,`update ediel_certification_evidence set status='revoked' where company_id='${CLIENT_A}' and evidence_type='TGT'`)
    await db.exec('set role service_role')
    expect(await ready()).toBe('false')
    await expect(register(REGISTRAR)).rejects.toThrow('ai_list_evidence_missing')
  } finally { await db.close() }
},300_000)
