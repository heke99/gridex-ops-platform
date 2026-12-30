#!/usr/bin/env python3
"""Läser bara. Vilka tabeller, funktioner och kolumner nämns aldrig i appkoden, i andra databasfunktioner, vyer, regler eller schemaläggning?
Körs: tabeller.py <repots rot>. Databasen är den lokala simuleringsdatabasen."""
import subprocess,sys,re,os,json,collections
def q(s):return [l.split('\x1f') for l in subprocess.run(['docker','exec','-i','supabase_db_gridex-ops-platform','psql','-U','postgres','-At','-F','\x1f','-R','\x1e','-c',s],capture_output=True,text=True).stdout.rstrip('\n').split('\x1e') if l]
R=sys.argv[1];app=[];prov=[]
for d,ds,fs in os.walk(R):
    ds[:]=[x for x in ds if x not in('node_modules','.git','.next','quality','docs','.agent-memory','.agents','.patch-backups','migrations')]
    for f in fs:
        p=os.path.join(d,f)
        if not re.search(r'\.(tsx?|jsx?|mjs|cjs|py|sh|yml|yaml|json|sql)$',f) or 'database.types' in f or 'migration-history' in f:continue
        t=open(p,errors='replace').read();rel=os.path.relpath(p,R)
        if rel.startswith(('lib/','app/','components/','proxy','middleware','instrumentation','vercel','supabase/functions')) and '.test.' not in f:app.append(t)
        else:prov.append(t)
app='\n'.join(app);prov='\n'.join(prov)
W=re.compile(r'[A-Za-z_][\w]*');A=collections.Counter(W.findall(app));P=collections.Counter(W.findall(prov))
fn=q("select n.nspname,p.proname,pg_get_functiondef(p.oid),p.prorettype::regtype::text from pg_proc p join pg_namespace n on n.oid=pronamespace where (nspname='public' or nspname like 'gridex%') and prokind in('f','p') and not exists(select from pg_depend d where d.objid=p.oid and deptype='e')")
F=collections.Counter()
for s,n,b,r in fn:
    for w in set(W.findall(b)):F[w]+=1
ann=' '.join(x[0] for x in q("select definition from pg_views where schemaname='public' or schemaname like 'gridex%' union all select coalesce(qual,'')||' '||coalesce(with_check,'') from pg_policies union all select pg_get_constraintdef(oid) from pg_constraint where contype<>'f' union all select pg_get_expr(adbin,adrelid) from pg_attrdef union all select pg_get_indexdef(indexrelid) from pg_index where indexprs is not null or indpred is not null"))
V=collections.Counter(W.findall(ann));trg=collections.Counter(x[0] for x in q("select p.proname from pg_trigger t join pg_proc p on p.oid=tgfoid where not tgisinternal"))
tab=q("select n.nspname,c.relname,(select count(*) from pg_constraint k where k.confrelid=c.oid and k.conrelid<>c.oid) from pg_class c join pg_namespace n on n.oid=relnamespace where relkind in('r','p') and (nspname='public' or nspname like 'gridex%')")
u={'tabeller':len(tab),'funktioner':len(fn)}
u['tabeller_utan_app_eller_dbfunktion']=[[s,n,'pekas på av %s'%k,'nämns i prov' if P[n] else ''] for s,n,k in tab if not A[n] and not F[n] and not V[n]]
u['tabeller_bara_i_dbfunktioner_utan_app']=sum(1 for s,n,k in tab if not A[n] and (F[n] or V[n]))
nn=collections.Counter(n for s,n,b,r in fn)
u['funktioner_utan_anrop']=[[s,n,'nämns i prov' if P[n] else ''] for s,n,b,r in fn if not A[n] and F[n]<=nn[n] and not V[n] and not trg[n] and r!='event_trigger' and s!='public'] 
u['publika_funktioner_utan_anrop']=[[s,n,'nämns i prov' if P[n] else ''] for s,n,b,r in fn if not A[n] and F[n]<=nn[n] and not V[n] and not trg[n] and r!='event_trigger' and s=='public']
u['triggerfunktioner_utan_trigger']=[[s,n] for s,n,b,r in fn if r=='trigger' and not trg[n] and F[n]<=nn[n] and not A[n]]
kol=q("select c.relname,a.attname from pg_attribute a join pg_class c on c.oid=attrelid join pg_namespace n on n.oid=relnamespace where relkind='r' and attnum>0 and not attisdropped and nspname='public'")
u['kolumner_i_public']=len(kol);u['kolumnnamn_utan_traff']=[[t,k] for t,k in kol if not A[k] and not F[k] and not V[k]]
json.dump(u,open(os.path.join(os.path.dirname(os.path.abspath(__file__)),'tabeller.json'),'w'),ensure_ascii=False,indent=0)
print({k:v if isinstance(v,int) else len(v) for k,v in u.items()})
for k in('tabeller_utan_app_eller_dbfunktion','publika_funktioner_utan_anrop','triggerfunktioner_utan_trigger'):print(k,[x[1]+('*' if len(x)>2 and x[-1] else '') for x in u[k]][:70])
print(collections.Counter(t for t,k in u['kolumnnamn_utan_traff']).most_common(25))
