from pathlib import Path
import subprocess,re
h='c73cd0bbe99caf09f5c4703756372574031e15e1'
s=subprocess.check_output(['git','-C','../issuer973','show',h+':supabase/schema.sql']).decode()
blocks=[]
for table in ['platform_actor_identifiers','platform_actor_certificates','platform_actor_roles','platform_actor_routes','platform_market_actors']:
 start=s.index('CREATE TABLE public.'+table+' (')
 blocks.append(s[start:s.index('\n);',start)+3])
blocks += re.findall('^CREATE UNIQUE INDEX platform_actor_(?:identifiers|certificates|roles)_[^\n]+',s,re.M)
start=s.index('CREATE VIEW public.actor_electricity_scope_classification_v ')
blocks.append(s[start:s.index('\n\n',start)])
f=s[s.index('CREATE FUNCTION public.ediel_apply_actor_registry_v1('):]
f=f[:f.index('\n$$;')]
ops=[x.strip() for x in f.splitlines() if x.strip().startswith(('INSERT INTO public.platform_actor_identifiers(','INSERT INTO public.platform_actor_roles(','UPDATE public.platform_market_actors SET name=','INSERT INTO public.platform_actor_certificates('))]
assert len(ops)==4
blocks.append("""CREATE FUNCTION pg_temp.similar_xml(aid uuid,item jsonb,role text,market text,cert jsonb default null) RETURNS void LANGUAGE plpgsql AS $$
DECLARE v_identifier_type text:='EdielId'; v_identifier_value text:=item->>'edielId';
 p_source_kind text:='companies_xml'; run_id uuid:=gen_random_uuid();v_source_hash text:=repeat('1',64);certificate_hash text:=cert->>'fingerprintSha256';
BEGIN
"""+'\n'.join(ops[:3])+"""
 IF cert IS NOT NULL THEN
 """+ops[3]+"""
 END IF;
END $$;""")
Path('schema.sql').write_text('\n'.join(blocks))
text=Path('basis.txt').read_text()
text=text.replace("let oldExpired:X509Certificate","let oldExpired:X509Certificate\nconst newOwn:X509Certificate[]=[],historic:X509Certificate[]=[]")
text=text.replace("  first = signed('02')","""  for(let n=0;n<11;n++){
    newOwn.push(signed(String(40+n)))
    historic.push(signed(String(60+n),other,true,-8,-1))
  }
  first = signed('02')""")
text=text.replace("cert===oldExpired?'expired'","(cert===oldExpired||historic.includes(cert))?'expired'")
text=re.sub(' create table public.actor_electricity_scope_classification_v[^\n]+','',text)
text=text.replace('beforeEach(async()=>{',"""async function register(n:number,role='Netowner'){
 await db.query("insert into platform_market_actors(id,name) values($1,$2)",[id(n),'Synthetic '+n])
 await db.query("insert into platform_actor_roles(actor_id,actor_role) values($1,$2)",[id(n),role])
}
beforeEach(async()=>{""")
text=text.replace("await db.query('insert into actor_electricity_scope_classification_v values($1,$2,true,true,false,false)',[id(n),String(98000+n)])",'await register(n)')
Path('__tests__/client.test.ts').write_text(text)
