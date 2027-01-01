import { afterAll, beforeAll, expect, it } from 'vitest'
import { analyze, createPlanDatabase, dropPlanDatabase, id, PLANS, psql } from './helpers/e66PlanDatabase'

// r4456: frågan "äger en nyare period timmen?" ställs varje gång en E66-fil ska få sitt svar.
const LIMIT_MS = 3000
const MONTH = 2976
let database = ''

const ask = (file: string, plan = '', name = 'newer_period_owns_hour_v1') => psql(database,
  `SET statement_timeout=${LIMIT_MS}; ${plan} SELECT gridex_e66_intake.${name}(${id('bolag')},${id(file)});`)

const series = (name: string, company: string, count: number, end: string, registered: string, key = name) => `
  INSERT INTO public.meter_reading_series(id,company_id,series_kind,message_code,external_metering_point_id,resolution,period_start,period_end,registration_date)
  VALUES(${id('serie-' + name)},${id(company)},'consumption','E66','735999000000000001','PT15M','2026-10-01','${end}','${registered}');
  INSERT INTO gridex_utilts_binding.contracts(series_id,company_id,environment,source_message_id,transaction_id,contract_version,contract_hash,contract)
  SELECT ${id('serie-' + name)},${id(company)},'test',${id(name)},'T-${name}',1,repeat('a',64),
    jsonb_build_object('metering',jsonb_build_object('meteringPointId',${id('punkt')}),'observations',(SELECT jsonb_agg(jsonb_build_object(
      'periodStart','${key}-'||i,'periodEnd','${key}-'||i+1,'direction','consumption','unit','kWh','quantity','1','quality','measured') ORDER BY i)
      FROM generate_series(1,${count}) i));`

/** En godkänd fil där varje värde är lagrat och gällande. */
const file = (name: string, count: number) => series(name, 'bolag', count, '2026-10-29', '2026-10-30') + `
  INSERT INTO gridex_e66_intake.qualified(source_id,transaction_id,series_id,contract_hash)
  VALUES(${id(name)},'T-${name}',${id('serie-' + name)},repeat('a',64));
  INSERT INTO public.metering_values(id,company_id,metering_point_id,is_current,revision_status,value_kwh,quality_code,canonical_dedupe_key)
  SELECT md5('${name}-varde-'||i)::uuid,${id('bolag')},${id('punkt')},true,'current',1,'measured',concat_ws('|',${id('bolag')}::text,${id('punkt')}::text,
    '${name}-'||i,'${name}-'||i+1,'default-register','default-product','consumption','kWh') FROM generate_series(1,${count}) i;
  INSERT INTO gridex_e66_metering_stage.effects(source_id,ordinal,metering_id,normalized_id)
  SELECT ${id(name)},i-1,md5('${name}-varde-'||i)::uuid,md5('${name}-norm-'||i)::uuid FROM generate_series(1,${count}) i;
  INSERT INTO gridex_utilts_binding.metering_application_receipts(company_id,environment,source_message_id,transaction_id,observation_ordinal,value_id)
  SELECT ${id('bolag')},'test',${id(name)},'T-${name}',i-1,md5('${name}-varde-'||i)::uuid FROM generate_series(1,${count}) i;`

/** En nyare fil för en annan period med samma timmar. Den har kvitto på värdena men ersätter bara det sista. */
const newerPeriod = (name: string, owner: string, count: number) => series(name + '-nyare', owner, count, '2026-10-30', '2026-11-02', name) + `
  INSERT INTO public.metering_values(id,company_id,metering_point_id,is_current,revision_status,value_kwh,quality_code,canonical_dedupe_key)
  SELECT ${id(name + '-ersatt')},company_id,metering_point_id,true,'current',2,'measured',canonical_dedupe_key
  FROM public.metering_values WHERE id=${id(`${name}-varde-${count}`)};
  UPDATE public.metering_values SET is_current=false,revision_status='replaced' WHERE id=${id(`${name}-varde-${count}`)};
  INSERT INTO gridex_utilts_binding.metering_application_receipts(company_id,environment,source_message_id,transaction_id,observation_ordinal,value_id)
  SELECT ${id(owner)},'test',${id(name + '-nyare')},'T-${name}-nyare',i-1,CASE WHEN i=${count} THEN ${id(name + '-ersatt')} ELSE md5('${name}-varde-'||i)::uuid END
  FROM generate_series(1,${count}) i;`

