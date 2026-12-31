from pathlib import Path as P
import hashlib
src=P('../expected1164/four/run.py').read_bytes()
assert hashlib.sha256(src).hexdigest()=='34df748d265a2e5f7940e09263b6e67a3b5df256170ad67e794fc0acfb098b4e'
s=src.decode()
def rep(a,b):
 global s
 assert s.count(a)==1,a
 s=s.replace(a,b)
rep("P('../..')/name","P('..')/name")
rep("prefix='joint4-'", "prefix='same1169-'")
s=s.replace('55177','55179')
rep('start=time.monotonic()',"""start=time.monotonic()
fixtures=json.loads(sp.check_output(['/workspace/gridex-kontroll/runtime/node_modules/node/bin/node','--max-old-space-size=70','inputs.cjs'],timeout=6))
exec(P('match.py').read_text())
""")
rep('  ddl+=linked',"""  ddl=ddl.replace("'54321'","'88882'")
  ddl+=linked""")
rep('   seed+="""', '''   seed=seed.replace("'54321'","'88882'").replace('owner@example.invalid','network@example.invalid').replace('sender@example.invalid','trial@example.invalid')
   seed=seed.replace("sid(82),null,'production',true,true","sid(82),sid(1),'production',true,false").replace('sid(92)','sid(2)').replace("repeat('a',64)","repeat('c',64)")
   seed+="""''')
rep('   insert into public.companies values',"""   alter table public.ediel_actor_settings add column mailbox text, add column receiver_subaddress text, add column sender_subaddress_prodat text;
   update public.ediel_actor_settings set receiver_subaddress='OLD',mailbox='trial@example.invalid';
   update public.communication_routes set id=case id when sid(22) then sid(48) else sid(49) end where id in (sid(22),sid(23));
   update public.ediel_route_profiles set communication_route_id=case id when sid(45) then sid(48) else sid(49) end where id in (sid(45),sid(46));
   insert into public.companies values""")
rep("   sql+='select x from projection;", "   sql+=P('fields.sql').read_text()+'select x from projection;")
rep("   assert result[0]!=''", """   compare(json.loads(result.pop(0)),fixtures[int(sub=='null')],g)
   assert result[0]!=''""")
rep("test('mailbox hidden',\"update public.ediel_mailboxes set is_shared_platform_mailbox=false\")","test('mailbox inactive',\"update public.ediel_mailboxes set is_active=false\")")
rep("   test('scope mismatch'", """   test('receiver substituted',"update public.ediel_route_profiles set receiver_ediel_id='54321' where id=sid(31)")
   test('owner email changed',"update public.ediel_route_profiles set receiver_email='other@example.invalid' where id=sid(30)")
   test('sender substituted',"update public.ediel_route_profiles set sender_ediel_id='88886' where id=sid(31)")
   test('mailbox address changed',"update public.ediel_mailboxes set email_address='other@example.invalid'")
   test('scope mismatch'""")
rep('4x37 assertions','4x41 assertions')
exec(compile(s,'frozen-four-adapted-in-memory','exec'))
