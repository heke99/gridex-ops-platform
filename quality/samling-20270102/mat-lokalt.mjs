// Kör från repots rot. Ingen anslutningssträng används, databasen finns enbart i minnet.
import { readFileSync } from 'node:fs'
import { PGlite } from '@electric-sql/pglite'
import { performance } from 'node:perf_hooks'

const db = new PGlite()
const company = "'00000000-0000-4000-8000-00000000000a'::uuid"
const since = "'2026-12-01T00:00:00Z'"
const schema = readFileSync('supabase/schema.sql', 'utf8')
const fixture = readFileSync('__tests__/helpers/controlTowerCounts.sql', 'utf8').replace(/^-- (ediel_\w+_v)$/gm, (_, name) => {
  const start = schema.indexOf('CREATE VIEW public.' + name + ' ')
  if (start < 0) throw new Error(name)
  return schema.slice(start, schema.indexOf(';', start) + 1)
})
const migration = readFileSync('supabase/migrations/20270120680569_control_tower_counts.sql', 'utf8')
const datasets = `
  create temp table sample as select i as id, case when i%3=0 then ${company} else '00000000-0000-4000-8000-00000000000b'::uuid end company_id,
    ${since}::timestamptz - i*interval '15 minutes' as stamp from generate_series(1,18000) i;
  insert into ediel_messages(company_id,id,direction,status,message_family,message_sent_at,created_at,environment,requires_contrl,contrl_status,failure_reason)
    select company_id,md5(id::text)::uuid,case when id%2=0 then 'outbound' else 'inbound' end,
    (array['sent','draft','failed','received','queued'])[1+id%5],'PRODAT',stamp,stamp,'production',true,'pending','Preflight' from sample;
  insert into ediel_message_events select company_id,case when id%17=0 then 'failed' else 'received' end,'info',stamp,'{}' from sample;
  create index on ediel_messages(company_id,status,created_at desc);
  create index on ediel_messages(company_id,message_family,status,created_at desc);
  create index on ediel_messages(company_id,created_at desc,id desc);
  create index on ediel_message_events(company_id);
  create temp table work as select *,id%7=0 as action_required from sample;
  create index on work(company_id,action_required,stamp desc,id desc) where action_required;
  create temp table deliveries as select *,case when id%11=0 then 'failed' else 'sent' end as status from sample;
  create index on deliveries(company_id,status,stamp desc);
  create temp table portfolio as select *,id%8 as portfolio_id, id%4 as price_area_code, id%2 as revision_no from sample;
  create index on portfolio(company_id,portfolio_id,price_area_code,stamp);
  create temp table clocks as select *, (array['open','resolved','expired','warning','critical'])[1+id%5] as status, '{}'::jsonb as payload from sample;
  create index on clocks(status,stamp);
  create temp table prices as select *,id%4 as price_area, 'day' as source from sample;
  create index on prices(price_area,stamp);
  create temp table companies as select id, 'company-'||id as name, id%4=0 as billing_automation_enabled,
    id%5<>0 as is_active, (array['active','onboarding','deleted_test_only'])[1+id%3] as status from sample where id<=1500;
  create unique index on companies(id);
  create temp table contracts as select * from sample;
  create unique index on contracts(id);
  create index on contracts(company_id);
  analyze;`

