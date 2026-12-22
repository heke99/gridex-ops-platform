// r4456: NY.68, R5.18, NY.34
// Statusregistret, automatiskt Under test, hävning med bevis och spärren före utskick, mot verklig SQL
// (hela databasschemat i PGlite). Gridex egen elhandel och två uppdragsbolag provas samtidigt.
// @ts-nocheck
import type { PGlite } from '@electric-sql/pglite'
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it } from 'vitest'
import regel from '@/lib/ediel/rules/frist/AGT-OMTEST-FRIST'
import { beraknaFristMedTak } from '@/lib/ediel/rules/utvarderare/frist'
import {
  APPROVER, CLIENT_A, CLIENT_B, GRIDEX, GRIDEX_ACTOR, OUTSIDER, PLATFORM_ADMIN, REGISTRAR, approve, approveFully, begin, createNewBusinessDatabase, decide, decideMessage,
  message, refusal, register, rollback, saveSystem, seed, setGate, uid,
} from './helpers/newBusinessGateDatabase'

let db: PGlite
const ALL = [GRIDEX, CLIENT_A, CLIENT_B]
const statuses = async (family = 'PRODAT') => Promise.all(ALL.map(async (company) => (await decide(db, company, { family })).status))
const rows = async <T>(sql: string) => (await db.query<T>(sql)).rows
/** Tidsgränsen som regelregistret räknar den. Databasen ska ge samma svar. */
const retestUntil = (lapsedAt: string) => beraknaFristMedTak(new Date(lapsedAt), regel.perioder[0].params, regel.helgflytt!).iso
const dayBefore = async () => (await rows<{ at: string }>(`select (clock_timestamp() - interval '1 day')::text at`))[0].at


