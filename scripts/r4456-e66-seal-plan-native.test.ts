import { afterAll, beforeAll, expect, it } from 'vitest'
import { analyze, createPlanDatabase, dropPlanDatabase, id, PLANS, psql } from './helpers/e66PlanDatabase'

// r4456: avslutet prövar varje värde i en E66-fil innan filen får sitt svar. Bara det steget prövas här.
// Behörigheten, låset, avtalet och frågan om ett äldre ägt värde är korta ersättare i engångsdatabasen.
const LIMIT_MS = 3000
const MONTH = 2976
const HASH = 'a'.repeat(64)
let database = ''

const STANDINS = `
  CREATE FUNCTION gridex_utilts_binding.lock_storage_graph_v1() RETURNS void LANGUAGE sql AS '';
  CREATE FUNCTION gridex_e66_intake.require_dispatch_scope(uuid,text,uuid,uuid) RETURNS void LANGUAGE sql AS '';
  CREATE FUNCTION gridex_e66_intake.request_upgrade_state_v1(uuid) RETURNS text LANGUAGE sql AS 'SELECT ''unmatched''';
  CREATE FUNCTION gridex_e66_intake.service_values_v1(uuid,uuid) RETURNS boolean LANGUAGE sql AS 'SELECT $2=md5(''tjanst'')::uuid';
  CREATE FUNCTION gridex_utilts_binding.stored_contract_v1(uuid,uuid,text) RETURNS jsonb LANGUAGE sql AS
    'SELECT contract FROM gridex_utilts_binding.contracts WHERE (company_id,source_message_id,transaction_id)=($1,$2,$3)';
  CREATE FUNCTION gridex_e66_intake.has_retained_e66_primary_v1(j gridex_e66_metering_stage.jobs,ordinal integer,m public.metering_values,n public.normalized_metering_values)
    RETURNS boolean LANGUAGE sql AS 'SELECT j.source_id<>m.source_ediel_message_id AND n.source_metering_value_id=m.id AND m.value_kwh=ordinal+1 AND n.source_type=''agd''';
  CREATE FUNCTION forsok(name text,fn text) RETURNS text LANGUAGE plpgsql AS $$
  DECLARE answer text;
  BEGIN
    PERFORM set_config('role','service_role',true);
    EXECUTE format('SELECT public.%I(md5(''bolag'')::uuid,''test'',md5(''brevlada'')::uuid,md5($1)::uuid,md5(''person'')::uuid,md5(''tur'')::uuid)',fn) INTO answer USING name;
    RAISE EXCEPTION USING ERRCODE='ZZ001',MESSAGE='klar:'||answer;
  EXCEPTION WHEN SQLSTATE 'ZZ001' THEN RETURN SQLERRM; WHEN query_canceled THEN RETURN 'tidsgräns'; WHEN OTHERS THEN RETURN SQLSTATE||':'||SQLERRM;
  END $$;
  GRANT USAGE ON SCHEMA public,gridex_e66_intake,gridex_utilts_binding,gridex_e66_metering_stage TO service_role;
`