beforeAll(() => { database = createPlanDatabase('') }, 60000)
afterAll(() => { if (database) dropPlanDatabase(database) })

it('svarar inom tre sekunder för en hel månad med kvartsvärden, oavsett statistik och planval', () => {
  psql(database, file('manad', MONTH))
  expect(psql(database, `SELECT count(*) FROM pg_stats WHERE schemaname IN ('public','gridex_e66_intake','gridex_utilts_binding','gridex_e66_metering_stage');`)).toBe('0')
  for (const [name, plan] of Object.entries(PLANS)) expect(ask('manad', plan), name).toBe('f')
  psql(database, newerPeriod('manad', 'bolag', MONTH))
  for (const [name, plan] of Object.entries(PLANS)) expect(ask('manad', plan), name).toBe('t')
  // Räknad när den var liten, och sedan växer den.
  psql(database, analyze + file('nasta', MONTH) + newerPeriod('nasta', 'bolag', MONTH))
  for (const [name, plan] of Object.entries(PLANS)) expect(ask('nasta', plan), name).toBe('t')
  psql(database, analyze)
  expect(ask('manad')).toBe('t')
}, 90000)

it('den gamla frågan hinner inte när databasen väljer fel väg, så provet visar det verkliga felet', () => {
  const slow = createPlanDatabase('')
  try {
    psql(slow, file('manad', MONTH))
    expect(() => psql(slow, `SET statement_timeout=${LIMIT_MS}; ${PLANS['bara nested loop']}
      SELECT gridex_e66_intake.newer_period_owns_hour_v1_before(${id('bolag')},${id('manad')});`)).toThrow(/statement timeout/)
  } finally { dropPlanDatabase(slow) }
}, 90000)

it('ger det väntade svaret, och samma svar som den gamla frågan', () => {
  psql(database, ['ensam', 'nyare', 'granne'].map(name => file(name, 24)).join('')
    + newerPeriod('nyare', 'bolag', 24) + newerPeriod('granne', 'annat bolag', 24))
  const answers = (name: string) => psql(database, `SELECT string_agg(name||':'||gridex_e66_intake.${name}(md5(company)::uuid,md5(name)::uuid),',' ORDER BY slot)
    FROM (VALUES(1,'ensam','bolag'),(2,'nyare','bolag'),(3,'granne','bolag'),(4,'nyare','annat bolag')) asked(slot,name,company);`)
  expect(answers('newer_period_owns_hour_v1')).toBe('ensam:false,nyare:true,granne:false,nyare:false')
  expect(answers('newer_period_owns_hour_v1_before')).toBe(answers('newer_period_owns_hour_v1'))
})