// Basen är 18 räkningar i sammanställningen och 9 på sidan. För de två
// felaktiga fälten används deras avsedda källor. Ingen tid för felloggning.
const count = (table, filter='true') => 'select count(*) from '+table+' where company_id='+company+' and ('+filter+')'
const messages = (...filters) => filters.map(f => count('ediel_messages', f))
const queue = "direction='outbound' and status in ('prepared','queued')"
const base = [
  ...messages('true',"status='failed'", "direction='inbound' and created_at>="+since,
    "direction='outbound' and message_sent_at>="+since, "direction='outbound' and status in ('draft','prepared','queued')",
    "requires_contrl and message_family<>'CONTRL' and contrl_status in ('pending','failed','rejected')",
    "requires_aperak and message_family in ('PRODAT','UTILTS','UTILTS_ERR') and aperak_status in ('pending','failed','rejected')",
    "direction='outbound' and communication_route_id is null and status in ('draft','prepared','queued','failed')",
    "status='failed' and failure_reason ilike '%preflight%'", "environment='production' and "+queue),
  count('ediel_overdue_message_acks_v'),count('outbound_requests',"channel_type='unresolved'"),
  count('ediel_message_events',"event_type='failed' and created_at>="+since),count('ediel_actor_settings','is_active'),
  count('ediel_route_profiles','is_enabled'),count('ediel_route_profiles','not is_enabled'),
  count('ediel_message_rules','is_active'),count('ediel_mailboxes','is_active'),
  ...messages('true',"status='failed'", "ack_due_at is not null and status in ('queued','prepared','sent','received','validated')",
    "ack_outcome in ('negative','rejected')",queue),
  count('ediel_message_events',"event_type='manual_note' and payload->'duplicateBlocked'='true'::jsonb"),
  count('ediel_unresolved_items',"status in ('open','manual_review')"),count('outbound_requests',"channel_type='unresolved'"),
  count('ediel_route_profiles','not is_enabled'),
]
const cases = {
  'Kontrollvy före': base,
  'Kontrollvy efter': [`select public.gridex_control_tower_counts_v1(${company},false,${since})`],
  'Aktörsregister': ['select * from sample order by stamp desc limit 500'],
  'Arbetskö': [`select * from work where company_id=${company} and action_required order by stamp desc,id limit 100`],
  'Datakvalitet': [count('deliveries',"status in ('failed','dead_letter')"),`select * from deliveries where company_id=${company} and status in ('failed','dead_letter') order by stamp desc,id limit 50`],
  'Portföljavräkning': [`select * from portfolio where company_id=${company} and portfolio_id=1 order by stamp desc,price_area_code,revision_no desc limit 240`],
  'Anslutningsstatus': ["select id,name,count(*) over() from companies order by name,id limit 50"],
  'Kvittensfrister': ["select * from clocks where status in ('open','warning','critical') and company_id is not null order by stamp limit 200",
    "select * from clocks where status='expired' and company_id is not null order by stamp limit 200",
    "select * from clocks where status in ('resolved','cancelled') and payload->>'expiryHistoryPending'='v1' and company_id is not null order by stamp limit 200"],
  'Spotpris': [0,1,2,3].map(area => `select * from prices where source='day' and price_area=${area} and stamp>=${since}::timestamptz-interval '1 day' and stamp<${since}`),
  'Månadsfakturering': ["select * from companies where status='active' and is_active and billing_automation_enabled order by id limit 200"],
  'Daglig analys': ["select id from companies where status in ('active','onboarding') order by id limit 1000",
    ...[0,1500,3000,4500].map(after => `select *,count(*) over() from contracts where company_id=${company} and stamp<${since} and id>${after} order by id limit 500`)],
  'Daglig avstämning': ["select id from companies where status<>'deleted_test_only' order by id limit 250"],
}
try {
  await db.exec(fixture + migration + datasets)
  const times = new Map()
  for (let i=0; i<10; i++) {
    const order = Object.entries(cases)
    if (i%2) order.reverse()
    for (const [name, sql] of order) {
      const t = performance.now()
      await db.exec(sql.join(';'))
      const elapsed = performance.now()-t
      if (!times.has(name)) times.set(name, [])
      if (i>0) times.get(name).push(elapsed)
    }
  }
  console.table([...times].map(([name, values]) => ({
    name, queries: cases[name].length, medianMs: Number(values.sort((a,b)=>a-b)[4].toFixed(2)),
    minMs: Number(values[0].toFixed(2)), maxMs: Number(values[8].toFixed(2)),
  })).sort((a,b)=>b.medianMs-a.medianMs))
} finally { await db.close() }