const file = (name: string, count: number) => `
  INSERT INTO gridex_e66_intake.work(source_id,company_id,environment,mailbox_id,payload_sha256,phase,lease_actor,lease_token,lease_until)
  VALUES(${id(name)},${id('bolag')},'test',${id('brevlada')},'${HASH}','readiness',${id('person')},${id('tur')},now()+interval '1 day');
  INSERT INTO gridex_e66_metering_stage.jobs(source_id,company_id,environment,transaction_id,raw_hash,contract_hash,observation_count,next_ordinal,ready_ordinal)
  VALUES(${id(name)},${id('bolag')},'test','T','${HASH}','${HASH}',${count},${count},${count});
  INSERT INTO gridex_e66_intake.qualified(source_id,transaction_id,contract_hash) VALUES(${id(name)},'T','${HASH}');
  INSERT INTO gridex_utilts_binding.receipts(company_id,environment,source_message_id,raw_hash,membership) VALUES(${id('bolag')},'test',${id(name)},'${HASH}','["T"]');
  INSERT INTO gridex_utilts_binding.contracts(series_id,company_id,environment,source_message_id,transaction_id,contract_hash,contract)
  SELECT ${id('serie-' + name)},${id('bolag')},'test',${id(name)},'T','${HASH}',jsonb_build_object('billing',jsonb_build_object('capability','skip'),
    'observations',(SELECT jsonb_agg(jsonb_build_object('sourceOrdinal',i) ORDER BY i) FROM generate_series(1,${count}) i));
  INSERT INTO public.metering_values(id,company_id,is_current,revision_status,value_kwh,source_ediel_message_id,source_transaction_reference,raw_payload,billing_status,billing_gate_status,billing_gate_snapshot)
  SELECT md5('${name}-m-'||i)::uuid,${id('bolag')},true,'current',i,${id(name)},'T',jsonb_build_object('sourceOrdinal',i),'billable','eligible',
    jsonb_build_object('supply_source_basis',jsonb_build_object('qualified',true,'periodId',${id('leverans')}),'source_basis',
      jsonb_build_object('qualified',true,'sourcePayloadHash','${HASH}','contractHash','${HASH}','observationOrdinal',i-1)) FROM generate_series(1,${count}) i;
  INSERT INTO public.normalized_metering_values(id,company_id,source_metering_value_id,revision_status,source_message_id,source_transaction_reference,raw_payload,billing_status,billing_gate_status,billing_gate_snapshot,supply_period_id)
  SELECT md5('${name}-n-'||i)::uuid,company_id,id,'current',source_ediel_message_id,'T',raw_payload,'billable','eligible',billing_gate_snapshot,${id('leverans')}
  FROM generate_series(1,${count}) i JOIN public.metering_values m ON m.id=md5('${name}-m-'||i)::uuid;
  INSERT INTO gridex_e66_metering_stage.effects(source_id,ordinal,metering_id,normalized_id)
  SELECT ${id(name)},i-1,md5('${name}-m-'||i)::uuid,md5('${name}-n-'||i)::uuid FROM generate_series(1,${count}) i;`

const seal = (name: string, plan = '', fn = 'gridex_seal_e66_completion_v1') =>
  psql(database, `SET statement_timeout=${LIMIT_MS}; ${plan} SELECT forsok('${name}','${fn}');`)

beforeAll(() => { database = createPlanDatabase(STANDINS) }, 60000)
afterAll(() => { if (database) dropPlanDatabase(database) })

