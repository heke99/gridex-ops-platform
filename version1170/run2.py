from pathlib import Path as P
import hashlib
base=P('../same1169/run.py').read_bytes()
assert hashlib.sha256(base).hexdigest()=='4e2ae0ee4a4a59773fae66ba1f75b1fe8432fe19828b94be134d61ba65fa3624'
exec(base.decode().split('exec(compile(s,')[0])
rep("prefix='same1169-'", "prefix='version1170-'")
s=s.replace('55179','55180')
rep('  ddl+=linked',"""  ddl+=linked
  def part(name,end=';'):
   at=src.index('CREATE '+name)
   return src[at:src.index(end,at)+len(end)]+'\\n'
  full=part('TYPE public.ediel_environment_type AS ENUM')+part('TABLE public.ediel_route_profiles (','\\n);')+part('TABLE public.ediel_route_history (','\\n);')+part('UNIQUE INDEX ediel_route_history_route_version_idx ')+part('FUNCTION public.gridex_version_ediel_route_profile_v2()', 'END $$;')
  trg=part('TRIGGER ediel_route_profile_monotonic_version_v2 ')
  assert hashlib.sha256(full.split('AS $$')[1].split('$$;')[0].encode()).hexdigest()=='9b9643ddc18f04095c110d6369a1d95ad6e289dcbf3558eabe01b0c53729d75e'
  table=re.search(r'create table public.ediel_route_profiles[(](.*?)[)];',ddl).group(0)
  alter=re.search(r'alter table public.ediel_route_profiles add column mailbox_id.*?;',ddl,flags=re.S).group(0)
  columns=[c.strip().split()[0] for c in table.split('(',1)[1][:-2].split(',')]+re.findall('add column ([a-z_]+)',alter)
  assert len(columns)==40 and len(set(columns))==40 and columns.pop()=="receiver_message_subaddress"
  ddl=ddl.replace(table,full).replace(alter,'')""")
rep("   sql=\"BEGIN;", """   seed=seed.replace('insert into public.ediel_route_profiles select','insert into public.ediel_route_profiles('+','.join(columns)+') select')
   sql="BEGIN;""")
rep("   result=query(sql+", """   sql+=trg
   for role,i in [('supplier',30),('esco',31)]:
    for col,val in [('receiver_email',"'other@example.invalid'"),('receiver_ediel_id',"'54321'"),('receiver_certificate_id','sid(88)'),('smtp_to',"'other@example.invalid'"),('application_reference',"'other'"),('receiver_subaddress',"'ABC'"),('mailbox',"'other@example.invalid'"),('actor_setting_id','sid(99)'),('metadata',"'{}'::jsonb"),('message_code',"'ZZZ'")]:
     names.append('version change '+role+' '+col)
     sql+=f'''savepoint one;
     update public.ediel_route_profiles set {col}={val}, route_version=7 where id=sid({i});
     do $$begin
       if (select count(*) from public.ediel_route_history where route_profile_id=sid({i}) and company_id=sid(1) and route_version=7 and change_reason='observed_before_update')<>1
        or (select route_version from public.ediel_route_profiles where id=sid({i})) is distinct from 8
        or exists(select from projection where x is not null) or exists(select from verified where v is true or k is true) then raise exception 'old proof accepted'; end if;
     end $$;
     update public.ediel_route_profiles p set {col}=(jsonb_populate_record(null::public.ediel_route_profiles,h.snapshot)).{col} from public.ediel_route_history h where h.route_profile_id=p.id and p.id=sid({i}) and h.route_version=7;
     select p.route_version=9 and p.{col} is not distinct from (jsonb_populate_record(null::public.ediel_route_profiles,h.snapshot)).{col}
       and (select count(*)=2 from public.ediel_route_history where route_profile_id=p.id) and (select x is null from projection)
       from public.ediel_route_profiles p join public.ediel_route_history h on h.route_profile_id=p.id where h.route_version=7 and p.id=sid({i});
     rollback to savepoint one;release savepoint one;'''
    test(role+' timestamp only',f"update public.ediel_route_profiles set updated_at=clock_timestamp(),route_version=899 where id=sid({i})",True,True)
   test('untouched after version cases','select 1 where false',True,True)
   result=query(sql+""")
rep('4x41 assertions','4x64 assertions. Full route table and version trigger for last 23 cases in each')
exec(compile(s,'version-run','exec'))