beforeAll(async () => { db = await createNewBusinessDatabase() }, 600_000)
afterAll(async () => { await db.close() })
const MUT = [{"n": "00 oförändrad", "c": []}, {"n": "01 Z03C-undantaget bort", "c": [["public.company_new_business_decision_v1(uuid,text,text,jsonb)", "coalesce(v_variant,'C')='C'", "false"]]}, {"n": "02 saknad variant Z03 ger inte handlägg", "c": [["public.company_new_business_decision_v1(uuid,text,text,jsonb)", "coalesce(v_variant,'C')='C'", "v_variant='C'"]]}, {"n": "03 saknad variant Z08/Z09 ger inte handlägg", "c": [["public.company_new_business_decision_v1(uuid,text,text,jsonb)", "coalesce(v_variant,'H')='H'", "v_variant='H'"], ["public.company_new_business_decision_v1(uuid,text,text,jsonb)", "coalesce(v_variant,'D')='D'", "v_variant='D'"]]}, {"n": "04 okänd följer Z04D blir nej", "c": [["public.company_new_business_decision_v1(uuid,text,text,jsonb)", "(p_message->>'followsZ04d')::boolean,true)", "(p_message->>'followsZ04d')::boolean,false)"]]}, {"n": "05 Z18 bort ur listan i beslutet", "c": [["public.company_new_business_decision_v1(uuid,text,text,jsonb)", "'Z09','Z13','Z18'", "'Z09','Z13'"]]}, {"n": "06 Z13 bort ur listan i beslutet", "c": [["public.company_new_business_decision_v1(uuid,text,text,jsonb)", "'Z09','Z13','Z18'", "'Z09','Z18'"]]}, {"n": "07 Z18 bort ur listan i filen", "c": [["public.ediel_new_business_message_decision_v1(uuid,uuid)", "coalesce(code,'') NOT IN ('Z03','Z08','Z09','Z13','Z18')", "coalesce(code,'') NOT IN ('Z03','Z08','Z09','Z13')"]]}, {"n": "08 Z09 bort ur listan i filen", "c": [["public.ediel_new_business_message_decision_v1(uuid,uuid)", "coalesce(code,'') NOT IN ('Z03','Z08','Z09','Z13','Z18')", "coalesce(code,'') NOT IN ('Z03','Z08','Z13','Z18')"]]}, {"n": "09 proceed alltid ja", "c": [["public.company_new_business_decision_v1(uuid,text,text,jsonb)", "v_outcome='tillåt' OR NOT enforced", "true"]]}, {"n": "10 jämförelse med bevisets uppgifter bort", "c": [["public.company_new_business_decision_v1(uuid,text,text,jsonb)", "ELSIF jsonb_array_length(gaps->'different')>0 THEN", "ELSIF false THEN"]]}, {"n": "11 oavgjorda uppgifter bort", "c": [["public.company_new_business_decision_v1(uuid,text,text,jsonb)", "ELSIF jsonb_array_length(gaps->'unresolved')>0 THEN", "ELSIF false THEN"]]}, {"n": "12 needs_retest räknas inte", "c": [["public.company_new_business_decision_v1(uuid,text,text,jsonb)", "OR (r.needs_retest AND r.evidence_approved_at IS NOT NULL)", ""]]}, {"n": "13 mottagaren läses i raden", "c": [["public.ediel_new_business_message_decision_v1(uuid,uuid)", "coalesce(wire_receiver,m.receiver_ediel_id)", "m.receiver_ediel_id"]]}, {"n": "14 koden läses i raden", "c": [["public.ediel_new_business_message_decision_v1(uuid,uuid)", "CASE WHEN wire_code IN ('Z03','Z08','Z09','Z13','Z18') THEN wire_code ELSE m.message_code END", "m.message_code"]]}, {"n": "15 okänd roll: första rollen räcker", "c": [["public.ediel_new_business_message_decision_v1(uuid,uuid)", "decision IS NULL OR decision->>'outcome'='tillåt'", "decision IS NULL"]]}, {"n": "16 variant ur profilnyckeln bort", "c": [["public.ediel_new_business_message_decision_v1(uuid,uuid)", "CASE WHEN split_part(m.rule_profile_key,':',2)=code THEN nullif(split_part(m.rule_profile_key,':',3),'') END", "NULL"]]}, {"n": "17 Z04D ur profilnyckeln bort", "c": [["public.ediel_new_business_message_decision_v1(uuid,uuid)", "i.rule_profile_key LIKE 'PRODAT:Z04:D:%'", "false"]]}, {"n": "18 Z04D från annat bolag räknas", "c": [["public.ediel_new_business_message_decision_v1(uuid,uuid)", "WHERE i.company_id=p_company_id AND i.metering_point_id", "WHERE i.metering_point_id"]]}, {"n": "19 Z70 tolkas inte som D i filen", "c": [["public.ediel_new_business_message_decision_v1(uuid,uuid)", "WHEN 'Z70' THEN 'D' ", ""]]}, {"n": "20 testmiljön prövas", "c": [["public.ediel_new_business_message_decision_v1(uuid,uuid)", "OR m.environment<>'production' ", ""]]}, {"n": "21 DGI läses inte", "c": [["public.ediel_new_business_message_decision_v1(uuid,uuid)", "m.application_reference LIKE '23-DGI-%'", "false"]]}, {"n": "22 handlägg och stoppa förväxlas i felet", "c": [["gridex_ediel_readiness.require_new_business_v1(uuid,uuid)", "WHEN 'handlägg' THEN", "WHEN 'stoppa' THEN"]]}, {"n": "23 ingen kontroll vid start (gemensamma vägen)", "c": [["gridex_ediel_transport.mutate_v1(jsonb)", "IN ('prepare','enter')", "IN ('prepare')"]]}, {"n": "24 ingen kontroll vid reservation (Z08-vägen)", "c": [["gridex_outbound_dispatch.mutate_v1(jsonb)", "IN ('prepare','enter')", "IN ('enter')"]]}, {"n": "25 guard: äldre bevis godtas vid godkännande", "c": [["gridex_ediel_readiness.guard_portal_status_v1()", "IF NEW.portal_status_at<=lapsed THEN", "IF false THEN"]]}, {"n": "26 guard: omtest kan nollas", "c": [["gridex_ediel_readiness.guard_portal_status_v1()", "ELSIF OLD.needs_retest AND NOT NEW.needs_retest THEN", "ELSIF false THEN"]]}, {"n": "27 guard: tidpunkten kan flyttas bakåt", "c": [["gridex_ediel_readiness.guard_portal_status_v1()", "greatest(OLD.invalidated_at,NEW.invalidated_at)", "NEW.invalidated_at"]]}, {"n": "28 guard: ny rad kan komma godkänd", "c": [["gridex_ediel_readiness.guard_portal_status_v1()", "IF NEW.evidence_approved_by IS NOT NULL THEN RAISE EXCEPTION 'ediel_portal_approval_requires_second_step' USING ERRCODE='23514'; END IF;", ""]]}, {"n": "29 guard: bevis kan bytas efter godkännande", "c": [["gridex_ediel_readiness.guard_portal_status_v1()", "IF NEW.evidence_approved_by IS NOT NULL AND (evidence_changed", "IF false AND (evidence_changed"]]}, {"n": "30 omtest träffar även nyare bevis", "c": [["gridex_ediel_readiness.apply_portal_lapse_v1()", "AND (r.portal_status_at IS NULL OR r.portal_status_at<=NEW.created_at)", ""]]}, {"n": "31 delad brevlåda träffar inte alla", "c": [["gridex_ediel_readiness.portal_identity_changed_v1()", "IF everyone THEN", "IF false THEN"]]}, {"n": "32 registrering utan behörighet", "c": [["public.ediel_register_portal_status_v1(uuid,uuid,text,text,jsonb)", "RAISE EXCEPTION 'ediel_portal_status_forbidden' USING ERRCODE='42501';", "NULL;"]]}, {"n": "33 registrering av äldre bevis än ändringen", "c": [["public.ediel_register_portal_status_v1(uuid,uuid,text,text,jsonb)", "RAISE EXCEPTION 'ediel_portal_evidence_older_than_change' USING ERRCODE='23514'; END IF;", "NULL; END IF;"]]}, {"n": "34 tidigare godkännande sparas inte", "c": [["public.ediel_register_portal_status_v1(uuid,uuid,text,text,jsonb)", "previously_approved_at=coalesce(x.evidence_approved_at,x.previously_approved_at),", ""]]}, {"n": "35 redan godkänd kontrolleras inte", "c": [["public.ediel_register_portal_status_v1(uuid,uuid,text,text,jsonb)", "RAISE EXCEPTION 'ediel_portal_status_already_approved' USING ERRCODE='23514';", "NULL;"]]}, {"n": "36 ingen avstämning före registrering", "c": [["public.ediel_register_portal_status_v1(uuid,uuid,text,text,jsonb)", "PERFORM gridex_ediel_readiness.reconcile_portal_identity_v1(p_company_id);", ""]]}, {"n": "37 ingen avstämning före godkännande", "c": [["public.ediel_approve_portal_status_v1(uuid,uuid,text,text,timestamptz)", "PERFORM gridex_ediel_readiness.reconcile_portal_identity_v1(p_company_id);", ""]]}, {"n": "38 godkännande utan attesträtt", "c": [["public.ediel_approve_portal_status_v1(uuid,uuid,text,text,timestamptz)", "'ediel_testing.attest'", "'ediel_testing.write'"]]}, {"n": "39 godkännande prövar inte uppgifterna igen", "c": [["public.ediel_approve_portal_status_v1(uuid,uuid,text,text,timestamptz)", "IF jsonb_array_length(gaps->'different')>0 THEN", "IF false THEN"], ["public.ediel_approve_portal_status_v1(uuid,uuid,text,text,timestamptz)", "IF jsonb_array_length(gaps->'unresolved')>0 THEN", "IF false THEN"]]}, {"n": "40 påslag utan bekräftelse", "c": [["public.ediel_set_new_business_gate_v1(uuid,boolean,uuid[],text)", "IF p_enabled AND jsonb_array_length(unseen)>0 THEN", "IF false THEN"]]}, {"n": "41 loggen för spärren bort", "c": [["public.ediel_set_new_business_gate_v1(uuid,boolean,uuid[],text)", "'ediel_new_business_gate_disabled'", "'annat'"]]}, {"n": "42 frist en dag fel", "c": [["gridex_ediel_readiness.portal_retest_until_v1(timestamptz)", "#>>'{}')::integer+time", "#>>'{}')::integer+1+time"]]}, {"n": "43 schemalagda ombudsbyten räknas inte", "c": [["gridex_ediel_readiness.portal_lapses_v1(uuid,text,text)", "AND t.is_enabled AND b.at<=now()", "AND false"]]}, {"n": "44 portalens Under test är ingen händelse", "c": [["gridex_ediel_readiness.is_portal_lapse_source_v1(text)", ",'portal_status_change'", ""]]}, {"n": "45 subadress på rutt", "c": ["ALTER TABLE public.ediel_route_profiles DISABLE TRIGGER ediel_portal_route_subaddress_changed", "ALTER TABLE public.ediel_route_profiles ENABLE TRIGGER ediel_portal_route_subaddress_changed"]}, {"n": "46 ett bevis för flera bolag", "c": ["ALTER TABLE public.ediel_agt_readiness DROP CONSTRAINT ediel_agt_readiness_evidence_one_company_excl", "ALTER TABLE public.ediel_agt_readiness ADD CONSTRAINT ediel_agt_readiness_evidence_one_company_excl EXCLUDE USING gist (evidence_reference WITH =, company_id WITH <>) WHERE (evidence_reference IS NOT NULL)"]}, {"n": "47 första ändringen flyttar fristen", "c": [["public.company_new_business_decision_v1(uuid,text,text,jsonb)", "least(min(l.at),since)", "least(max(l.at),since)"]]}, {"n": "48 blandad roll: rad från annan roll", "c": [["public.company_new_business_decision_v1(uuid,text,text,jsonb)", "AND gridex_ediel_readiness.new_business_role_v1(x.actor_role)=v_role", ""]]}, {"n": "49 CONTRL/APERAK prövas också", "c": [["public.ediel_new_business_message_decision_v1(uuid,uuid)", "OR m.message_family<>'PRODAT' ", ""]]}, {"n": "50 inkommande prövas", "c": [["public.ediel_new_business_message_decision_v1(uuid,uuid)", "m.direction<>'outbound' OR", ""]]}]
describe.each(MUT.filter((_, i) => i % 4 === 2))('$n', ({ c }) => {
  const restore: string[] = []
  beforeAll(async () => {
    if (typeof c[0] === 'string') { await db.exec(c[0] as string); restore.push(c[1] as string); return }
    for (const [fn, from, to] of c as string[][]) {
      const def = (await db.query<{ d: string }>('select pg_get_functiondef($1::regprocedure) d', [fn])).rows[0].d
      if (!def.includes(from)) throw new Error('mutation missar: ' + fn + ' ' + from)
      restore.unshift(def); await db.exec(def.replaceAll(from, to))
    }
  })
  afterAll(async () => { for (const def of restore) await db.exec(def) })
beforeEach(() => begin(db))
afterEach(() => rollback(db))

describe('NY.68: godkänd först med bevis och två personer', () => {
  it('släpper fram bolaget när två olika personer har registrerat och godkänt beviset', async () => {
    await saveSystem(db)
    expect(await decide(db, GRIDEX)).toMatchObject({ outcome: 'stoppa', status: 'not_approved', reasonCode: 'portal_status_missing' })
    expect(await register(db, GRIDEX)).toMatchObject({ outcome: 'stoppa', status: 'not_approved', reasonCode: 'second_person_missing', missing: ['second_person_approval'] })
    expect(await approve(db, GRIDEX)).toMatchObject({ outcome: 'tillåt', proceed: true, status: 'approved', missing: [], deadlineAt: null })
    const log = await rows<{ action: string; actor_user_id: string }>(`select action, actor_user_id from audit_logs where entity_type='ediel_agt_readiness' order by created_at, action desc`)
    expect(log).toEqual([{ action: 'ediel_portal_status_registered', actor_user_id: REGISTRAR }, { action: 'ediel_portal_status_approved', actor_user_id: APPROVER }])
  })

  it('godkända testfall hos oss räcker inte', async () => {
    await seed(db, `insert into ediel_agt_readiness(company_id,actor_role,message_family,readiness_status) values ('${GRIDEX}','supplier','PRODAT','approved')`)
    expect(await decide(db, GRIDEX)).toMatchObject({ outcome: 'stoppa', status: 'not_approved', reasonCode: 'portal_status_missing' })
  })

  it('nekar samma person att registrera och godkänna, även vid direkt skrivning i tabellen', async () => {
    await saveSystem(db)
    await register(db, GRIDEX)
    expect((await refusal(db, () => approve(db, GRIDEX, { by: REGISTRAR })))?.message).toBe('ediel_portal_approval_requires_second_person')
    expect((await refusal(db, () => db.query(`update ediel_agt_readiness set evidence_approved_by=evidence_registered_by, evidence_approved_at=clock_timestamp()`)))?.message).toContain('two_persons_check')
    expect((await decide(db, GRIDEX)).outcome).toBe('stoppa')
  })

  it('nekar den som saknar behörighet, både att registrera och att godkänna', async () => {
    await saveSystem(db)
    expect((await refusal(db, () => register(db, GRIDEX, { by: OUTSIDER })))?.code).toBe('42501')
    await register(db, GRIDEX)
    expect((await refusal(db, () => approve(db, GRIDEX, { by: OUTSIDER })))?.code).toBe('42501')
    // En plattformsadministratör utan attesträtt i bolaget får registrera men inte godkänna.
    expect((await refusal(db, () => approve(db, GRIDEX, { by: PLATFORM_ADMIN })))?.code).toBe('42501')
  })

  it('nekar bevis utan länk, med framtida datum eller med fel uppgifter', async () => {
    await saveSystem(db)
    expect((await refusal(db, () => register(db, GRIDEX, { change: { evidenceReference: ' ' } })))?.message).toBe('ediel_portal_evidence_required')
    expect((await refusal(db, () => register(db, GRIDEX, { at: '2099-01-01T00:00:00Z' })))?.message).toBe('ediel_portal_status_date_in_future')
    for (const change of [{ edielAddress: 'gammal@plattform.test' }, { unbEdielId: '99999' }, { transportAgentEdielId: '99999' }, { systemVersion: '0.9' }]) {
      expect((await refusal(db, () => register(db, GRIDEX, { change })))?.message, JSON.stringify(change)).toBe('ediel_portal_evidence_identity_mismatch')
    }
  })

  it('kan inte godkänna ett bevis som byttes efter att det visades', async () => {
    await saveSystem(db)
    await register(db, GRIDEX)
    const shown = (await rows<{ at: string }>(`select evidence_registered_at::text at from ediel_agt_readiness`))[0].at
    await register(db, GRIDEX, { change: { evidenceReference: 'bevis/nytt' } })
    expect((await refusal(db, () => db.query('select ediel_approve_portal_status_v1($1,$2,$3,$4,$5)', [GRIDEX, APPROVER, 'supplier', 'PRODAT', shown])))?.message).toBe('ediel_portal_status_nothing_to_approve')
  })
})

describe('NY.34: beviset gäller ett bolag, en roll och en meddelandetyp', () => {
  it('nekar bolag A:s bevis för bolag B', async () => {
    await approveFully(db, [CLIENT_A])
    const used = `bevis/${CLIENT_A}/PRODAT`
    expect((await refusal(db, () => register(db, CLIENT_B, { change: { evidenceReference: used } })))?.message).toBe('ediel_portal_evidence_belongs_to_other_company')
    // Med bolag A:s Ediel-id i beviset stoppas det redan på uppgifterna.
    expect((await refusal(db, () => register(db, CLIENT_B, { change: { legalEdielId: '11001' } })))?.message).toBe('ediel_portal_evidence_identity_mismatch')
    expect((await decide(db, CLIENT_A)).outcome).toBe('tillåt')
    expect((await decide(db, CLIENT_B)).outcome).toBe('stoppa')
    expect((await refusal(db, () => db.query(`update ediel_agt_readiness set company_id='${CLIENT_B}'`)))?.message).toBe('ediel_portal_status_belongs_to_one_company')
  })

  it('PRODAT godkänd men UTILTS inte: svaren är skilda', async () => {
    await approveFully(db, [GRIDEX])
    expect(await decide(db, GRIDEX)).toMatchObject({ outcome: 'tillåt', status: 'approved' })
    expect(await decide(db, GRIDEX, { family: 'UTILTS' })).toMatchObject({ outcome: 'stoppa', status: 'not_approved' })
    await approveFully(db, [GRIDEX], 'UTILTS')
    await saveSystem(db, 'UTILTS', 'Gridex OPS', '2.0')
    expect((await decide(db, GRIDEX, { family: 'UTILTS' })).status).toBe('under_test')
    expect((await decide(db, GRIDEX)).status).toBe('approved')
  })

  it('godkännande som elhandlare gäller inte som energitjänst', async () => {
    await approveFully(db, [GRIDEX])
    expect((await decide(db, GRIDEX, { role: 'electricity_supplier' })).outcome).toBe('tillåt')
    expect((await decide(db, GRIDEX, { role: 'energy_service_company' })).outcome).toBe('stoppa')
  })
})

describe('NY.68: Under test sätts av ändringen själv', () => {
  beforeEach(async () => { await approveFully(db, ALL); expect(await statuses()).toEqual(['approved', 'approved', 'approved']) })

  it('delad Ediel-adress: alla tre bolagen', async () => {
    await db.query(`update ediel_mailboxes set email_address='ny@plattform.test' where id='${uid(41)}'`)
    expect(await statuses()).toEqual(['under_test', 'under_test', 'under_test'])
    expect(await rows(`select distinct needs_retest, invalidation_source from ediel_agt_readiness`)).toEqual([{ needs_retest: true, invalidation_source: 'production_ediel_address_change' }])
    expect((await rows(`select 1 from ediel_retest_invalidations where source_type='production_ediel_address_change'`))).toHaveLength(3)
  })

  it('egen Ediel-adress för bolag A: bara bolag A', async () => {
    await db.query(`insert into ediel_mailboxes(company_id,environment,mailbox_name,email_address,is_active) values ('${CLIENT_A}','production','Egen','a@bolag.test',true)`)
    expect(await statuses()).toEqual(['approved', 'under_test', 'approved'])
  })

  it('ombudets id i UNB: bolagen som har ombudet, inte Gridex egen elhandel', async () => {
    await db.query(`update platform_actor_identifiers set identifier_value='54399' where id='${uid(31)}'`)
    expect(await statuses()).toEqual(['approved', 'under_test', 'under_test'])
  })

  it('Gridex eget id: bara Gridex egen elhandel', async () => {
    await db.query(`update tenant_actor_identifiers set identifier_value='54399' where id='${uid(51)}'`)
    expect(await statuses()).toEqual(['under_test', 'approved', 'approved'])
  })

  it('avslutat ombud för bolag B: bara bolag B', async () => {
    await db.query(`update tenant_counterparty_relations set is_enabled=false where id='${uid(62)}'`)
    expect(await statuses()).toEqual(['approved', 'approved', 'under_test'])
  })

  it('ny version i Edielportalen: alla tre, men bara den meddelandetypen', async () => {
    await approveFully(db, [GRIDEX], 'UTILTS')
    expect(await saveSystem(db, 'PRODAT', 'Gridex OPS', '2.0')).toBe(3)
    expect(await statuses()).toEqual(['under_test', 'under_test', 'under_test'])
    expect((await decide(db, GRIDEX, { family: 'UTILTS' })).status).toBe('approved')
  })

  it('bolagets egen subadress på en rutt i drift: bolaget', async () => {
    await seed(db, `insert into ediel_route_profiles(id,company_id,environment,is_enabled,message_family) values ('${uid(71)}','${CLIENT_A}','production',true,'PRODAT')`)
    await db.query(`update ediel_route_profiles set receiver_ediel_id='91101' where id='${uid(71)}'`)
    expect((await decide(db, CLIENT_A)).status).toBe('approved')
    await db.query(`update ediel_route_profiles set sender_sub_address='SUB1' where id='${uid(71)}'`)
    expect(await statuses()).toEqual(['approved', 'under_test', 'approved'])
  })

  it('samma uppgifter sparade igen, hämtad post och testmiljön ändrar inget', async () => {
    expect(await saveSystem(db)).toBe(0)
    await db.exec(`update ediel_mailboxes set metadata='{"x":1}', updated_at=clock_timestamp(), email_address=email_address;
      update tenant_actor_identifiers set identifier_value=identifier_value;
      insert into ediel_mailboxes(company_id,environment,mailbox_name,email_address,is_active) values ('${CLIENT_A}','test','Test','test@bolag.test',true);
      insert into tenant_actor_identifiers(company_id,environment,actor_id,identifier_type,identifier_value) values ('${CLIENT_A}','test','${uid(23)}','EdielId','77777');`)
    expect(await statuses()).toEqual(['approved', 'approved', 'approved'])
  })

  it('byte via en lucka upptäcks: adressen tas bort och ersätts av en annan', async () => {
    await db.query(`update ediel_mailboxes set is_active=false where id='${uid(41)}'`)
    expect((await decide(db, GRIDEX))).toMatchObject({ outcome: 'stoppa', reasonCode: 'identity_unresolved', missing: ['production_identity'] })
    await db.query(`insert into ediel_mailboxes(company_id,environment,mailbox_name,email_address,is_active,is_shared_platform_mailbox) values (null,'production','Ny','ny@plattform.test',true,true)`)
    expect(await statuses()).toEqual(['under_test', 'under_test', 'under_test'])
    // Den gamla adressen tillbaka gör inte det gamla godkännandet giltigt igen.
    await db.exec(`delete from ediel_mailboxes where email_address='ny@plattform.test'; update ediel_mailboxes set is_active=true where id='${uid(41)}'`)
    expect(await statuses()).toEqual(['under_test', 'under_test', 'under_test'])
  })

  it('svaret bär tidsgränsen ur regelregistret: slutet av dagen två veckor efter ändringen', async () => {
    await db.query(`update ediel_mailboxes set email_address='ny@plattform.test' where id='${uid(41)}'`)
    const decision = await decide(db, CLIENT_A)
    expect(decision).toMatchObject({ outcome: 'stoppa', status: 'under_test', reasonCode: 'evidence_older_than_change' })
    expect(new Date(decision.deadlineAt!).toISOString()).toBe(retestUntil(decision.lapsedAt!))
    // En ändring till, eller ett nytt bevis som väntar på person 2, flyttar inte tidsgränsen.
    await db.query(`update tenant_counterparty_relations set is_enabled=false where id='${uid(61)}'`)
    const later = await decide(db, CLIENT_A)
    expect(later.deadlineAt).toBe(decision.deadlineAt)
    expect(new Date(later.evidenceAfter!).getTime()).toBeGreaterThan(new Date(decision.lapsedAt!).getTime())
    const waiting = await register(db, CLIENT_A, { change: { edielAddress: 'ny@plattform.test', unbEdielId: '11001', transportAgentEdielId: null, evidenceReference: 'bevis/nytt' } })
    expect(waiting).toMatchObject({ reasonCode: 'second_person_missing', status: 'under_test', deadlineAt: decision.deadlineAt })
  })

  it.each([
    ['sent på kvällen svensk tid', '2026-01-10T22:59:59Z', '2026-01-24T22:59:59.999Z'],
    ['efter midnatt svensk tid', '2026-01-10T23:00:00Z', '2026-01-25T22:59:59.999Z'],
    ['över övergången till sommartid', '2026-03-20T10:00:00Z', '2026-04-03T21:59:59.999Z'],
    ['över övergången till vintertid', '2026-10-20T10:00:00Z', '2026-11-03T22:59:59.999Z'],
  ])('databasen och regelregistret räknar samma tidsgräns: %s', async (_when, from, until) => {
    const [{ value }] = await rows<{ value: string }>(`select gridex_ediel_readiness.portal_retest_until_v1('${from}') value`)
    expect(new Date(value).toISOString()).toBe(until)
    expect(retestUntil(from)).toBe(until)
  })

  it('ett schemalagt id-byte räknas från sin startdag, även innan någon har skrivit något', async () => {
    // Bolag A:s nya id ligger inne sedan tidigare och började gälla efter beviset.
    await seed(db, `update ediel_agt_readiness set portal_status_at=portal_status_at - interval '3 days', identity_snapshot=identity_snapshot||jsonb_build_object('takenAt',clock_timestamp()-interval '3 days');
      update tenant_actor_identifiers set valid_to=now() - interval '1 day' where id='${uid(52)}';
      insert into tenant_actor_identifiers(company_id,environment,actor_id,identifier_type,identifier_value,valid_from) values ('${CLIENT_A}','production','${uid(23)}','EdielId','11009',now() - interval '1 day')`)
    const [{ start }] = await rows<{ start: string }>(`select to_jsonb(now() - interval '1 day') start`)
    expect(await statuses()).toEqual(['approved', 'under_test', 'approved'])
    expect(await decide(db, CLIENT_A)).toMatchObject({ reasonCode: 'evidence_older_than_change', lapsedAt: start, evidenceAfter: start })
    const change = { legalEdielId: '11009', evidenceReference: 'bevis/nytt' }
    const [{ at }] = await rows<{ at: string }>(`select (now() - interval '2 days')::text at`)
    expect((await refusal(db, () => register(db, CLIENT_A, { at, change })))?.message).toBe('ediel_portal_evidence_older_than_change')
    await register(db, CLIENT_A, { change })
    expect((await approve(db, CLIENT_A)).status).toBe('approved')
  })
})

describe('NY.68: byte till Gridex', () => {
  it('portalens Under test ger två veckor från bytet, inte från dagen någon tittade', async () => {
    await saveSystem(db)
    await db.query(`update tenant_counterparty_relations set is_enabled=false where id='${uid(61)}'`)
    await seed(db, `delete from ediel_retest_invalidations; update tenant_counterparty_relations set is_enabled=true, valid_from=now() - interval '5 days' where id='${uid(61)}'`)
    await register(db, CLIENT_A, { change: { portalStatus: 'under_test', evidenceReference: null } })
    const [{ start }] = await rows<{ start: string }>(`select to_jsonb(now() - interval '5 days') start`)
    expect(await decide(db, CLIENT_A)).toMatchObject({ status: 'under_test', lapsedAt: start, deadlineAt: expect.any(String) })
  })
})

describe('NY.68: Under test hävs bara med nytt bevis efter ändringen', () => {
  const change = () => db.query(`update ediel_mailboxes set email_address='ny@plattform.test' where id='${uid(41)}'`)
  beforeEach(async () => { await approveFully(db, ALL) })

  it('nekar gammalt bevis efter ändrad adress och tar emot ett nytt', async () => {
    const before = await dayBefore()
    await change()
    const change_ = { edielAddress: 'ny@plattform.test', evidenceReference: 'bevis/nytt' }
    expect((await refusal(db, () => register(db, CLIENT_A, { at: before, change: change_ })))?.message).toBe('ediel_portal_status_older_than_registered')
    // Ett bevis som är nyare än det gamla men äldre än ändringen nekas också.
    const [{ at }] = await rows<{ at: string }>(`select (portal_status_at + (invalidated_at - portal_status_at) / 2)::text at from ediel_agt_readiness where company_id='${CLIENT_A}'`)
    expect((await refusal(db, () => register(db, CLIENT_A, { at, change: change_ })))?.message).toBe('ediel_portal_evidence_older_than_change')
    expect((await refusal(db, () => register(db, CLIENT_A)))?.message).toBe('ediel_portal_evidence_identity_mismatch')
    expect(await register(db, CLIENT_A, { change: change_ })).toMatchObject({ outcome: 'stoppa', status: 'under_test', reasonCode: 'second_person_missing' })
    expect(await approve(db, CLIENT_A)).toMatchObject({ outcome: 'tillåt', status: 'approved' })
    expect(await statuses()).toEqual(['under_test', 'approved', 'under_test'])
  })

  it('en ändring mellan registrering och godkännande gör beviset för gammalt', async () => {
    await change()
    await register(db, CLIENT_A, { change: { edielAddress: 'ny@plattform.test', evidenceReference: 'bevis/nytt' } })
    await db.query(`update tenant_counterparty_relations set is_enabled=false where id='${uid(61)}'`)
    await db.query(`update tenant_counterparty_relations set is_enabled=true where id='${uid(61)}'`)
    expect((await refusal(db, () => approve(db, CLIENT_A)))?.message).toBe('ediel_portal_evidence_older_than_change')
  })

  it('ingen annan skrivning häver Under test', async () => {
    await change()
    for (const write of [
      `update ediel_agt_readiness set needs_retest=false, retest_reason=null, invalidated_at=null, invalidation_source=null`,
      `update ediel_agt_readiness set needs_retest=false, evidence_registered_at=clock_timestamp()`,
    ]) expect((await refusal(db, () => db.query(write)))?.message, write).toMatch(/ediel_retest_requires_new_evidence|ediel_portal_evidence_changed_after_approval/)
    await db.query(`update ediel_agt_readiness set invalidated_at='2000-01-01'`)
    expect(await statuses()).toEqual(['under_test', 'under_test', 'under_test'])
  })

  it('en händelse i loggen räcker, även om flaggan aldrig sattes', async () => {
    await seed(db, `insert into ediel_retest_invalidations(company_id,actor_role,source_type,reason,created_at) values ('${CLIENT_A}','electricity_supplier','production_transport_agent_change','x',clock_timestamp())`)
    expect(await rows(`select needs_retest from ediel_agt_readiness where company_id='${CLIENT_A}'`)).toEqual([{ needs_retest: false }])
    expect(await statuses()).toEqual(['approved', 'under_test', 'approved'])
  })

  it('en person räcker för att sätta Under test eller Ej godkänd', async () => {
    expect(await register(db, CLIENT_A, { change: { portalStatus: 'under_test', evidenceReference: 'bevis/under-test' } })).toMatchObject({ outcome: 'stoppa', status: 'under_test', reasonCode: 'portal_under_test' })
    expect(await register(db, CLIENT_B, { change: { portalStatus: 'not_approved', evidenceReference: null } })).toMatchObject({ outcome: 'stoppa', status: 'not_approved', reasonCode: 'portal_not_approved' })
    expect((await decide(db, GRIDEX)).status).toBe('approved')
  })

  it('rutt- och certifikatändringar är inga ändringar i portalen', async () => {
    await db.query(`insert into ediel_retest_invalidations(company_id,source_type,reason) values ('${CLIENT_A}','route_change','x'),('${CLIENT_A}','certificate_change','x')`)
    expect((await decide(db, CLIENT_A)).status).toBe('approved')
  })
})

describe('NY.68: vilka meddelanden spärren gäller', () => {
  it('Z03, Z08, Z09, Z13 och Z18 stoppas; undantagen med egen frist går till handläggare', async () => {
    const answer = async (code: string, variant?: string, followsZ04d?: boolean) => (await decide(db, GRIDEX, { message: { code, variant, followsZ04d } })).outcome
    for (const [code, variant] of [['Z03', 'L'], ['Z03', 'LK'], ['Z08', 'B'], ['Z09', 'L'], ['Z13', 'L'], ['Z18', 'L']]) expect(await answer(code, variant), code + variant).toBe('stoppa')
    expect(await answer('Z09', 'B', false)).toBe('stoppa')
    for (const [code, variant] of [['Z03', 'C'], ['Z08', 'H'], ['Z09', 'D']]) expect(await answer(code, variant), code + variant).toBe('handlägg')
    expect(await answer('Z09', 'B', true)).toBe('handlägg')
    for (const code of ['Z01', 'Z04', 'Z05', 'Z06', 'Z10']) expect(await answer(code), code).toBe('tillåt')
    await approveFully(db, [GRIDEX])
    for (const [code, variant] of [['Z03', 'L'], ['Z03', 'C'], ['Z08', 'H'], ['Z09', 'D'], ['Z13', 'L'], ['Z18', 'L']]) expect(await answer(code, variant), code + variant).toBe('tillåt')
  })

  it('läser kod, variant och mottagare i filen', async () => {
    const answer = async (id: number, input: Parameters<typeof message>[3]) => (await decideMessage(db, GRIDEX, await message(db, id, GRIDEX, input))).outcome
    expect(await answer(101, { code: 'Z03', variant: 'L' })).toBe('stoppa')
    expect(await answer(102, { code: 'Z03', variant: 'C' })).toBe('handlägg')
    expect(await answer(103, { code: 'Z08', variant: 'H' })).toBe('handlägg')
    // Raden påstår en annan kod eller mottagare än filen: filen gäller.
    expect(await answer(104, { code: 'Z03', variant: 'L', row: { code: 'Z05' } })).toBe('stoppa')
    expect(await answer(105, { code: 'Z03', variant: 'L', row: { receiver: '91100' } })).toBe('stoppa')
    // Testsystemet, testmiljön, kvittenser och UTILTS släpps alltid.
    expect(await answer(106, { code: 'Z03', variant: 'L', receiver: '91100' })).toBe('tillåt')
    expect(await answer(107, { code: 'Z03', variant: 'L', environment: 'test' })).toBe('tillåt')
    for (const [n, [family, code]] of [['CONTRL', 'CONTRL'], ['APERAK', 'APERAK'], ['UTILTS_ERR', 'UTILTS-ERR'], ['UTILTS', 'E66'], ['PRODAT', 'Z05']].entries()) {
      expect(await answer(110 + n, { family, code }), family).toBe('tillåt')
    }
  })

  it('Z09B går till handläggare bara när en Z04D har kommit för samma mätpunkt i samma bolag', async () => {
    const point = uid(81), other = uid(82)
    await message(db, 120, GRIDEX, { code: 'Z04', variant: 'D', direction: 'inbound', point })
    await message(db, 121, CLIENT_A, { code: 'Z04', variant: 'D', direction: 'inbound', point: other })
    await message(db, 122, GRIDEX, { code: 'Z04', variant: 'L', direction: 'inbound', point: other })
    expect((await decideMessage(db, GRIDEX, await message(db, 123, GRIDEX, { code: 'Z09', variant: 'B', point }))).outcome).toBe('handlägg')
    expect((await decideMessage(db, GRIDEX, await message(db, 124, GRIDEX, { code: 'Z09', variant: 'B', point: other }))).outcome).toBe('stoppa')
    // Utan känd mätpunkt går det inte att avgöra. Då ska ingen frist passera i tysthet.
    expect((await decideMessage(db, GRIDEX, await message(db, 125, GRIDEX, { code: 'Z09', variant: 'B' }))).outcome).toBe('handlägg')
  })

  it('Z13 prövas i den roll filen gäller', async () => {
    await seed(db, `insert into tenant_actor_roles(company_id,environment,actor_id,role_code,valid_from) values ('${GRIDEX}','production','${GRIDEX_ACTOR}','energy_service_company','2026-01-01')`)
    await approveFully(db, [GRIDEX])
    const answer = async (id: number, application: string) => (await decideMessage(db, GRIDEX, await message(db, id, GRIDEX, { code: 'Z13', variant: 'L', application }))).outcome
    expect(await answer(130, '23-DDQ-PRODAT')).toBe('tillåt')
    expect(await answer(131, '23-DGI-PRODAT')).toBe('stoppa')
    expect(await answer(132, 'OKÄND')).toBe('stoppa')
  })

  it('nekar ett meddelande från ett annat bolag', async () => {
    const id = await message(db, 140, CLIENT_A, { code: 'Z03', variant: 'L' })
    expect((await refusal(db, () => decideMessage(db, GRIDEX, id)))?.message).toBe('company_new_business_message_unknown')
  })
})

describe('NY.68: spärren precis före utskick', () => {
  // Alla äldre kontroller i de två sändningsvägarna prövas i egna test. Här svarar de ja, så att bara den nya syns.
  const SCHEMAS = ['gridex_ediel_transport', 'gridex_outbound_dispatch'] as const
  const send = (schema: string, company: string, messageId: string, action = 'prepare') => db.query(`select ${schema}.mutate_v1($1)`, [JSON.stringify({ action, companyId: company, messageId, environment: 'production' })])
  beforeEach(async () => {
    await db.exec('create table public.prov_reservation(message_id text)')
    for (const schema of SCHEMAS) {
      await db.exec(`create or replace function ${schema}.mutate_before_new_business_v1(p_input jsonb) returns jsonb language plpgsql security definer set search_path to 'pg_catalog' as $$
        begin insert into public.prov_reservation values (p_input->>'messageId'); return '{"proceed":true}'; end $$`)
    }
  })
  const reserved = async () => (await rows('select 1 from prov_reservation')).length

  it('är av efter migreringen: inget stoppas, men rätt svar räknas ut', async () => {
    const id = await message(db, 201, GRIDEX, { code: 'Z03', variant: 'L' })
    for (const schema of SCHEMAS) for (const action of ['prepare', 'enter']) await send(schema, GRIDEX, id, action)
    expect(await reserved()).toBe(4)
    expect(await decideMessage(db, GRIDEX, id)).toMatchObject({ outcome: 'stoppa', enforced: false, proceed: true })
  })

  it.each(SCHEMAS)('stoppar Z03L under test i %s, vid reservation och start, och släpper efter nytt bevis', async (schema) => {
    await approveFully(db, ALL)
    await setGate(db, true)
    const id = await message(db, 202, CLIENT_A, { code: 'Z03', variant: 'L' })
    await send(schema, CLIENT_A, id)
    // Ett gammalt godkännande slutar gälla när uppgiften ändras.
    await db.query(`update ediel_mailboxes set email_address='ny@plattform.test' where id='${uid(41)}'`)
    for (const action of ['prepare', 'enter']) {
      const refused = await refusal(db, () => send(schema, CLIENT_A, id, action))
      expect(refused).toMatchObject({ code: 'GX168', message: 'ediel_new_business_stopped' })
      expect(JSON.parse(refused!.detail!)).toMatchObject({ reasonCode: 'evidence_older_than_change', status: 'under_test', deadlineAt: expect.any(String) })
    }
    expect(await reserved()).toBe(1)
    await send(schema, CLIENT_A, id, 'release')
    await send(schema, CLIENT_A, id, 'observe')
    await register(db, CLIENT_A, { change: { edielAddress: 'ny@plattform.test', evidenceReference: 'bevis/nytt' } })
    await approve(db, CLIENT_A)
    await send(schema, CLIENT_A, id)
    // Bolag B delar adressen men har inget nytt bevis.
    expect((await refusal(db, async () => send(schema, CLIENT_B, await message(db, 203, CLIENT_B, { code: 'Z03', variant: 'L' }))))?.code).toBe('GX168')
  })

  it('skiljer handlägg från stoppa och släpper kvittenser och testsystemet', async () => {
    await setGate(db, true, ALL)
    expect((await refusal(db, async () => send(SCHEMAS[1], GRIDEX, await message(db, 210, GRIDEX, { code: 'Z08', variant: 'H' }))))?.message).toBe('ediel_new_business_handler_required')
    for (const [n, input] of [{ family: 'CONTRL', code: 'CONTRL' }, { family: 'APERAK', code: 'APERAK' }, { family: 'UTILTS_ERR', code: 'UTILTS-ERR' }, { code: 'Z03', variant: 'L', receiver: '91100' }].entries()) {
      expect(await refusal(db, async () => send(SCHEMAS[0], GRIDEX, await message(db, 220 + n, GRIDEX, input))), input.code).toBeNull()
    }
  })
})

describe('driftsättning: spärren slås på av en administratör som ser vilka som stoppas', () => {
  it('är av från början', async () => {
    expect(await rows('select enforcement_enabled from ediel_new_business_gate_settings')).toEqual([{ enforcement_enabled: false }])
  })

  it('nekar påslag tills varje bolag som stoppas är bekräftat, och loggar', async () => {
    await approveFully(db, [GRIDEX])
    const refused = await refusal(db, () => setGate(db, true, [CLIENT_A]))
    expect(refused?.message).toBe('ediel_new_business_gate_unacknowledged_companies')
    expect(JSON.parse(refused!.detail!)).toEqual([CLIENT_B])
    expect((await setGate(db, true, [CLIENT_A, CLIENT_B])).stopped.map((row) => row.companyId)).toEqual([CLIENT_A, CLIENT_B])
    expect(await decide(db, CLIENT_A)).toMatchObject({ enforced: true, proceed: false })
    expect(await decide(db, GRIDEX)).toMatchObject({ enforced: true, proceed: true })
    // Av går alltid, och det loggas också.
    await setGate(db, false)
    expect(await rows(`select action, actor_user_id from audit_logs where entity_type='ediel_new_business_gate_settings' and action like '%gate%' order by created_at, action desc`))
      .toEqual([{ action: 'ediel_new_business_gate_enabled', actor_user_id: PLATFORM_ADMIN }, { action: 'ediel_new_business_gate_disabled', actor_user_id: PLATFORM_ADMIN }])
  })

  it('nekar andra än plattformsadministratörer, och tjänsterollen kan inte skriva direkt', async () => {
    expect((await refusal(db, () => setGate(db, true, ALL, OUTSIDER)))?.code).toBe('42501')
    expect((await refusal(db, () => db.query('select ediel_new_business_overview_v1($1)', [OUTSIDER])))?.code).toBe('42501')
    for (const [role, sql] of [['service_role', 'update ediel_new_business_gate_settings set enforcement_enabled=true'], ['authenticated', 'select * from ediel_new_business_gate_settings'],
      ['authenticated', `select company_new_business_decision_v1('${GRIDEX}','supplier')`], ['anon', `select ediel_new_business_message_decision_v1('${GRIDEX}','${uid(1)}')`],
      ['service_role', `select gridex_ediel_readiness.reconcile_portal_identity_v1(null)`]]) {
      expect((await refusal(db, async () => { await db.exec(`set local role ${role}`); await db.exec(sql) }))?.code, sql).toBe('42501')
    }
  })

  it('översikten visar varje bolag och vad som saknas', async () => {
    await approveFully(db, [GRIDEX])
    const [{ value }] = await rows<{ value: { settings: { enforcementEnabled: boolean }; companies: Array<{ companyId: string; families: Array<{ decision: { outcome: string; missing: string[] }; registeredByName: string | null }> }> } }>(
      `select ediel_new_business_overview_v1('${PLATFORM_ADMIN}') value`)
    expect(value.settings.enforcementEnabled).toBe(false)
    expect(value.companies.map((row) => [row.companyId, row.families.map((family) => family.decision.outcome)])).toEqual([[CLIENT_A, ['stoppa', 'stoppa']], [CLIENT_B, ['stoppa', 'stoppa']], [GRIDEX, ['tillåt', 'stoppa']]])
    expect(value.companies[2].families[0].registeredByName).toBe('Person ett')
  })
})

})