it('godkänner och vägrar exakt samma filer som det gamla avslutet', () => {
  const m = (set: string) => `UPDATE public.metering_values SET ${set} WHERE id=${id('fil-m-3')}`
  const n = (set: string) => `UPDATE public.normalized_metering_values SET ${set} WHERE id=${id('fil-n-3')}`
  const e = (set: string) => `UPDATE gridex_e66_metering_stage.effects SET ${set} WHERE source_id=${id('fil')} AND ordinal=2`
  const both = (set: string) => `${m(set)}; ${n(set)}`
  const other = `${m(`source_ediel_message_id=${id('aldre')}`)}; ${n(`source_message_id=${id('aldre')}`)}`
  const basis = (path: string, value: string) => both(`billing_gate_snapshot=jsonb_set(billing_gate_snapshot,'${path}','${value}')`)
  const refused = 'P0U01:e66_completion_unavailable'
  const cases: Record<string, [string, string]> = {
    'orörd fil': ['SELECT', 'klar:6'],
    'äldre fil äger värdet': [`${other}; ${n("source_type='agd'")}`, 'klar:6'],
    'äldre fil äger inte värdet': [other, refused],
    'äldre fil, ändrat värde': [`${other}; ${n("source_type='agd'")}; ${m('value_kwh=99')}`, refused],
    'bara värdet är från äldre fil': [m(`source_ediel_message_id=${id('aldre')}`), refused],
    'värdet har ingen fil': [m('source_ediel_message_id=NULL'), refused],
    'värdet saknas': [`DELETE FROM public.metering_values WHERE id=${id('fil-m-3')}`, refused],
    'normaliserat värde saknas': [`DELETE FROM public.normalized_metering_values WHERE id=${id('fil-n-3')}`, refused],
    'bokföring saknas': [`DELETE FROM gridex_e66_metering_stage.effects WHERE source_id=${id('fil')} AND ordinal=2`, refused],
    'bokföring för mycket': [`INSERT INTO gridex_e66_metering_stage.effects VALUES(${id('fil')},6,${id('fil-m-3')},${id('fil-n-3')})`, refused],
    'bokföring på fel plats': [e('ordinal=9'), refused],
    'samma värde två gånger': [e(`metering_id=${id('fil-m-2')},normalized_id=${id('fil-n-2')}`), refused],
    'värde och normaliserat värde hör inte ihop': [e(`normalized_id=${id('fil-n-2')}`), refused],
    'värdet hör till annat bolag': [m(`company_id=${id('annat')}`), refused],
    'värdet har inget bolag': [m('company_id=NULL'), refused],
    'normaliserat värde hör till annat bolag': [n(`company_id=${id('annat')}`), refused],
    'värdet gäller inte': [m('is_current=false'), refused], 'värdet är ersatt': [m("revision_status='replaced'"), refused],
    'normaliserat värde är ersatt': [n("revision_status='replaced'"), refused], 'status saknas': [m('revision_status=NULL'), refused],
    'annan transaktion': [m("source_transaction_reference='X'"), refused], 'annan plats i filen': [both(`raw_payload='{"sourceOrdinal":4}'`), refused],
    'plats i filen saknas': [both(`raw_payload='{}'`), refused], 'inte fakturerbart': [both("billing_status='blocked'"), refused],
    'fakturaspärr': [n("billing_gate_status='blocked'"), refused], 'olika underlag': [n(`billing_gate_snapshot=billing_gate_snapshot||'{"x":1}'`), refused],
    'underlag saknas': [both('billing_gate_snapshot=NULL'), refused], 'leverans ej godkänd': [basis('{supply_source_basis,qualified}', 'false'), refused],
    'annan leveransperiod': [n('supply_period_id=NULL'), refused], 'källa ej godkänd': [basis('{source_basis,qualified}', 'false'), refused],
    'annan fil i underlaget': [basis('{source_basis,sourcePayloadHash}', '"b"'), refused], 'annat avtal i underlaget': [basis('{source_basis,contractHash}', '"b"'), refused],
    'annan plats i underlaget': [basis('{source_basis,observationOrdinal}', '7'), refused],
    'fil med två lika platser': [`UPDATE gridex_utilts_binding.contracts SET contract=jsonb_set(contract,'{observations,2}','{"sourceOrdinal":2}') WHERE source_message_id=${id('fil')}`, refused],
    'ett värde färre i filen': [`UPDATE gridex_utilts_binding.contracts SET contract=contract#-'{observations,5}' WHERE source_message_id=${id('fil')}`, refused],
  }
  psql(database, file('fil', 6) + file('tjanst', 6) + `UPDATE public.metering_values SET billing_status='blocked' WHERE source_ediel_message_id=${id('tjanst')};`)
  const outcomes = (fn: string) => Object.fromEntries(Object.entries(cases).map(([name, [change]]) =>
    [name, psql(database, `BEGIN; ${change === 'SELECT' ? '' : `${change};`} SELECT forsok('fil','${fn}'); ROLLBACK;`)]))
  const after = outcomes('gridex_seal_e66_completion_v1')
  expect(after).toEqual(Object.fromEntries(Object.entries(cases).map(([name, [, expected]]) => [name, expected])))
  expect(outcomes('gridex_seal_e66_completion_v1_before')).toEqual(after)
  // Energitjänstens värden saknar fakturaunderlag.
  expect(seal('tjanst')).toBe('klar:6')
  expect(seal('tjanst', '', 'gridex_seal_e66_completion_v1_before')).toBe('klar:6')
}, 60000)

it('avslutar en hel månad med kvartsvärden inom tre sekunder, oavsett statistik och planval', () => {
  psql(database, file('manad', MONTH))
  for (const [name, plan] of Object.entries(PLANS)) expect(seal('manad', plan), name).toBe(`klar:${MONTH}`)
  psql(database, analyze + file('nasta', MONTH))
  for (const [name, plan] of Object.entries(PLANS)) expect(seal('nasta', plan), name).toBe(`klar:${MONTH}`)
  psql(database, analyze)
  expect(seal('manad')).toBe(`klar:${MONTH}`)
}, 120000)

it('det gamla avslutet hinner inte utan statistik, så provet visar det verkliga felet', () => {
  const slow = createPlanDatabase(STANDINS)
  try {
    psql(slow, file('manad', MONTH))
    expect(psql(slow, `SET statement_timeout=${LIMIT_MS}; SELECT forsok('manad','gridex_seal_e66_completion_v1_before');`)).toBe('tidsgräns')
  } finally { dropPlanDatabase(slow) }
}, 60000)