it('ger samma svar som den gamla frågan för slumpade filer med dubbletter, tomma uppgifter och saknade rader', () => {
  // 1 500 filparvar. Varje uppgift i villkoret är ibland rätt, ibland fel och ibland tom. Fröet är fast.
  const random = createPlanDatabase('')
  try {
    const result = psql(random, `
      CREATE FUNCTION pick(VARIADIC x text[]) RETURNS text LANGUAGE sql VOLATILE AS 'SELECT x[1+floor(random()*cardinality(x))::int]';
      SELECT setseed(0.4456);
      CREATE TABLE pair AS SELECT i,'fil'||i AS old,'ny'||i AS newer FROM generate_series(1,1500) i;
      INSERT INTO public.meter_reading_series(id,company_id,series_kind,message_code,external_metering_point_id,resolution,grid_area_id,product_id,period_start,period_end,registration_date,latest_update_date)
      SELECT md5('serie-'||n)::uuid,md5(pick('bolag','bolag','bolag','bolag','bolag','bolag','bolag','annat'))::uuid,'consumption','E66',CASE WHEN random()<0.03 THEN NULL ELSE 'punkt'||i END,
        pick('PT1H','PT1H','PT1H','PT1H','PT1H','PT1H','PT1H','PT15M'),CASE WHEN g THEN md5('omr')::uuid END,CASE WHEN random()<0.05 THEN md5('prod')::uuid END,
        '2026-10-01',(CASE WHEN fresh THEN pick('2026-10-30','2026-10-30','2026-10-30','2026-10-30','2026-10-29',NULL) ELSE '2026-10-29' END)::timestamptz,
        (CASE WHEN fresh THEN pick('2026-11-02','2026-11-02','2026-11-02','2026-11-02','2026-10-30','2026-10-01',NULL) ELSE '2026-10-30' END)::timestamptz,
        (CASE WHEN fresh THEN pick(NULL,NULL,NULL,'2026-11-05') ELSE pick(NULL,NULL,NULL,NULL,NULL,'2026-11-04') END)::timestamptz
      FROM (SELECT i,random()<0.5 AS g,n,fresh FROM pair CROSS JOIN LATERAL (VALUES(old,false),(newer,true)) v(n,fresh)) x;
      INSERT INTO gridex_utilts_binding.contracts(series_id,company_id,environment,source_message_id,transaction_id,contract_hash,contract)
      SELECT md5('serie-'||n)::uuid,md5(pick('bolag','bolag','bolag','bolag','bolag','bolag','bolag','annat'))::uuid,pick('test','test','test','test','test','test','test','production'),
        md5(n)::uuid,'T',repeat('a',64),jsonb_build_object('metering',jsonb_build_object('meteringPointId','p'||i),'observations',(
          SELECT jsonb_agg(jsonb_strip_nulls(jsonb_build_object('periodStart',pick('h1','h2','h3',NULL),'periodEnd','slut','direction','consumption','unit','kWh','registerCode',pick(NULL,'r'),
            'quantity',pick('1','1.0','2',NULL),'quality',pick('measured','measured','21',NULL)))) FROM generate_series(1,4) WHERE i>0))
      FROM (SELECT i,n FROM pair CROSS JOIN LATERAL (VALUES(old),(newer)) v(n)) x;
      INSERT INTO gridex_e66_intake.qualified(source_id,transaction_id,series_id,contract_hash)
      SELECT md5(old)::uuid,pick('T','T','T','T','T','T','T','X'),md5('serie-'||old)::uuid,repeat(pick('a','a','a','a','a','a','a','b'),64) FROM pair WHERE i%25<>0;
      INSERT INTO public.metering_values(id,company_id,metering_point_id,is_current,revision_status,value_kwh,quality_code,canonical_dedupe_key)
      SELECT md5('v'||i||'-'||k)::uuid,md5(pick('bolag','bolag','bolag','bolag','bolag','bolag','bolag','annat'))::uuid,${id('punkt')},random()<0.9,pick('current','current','current','current','current','replaced',NULL),
        pick('1','2',NULL)::numeric,pick('measured','21',NULL),CASE WHEN random()<0.95 THEN concat_ws('|',${id('bolag')}::text,'p'||i,pick('h1','h2','h3',NULL),'slut',pick('default-register','r'),'default-product','consumption','kWh') END
      FROM pair CROSS JOIN generate_series(1,5) k;
      INSERT INTO gridex_e66_metering_stage.effects(source_id,ordinal,metering_id,normalized_id)
      SELECT md5(old)::uuid,o,md5('v'||i||'-'||pick('1','2','3','4','5'))::uuid,md5('n')::uuid FROM pair CROSS JOIN generate_series(0,3) o WHERE random()<0.6;
      INSERT INTO gridex_utilts_binding.metering_application_receipts(company_id,environment,source_message_id,transaction_id,observation_ordinal,value_id)
      SELECT md5(pick('bolag','bolag','bolag','bolag','bolag','bolag','bolag','annat'))::uuid,pick('test','test','test','test','test','test','test','production'),md5(CASE WHEN o>2 THEN old ELSE newer END)::uuid,'T',o,
        md5('v'||i||'-'||pick('1','2','3','4','5'))::uuid FROM pair CROSS JOIN generate_series(0,3) o;
      ${analyze}
      SELECT jsonb_build_object('olika',count(*) FILTER (WHERE a IS DISTINCT FROM b),'ja',count(*) FILTER (WHERE b),'nej',count(*) FILTER (WHERE NOT b),'tomt',count(*) FILTER (WHERE b IS NULL))
      FROM (SELECT gridex_e66_intake.newer_period_owns_hour_v1(md5(c)::uuid,md5(old)::uuid) a,gridex_e66_intake.newer_period_owns_hour_v1_before(md5(c)::uuid,md5(old)::uuid) b
        FROM pair CROSS JOIN (VALUES('bolag'),('annat')) v(c)) x;`).split('\n').at(-1)!
    const { olika, ja, nej, tomt } = JSON.parse(result) as Record<string, number>
    expect({ olika, tomt }).toEqual({ olika: 0, tomt: 0 })
    expect(ja).toBeGreaterThan(20)
    expect(nej).toBeGreaterThan(50)
  } finally { dropPlanDatabase(random) }
}, 60000)
