"""Generate SQL for an empty disposable PostgreSQL 17 container, synthetic rows only."""
from pathlib import Path
import re

root = Path(__file__).resolve().parents[2]
fixture = (root / 'quality/vaga-20270108/cron-prov.sql').read_text()
migration = (root / 'supabase/migrations/20270120680650_cron_read_indexes.sql').read_text()
fixture = fixture.split('create table prov.manual_email_outbox')[0]
fixture = re.sub(r'create table prov\.\w+ as table public\.\w+ with no data;', '', fixture)
fixture = fixture.replace('ACTIVE_WINDOW','1440')
for name, fields in re.findall(r'insert into prov\.(\w+)\(([^)]+)\)', fixture):
    columns = []
    for field in fields.split(','):
        t = 'uuid' if field == 'id' or field.endswith('_id') else 'timestamptz' if field.endswith('_at') else 'jsonb' if field in ('payload','metadata') else 'text'
        columns.append(f'{field} {t}')
    if name == 'ediel_messages':
        columns.append('message_code text')
    fixture = fixture.replace('insert into prov.' + name + '(', f"create table prov.{name} ({', '.join(columns)});\ninsert into prov.{name}(")
for size in [1200,12000]:
    print('begin;')
    print(fixture.replace('generate_series(1,12000)', f'generate_series(1,{size})'))
    for run in range(3):
        print('savepoint measure;')
        print("select clock_timestamp() as started \\gset")
        print(migration.replace('public.', 'prov.'))
        print(f"""select {size} as events, {run+1} as attempt,
          round(extract(epoch from clock_timestamp()-:'started'::timestamptz)*1000,2) as build_ms,
          sum(pg_relation_size(indexrelid)) as bytes from pg_stat_user_indexes where schemaname='prov';
        do $$ begin
          if (select count(*) from pg_indexes where schemaname='prov' and left(indexname,7)='cron43_')<>12
            or (select count(distinct relation) from pg_locks where pid=pg_backend_pid()
                and mode='ShareLock' and granted and relation in
                (select indrelid from pg_index join pg_class on indexrelid=pg_class.oid
                 where relnamespace='prov'::regnamespace and left(relname,7)='cron43_'))<>7
          then raise exception 'expected twelve indexes and seven locked tables'; end if;
        end $$;
        rollback to measure;""")
    print('rollback;')
